"""
14 款房间玩法的规则。纯计算，不碰网络：server.py 收到请求后调 act()，再把 public() 的结果发给每个人。

约定：
- 以下划线开头的字段是秘密（坏牙、卧底词、别人的牌），public() 不会发出去。
- 随机一律用 secrets，每个人机会相等。
- “在场”= 正连着，或刚断线不到 GRACE 秒（手机锁一下屏不算走）。
"""

from __future__ import annotations

import json
import math
import re
import secrets
import time
from pathlib import Path

GAMES = ("roulette", "mostlikely", "fivesec", "undercover", "croc", "wheel",
         "revolver", "bottle", "never", "blackjack", "rps", "led", "guess", "taboo")
GRACE = 20.0
SKIP_AFTER = 12.0
ROUL_MAX = 12

FULL = {"mode": "preset", "num": 0, "preset": "满杯", "label": "满杯"}
HALF = {"mode": "preset", "num": 0, "preset": "半杯", "label": "半杯"}


def _sips(n):
    return {"mode": "number", "num": n, "preset": "", "label": f"{n} 口"}


# 顺序和网页里的 WHEEL_ITEMS、ROULETTE_PENALTIES 一一对应。
# who：self 自己喝 / none 不喝 / pick 自己指定一个人喝 / all 全场喝 / mate 自己喝，再点一个陪喝的
WHEEL = [("self", FULL), ("self", HALF), ("self", _sips(3)), ("none", None),
         ("pick", None), ("self", _sips(5)), ("all", FULL), ("mate", None)]
ROUL_PENALTY = [("self", HALF), ("self", FULL), ("self", _sips(3)),
                ("self", _sips(5)), ("self", _sips(8)), ("mate", HALF)]

BEATS = {"rock": "scissors", "scissors": "paper", "paper": "rock"}


WORDS_PATH = Path(__file__).resolve().parent / "assets" / "words.json"
_bank = {"mtime": 0.0, "at": 0.0, "data": None}
GUESS_CATS = ("mix", "funny", "duo", "idiom", "daily")
GUESS_TIMES = (60, 90, 120)
DAILY = ("动作", "动物", "吃的喝的", "日常物品", "运动", "交通工具", "更多动作", "更多物品", "更多吃的", "职业和人", "更多日常")
TALKY = ("口头禅", "口头禅二", "称呼", "聊天常用")


class PartyError(Exception):
    """要告诉玩家的话。"""


def shuffled(items):
    a = list(items)
    for i in range(len(a) - 1, 0, -1):
        j = secrets.randbelow(i + 1)
        a[i], a[j] = a[j], a[i]
    return a


# ---------- 词库 ----------
def words():
    """题库文件换了会自动重读，更新题目不用重启服务。"""
    t = time.monotonic()
    if _bank["data"] is None or t - _bank["at"] > 20:
        _bank["at"] = t
        try:
            m = WORDS_PATH.stat().st_mtime
            if _bank["data"] is None or m != _bank["mtime"]:
                _bank.update(data=json.loads(WORDS_PATH.read_text("utf-8")), mtime=m)
        except (OSError, ValueError):
            if _bank["data"] is None:
                raise PartyError("题库没加载上，稍后再试") from None
    return _bank["data"]


def _one(a):
    return a[secrets.randbelow(len(a))]


def _fresh(room, kind, make, pool=0):
    """这个房间出过的不再出；整个词池出完一轮才重来。"""
    used = room.setdefault("_used", {}).setdefault(kind, set())
    if pool and len(used) >= pool * 0.9:
        used.clear()
    w = make()
    for _ in range(60):
        if w not in used:
            break
        w = make()
    used.add(w)
    return w


def guess_word(room, cat):
    b = words()
    if cat == "mix":
        r = secrets.randbelow(100)
        cat = "all" if r < 30 else "funny" if r < 84 else "duo"
    if cat == "funny":
        return _fresh(room, "funny", lambda: _one(b["who"]) + _one(b["what"]))
    if cat == "duo":
        def duo():
            x, y = shuffled(b["who"])[:2]
            return _one(b["duo"]).replace("{A}", x).replace("{B}", y)
        return _fresh(room, "duo", duo)
    cats = ("成语",) if cat == "idiom" else DAILY if cat == "daily" else tuple(b["guess"])
    pool = [w for c in cats for w in b["guess"].get(c, ())]
    return _fresh(room, "g_" + cat, lambda: _one(pool), len(pool))


def taboo_word(room):
    """禁词：一多半是最容易脱口而出的，再掺一些动作、禁字，其余是话题词。"""
    b = words()["taboo"]
    r = secrets.randbelow(100)
    kind = "a" if r < 56 else "b" if r < 70 else "d" if r < 79 else "c"
    special = TALKY + ("禁动作", "禁字")
    cats = {"a": TALKY, "b": ("禁动作",), "d": ("禁字",)}.get(kind) or [c for c in b if c not in special]
    pool = [(w, c) for c in cats for w in b.get(c, ())]
    w, c = _fresh(room, f"t_{kind}", lambda: _one(pool), len(pool))
    return {"w": w, "k": c}


def _pick(sizes):
    """题多的模板多出一点，但不让最大的那个霸场：按平方根分配。"""
    ws = [int(math.sqrt(n) * 100) for n in sizes]
    r = secrets.randbelow(sum(ws))
    for i, w in enumerate(ws):
        r -= w
        if r < 0:
            return i
    return 0


def _word_of(x):
    b = words()
    return _one(b["who"]) if x == "@who" else _one(b["who"]) + _one(b["what"]) if x == "@who+@what" else x


def draw(room, kind, bank):
    """抽一题：一半是整句手写的，一半现场拼。出过的不再出，最近用过的半句也先避开。"""
    used = room.setdefault("_used", {}).setdefault(kind, set())
    recent = room.setdefault("_recent", {}).setdefault(kind, [])
    mix = [(t, g["s"], n) for g in bank["mix"] for t, n in zip(g["t"], g["n"])]
    left = [x for x in bank["one"] if x not in used]
    if left and (not mix or secrets.randbelow(100) < 50):
        text = _one(left)
    else:
        for tries in range(80):
            t, slots, _ = mix[_pick([m[2] for m in mix])]
            bits = {k: _one(v) for k, v in slots.items() if "{" + k + "}" in t}
            text = re.sub(r"\{(\w)\}", lambda m: _word_of(bits[m.group(1)]), t)
            keys = [t] + [v for v in bits.values() if v[0] != "@"]
            if text not in used and (tries > 50 or not any(k in recent for k in keys[1:]) and t not in recent[-4:]):
                break
        recent.extend(keys[1:] + keys[:1])
        del recent[:-36]
    used.add(text)
    return text


def undercover_pair(room):
    groups = words()["uc"]
    used = room.setdefault("_used", {}).setdefault("uc", set())
    recent = room.setdefault("_recent", {}).setdefault("uc", [])
    for tries in range(80):
        i = _pick([len(g) * (len(g) - 1) for g in groups])
        pair = shuffled(groups[i])[:2]
        key = "|".join(sorted(pair))
        if key not in used and (tries > 50 or i not in recent):
            break
    used.add(key)
    recent.append(i)
    del recent[:-60]
    return pair


def is_live(p, now):
    return bool(p["queues"]) or now - p.get("lastSeen", 0) < GRACE


def live(room, now):
    return [pid for pid, p in room["players"].items() if is_live(p, now)]


def name_of(room, pid):
    p = room["players"].get(pid)
    return p["name"] if p else "已退房的人"


def next_turn(room, cur, now):
    order = list(room["players"])
    alive = set(live(room, now))
    if not order:
        return None
    start = order.index(cur) + 1 if cur in order else 0
    for k in range(len(order)):
        pid = order[(start + k) % len(order)]
        if pid in alive:
            return pid
    return order[start % len(order)]


def log_drink(room, target, why, now, pay=None):
    cfg = room["config"]
    if pay is None:
        preset = cfg["sipMode"] == "preset"
        pay = {"mode": cfg["sipMode"], "num": cfg["sipNumber"], "preset": cfg["sipPreset"],
               "label": cfg["sipPreset"] if preset else f"{cfg['sipNumber']} 口"}
    room["roundNo"] += 1
    room["history"].append({
        "id": secrets.token_hex(6), "roundNo": room["roundNo"], "targetName": target,
        "drinkLabel": pay["label"], "sipMode": pay["mode"], "sipNumber": pay["num"], "sipPreset": pay["preset"],
        "killerName": why, "clickNo": 1, "maxClicks": 1, "confirmed": False, "confirmedBy": "",
        "ts": int(now * 1000),
    })
    return pay["label"]


# ---------- 开新局 ----------
def new_round(room, game, now, **opt):
    old = room.get("party") or {}
    same = old.get("game") == game
    p = {
        "game": game, "id": secrets.token_hex(4), "phase": "ready", "seq": old.get("seq", 0) + 1,
        "roundNo": old.get("roundNo", 0) + 1 if same else 1, "ev": {"act": "new"},
        "_turnAt": now, "_busy": 0.0,
    }
    room["party"] = p
    if game == "croc":
        p.update(_trap=secrets.randbelow(12), pressed=[], bitten=-1, loser="")
        p["turn"] = old.get("turn") if same and old.get("turn") in live(room, now) else next_turn(room, None, now)
    elif game == "revolver":
        n = opt.get("bullets") or (old.get("bullets") if same else 1) or 1
        p.update(bullets=n, gone=[], dead=False, loser="", _order=shuffled(range(6)),
                 _bad=set(shuffled(range(6))[:n]))
        p["turn"] = old.get("turn") if same and old.get("turn") in live(room, now) else next_turn(room, None, now)
    elif game == "wheel":
        p.update(seg=-1, by="", byName="", pick=None)
    elif game == "bottle":
        p.update(ring=[], target="", targetName="", deg=0, card="", r=0)
    elif game == "roulette":
        p.update(phase="hold", holding=[], _startAt=0.0, order=[], winner="", winnerName="", penalty=-1, pick=None)
    elif game == "undercover":
        p.update(phase="idle", alive=[], cast=[], out=[], first="", voted=[], tally=None, win="",
                 _spy="", _words={}, _votes={})
    elif game in ("mostlikely", "never"):
        p.update(phase="idle", cat=old.get("cat", "") if same else "",
                 text="", voted=[], _votes={}, votes={}, losers=[])
    elif game == "fivesec":
        p.update(phase="idle", target="", targetName="", text="", voted=[], _votes={}, votes={}, _endAt=0.0,
                 result="", _last=old.get("target", "") if same else "")
    elif game == "blackjack":
        p.update(phase="play", _deck=_deck(), _hands={}, _st={}, losers=[])
    elif game == "led":
        keep = {k: old[k] for k in ("text", "fx", "bg", "color", "speed") if same and k in old}
        p.update({"phase": "edit", "text": "今晚一起嗨🎉", "fx": "scroll", "bg": "flow", "color": 1, "speed": 0,
                  "order": live(room, now) or list(room["players"]), "_start": 0.0, **keep})
    elif game == "guess":
        p.update(phase="ready", cat=old.get("cat", "mix") if same else "mix", secs=old.get("secs", 60) if same else 60,
                 target="", targetName="", n=0, score=0, scores={}, log=[], losers=[], _word="", _endAt=0.0)
    elif game == "taboo":
        p.update(phase="play", hits={}, last=None, _words={})
        _deal_taboo(room, p)
    elif game == "rps":
        p.update(phase="pick", voted=[], _votes={}, votes={}, result="", losers=[])
    return p


def _deck():
    # 两副牌，人多也够发
    return shuffled([{"suit": s, "rank": r} for _ in range(2) for s in "♠♥♣♦"
                     for r in ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")])


def score(hand):
    total = aces = 0
    for c in hand:
        if c["rank"] == "A":
            total += 11
            aces += 1
        else:
            total += 10 if c["rank"] in ("J", "Q", "K") else int(c["rank"])
    while total > 21 and aces:
        total -= 10
        aces -= 1
    return total


# ---------- 每次操作 ----------
def act(room, pid, action, data, now):
    """返回 True 表示状态变了，要广播。"""
    p = room["party"]
    g = p["game"]
    ev = {"act": action, "by": pid, "byName": name_of(room, pid)}
    fn = globals()[f"_do_{g}"]
    if action == "skip" and "turn" in p:
        if p["phase"] != "ready":
            return False
        if is_live(room["players"].get(p["turn"], {"queues": ()}), now) and now - p["_turnAt"] < SKIP_AFTER:
            raise PartyError("再等一下 TA")
        ev["who"] = name_of(room, p["turn"])
        _pass_turn(room, p, now)
    elif action == "pick" and p.get("pick"):
        _do_pick(room, p, pid, data, ev, now)
    elif fn(room, p, pid, action, data, ev, now) is False:
        return False
    # 有的操作会开一局新的，事件记在新局上
    q = room["party"]
    if q is p:
        q["seq"] += 1
    q["ev"] = ev
    return True


def _pass_turn(room, p, now):
    p["turn"] = next_turn(room, p["turn"], now)
    p["_turnAt"] = now


def _my_turn(room, p, pid, now):
    if p["turn"] != pid:
        if not is_live(room["players"].get(p["turn"], {"queues": ()}), now):
            p["turn"] = pid  # 轮到的人不在了，谁在谁顶上
            return
        raise PartyError(f"还没轮到你，现在是 {name_of(room, p['turn'])}")


def _not_busy(p, now):
    if now < p["_busy"]:
        raise PartyError("还在转，等它停下来")


def _do_pick(room, p, pid, data, ev, now):
    k = p["pick"]
    if k["by"] != pid and is_live(room["players"].get(k["by"], {"queues": ()}), now):
        raise PartyError(f"等 {name_of(room, k['by'])} 来点人")
    t = data.get("target")
    if t not in room["players"]:
        raise PartyError("这个人已经不在房间了")
    ev.update(target=t, targetName=name_of(room, t))
    ev["drink"] = log_drink(room, name_of(room, t), k["why"], now, k["pay"])
    p["pick"] = None


def _settle_pay(room, p, pid, kind, pay, why, now):
    """转盘、罚酒牌：按结果记账；要点人的先挂起来等 TA 点。"""
    me = name_of(room, pid)
    if kind in ("self", "mate"):
        log_drink(room, me, why, now, pay)
    if kind == "all":
        for x in live(room, now):
            log_drink(room, name_of(room, x), why, now, pay)
    if kind in ("pick", "mate"):
        p["pick"] = {"by": pid, "byName": me, "kind": kind, "why": why, "pay": pay}


def _do_croc(room, p, pid, action, data, ev, now):
    if action == "new":
        if p["phase"] != "done" and p["pressed"]:
            raise PartyError("这局还没结束")
        new_round(room, "croc", now)
        return
    if action != "press":
        return False
    if p["phase"] != "ready":
        raise PartyError("已经咬住了，点「重来一局」")
    try:
        i = int(data.get("i"))
    except (TypeError, ValueError):
        return False
    if not 0 <= i < 12 or i in p["pressed"]:
        return False
    _my_turn(room, p, pid, now)
    p["pressed"].append(i)
    ev.update(i=i, hit=i == p["_trap"])
    if ev["hit"]:
        p.update(phase="done", bitten=i, loser=pid)
        ev["drink"] = log_drink(room, name_of(room, pid), "鳄鱼拔牙", now)
    else:
        _pass_turn(room, p, now)


def _do_revolver(room, p, pid, action, data, ev, now):
    _not_busy(p, now)
    if action == "new":
        if p["phase"] != "done" and p["gone"]:
            raise PartyError("这局还没结束")
        n = data.get("bullets")
        new_round(room, "revolver", now, bullets=n if n in (1, 2, 3) else None)
        return
    if action != "fire":
        return False
    if p["phase"] != "ready":
        raise PartyError("已经有人中招了，点「再来一局」")
    _my_turn(room, p, pid, now)
    k = len(p["gone"])
    cup = p["_order"][k]
    hit = k in p["_bad"]
    p["gone"].append(cup)
    ev.update(cup=cup, hit=hit)
    p["_busy"] = now + 3.9
    if hit:
        p.update(phase="done", dead=True, loser=pid)
        ev["drink"] = log_drink(room, name_of(room, pid), "六杯惊魂", now)
    else:
        _pass_turn(room, p, now)
        p["_turnAt"] = now + 4


def _do_wheel(room, p, pid, action, data, ev, now):
    if action != "spin":
        return False
    _not_busy(p, now)
    k = p["pick"]
    if k and k["by"] != pid and is_live(room["players"].get(k["by"], {"queues": ()}), now) and now - p["_busy"] < SKIP_AFTER:
        raise PartyError(f"等 {k['byName']} 先点人")
    seg = secrets.randbelow(8)
    p.update(seg=seg, by=pid, byName=name_of(room, pid), pick=None, _busy=now + 3.9)
    ev.update(seg=seg, off=0.12 + secrets.randbelow(760) / 1000, turns=5 + secrets.randbelow(3))
    kind, pay = WHEEL[seg]
    _settle_pay(room, p, pid, kind, pay, "幸运转盘", now)


def _do_bottle(room, p, pid, action, data, ev, now):
    _not_busy(p, now)
    if action == "spin":
        ring = live(room, now)
        i = secrets.randbelow(len(ring))
        step = 360 / len(ring)
        deg = (i * step + (secrets.randbelow(601) / 1000 - 0.3) * min(step, 36)) % 360
        p.update(phase="spun", ring=ring, target=ring[i], targetName=name_of(room, ring[i]), deg=deg, card="",
                 _busy=now + 3.7)
        ev.update(deg=deg, turns=4 + secrets.randbelow(3))
        return
    if p["phase"] not in ("spun", "card"):
        raise PartyError("先转一下酒瓶")
    if action == "card":
        if p["target"] != pid and is_live(room["players"].get(p["target"], {"queues": ()}), now):
            raise PartyError(f"让 {p['targetName']} 自己选")
        p.update(phase="card", card="dare" if data.get("kind") == "dare" else "truth")
        p["text"] = draw(room, p["card"], words()[p["card"]])
        return
    if action == "drink":
        ev["target"] = p["target"]
        ev["targetName"] = p["targetName"]
        ev["drink"] = log_drink(room, p["targetName"], "转酒瓶认怂", now)
        p["phase"] = "done"
        return
    return False


def _roul_clock(room, p, now):
    here = live(room, now)
    p["holding"] = [x for x in p["holding"] if x in here]
    n = len(p["holding"])
    full = n >= min(len(here), ROUL_MAX)
    p["_startAt"] = now + (1.0 if full else 4.0) if n >= 2 else 0.0


def _do_roulette(room, p, pid, action, data, ev, now):
    if action == "new":
        if p["phase"] == "spin" and now < p["_busy"]:
            raise PartyError("还在抽，等它停下来")
        new_round(room, "roulette", now)
        return
    if action == "hold":
        on = bool(data.get("on"))
        if p["phase"] != "hold" or on == (pid in p["holding"]):
            return False
        if on:
            if len(p["holding"]) >= ROUL_MAX:
                raise PartyError(f"这局已经有 {ROUL_MAX} 个人了")
            p["holding"].append(pid)
        else:
            p["holding"].remove(pid)
        ev["on"] = on
        _roul_clock(room, p, now)
        return
    if action == "go":
        # 每部按着的手机到点都会来喊一声，第一声算数，早到的不算
        if p["phase"] != "hold" or not p["_startAt"] or now < p["_startAt"] - 0.05 or len(p["holding"]) < 2:
            return False
        order = list(p["holding"])
        n = len(order)
        lucky = secrets.randbelow(n)  # 先平等抽人，再算灯跳几步停在 TA 那儿
        start = secrets.randbelow(n)
        least = 16 + secrets.randbelow(6)
        steps = least + (lucky - start - least) % n
        p.update(phase="spin", order=order, winner=order[lucky], winnerName=name_of(room, order[lucky]),
                 start=start, steps=steps, _busy=now + 3.5)
        return
    if action == "flip":
        if p["phase"] != "spin" or now < p["_busy"]:
            return False
        if p["winner"] != pid and is_live(room["players"].get(p["winner"], {"queues": ()}), now):
            raise PartyError(f"让 {p['winnerName']} 自己翻")
        i = secrets.randbelow(len(ROUL_PENALTY))
        p.update(phase="done", penalty=i)
        kind, pay = ROUL_PENALTY[i]
        _settle_pay(room, p, p["winner"], kind, pay, "指尖轮盘", now)
        return
    return False


# ----- 要等大家都表态的几款 -----
def _all_in(room, p, now, who=None):
    need = [x for x in (who if who is not None else live(room, now)) if x in room["players"] and is_live(room["players"][x], now)]
    return bool(need) and all(x in p["_votes"] for x in need)


def _put(p, pid, val):
    p["_votes"][pid] = val
    p["voted"] = list(p["_votes"])


def _ask(room, p, data):
    cat = data.get("cat")
    p["cat"] = cat if cat in ("fun", "gossip", "spicy", "party", "love", "oops") else p["cat"]
    c = p["cat"]
    k = "ml" if p["game"] == "mostlikely" else "nv"
    banks = words()[k]
    if c not in banks:
        c = p["cat"] = next(iter(banks))
    p.update(phase="vote", text=draw(room, f"{k}_{c}", banks[c]), voted=[], _votes={}, votes={}, losers=[])


def _ask_guard(p):
    if p["phase"] == "vote" and p["_votes"]:
        raise PartyError("有人已经选了，先把这题揭晓")


def _do_mostlikely(room, p, pid, action, data, ev, now):
    if action == "ask":
        _ask_guard(p)
        _ask(room, p, data)
        return
    if p["phase"] != "vote":
        return False
    if action == "vote":
        if data.get("target") not in room["players"]:
            raise PartyError("这个人已经不在房间了")
        _put(p, pid, data["target"])
        if not (len(live(room, now)) >= 2 and _all_in(room, p, now)):
            return
    elif action != "force" or not p["_votes"]:
        return False
    _end_most(room, p, ev, now)


def _end_most(room, p, ev, now):
    count = {}
    for t in p["_votes"].values():
        count[t] = count.get(t, 0) + 1
    top = max(count.values())
    p.update(phase="done", votes=count, losers=[t for t, c in count.items() if c == top])
    ev["end"] = True
    for t in p["losers"]:
        ev["drink"] = log_drink(room, name_of(room, t), "谁最有可能", now)


def _do_never(room, p, pid, action, data, ev, now):
    if action == "ask":
        _ask_guard(p)
        _ask(room, p, data)
        return
    if p["phase"] != "vote":
        return False
    if action == "vote":
        _put(p, pid, bool(data.get("did")))
        if not (len(live(room, now)) >= 2 and _all_in(room, p, now)):
            return
    elif action != "force" or not p["_votes"]:
        return False
    _end_never(room, p, ev, now)


def _end_never(room, p, ev, now):
    p.update(phase="done", votes=dict(p["_votes"]), losers=[x for x, did in p["_votes"].items() if did])
    ev["end"] = True
    for t in p["losers"]:
        ev["drink"] = log_drink(room, name_of(room, t), "我从来没有", now)


def _do_fivesec(room, p, pid, action, data, ev, now):
    if action == "start":
        if p["phase"] == "run":
            raise PartyError("这题还没判完")
        here = live(room, now)
        pool = [x for x in here if x != p["target"]] or here
        t = pool[secrets.randbelow(len(pool))]
        p.update(phase="run", target=t, targetName=name_of(room, t), text=draw(room, "five", words()["five"]),
                 voted=[], _votes={}, votes={}, _endAt=now + 7.0, result="")
        return
    if p["phase"] != "run":
        return False
    judges = [x for x in live(room, now) if x != p["target"]] or [p["target"]]
    if action == "vote":
        if pid not in judges:
            raise PartyError("你在答题，让别人来判")
        if now < p["_endAt"] - 5:
            raise PartyError("还没开始答")
        _put(p, pid, bool(data.get("ok")))
        if not _all_in(room, p, now, judges):
            return
    elif action != "force" or now < p["_endAt"]:
        return False
    _end_five(room, p, ev, now)


def _end_five(room, p, ev, now):
    bad = sum(1 for v in p["_votes"].values() if not v)
    fail = bad * 2 > len(p["_votes"])
    p.update(phase="done", votes=dict(p["_votes"]), result="fail" if fail else "pass")
    ev["end"] = True
    if fail:
        ev["drink"] = log_drink(room, p["targetName"], "五秒定律", now)


def _do_undercover(room, p, pid, action, data, ev, now):
    if action == "deal":
        if p["phase"] == "talk":
            raise PartyError("这局还没结束")
        cast = live(room, now)
        if len(cast) < 3:
            raise PartyError("至少要 3 个人在房间里")
        p = new_round(room, "undercover", now)
        pair = undercover_pair(room)
        spy = cast[secrets.randbelow(len(cast))]
        p.update(phase="talk", cast=cast, alive=list(cast), first=cast[secrets.randbelow(len(cast))], _spy=spy,
                 _words={x: pair[0] if x == spy else pair[1] for x in cast},
                 _names={x: name_of(room, x) for x in cast})
        return
    if p["phase"] != "talk":
        return False
    if action == "vote":
        t = data.get("target")
        if pid not in p["alive"]:
            raise PartyError("你这局不能投票")
        if t not in p["alive"]:
            raise PartyError("TA 已经出局了")
        _put(p, pid, t)
        if not _all_in(room, p, now, p["alive"]):
            return
    elif action == "reveal":
        _uc_over(room, p, "none", ev, now)
        return
    elif action != "force" or len(p["_votes"]) < 2:
        return False
    _uc_tally(room, p, ev, now)


def _uc_tally(room, p, ev, now):
    count = {}
    for t in p["_votes"].values():
        count[t] = count.get(t, 0) + 1
    top = max(count.values())
    tops = [t for t, c in count.items() if c == top]
    out = tops[0] if len(tops) == 1 else ""
    p.update(voted=[], _votes={}, tally={"count": count, "out": out, "outName": name_of(room, out) if out else ""})
    ev.update(tally=True, out=out)
    if not out:
        return
    p["alive"].remove(out)
    p["out"].append(out)
    _uc_check(room, p, ev, now)


def _uc_check(room, p, ev, now):
    if p["_spy"] not in p["alive"]:
        _uc_over(room, p, "civ" if p["_spy"] in p["out"] else "none", ev, now)
    elif len(p["alive"]) <= 2:
        _uc_over(room, p, "spy", ev, now)


def _uc_over(room, p, win, ev, now):
    spy = p["_spy"]
    civ = next((w for x, w in p["_words"].items() if x != spy), "")
    p.update(phase="done", win=win, spy=spy, spyName=p["_names"][spy], spyWord=p["_words"][spy], civWord=civ,
             losers=[spy] if win == "civ" else [x for x in p["cast"] if x != spy] if win == "spy" else [])
    ev["end"] = True
    for x in p["losers"]:
        ev["drink"] = log_drink(room, p["_names"][x], "谁是卧底", now)


def _do_blackjack(room, p, pid, action, data, ev, now):
    if action == "new":
        if p["phase"] != "done":
            raise PartyError("这局还没比完")
        new_round(room, "blackjack", now)
        return
    if p["phase"] != "play":
        return False
    hand = p["_hands"].setdefault(pid, [])
    if action == "force":
        if len([1 for s in p["_st"].values()]) < 2:
            return False
    elif p["_st"].get(pid):
        return False
    elif action == "hit":
        if not p["_deck"]:
            p["_deck"] = _deck()
        hand.append(p["_deck"].pop())
        s = score(hand)
        if s > 21:
            p["_st"][pid] = "bust"
        elif s == 21:
            p["_st"][pid] = "stand"
    elif action == "stand":
        if not hand:
            raise PartyError("还没要牌，先要一张")
        p["_st"][pid] = "stand"
    else:
        return False
    here = live(room, now)
    if action == "force" or (len(here) >= 2 and all(p["_st"].get(x) for x in here)):
        _end_bj(room, p, ev, now)


def _end_bj(room, p, ev, now):
    done = [x for x in p["_st"] if x in room["players"]]
    bust = [x for x in done if p["_st"][x] == "bust"]
    pts = {x: score(p["_hands"][x]) for x in done}
    low = min(pts.values()) if pts else 0
    losers = bust or [x for x in done if pts[x] == low]
    if not bust and len(losers) == len(done):
        losers = []  # 全场一样大，都不喝
    p.update(phase="done", losers=losers)
    ev["end"] = True
    for x in losers:
        ev["drink"] = log_drink(room, name_of(room, x), "21点" + ("爆牌" if bust else "点数最小"), now)


def _do_rps(room, p, pid, action, data, ev, now):
    if action == "new":
        if p["phase"] != "done":
            raise PartyError("这把还没出完")
        new_round(room, "rps", now)
        return
    if p["phase"] != "pick":
        return False
    if action == "vote":
        if data.get("k") not in BEATS:
            return False
        _put(p, pid, data["k"])
        if not (len(live(room, now)) >= 2 and _all_in(room, p, now)):
            return
    elif action != "force" or len(p["_votes"]) < 2:
        return False
    _end_rps(room, p, ev, now)


def _end_rps(room, p, ev, now):
    v = p["_votes"]
    kinds = set(v.values())
    losers = []
    if len(kinds) == 2:
        a, b = kinds
        bad = b if BEATS[a] == b else a
        losers = [x for x, k in v.items() if k == bad]
    elif len(kinds) == 3 and len(v) >= 5:
        # 人多时三种几乎总会出齐，一直平局没法玩：出得最少的那种喝，并列最少才算平
        by = {k: [x for x, y in v.items() if y == k] for k in kinds}
        least = min(len(a) for a in by.values())
        few = [a for a in by.values() if len(a) == least]
        if len(few) == 1:
            losers = few[0]
    p.update(phase="done", votes=dict(v), losers=losers, result="lose" if losers else "draw")
    ev["end"] = True
    for x in losers:
        ev["drink"] = log_drink(room, name_of(room, x), "猜拳王", now)


# ---------- 手机弹幕屏 ----------
LED_FX = ("scroll", "wave", "pop", "beat", "glitch", "flash")
LED_BG = ("none", "firework", "heart", "flow", "star", "fire", "eq", "confetti")


def _do_led(room, p, pid, action, data, ev, now):
    if action == "sync":
        return False  # 只是来对表：回包里带着已经播了多久
    if action in ("style", "play"):
        if p["phase"] == "run" and action == "play":
            return False
        if isinstance(data.get("text"), str):
            p["text"] = " ".join(data["text"].split())[:30]
        if data.get("fx") in LED_FX:
            p["fx"] = data["fx"]
        if data.get("bg") in LED_BG:
            p["bg"] = data["bg"]
        for k, n in (("color", 6), ("speed", 2)):
            if type(data.get(k)) is int and 0 <= data[k] < n:
                p[k] = data[k]
        if action == "play":
            if not p["text"]:
                raise PartyError("先写一句话")
            here = live(room, now)
            p["order"] = [x for x in p["order"] if x in here] + [x for x in here if x not in p["order"]]
            p.update(phase="run", _start=now + 0.6, runN=p.get("runN", 0) + 1)
    elif action == "stop":
        p["phase"] = "edit"
    elif action == "swap":
        a, b = data.get("a"), data.get("b")
        o = p["order"]
        if a not in o or b not in o or a == b:
            return False
        i, j = o.index(a), o.index(b)
        o[i], o[j] = b, a
    else:
        return False


# ---------- 你比划我猜 ----------
def _do_guess(room, p, pid, action, data, ev, now):
    if action == "set":
        if p["phase"] == "run":
            return False
        if data.get("cat") in GUESS_CATS:
            p["cat"] = data["cat"]
        if data.get("secs") in GUESS_TIMES:
            p["secs"] = data["secs"]
    elif action == "start":
        if p["phase"] == "run":
            raise PartyError("这一轮还没猜完")
        here = live(room, now)
        if len(here) < 2:
            raise PartyError("至少要 2 个人，一个猜、一个比划")
        if p["phase"] == "done":
            p.update(scores={}, losers=[])
        who = next((x for x in here if x not in p["scores"]), here[0])
        p.update(phase="run", target=who, targetName=name_of(room, who), n=1, score=0, log=[],
                 _word=guess_word(room, p["cat"]), _endAt=now + p["secs"] + 3.0)
    elif action in ("right", "skip"):
        if p["phase"] != "run" or data.get("n") != p["n"] or now >= p["_endAt"]:
            return False  # 两个人同时点，只算一次
        if pid == p["target"]:
            raise PartyError("你在猜，让别人来点")
        if now < p["_endAt"] - p["secs"]:
            return False
        ok = action == "right"
        p["log"] = (p["log"] + [{"w": p["_word"], "ok": ok}])[-60:]
        p["score"] += ok
        p["n"] += 1
        p["_word"] = guess_word(room, p["cat"])
    elif action == "end":
        if p["phase"] != "run" or now < p["_endAt"] - 0.25:
            return False
        _end_guess(room, p, ev, now)
    else:
        return False


def _end_guess(room, p, ev, now):
    p["scores"][p["target"]] = p["score"]
    ev["end"] = True
    left = [x for x in live(room, now) if x not in p["scores"]]
    p.update(phase="ready", _word="")
    if left:
        return
    got = {x: n for x, n in p["scores"].items() if x in room["players"]}
    low = min(got.values()) if got else 0
    p["losers"] = [x for x, n in got.items() if n == low] if len(set(got.values())) > 1 else []
    p["phase"] = "done"
    for x in p["losers"]:
        ev["drink"] = log_drink(room, name_of(room, x), "你比划我猜", now)


# ---------- 别说那个词 ----------
def _deal_taboo(room, p):
    for x in room["players"]:
        if x not in p["_words"]:
            p["_words"][x] = taboo_word(room)


def _do_taboo(room, p, pid, action, data, ev, now):
    t = data.get("target")
    if action == "caught":
        if t not in room["players"] or t not in p["_words"]:
            raise PartyError("这个人不在房间了")
        if t == pid:
            raise PartyError("要别人来抓，自己不算")
        if data.get("w") != p["_words"][t]["w"]:
            return False  # 刚被别人抓过、已经换词了
        p["hits"][t] = p["hits"].get(t, 0) + 1
        p["last"] = {"by": pid, "byName": name_of(room, pid), "target": t, "targetName": name_of(room, t), **p["_words"].pop(t)}
        ev.update(target=t, end=True, drink=log_drink(room, name_of(room, t), "别说那个词", now))
        p["_rec"] = room["history"][-1]["id"]
        _deal_taboo(room, p)
    elif action == "undo":
        if not p["last"] or not p.get("_rec"):
            return False
        x = p["last"]["target"]
        p["hits"][x] = max(0, p["hits"].get(x, 0) - 1)
        room["history"][:] = [h for h in room["history"] if h["id"] != p["_rec"]]
        p.update(last=None, _rec="")
    elif action == "swap":
        if t == pid or t not in p["_words"]:
            return False
        del p["_words"][t]
        _deal_taboo(room, p)
        ev["target"] = t
    elif action == "new":
        new_round(room, "taboo", now)
    else:
        return False


# ---------- 有人离开或掉线后，别让全场干等 ----------
def leaving(room, pid, now):
    """人还在名单里时先把“轮到谁”交给下一位，走了以后就找不到位置了。"""
    p = room.get("party")
    if p and p.get("turn") == pid and p["phase"] == "ready":
        _pass_turn(room, p, now)
        p["seq"] += 1
        p["ev"] = {"act": "left"}


def recheck(room, now, gone=None):
    """gone：主动退房的人。返回 True 表示状态变了。"""
    p = room.get("party")
    if not p or not room["players"]:
        return False
    g, ev, before = p["game"], {"act": "left"}, p["phase"]
    here = live(room, now)
    changed = False
    if p.get("turn") and p["turn"] not in here and here:
        _pass_turn(room, p, now)
        changed = True
    if p.get("pick") and p["pick"]["by"] not in room["players"]:
        p["pick"] = None
        changed = True
    if g == "roulette" and p["phase"] == "hold":
        n = len(p["holding"])
        _roul_clock(room, p, now)
        changed = changed or n != len(p["holding"])
    if gone and "_votes" in p and gone in p["_votes"] and p["phase"] in ("vote", "talk", "run", "pick"):
        del p["_votes"][gone]
        p["voted"] = list(p["_votes"])
        changed = True
    if g == "undercover" and p["phase"] == "talk":
        if gone in p["alive"]:
            p["alive"].remove(gone)
            p["_votes"] = {a: b for a, b in p["_votes"].items() if b != gone}
            p["voted"] = list(p["_votes"])
            changed = True
            _uc_check(room, p, ev, now)
        if p["phase"] == "talk" and len(p["_votes"]) >= 2 and _all_in(room, p, now, p["alive"]):
            _uc_tally(room, p, ev, now)
            changed = True
    elif p["phase"] == "vote" and len(here) >= 2 and _all_in(room, p, now):
        (_end_most if g == "mostlikely" else _end_never)(room, p, ev, now)
    elif g == "rps" and p["phase"] == "pick" and len(p["_votes"]) >= 2 and _all_in(room, p, now):
        _end_rps(room, p, ev, now)
    elif g == "blackjack" and p["phase"] == "play" and len(here) >= 2 and all(p["_st"].get(x) for x in here):
        _end_bj(room, p, ev, now)
    elif g == "fivesec" and p["phase"] == "run":
        judges = [x for x in here if x != p["target"]]
        if p["target"] not in room["players"]:
            p.update(phase="idle", target="", targetName="")
            changed = True
        elif judges and _all_in(room, p, now, judges):
            _end_five(room, p, ev, now)
    elif g == "guess" and p["phase"] == "run" and p["target"] not in here:
        p.update(phase="ready", _word="", target="", targetName="")
        changed = True
    elif g == "led" and gone in p["order"]:
        p["order"].remove(gone)
        changed = True
    elif g == "taboo" and gone in p["_words"]:
        del p["_words"][gone]
        p["hits"].pop(gone, None)
        changed = True
    if changed or p["phase"] != before:
        p["seq"] += 1
        p["ev"] = ev
        return True
    return False


# ---------- 发给某个人看的内容 ----------
def public(room, viewer, now):
    p = room.get("party")
    if not p:
        return None
    out = {k: v for k, v in p.items() if not k.startswith("_")}
    ms = lambda t: max(0, int((t - now) * 1000)) if t else 0
    out["busyIn"] = ms(p["_busy"])
    if "turn" in p:
        out["turnName"] = name_of(room, p["turn"])
        out["skipIn"] = ms(p["_turnAt"] + SKIP_AFTER)
    g = p["game"]
    if g == "roulette":
        out["startIn"] = ms(p["_startAt"])
    elif g == "fivesec":
        out["endIn"] = int((p["_endAt"] - now) * 1000) if p["phase"] == "run" else 0
    elif g == "led":
        out["runMs"] = int((now - p["_start"]) * 1000) if p["phase"] == "run" else 0
        here = [x for x in room["players"] if x not in p["order"]]
        if p["phase"] == "edit":
            out["order"] = p["order"] + here
            p["order"] = list(out["order"])
    elif g == "guess":
        run = p["phase"] == "run"
        out["endIn"] = int((p["_endAt"] - now) * 1000) if run else 0
        # 猜的人手机上绝不能有答案
        out["word"] = p["_word"] if run and viewer != p["target"] else ""
        if run and viewer == p["target"]:
            out["log"] = []
    elif g == "taboo":
        _deal_taboo(room, p)
        out["words"] = {x: w for x, w in p["_words"].items() if x != viewer and x in room["players"]}
    elif g == "undercover":
        out["myWord"] = p["_words"].get(viewer, "")
    elif g == "blackjack":
        show = p["phase"] == "done"
        out["myHand"] = p["_hands"].get(viewer, [])
        out["seats"] = {x: {"n": len(h), "st": p["_st"].get(x, ""), **({"pts": score(h), "hand": h} if show else {})}
                        for x, h in p["_hands"].items()}
    if "_votes" in p:
        mine = p["_votes"].get(viewer)
        out["myVote"] = mine
    return out
