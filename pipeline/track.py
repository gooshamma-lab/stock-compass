"""실제로 추천한 종목의 결과를 매일 기록한다. 백테스트가 아닌 '진짜 성적표'."""
from __future__ import annotations

import numpy as np
import pandas as pd

from .model import COST


def settle(rec: dict, df: pd.DataFrame) -> dict:
    """추천 이후 시세로 체결, 손절, 목표 도달, 기한 만료를 판정한다."""
    day = pd.Timestamp(rec["date"])
    if day not in df.index:
        return rec
    k = float(df.at[day, "close"]) / rec["close"]     # 이후 액면분할 등이 있으면 가격을 같은 비율로 맞춘다
    buy, stop, sell = rec["buy"] * k, rec["stop"] * k, rec["sell"] * k
    fut = df[df.index > day]
    r = {**rec, "status": "wait", "ret": None}
    entry = None
    for i, (d, x) in enumerate(fut.iterrows()):
        if entry is None:
            if i >= 3:
                return {**r, "status": "missed"}
            if rec["buy"] >= rec["close"]:
                entry = float(x.open)
            elif x.low <= buy:
                entry = min(float(x.open), buy)
            else:
                continue
            r |= {"entry": round(entry / k), "in": str(d.date())}
            n = 0
            stop, sell = entry - (buy - stop), entry + (sell - buy)
        n += 1
        px = None
        if x.low <= stop:
            px, st = (min(float(x.open), stop) if n > 1 else stop), "stop"
        elif n > 1 and x.high >= sell:
            px, st = max(float(x.open), sell), "target"
        elif n >= rec["hold"]:
            px, st = float(x.close), "time"
        if px is not None:
            return {**r, "status": st, "out": str(d.date()), "ret": round(px / entry - 1 - COST, 4), "held": n}
        r |= {"status": "open", "ret": round(float(x.close) / entry - 1 - COST, 4), "held": n}
    return r


def update(history: list[dict], new: list[dict], panel: dict[str, pd.DataFrame], date: str | None = None) -> list[dict]:
    """date(오늘)에 이미 남긴 기록은 다시 계산한 추천으로 바꾼다."""
    history = [r for r in history if r["date"] != date]
    have = {(r["date"], r["h"], r["code"]) for r in history}
    active = {(r["h"], r["code"]) for r in history if r["status"] in ("wait", "open")}
    rows = history + [r for r in new if (r["date"], r["h"], r["code"]) not in have and (r["h"], r["code"]) not in active]
    out = []
    for r in rows:
        if r["status"] in ("wait", "open") and r["code"] in panel["close"].columns:
            df = pd.DataFrame({k: panel[k][r["code"]] for k in ("open", "high", "low", "close")}).dropna()
            r = settle(r, df)
        out.append(r)
    return out[-3000:]


def summary(history: list[dict]) -> dict:
    out = {}
    for h in ("swing", "mid"):
        done = [r["ret"] for r in history if r["h"] == h and r["status"] in ("stop", "target", "time")]
        out[h] = {"done": len(done), "open": sum(r["h"] == h and r["status"] in ("open", "wait") for r in history),
                  "win": round(float(np.mean([x > 0 for x in done])), 3) if done else None,
                  "avg": round(float(np.mean(done)), 4) if done else None}
    return out
