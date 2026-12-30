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

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))
BASE_DIR = Path(__file__).resolve().parent
INDEX_HTML_PATH = BASE_DIR / "index.html"

ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_ROOMS = 500
ROOM_TTL_SECONDS = 7200  # 2 hours idle cleanup
TAP_COOLDOWN_SECONDS = 0.65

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


def pick_bomb_index(max_clicks: int, last_bomb: int | None = None) -> int:
    """
    过程触发机制（绝不拖到最后一次）：
    - max_clicks == 1 时第 1 次触发
    - max_clicks >= 2 时严格在 1..(max_clicks - 1) 之间随机触发，绝不落到最后 1 次
    - 同时避免连续两轮频繁撞在同一点位
    """
    if max_clicks <= 1:
        return 1
    upper = max_clicks - 1  # 严格排除最后一次
    if upper == 1:
        return 1

    weights = []
    for k in range(1, upper + 1):
        # 过程内均匀偏中段，避免总在极端位置
        w = 1.0
        if upper >= 5 and k == 1:
            w = 0.65
        if last_bomb is not None and k == last_bomb and upper >= 3:
            w *= 0.2
        weights.append(w)

    total = sum(weights)
    r = (secrets.randbits(32) / 0x100000000) * total
    acc = 0.0
    for idx, w in enumerate(weights, start=1):
        acc += w
        if r < acc:
            return idx
    return upper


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


def room_public_state(room: dict) -> dict:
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
        "phase": room["phase"],  # 'lobby' | 'play' | 'result'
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
    }


async def broadcast(room: dict, event_name: str, payload: dict):
    data_str = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    frame = f"event: {event_name}\ndata: {data_str}\n\n".encode("utf-8")
    for p in list(room["players"].values()):
        for q in list(p["queues"]):
            try:
                q.put_nowait(frame)
            except asyncio.QueueFull:
                pass


def cleanup_stale_rooms():
    cutoff = now_ts() - ROOM_TTL_SECONDS
    stale = [code for code, r in rooms.items() if r["updatedAt"] < cutoff]
    for code in stale:
        rooms.pop(code, None)


def http_response(status: int, reason: str, body: bytes, content_type: str = "application/json; charset=utf-8", extra_headers: dict | None = None) -> bytes:
    headers = [
        f"HTTP/1.1 {status} {reason}",
        f"Content-Type: {content_type}",
        f"Content-Length: {len(body)}",
        "Cache-Control: no-cache, no-store, must-revalidate",
        "Access-Control-Allow-Origin: *",
        "Access-Control-Allow-Methods: GET, POST, OPTIONS",
        "Access-Control-Allow-Headers: Content-Type",
        "Connection: close",
    ]
    if extra_headers:
        for k, v in extra_headers.items():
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


async def handle_sse(writer: asyncio.StreamWriter, room: dict, player_id: str):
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

    try:
        while True:
            try:
                frame = await asyncio.wait_for(q.get(), timeout=15.0)
                writer.write(frame)
                await writer.drain()
            except asyncio.TimeoutError:
                writer.write(b": ping\n\n")
                await writer.drain()
    except (ConnectionError, BrokenPipeError, asyncio.CancelledError):
        pass
    finally:
        player["queues"].discard(q)
        room["updatedAt"] = now_ts()
        if room["code"] in rooms:
            await broadcast(room, "room_state", {"room": room_public_state(room)})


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
            room = {
                "code": code,
                "hostId": player_id,
                "phase": "lobby",
                "config": cfg,
                "roundNo": 0,
                "currentClicks": 0,
                "bombIndex": 1,
                "lastBombIndex": None,
                "lastTap": None,
                "boom": None,
                "history": [],
                "players": {
                    player_id: {
                        "name": nickname,
                        "queues": set(),
                        "lastTapAt": 0.0,
                    }
                },
                "lock": asyncio.Lock(),
                "updatedAt": now_ts(),
            }
            rooms[code] = room
            writer.write(json_response(200, "OK", {
                "roomCode": code,
                "playerId": player_id,
                "room": room_public_state(room),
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
            if not room:
                writer.write(json_response(404, "Not Found", {"error": "房间不存在或已过期"}))
                await writer.drain()
                return

            # GET /api/rooms/{code}/events?playerId=...
            if method == "GET" and action == "events":
                pid = (query.get("playerId") or [""])[0]
                await handle_sse(writer, room, pid)
                return

            # POST /api/rooms/{code}/join
            if method == "POST" and action == "join":
                async with room["lock"]:
                    req_pid = clean_str(payload.get("playerId"), "", 32)
                    nickname = clean_str(payload.get("name"), "", 12)
                    if req_pid and req_pid in room["players"]:
                        player_id = req_pid
                        if nickname:
                            room["players"][player_id]["name"] = nickname
                    else:
                        if len(room["players"]) >= 40:
                            writer.write(json_response(400, "Bad Request", {"error": "房间人数已满"}))
                            await writer.drain()
                            return
                        player_id = gen_id(8)
                        if not nickname:
                            nickname = f"酒友{len(room['players']) + 1}"
                        room["players"][player_id] = {
                            "name": nickname,
                            "queues": set(),
                            "lastTapAt": 0.0,
                        }
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room)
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
                    room["config"] = sanitize_config(payload, room["config"])
                    room["phase"] = "lobby"
                    room["updatedAt"] = now_ts()
                    state_snap = room_public_state(room)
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
                    room["bombIndex"] = pick_bomb_index(max_clicks, room.get("lastBombIndex"))
                    room["lastBombIndex"] = room["bombIndex"]
                    room["lastTap"] = None
                    room["boom"] = None
                    room["phase"] = "play"
                    room["updatedAt"] = now_ts()
                    for p in room["players"].values():
                        p["lastTapAt"] = 0.0
                    state_snap = room_public_state(room)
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
                        writer.write(json_response(409, "Conflict", {"error": "当前不在点屏阶段", "room": room_public_state(room)}))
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
                    is_hit = click_no >= room["bombIndex"]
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
                    state_snap = room_public_state(room)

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
                    state_snap = room_public_state(room)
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
        try:
            if writer.can_write_eof():
                writer.write_eof()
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

    async with server:
        await stop_event.wait()

    gc_task.cancel()


if __name__ == "__main__":
    asyncio.run(main())
