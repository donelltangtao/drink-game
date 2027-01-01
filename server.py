#!/usr/bin/env python3
"""
喝不喝 · 酒桌裁判 — 轻量级 HTTP + SSE 联机房间服务
零第三方依赖，仅使用 Python 3 标准库（asyncio），内存占用约 15MB。
"""

from __future__ import annotations

import asyncio
import gzip
import json
import os
import secrets
import signal
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import party

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
BASE_DIR = Path(__file__).resolve().parent
INDEX_HTML_PATH = BASE_DIR / "index.html"

ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_ROOMS = 500
background: set = set()
ROOM_TTL_SECONDS = 7200  # 2 hours idle cleanup
TAP_COOLDOWN_SECONDS = 0.65
GAME_TYPES = ("blindbox", "xiaojie", "dice", "bomb") + party.GAMES
LINGER_SECONDS = 5.0

SUITS = ["♠", "♥", "♣", "♦"]
RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"]
XJ_RULES = {
    "A": {"title": "指定牌", "desc": "指定场上任意一人喝！"},
    "2": {"title": "小姐牌", "desc": "成为新「小姐」！先自罚，此后有人罚酒喊陪酒必须陪喝（忘喊则受罚者喝双倍）。"},
    "3": {"title": "逛三园", "desc": "定主题（动物园/水果园等）顺时针接龙，重复或卡壳罚酒！"},
    "4": {"title": "摸鼻子", "desc": "功能牌留手，随时偷偷摸鼻子，最后一个跟着摸的人罚酒！"},
    "5": {"title": "照相机", "desc": "随时喊「照相机」，全场立刻定格，先动或笑场的人罚酒！"},
    "6": {"title": "扭柳树", "desc": "接龙「一棵柳树扭一扭、两棵柳树扭两扭…」，说错或卡壳罚酒！"},
    "7": {"title": "逢7过", "desc": "报数遇到含7或7的倍数拍手喊「过」，喊错或慢了罚酒！"},
    "8": {"title": "免死/厕所牌", "desc": "获得一张免死金牌，可去洗手间或抵挡一次罚酒！"},
    "9": {"title": "自饮牌", "desc": "最朴素的惩罚：抽牌人自己直接喝！"},
    "10": {"title": "神经病", "desc": "变身「神经病」！任何人不得与你搭话或回应，搭理者立刻罚酒！"},
    "J": {"title": "左边喝", "desc": "抽牌人左手边第一位玩家罚酒！"},
    "Q": {"title": "右边喝", "desc": "抽牌人右手边第一位玩家罚酒！"},
    "K": {"title": "国王牌", "desc": "制定一条全场通用新规矩（如左手端杯/禁说某字），违者罚酒！"},
}


def create_shuffled_deck() -> list[dict]:
    deck = [{"suit": s, "rank": r} for s in SUITS for r in RANKS]
    # Fisher-Yates shuffle using secrets
    for i in range(len(deck) - 1, 0, -1):
        j = secrets.randbelow(i + 1)
        deck[i], deck[j] = deck[j], deck[i]
    return deck


def create_xj_state() -> dict:
    return {
        "deck": create_shuffled_deck(),
        "drawnCount": 0,
        "lastCard": None,  # { suit, rank, title, desc, playerName, playerId, ts }
        "missPlayer": "",
        "crazyPlayer": "",
        "shields": [],     # list of playerNames holding 8
        "kingRules": [],   # list of { rule, by }
    }


def xj_public_state(xj: dict) -> dict:
    return {
        "remaining": len(xj["deck"]),
        "total": 52,
        "drawnCount": xj["drawnCount"],
        "lastCard": xj["lastCard"],
        "missPlayer": xj["missPlayer"],
        "crazyPlayer": xj["crazyPlayer"],
        "shields": xj["shields"][-12:],
        "kingRules": xj["kingRules"][-8:],
    }

rooms = {}


def now_ts() -> float:
    return time.time()


def gen_room_code() -> str:
    for _ in range(100):
        code = "".join(secrets.choice(ROOM_CHARS) for _ in range(6))
        if code not in rooms:
            return code
    raise RuntimeError("No available room code")


def gen_id(nbytes: int = 8) -> str:
    return secrets.token_hex(nbytes)


def clean_str(val, default="", max_len=20) -> str:
    if not isinstance(val, str):
        return default
    s = val.strip()
    if not s:
        return default
    return s[:max_len]


def clamp_int(val, lo: int, hi: int, default: int) -> int:
    try:
        n = int(val)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def tap_hit_probability(max_clicks: int) -> float:
    """方案 B：每次点屏独立高风险判定，确保前几下随时可能爆。"""
    if max_clicks <= 5:
        return 0.25
    if max_clicks <= 15:
        return 0.18
    return 0.15


def roll_tap_hit(click_no: int, max_clicks: int) -> bool:
    """
    方案 B 实时判定：
    - max_clicks == 1：第 1 次必中
    - max_clicks >= 2：绝不拖到最后 1 次（最晚在第 max_clicks - 1 次保底触发）
    - 之前每一次点屏都按独立高风险概率判定，第 1 下就随时可能爆
    """
    if max_clicks <= 1:
        return True
    if click_no >= max_clicks - 1:
        return True
    p = tap_hit_probability(max_clicks)
    return (secrets.randbits(32) / 0x100000000) < p


def sanitize_config(data: dict, fallback: dict | None = None) -> dict:
    fb = fallback or {
        "sipMode": "number",
        "sipNumber": 2,
        "sipPreset": "半杯",
        "maxClicks": 15,
        "loserName": "",
    }
    sip_mode = data.get("sipMode", fb["sipMode"])
    if sip_mode not in ("number", "preset"):
        sip_mode = fb["sipMode"]
    sip_number = clamp_int(data.get("sipNumber", fb["sipNumber"]), 1, 20, fb["sipNumber"])
    sip_preset = data.get("sipPreset", fb["sipPreset"])
    if sip_preset not in ("半杯", "满杯"):
        sip_preset = fb["sipPreset"]
    max_clicks = clamp_int(data.get("maxClicks", fb["maxClicks"]), 1, 100, fb["maxClicks"])
    loser_name = clean_str(data.get("loserName", fb.get("loserName", "")), "", 16)
    return {
        "sipMode": sip_mode,
        "sipNumber": sip_number,
        "sipPreset": sip_preset,
        "maxClicks": max_clicks,
        "loserName": loser_name,
    }


def format_drink_label(cfg: dict) -> str:
    if cfg.get("sipMode") == "preset":
        return cfg.get("sipPreset", "半杯")
    return f"{cfg.get('sipNumber', 2)} 口"


def build_scoreboard(history: list[dict]) -> list[dict]:
    stats: dict[str, dict] = {}
    for item in history:
        name = item["targetName"]
        if name not in stats:
            stats[name] = {
                "name": name,
                "rounds": 0,
                "sips": 0,
                "halfCups": 0,
                "fullCups": 0,
                "pendingCount": 0,
            }
        st = stats[name]
        st["rounds"] += 1
        if item["sipMode"] == "preset":
            if item["sipPreset"] == "满杯":
                st["fullCups"] += 1
            else:
                st["halfCups"] += 1
        else:
            st["sips"] += int(item.get("sipNumber", 0))
        if not item.get("confirmed"):
            st["pendingCount"] += 1
    result = list(stats.values())
    result.sort(key=lambda x: (x["pendingCount"], x["fullCups"] * 10 + x["halfCups"] * 5 + x["sips"], x["rounds"]), reverse=True)
    return result


def roll_five_dice() -> list[int]:
    return sorted(secrets.randbelow(6) + 1 for _ in range(5))


def create_dice_state(players=None) -> dict:
    """players：这一局上桌的人（玩家编号）。"""
    hands = {pid: roll_five_dice() for pid in players or ()}
    return {
        "roundNo": 1 if players else 0,
        "phase": "playing" if players else "idle",  # 'idle' | 'playing' | 'revealed'
        "hands": hands,          # pid -> [d1..d5] (private until revealed)
        "wildOnes": True,        # 1点万能，一旦有人叫1则变斋局(False)
        "currentBid": None,      # { qty, face, playerId, playerName, ts }
        "bidHistory": [],        # recent bids
        "reveal": None,          # { openerName, bidderName, bidQty, bidFace, actualCount, wildOnes, loserName, reason, hands: [...] }
    }


def is_valid_dice_bid(current_bid: dict | None, qty: int, face: int, total_dice: int) -> tuple[bool, str]:
    if face < 1 or face > 6:
        return False, "点数必须在 1~6 之间"
    if qty < 1 or qty > max(5, total_dice):
        return False, f"数量必须在 1~{max(5, total_dice)} 之间"
    if current_bid is None:
        return True, ""
    cq, cf = current_bid["qty"], current_bid["face"]
    if qty > cq:
        return True, ""
    if qty == cq and face > cf:
        return True, ""
    return False, f"必须比 {cq} 个 {cf} 更大（增加数量或提高点数）"


def dice_public_state(room: dict, viewer_pid: str | None = None) -> dict:
    d = room["dice"]
    revealed = d["phase"] == "revealed"
    player_count = max(1, len(d["hands"]) or len(room["players"]))
    my_hand = d["hands"].get(viewer_pid, []) if viewer_pid else []
    return {
        "roundNo": d["roundNo"],
        "phase": d["phase"],
        "wildOnes": d["wildOnes"],
        "totalDice": player_count * 5,
        "currentBid": d["currentBid"],
        "bidHistory": d["bidHistory"][-10:],
        "reveal": d["reveal"] if revealed else None,
        "myHand": my_hand,
        "playerCount": len(d["hands"]),
    }


def create_bomb_state(low: int = 1, high: int = 100, round_no: int = 1) -> dict:
    lo = max(1, min(900, low))
    hi = max(lo + 2, min(1000, high))
    secret = lo + 1 + secrets.randbelow(hi - lo - 1)
    return {
        "roundNo": round_no,
        "phase": "playing",  # 'playing' | 'boom'
        "low": lo,
        "high": hi,
        "secret": secret,
        "guesses": [],       # recent { num, playerName, boom }
        "boom": None,        # { num, playerName, recordId, ts }
    }


def bomb_public_state(room: dict) -> dict:
    b = room["bomb"]
    return {
        "roundNo": b["roundNo"],
        "phase": b["phase"],
        "low": b["low"],
        "high": b["high"],
        "secret": b["secret"] if b["phase"] == "boom" else None,
        "guesses": b["guesses"][-8:],
        "boom": b["boom"],
    }


def room_public_state(room: dict, viewer_pid: str | None = None) -> dict:
    players = []
    for pid, p in room["players"].items():
        players.append({
            "id": pid,
            "name": p["name"],
            "isHost": pid == room["hostId"],
            "online": len(p["queues"]) > 0,
        })
    history = room.get("history", [])
    return {
        "code": room["code"],
        "hostId": room["hostId"],
        "gameType": room.get("gameType", "blindbox"),  # GAME_TYPES 之一
        "gameSeq": room["gameSeq"],  # 每换一次游戏加一，在大厅的人据此跟过去
        "switchedBy": room["switchedBy"],
        "phase": room["phase"],  # 'lobby' | 'play' | 'result'
        "durationMinutes": room.get("durationMinutes", 120),
        "createdAt": int(room.get("createdAt", now_ts()) * 1000),
        "expiresAt": int(room.get("expiresAt", now_ts() + 7200) * 1000),
        "remainingSeconds": max(0, int(room.get("expiresAt", now_ts() + 7200) - now_ts())),
        "config": room["config"],
        "roundNo": room["roundNo"],
        "currentClicks": room["currentClicks"],
        "lastTap": room["lastTap"],
        "boom": room["boom"],
        "players": players,
        "onlineCount": sum(1 for p in players if p["online"]),
        "totalPlayers": len(players),
        "history": history[-50:],
        "scoreboard": build_scoreboard(history),
        "pendingDrinks": sum(1 for h in history if not h.get("confirmed")),
        "xj": xj_public_state(room["xj"]),
        "dice": dice_public_state(room, viewer_pid),
        "bomb": bomb_public_state(room),
        "party": party.public(room, viewer_pid, now_ts()),
    }


async def broadcast(room: dict, event_name: str, payload: dict):
    # Note: for dice privacy, personalize `room` per player so each player only sees their own hand
    for pid, p in list(room["players"].items()):
        if not p["queues"]:
            continue
        p_payload = dict(payload)
        if "room" in p_payload:
            p_payload["room"] = room_public_state(room, pid)
        data_str = json.dumps(p_payload, ensure_ascii=False, separators=(",", ":"))
        frame = f"event: {event_name}\ndata: {data_str}\n\n".encode("utf-8")
        for q in list(p["queues"]):
            try:
                q.put_nowait(frame)
            except asyncio.QueueFull:
                pass


def switch_game(room: dict, game: str, by: str):
    """全房换到另一款游戏，开一局新的。"""
    now = now_ts()
    room["gameType"] = game
    room["gameSeq"] += 1
    room["switchedBy"] = by
    if game in party.GAMES:
        party.new_round(room, game, now)
        return
    room["party"] = None
    if game == "blindbox":
        room["phase"] = "lobby"
    elif game == "dice":
        prev = room["dice"].get("roundNo", 0)
        room["dice"] = create_dice_state(party.live(room, now))
        room["dice"]["roundNo"] = prev + 1
    elif game == "bomb" and room["bomb"]["phase"] == "boom":
        room["bomb"] = create_bomb_state(1, 100, room["bomb"]["roundNo"] + 1)


def unique_name(room: dict, name: str, me: str = "") -> str:
    """账本按名字记，房间里不能有两个一样的名字。"""
    used = {p["name"] for pid, p in room["players"].items() if pid != me}
    if name not in used:
        return name
    n = 2
    while f"{name}{n}" in used:
        n += 1
    return f"{name}{n}"


async def recheck_later(room: dict):
    """掉线满宽限时间还没回来，就不再等 TA。"""
    await asyncio.sleep(party.GRACE + 0.5)
    async with room["lock"]:
        changed = room["code"] in rooms and party.recheck(room, now_ts())
    if changed:
        await broadcast(room, "party_update", {"room": True})


def cleanup_stale_rooms():
    now = now_ts()
    stale = [
        code for code, r in rooms.items()
        if now > r.get("expiresAt", r["updatedAt"] + ROOM_TTL_SECONDS)
    ]
    for code in stale:
        rooms.pop(code, None)


def http_response(status: int, reason: str, body: bytes, content_type: str = "application/json; charset=utf-8", extra_headers: dict | None = None) -> bytes:
    headers = [
        f"HTTP/1.1 {status} {reason}",
        f"Content-Type: {content_type}",
        f"Content-Length: {len(body)}",
        "Access-Control-Allow-Origin: *",
        "Access-Control-Allow-Methods: GET, POST, OPTIONS",
        "Access-Control-Allow-Headers: Content-Type",
        "Connection: close",
    ]
    # 默认不缓存；图片和脚本自己带了缓存时间就只发那一条，两条并存浏览器会当成不缓存
    for k, v in {"Cache-Control": "no-cache, no-store, must-revalidate", **(extra_headers or {})}.items():
        headers.append(f"{k}: {v}")
    return ("\r\n".join(headers) + "\r\n\r\n").encode("utf-8") + body


def json_response(status: int, reason: str, data: dict) -> bytes:
    return http_response(status, reason, json.dumps(data, ensure_ascii=False).encode("utf-8"))


async def read_http_request(reader: asyncio.StreamReader):
    try:
        header_bytes = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10.0)
    except Exception:
        return None
    header_text = header_bytes.decode("utf-8", errors="replace")
    lines = header_text.split("\r\n")
    if not lines:
        return None
    parts = lines[0].split(" ")
    if len(parts) < 2:
        return None
    method, target = parts[0].upper(), parts[1]
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    content_length = int(headers.get("content-length", "0") or "0")
    if content_length > 65536:
        return ("TOO_LARGE", target, headers, b"")
    body = b""
    if content_length > 0:
        try:
            body = await asyncio.wait_for(reader.readexactly(content_length), timeout=10.0)
        except Exception:
            return None
    return (method, target, headers, body)


async def handle_sse(reader: asyncio.StreamReader, writer: asyncio.StreamWriter, room: dict, player_id: str):
    player = room["players"].get(player_id)
    if not player:
        writer.write(json_response(404, "Not Found", {"error": "玩家不在房间内"}))
        await writer.drain()
        return

    q: asyncio.Queue = asyncio.Queue(maxsize=64)
    player["queues"].add(q)
    room["updatedAt"] = now_ts()

    sse_headers = (
        "HTTP/1.1 200 OK\r\n"
        "Content-Type: text/event-stream; charset=utf-8\r\n"
        "Cache-Control: no-cache, no-transform\r\n"
        "Connection: keep-alive\r\n"
        "X-Accel-Buffering: no\r\n"
        "Access-Control-Allow-Origin: *\r\n\r\n"
    ).encode("utf-8")
    writer.write(sse_headers)
    await writer.drain()

    # Broadcast updated online list & send full snapshot
    await broadcast(room, "room_state", {"room": room_public_state(room)})

    closed = asyncio.create_task(reader.read(1))  # 对方关网页时马上知道，不用等下一次心跳
    try:
        while True:
            try:
                getter = asyncio.create_task(q.get())
                await asyncio.wait({getter, closed}, timeout=15.0, return_when=asyncio.FIRST_COMPLETED)
                if closed.done():
                    break
                writer.write(getter.result() if getter.done() else b": ping\n\n")
                await writer.drain()
            finally:
                getter.cancel()
    except (ConnectionError, BrokenPipeError, asyncio.CancelledError):
        pass
    finally:
        closed.cancel()
        player["queues"].discard(q)
        player["lastSeen"] = room["updatedAt"] = now_ts()
        if room["code"] in rooms:
            await broadcast(room, "room_state", {"room": True})
            if not player["queues"] and player_id in room["players"]:
                task = asyncio.create_task(recheck_later(room))
                background.add(task)
                task.add_done_callback(background.discard)


async def handle_client(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    try:
        req = await read_http_request(reader)
        if not req:
            return
        method, target, headers, body = req
        if method == "TOO_LARGE":
            writer.write(json_response(413, "Payload Too Large", {"error": "请求过大"}))
            await writer.drain()
            return

        if method == "OPTIONS":
            writer.write(http_response(204, "No Content", b"", "text/plain"))
            await writer.drain()
            return

        parsed = urlparse(target)
        path = parsed.path
        query = parse_qs(parsed.query)

        # Static assets (/assets/*)
        if method == "GET" and path.startswith("/assets/"):
            rel = path[len("/assets/"):]
            if "/" in rel or "\\" in rel or ".." in rel or not rel:
                writer.write(http_response(400, "Bad Request", b"Invalid asset", "text/plain"))
                await writer.drain()
                return
            asset_path = BASE_DIR / "assets" / rel
            if not asset_path.is_file():
                writer.write(http_response(404, "Not Found", b"Asset not found", "text/plain"))
                await writer.drain()
                return
            ext = asset_path.suffix.lower()
            ctype = {
                ".js": "application/javascript; charset=utf-8",
                ".json": "application/json; charset=utf-8",
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".png": "image/png",
                ".webp": "image/webp",
                ".svg": "image/svg+xml",
            }.get(ext, "application/octet-stream")
            raw = asset_path.read_bytes()
            # 题库要能随时更新，只缓存五分钟；别的资源靠网址里的 ?v= 换新
            extra = {"Cache-Control": "public, max-age=300" if ext == ".json" else "public, max-age=86400"}
            if ext in (".js", ".svg", ".json") and "gzip" in headers.get("accept-encoding", ""):
                raw = gzip.compress(raw, compresslevel=6)
                extra["Content-Encoding"] = "gzip"
            writer.write(http_response(200, "OK", raw, ctype, extra))
            await writer.drain()
            return

        # Static index
        if method == "GET" and path in ("/", "/index.html"):
            if INDEX_HTML_PATH.exists():
                html_bytes = INDEX_HTML_PATH.read_bytes()
                if "gzip" in headers.get("accept-encoding", ""):
                    gz = gzip.compress(html_bytes, compresslevel=6)
                    writer.write(http_response(200, "OK", gz, "text/html; charset=utf-8", {"Content-Encoding": "gzip"}))
                else:
                    writer.write(http_response(200, "OK", html_bytes, "text/html; charset=utf-8"))
            else:
                writer.write(http_response(404, "Not Found", b"index.html missing", "text/plain; charset=utf-8"))
            await writer.drain()
            return

        if method == "GET" and path == "/health":
            cleanup_stale_rooms()
            writer.write(json_response(200, "OK", {"ok": True, "rooms": len(rooms)}))
            await writer.drain()
            return

        # Parse JSON body for POST endpoints
        payload = {}
        if method == "POST" and body:
            try:
                payload = json.loads(body.decode("utf-8"))
                if not isinstance(payload, dict):
                    payload = {}
            except Exception:
                writer.write(json_response(400, "Bad Request", {"error": "无效 JSON"}))
                await writer.drain()
                return

        # POST /api/rooms — create room
        if method == "POST" and path == "/api/rooms":
            cleanup_stale_rooms()
            if len(rooms) >= MAX_ROOMS:
                writer.write(json_response(503, "Service Unavailable", {"error": "当前房间已满，请稍后再试"}))
                await writer.drain()
                return
            code = gen_room_code()
            player_id = gen_id(8)
            nickname = clean_str(payload.get("name"), "房主", 12)
            cfg = sanitize_config(payload)
            game_type = payload.get("gameType", "blindbox")
            if game_type not in GAME_TYPES:
                game_type = "blindbox"
            duration_minutes = clamp_int(payload.get("durationMinutes"), 15, 720, 120)
            created_at = now_ts()
            room = {
                "code": code,
                "hostId": player_id,
                "gameType": game_type,
                "gameSeq": 1,
                "switchedBy": "",
                "party": None,
                "phase": "lobby",
                "durationMinutes": duration_minutes,
                "createdAt": created_at,
                "expiresAt": created_at + duration_minutes * 60,
                "config": cfg,
                "roundNo": 0,
                "currentClicks": 0,
                "bombIndex": 1,
                "lastBombIndex": None,
                "lastTap": None,
                "boom": None,
                "history": [],
                "xj": create_xj_state(),
                "dice": create_dice_state([player_id]),
                "bomb": create_bomb_state(1, 100, 1),
                "players": {
                    player_id: {
                        "name": nickname,
                        "queues": set(),
                        "lastTapAt": 0.0,
                        "lastSeen": now_ts(),
                    }
                },
                "lock": asyncio.Lock(),
                "updatedAt": now_ts(),
            }
            if game_type in party.GAMES:
                party.new_round(room, game_type, created_at)
            rooms[code] = room
            writer.write(json_response(200, "OK", {
                "roomCode": code,
                "playerId": player_id,
                "room": room_public_state(room, player_id),
            }))
            await writer.drain()
            return

        # Room-scoped routes: /api/rooms/{code}/...
        if path.startswith("/api/rooms/"):
            segs = [s for s in path.split("/") if s]
            if len(segs) < 4:
                writer.write(json_response(404, "Not Found", {"error": "接口不存在"}))
                await writer.drain()
                return
            code = segs[2].upper()
            action = segs[3]
            room = rooms.get(code)
            if not room or now_ts() > room.get("expiresAt", now_ts() + 1):
                if code in rooms and now_ts() > rooms[code].get("expiresAt", now_ts() + 1):
                    rooms.pop(code, None)
                writer.write(json_response(404, "Not Found", {"error": "房间不存在或已超过设定时长"}))
                await writer.drain()
                return

            # 换了游戏以后才到的旧操作不算数，免得把全房又拉回去
            belongs = {"bomb-start": "bomb", "bomb-guess": "bomb", "dice-start": "dice", "dice-bid": "dice",
                       "dice-open": "dice", "xj-draw": "xiaojie", "xj-reset": "xiaojie", "start": "blindbox", "tap": "blindbox"}
            if method == "POST" and belongs.get(action, room["gameType"]) != room["gameType"]:
                writer.write(json_response(409, "Conflict", {"error": "房间已经换到别的游戏了"}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/party — 14 款房间玩法的所有操作
            if method == "POST" and action == "party":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    if pid not in room["players"]:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    if not room["party"] or payload.get("game") != room["party"]["game"]:
                        writer.write(json_response(409, "Conflict", {"error": "房间已经换到别的游戏了"}))
                        await writer.drain()
                        return
                    now = now_ts()
                    room["players"][pid]["lastSeen"] = now
                    try:
                        changed = party.act(room, pid, str(payload.get("action")), payload, now)
                    except party.PartyError as err:
                        writer.write(json_response(400, "Bad Request", {"error": str(err)}))
                        await writer.drain()
                        return
                    room["updatedAt"] = now
                    state_snap = room_public_state(room, pid)
                if changed:
                    await broadcast(room, "party_update", {"room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/leave — 主动退房
            if method == "POST" and action == "leave":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    if pid in room["players"]:
                        now = now_ts()
                        party.leaving(room, pid, now)
                        del room["players"][pid]
                        if room["hostId"] == pid and room["players"]:
                            room["hostId"] = (party.live(room, now) or list(room["players"]))[0]
                        party.recheck(room, now, pid)
                await broadcast(room, "room_state", {"room": True})
                writer.write(json_response(200, "OK", {"ok": True}))
                await writer.drain()
                return

            # GET /api/rooms/{code}/events?playerId=...
            if method == "GET" and action == "events":
                pid = (query.get("playerId") or [""])[0]
                await handle_sse(reader, writer, room, pid)
                return

            # POST /api/rooms/{code}/join
            if method == "POST" and action == "join":
                async with room["lock"]:
                    req_pid = clean_str(payload.get("playerId"), "", 32)
                    nickname = clean_str(payload.get("name"), "", 12)
                    if req_pid and req_pid in room["players"]:
                        player_id = req_pid
                        room["players"][player_id]["lastSeen"] = now_ts()
                    else:
                        if len(room["players"]) >= 40:
                            writer.write(json_response(400, "Bad Request", {"error": "房间人数已满"}))
                            await writer.drain()
                            return
                        player_id = gen_id(8)
                        if not nickname:
                            nickname = f"酒友{len(room['players']) + 1}"
                        room["players"][player_id] = {
                            "name": unique_name(room, nickname),
                            "queues": set(),
                            "lastTapAt": 0.0,
                            "lastSeen": now_ts(),
                        }
                        # 已经有人叫点了就等下一局，不然总数会中途变
                        d = room["dice"]
                        if d["phase"] == "playing" and not d["currentBid"]:
                            d["hands"][player_id] = roll_five_dice()
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, player_id)
                await broadcast(room, "room_state", {"room": state_snap})
                writer.write(json_response(200, "OK", {
                    "roomCode": code,
                    "playerId": player_id,
                    "room": state_snap,
                }))
                await writer.drain()
                return

            # POST /api/rooms/{code}/config — update lobby config
            if method == "POST" and action == "config":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    if pid not in room["players"]:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    want = payload.get("gameType")
                    if want in GAME_TYPES and want != room["gameType"]:
                        switch_game(room, want, room["players"][pid]["name"])
                    room["config"] = sanitize_config(payload, room["config"])
                    if payload.get("returnToLobby") and room["gameType"] == "blindbox":
                        room["phase"] = "lobby"
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "room_state", {"room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/bomb-start — reset Number Bomb range
            if method == "POST" and action == "bomb-start":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    if pid not in room["players"]:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    high = clamp_int(payload.get("high"), 10, 1000, 100)
                    prev_r = room["bomb"].get("roundNo", 0)
                    room["bomb"] = create_bomb_state(1, high, prev_r + 1)
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "bomb_update", {"action": "start", "room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/bomb-guess — submit a number guess
            if method == "POST" and action == "bomb-guess":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    player = room["players"].get(pid)
                    if not player:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    b = room["bomb"]
                    if b["phase"] != "playing":
                        writer.write(json_response(409, "Conflict", {"error": "本局炸弹已引爆，请点「再来一局」"}))
                        await writer.drain()
                        return
                    num = clamp_int(payload.get("num"), -1, 10000, -1)
                    if num <= b["low"] or num >= b["high"]:
                        writer.write(json_response(400, "Bad Request", {"error": f"请输入 {b['low'] + 1} ～ {b['high'] - 1} 之间的数字"}))
                        await writer.drain()
                        return
                    now = now_ts()
                    is_boom = num == b["secret"]
                    entry = {"num": num, "playerName": player["name"], "boom": is_boom, "ts": int(now * 1000)}
                    b["guesses"].append(entry)
                    if is_boom:
                        b["phase"] = "boom"
                        cfg = room["config"]
                        room["roundNo"] += 1
                        rec_id = gen_id(6)
                        room["history"].append({
                            "id": rec_id,
                            "roundNo": room["roundNo"],
                            "targetName": player["name"],
                            "drinkLabel": format_drink_label(cfg),
                            "sipMode": cfg["sipMode"],
                            "sipNumber": cfg["sipNumber"],
                            "sipPreset": cfg["sipPreset"],
                            "killerName": f"数字炸弹踩中 {num}",
                            "clickNo": len(b["guesses"]),
                            "maxClicks": b["high"],
                            "confirmed": False,
                            "confirmedBy": "",
                            "ts": int(now * 1000),
                        })
                        b["boom"] = {"num": num, "playerName": player["name"], "recordId": rec_id, "ts": int(now * 1000)}
                    elif num < b["secret"]:
                        b["low"] = num
                    else:
                        b["high"] = num
                    room["updatedAt"] = now
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "bomb_update", {"action": "guess", "guess": entry, "room": state_snap})
                writer.write(json_response(200, "OK", {"guess": entry, "room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/dice-start — roll fresh secret dice for all players
            if method == "POST" and action == "dice-start":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    if pid not in room["players"]:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    prev_round = room["dice"].get("roundNo", 0)
                    wild_ones = bool(payload.get("wildOnes", True))
                    room["dice"] = create_dice_state(party.live(room, now_ts()))
                    room["dice"]["roundNo"] = prev_round + 1
                    room["dice"]["wildOnes"] = wild_ones
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "dice_update", {"action": "start", "room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/dice-bid — place a higher bid
            if method == "POST" and action == "dice-bid":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    player = room["players"].get(pid)
                    if not player:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    d = room["dice"]
                    if d["phase"] != "playing":
                        writer.write(json_response(409, "Conflict", {"error": "本局已开牌，请点「再摇一局」"}))
                        await writer.drain()
                        return
                    if pid not in d["hands"]:
                        writer.write(json_response(409, "Conflict", {"error": "这局已经开始了，下一局你再上桌"}))
                        await writer.drain()
                        return
                    qty = clamp_int(payload.get("qty"), 1, 200, 0)
                    face = clamp_int(payload.get("face"), 1, 6, 0)
                    total_dice = max(5, len(d["hands"]) * 5)
                    ok, err_msg = is_valid_dice_bid(d["currentBid"], qty, face, total_dice)
                    if not ok:
                        writer.write(json_response(400, "Bad Request", {"error": err_msg}))
                        await writer.drain()
                        return
                    if face == 1:
                        d["wildOnes"] = False  # 叫了 1 点自动变斋局
                    bid = {
                        "qty": qty,
                        "face": face,
                        "playerId": pid,
                        "playerName": player["name"],
                        "ts": int(now_ts() * 1000),
                    }
                    d["currentBid"] = bid
                    d["bidHistory"].append(bid)
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "dice_update", {"action": "bid", "bid": bid, "room": state_snap})
                writer.write(json_response(200, "OK", {"bid": bid, "room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/dice-open — challenge current bid, reveal all dice & log loser
            if method == "POST" and action == "dice-open":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    opener = room["players"].get(pid)
                    if not opener:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    d = room["dice"]
                    if d["phase"] != "playing" or not d["currentBid"]:
                        writer.write(json_response(409, "Conflict", {"error": "还没有人叫点，先喊一个点数吧"}))
                        await writer.drain()
                        return
                    if pid not in d["hands"]:
                        writer.write(json_response(409, "Conflict", {"error": "这局已经开始了，下一局你再上桌"}))
                        await writer.drain()
                        return
                    cb = d["currentBid"]
                    if cb["playerId"] == pid:
                        writer.write(json_response(400, "Bad Request", {"error": "不能自己开自己，等对方开你！"}))
                        await writer.drain()
                        return
                    bid_qty, bid_face = cb["qty"], cb["face"]
                    wild_ones = d["wildOnes"] and bid_face != 1
                    actual_count = 0
                    wild_used = 0
                    revealed_hands = []
                    for h_pid, dice_list in d["hands"].items():
                        pname = room["players"][h_pid]["name"] if h_pid in room["players"] else "已退房玩家"
                        matches = 0
                        for val in dice_list:
                            if val == bid_face:
                                matches += 1
                                actual_count += 1
                            elif wild_ones and val == 1:
                                matches += 1
                                actual_count += 1
                                wild_used += 1
                        revealed_hands.append({
                            "playerId": h_pid,
                            "playerName": pname,
                            "dice": dice_list,
                            "matches": matches,
                        })
                    bidder_won = actual_count >= bid_qty
                    loser_name = opener["name"] if bidder_won else cb["playerName"]
                    reason = (
                        f"全场实有 {actual_count} 个 {bid_face}（够 {bid_qty} 个），开牌者 {opener['name']} 开错了！"
                        if bidder_won
                        else f"全场只有 {actual_count} 个 {bid_face}（不够 {bid_qty} 个），{cb['playerName']} 吹牛被抓！"
                    )
                    cfg = room["config"]
                    now = now_ts()
                    room["roundNo"] += 1
                    rec_id = gen_id(6)
                    room["history"].append({
                        "id": rec_id,
                        "roundNo": room["roundNo"],
                        "targetName": loser_name,
                        "drinkLabel": format_drink_label(cfg),
                        "sipMode": cfg["sipMode"],
                        "sipNumber": cfg["sipNumber"],
                        "sipPreset": cfg["sipPreset"],
                        "killerName": f"大话骰（{cb['playerName']}叫{bid_qty}个{bid_face}，实有{actual_count}个）",
                        "clickNo": actual_count,
                        "maxClicks": bid_qty,
                        "confirmed": False,
                        "confirmedBy": "",
                        "ts": int(now * 1000),
                    })
                    d["phase"] = "revealed"
                    d["reveal"] = {
                        "openerName": opener["name"],
                        "bidderName": cb["playerName"],
                        "bidQty": bid_qty,
                        "bidFace": bid_face,
                        "actualCount": actual_count,
                        "wildUsed": wild_used,
                        "wildOnes": wild_ones,
                        "bidderWon": bidder_won,
                        "loserName": loser_name,
                        "reason": reason,
                        "hands": revealed_hands,
                        "recordId": rec_id,
                        "ts": int(now * 1000),
                    }
                    room["updatedAt"] = now
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "dice_update", {"action": "open", "room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/xj-draw — draw one card from shared 52-card deck
            if method == "POST" and action == "xj-draw":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    player = room["players"].get(pid)
                    if not player:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    xj = room["xj"]
                    if not xj["deck"]:
                        writer.write(json_response(409, "Conflict", {"error": "52 张牌已抽完，请重新洗牌", "room": room_public_state(room, pid)}))
                        await writer.drain()
                        return
                    card = xj["deck"].pop()
                    rule_info = XJ_RULES[card["rank"]]
                    xj["drawnCount"] += 1
                    drawn = {
                        "suit": card["suit"],
                        "rank": card["rank"],
                        "title": rule_info["title"],
                        "desc": rule_info["desc"],
                        "playerId": pid,
                        "playerName": player["name"],
                        "ts": int(now_ts() * 1000),
                    }
                    xj["lastCard"] = drawn
                    if card["rank"] == "2":
                        xj["missPlayer"] = player["name"]
                    elif card["rank"] == "10":
                        xj["crazyPlayer"] = player["name"]
                    elif card["rank"] == "8":
                        xj["shields"].append(player["name"])
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "xj_drawn", {"card": drawn, "room": state_snap})
                writer.write(json_response(200, "OK", {"card": drawn, "room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/xj-reset — reshuffle 52-card deck
            if method == "POST" and action == "xj-reset":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    if pid not in room["players"]:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    room["xj"] = create_xj_state()
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "room_state", {"room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/xj-rule — add a King rule
            if method == "POST" and action == "xj-rule":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    player = room["players"].get(pid)
                    if not player:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    rule_text = clean_str(payload.get("rule"), "", 36)
                    if not rule_text:
                        writer.write(json_response(400, "Bad Request", {"error": "请输入规矩内容"}))
                        await writer.drain()
                        return
                    room["xj"]["kingRules"].append({"rule": rule_text, "by": player["name"]})
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "room_state", {"room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/add-record — log a drink from Xiaojie Pai into shared ledger
            if method == "POST" and action == "add-record":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    player = room["players"].get(pid)
                    if not player:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    target_name = clean_str(payload.get("targetName"), player["name"], 16)
                    note = clean_str(payload.get("note"), "小姐牌罚酒", 20)
                    include_miss = bool(payload.get("includeMiss", False))
                    cfg = room["config"]
                    now = now_ts()
                    targets = [target_name]
                    miss_name = room["xj"].get("missPlayer", "")
                    if include_miss and miss_name and miss_name != target_name:
                        targets.append(miss_name)
                    for idx_t, tname in enumerate(targets):
                        room["roundNo"] += 1
                        room["history"].append({
                            "id": gen_id(6),
                            "roundNo": room["roundNo"],
                            "targetName": tname,
                            "drinkLabel": format_drink_label(cfg),
                            "sipMode": cfg["sipMode"],
                            "sipNumber": cfg["sipNumber"],
                            "sipPreset": cfg["sipPreset"],
                            "killerName": f"{note}{'（小姐陪酒）' if idx_t == 1 else ''}",
                            "clickNo": room["xj"]["drawnCount"] or 1,
                            "maxClicks": 52,
                            "confirmed": False,
                            "confirmedBy": "",
                            "ts": int(now * 1000) + idx_t,
                        })
                    room["updatedAt"] = now
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "room_state", {"room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/start — start a new round
            if method == "POST" and action == "start":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    if pid not in room["players"]:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    if any(k in payload for k in ("sipMode", "sipNumber", "sipPreset", "maxClicks", "loserName")):
                        room["config"] = sanitize_config(payload, room["config"])
                    max_clicks = room["config"]["maxClicks"]
                    room["roundNo"] += 1
                    room["currentClicks"] = 0
                    room["lastTap"] = None
                    room["boom"] = None
                    room["phase"] = "play"
                    room["updatedAt"] = now_ts()
                    for p in room["players"].values():
                        p["lastTapAt"] = 0.0
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "round_started", {"room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/tap — player taps screen
            if method == "POST" and action == "tap":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    player = room["players"].get(pid)
                    if not player:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    if room["phase"] != "play":
                        writer.write(json_response(409, "Conflict", {"error": "当前不在点屏阶段", "room": room_public_state(room, pid)}))
                        await writer.drain()
                        return

                    online_players = sum(1 for p in room["players"].values() if len(p["queues"]) > 0)
                    now = now_ts()
                    if online_players > 1 and (now - player["lastTapAt"]) < TAP_COOLDOWN_SECONDS:
                        writer.write(json_response(429, "Too Many Requests", {"error": "慢一点，给别人留个机会"}))
                        await writer.drain()
                        return

                    player["lastTapAt"] = now
                    room["currentClicks"] += 1
                    click_no = room["currentClicks"]
                    is_hit = roll_tap_hit(click_no, room["config"]["maxClicks"])
                    tap_info = {
                        "clickNo": click_no,
                        "playerId": pid,
                        "playerName": player["name"],
                        "hit": is_hit,
                        "ts": int(now * 1000),
                    }
                    room["lastTap"] = tap_info
                    if is_hit:
                        room["phase"] = "result"
                        room["boom"] = tap_info
                        cfg = room["config"]
                        target_name = cfg.get("loserName") or "本轮输家"
                        rec = {
                            "id": gen_id(6),
                            "roundNo": room["roundNo"],
                            "targetName": target_name,
                            "drinkLabel": format_drink_label(cfg),
                            "sipMode": cfg["sipMode"],
                            "sipNumber": cfg["sipNumber"],
                            "sipPreset": cfg["sipPreset"],
                            "killerName": player["name"],
                            "clickNo": click_no,
                            "maxClicks": cfg["maxClicks"],
                            "confirmed": False,
                            "confirmedBy": "",
                            "ts": int(now * 1000),
                        }
                        room["history"].append(rec)
                        tap_info["recordId"] = rec["id"]
                    room["updatedAt"] = now
                    state_snap = room_public_state(room, pid)

                await broadcast(room, "tap_result", {"tap": tap_info, "room": state_snap})
                writer.write(json_response(200, "OK", {"tap": tap_info, "room": state_snap}))
                await writer.drain()
                return

            # POST /api/rooms/{code}/confirm-drink — toggle drink check-in
            if method == "POST" and action == "confirm-drink":
                async with room["lock"]:
                    pid = clean_str(payload.get("playerId"), "", 32)
                    player = room["players"].get(pid)
                    if not player:
                        writer.write(json_response(403, "Forbidden", {"error": "请先加入房间"}))
                        await writer.drain()
                        return
                    rec_id = clean_str(payload.get("recordId"), "", 24)
                    found = None
                    for item in room["history"]:
                        if item["id"] == rec_id:
                            found = item
                            break
                    if not found:
                        writer.write(json_response(404, "Not Found", {"error": "记录不存在"}))
                        await writer.drain()
                        return
                    found["confirmed"] = not found["confirmed"]
                    found["confirmedBy"] = player["name"] if found["confirmed"] else ""
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room, pid)
                await broadcast(room, "room_state", {"room": state_snap})
                writer.write(json_response(200, "OK", {"room": state_snap}))
                await writer.drain()
                return

        writer.write(json_response(404, "Not Found", {"error": "Not Found"}))
        await writer.drain()
    except Exception:
        pass
    finally:
        try:
            await writer.drain()
        except Exception:
            pass
        # 发完先不断开，等对方收齐后自己断（最多等 LINGER_SECONDS）。
        # 有些代理软件一看到服务器断开就丢掉还没转发完的尾巴，页面会缺最后几百到几千字节。
        try:
            async with asyncio.timeout(LINGER_SECONDS):
                while await reader.read(4096):
                    pass
        except Exception:
            pass
        try:
            writer.close()
            await writer.wait_closed()
        except Exception:
            pass


async def periodic_gc():
    while True:
        await asyncio.sleep(300)
        cleanup_stale_rooms()


async def main():
    server = await asyncio.start_server(handle_client, HOST, PORT)
    gc_task = asyncio.create_task(periodic_gc())
    addrs = ", ".join(str(sock.getsockname()) for sock in server.sockets)
    print(f"Drink Game Server listening on {addrs}", flush=True)

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    # 不用 async with server：它会等所有人断开才退出，房间里有人时就重启不了
    await stop_event.wait()
    server.close()
    gc_task.cancel()


if __name__ == "__main__":
    asyncio.run(main())
