"""과거 매매를 되돌려 보며 손절폭, 목표가, 보유 기간, 매수가를 정한다."""
from __future__ import annotations

import itertools

import numpy as np

from .model import COST, Dataset

SPACE = {
    "swing": dict(stop=(1.0, 1.5, 2.0, 2.5, 3.0), target=(1.5, 2.0, 3.0, 4.0, 5.0), hold=(5, 10, 15)),
    "mid": dict(stop=(2.0, 3.0, 4.0, 5.0, 6.0), target=(3.0, 5.0, 7.0, 10.0, 14.0), hold=(30, 45, 60)),
}
MAX_LOSS = {"swing": 0.12, "mid": 0.20}    # 변동이 커도 손절폭은 매수가의 이 비율을 넘기지 않는다
DIPS = (0.0, 0.25, 0.5, 0.75, 1.0)
VOL_NAMES = ("low", "mid", "high")


def windows(ds: Dataset, t: np.ndarray, s: np.ndarray, n: int):
    """신호 다음 날부터 n일간의 시가, 고가, 저가, 종가."""
    idx = t[:, None] + 1 + np.arange(n)[None, :]
    col = s[:, None]
    c = ds.C[idx, col]
    fix = lambda a: np.where(np.isfinite(a) & (a > 0), a, c)
    return fix(ds.O[idx, col]), fix(ds.H[idx, col]), fix(ds.L[idx, col]), c


def simulate(o, h, l, c, entry, start, stop, target, hold):
    """손절, 목표, 기한 중 먼저 닿는 쪽으로 청산. 같은 날 둘 다 닿으면 손절로 본다(보수적).

    entry: 매수가, start: 매수한 날의 열 번호(0 = 신호 다음 날), stop/target: 가격
    """
    m, n = c.shape
    days = np.arange(n)[None, :]
    live = (days >= start[:, None]) & (days < start[:, None] + hold)
    hs = live & (l <= stop[:, None])
    # 매수 당일의 고가는 매수 전에 나왔을 수 있으므로 목표 도달로 세지 않는다.
    ht = live & (days > start[:, None]) & (h >= target[:, None])
    i_s = np.where(hs.any(1), hs.argmax(1), n)
    i_t = np.where(ht.any(1), ht.argmax(1), n)
    end = np.minimum(start + hold - 1, n - 1)
    row = np.arange(m)
    stopped = (i_s <= i_t) & (i_s < n)
    hit = ~stopped & (i_t < n)
    i = np.where(stopped, i_s, np.where(hit, i_t, end))
    # 갭으로 뛰어넘으면 시가에 체결된 것으로 본다. 매수 당일 손절은 손절가 체결.
    op = o[row, i]
    px = np.where(stopped, np.where(i > start, np.minimum(op, stop), stop), np.where(hit, np.maximum(op, target), c[row, i]))
    return px / entry - 1 - COST, i - start + 1, stopped, hit


def bucket(atrp, cuts):
    return np.digitize(atrp, cuts)


def metrics(r, d) -> dict:
    if not len(r):
        return {"n": 0}
    w, g = r[r > 0], -r[r <= 0]
    return {"n": int(len(r)), "win": round(float((r > 0).mean()), 4), "avg": round(float(r.mean()), 5),
            "gain": round(float(w.mean()) if len(w) else 0.0, 4), "loss": round(float(g.mean()) if len(g) else 0.0, 4),
            "pf": round(float(w.sum() / g.sum()), 3) if g.sum() > 0 else None, "days": round(float(d.mean()), 1)}


def optimise(ds: Dataset, pct: np.ndarray, name: str, split: int, top: float = 0.9) -> dict:
    """split 이전 매매로 값을 고르고, split 이후 매매로 성적을 확인한다."""
    sp = SPACE[name]
    n = max(sp["hold"]) + 3
    ok = (pct >= top) & (ds.t + n + 1 < len(ds.dates)) & np.isfinite(ds.atrp)
    t, s = ds.t[ok], ds.si[ok]
    tradable = ds.V[t + 1, s] > 0
    t, s = t[tradable], s[tradable]
    a = ds.atrp[ok][tradable]
    base = ds.C[t, s]
    A = a * base
    cap = MAX_LOSS[name] * base
    gap = lambda ks, sel: np.minimum(ks * A[sel], cap[sel])
    o, h, l, c = windows(ds, t, s, n)
    train = t + n < split
    test = t >= split
    cuts = np.quantile(a[train], (1 / 3, 2 / 3))
    b = bucket(a, cuts)
    zero = np.zeros(len(t), int)
    out = {"maxLoss": MAX_LOSS[name], "cuts": [round(float(x), 5) for x in cuts], "split": str(ds.dates[split].date()), "buckets": {}}
    for k, vname in enumerate(VOL_NAMES):
        tr, te = train & (b == k), test & (b == k)
        best = None
        for ks, kt, hd in itertools.product(sp["stop"], sp["target"], sp["hold"]):
            if kt < ks:            # 손익비 1 미만은 제외
                continue
            e = o[tr, 0]
            r, d, _, _ = simulate(o[tr], h[tr], l[tr], c[tr], e, zero[tr], e - gap(ks, tr), e + kt * A[tr], hd)
            q = r.mean() / r.std() * np.sqrt(250 / d.mean())
            if best is None or q > best[0]:
                best = (q, ks, kt, hd)
        _, ks, kt, hd = best

        def dip_run(sel, dip):
            """dip만큼 눌릴 때까지 3일 기다렸다 매수. 체결되지 않으면 수익 0."""
            if dip == 0:
                e, st, fill = o[sel, 0], zero[sel], np.ones(sel.sum(), bool)
            else:
                lim = base[sel] - dip * A[sel]
                tch = l[sel][:, :3] <= lim[:, None]
                fill, st = tch.any(1), tch.argmax(1)
                e = np.minimum(o[sel][np.arange(sel.sum()), st], lim)
            r, d, sp_, tg = simulate(o[sel][fill], h[sel][fill], l[sel][fill], c[sel][fill], e[fill], st[fill],
                                     (e - gap(ks, sel))[fill], (e + kt * A[sel])[fill], hd)
            return r, d, sp_, tg, fill

        dips = [(dip_run(tr, x)[0].sum() / tr.sum(), x) for x in DIPS]
        dip = max(dips)[1]
        r, d, sp_, tg, fill = dip_run(te, dip)
        r_tr, d_tr, *_ = dip_run(tr, dip)
        out["buckets"][vname] = {"stop": ks, "target": kt, "hold": hd, "dip": dip,
                                 "test": {**metrics(r, d), "stopRate": round(float(sp_.mean()), 4) if len(r) else None,
                                          "targetRate": round(float(tg.mean()), 4) if len(r) else None,
                                          "fill": round(float(fill.mean()), 4) if len(fill) else None},
                                 "train": metrics(r_tr, d_tr)}
    return out


def tick(p: float) -> int:
    """KRX 호가 단위 (2023년 개편 기준)."""
    for lim, t in ((2000, 1), (5000, 5), (20000, 10), (50000, 50), (200000, 100), (500000, 500)):
        if p < lim:
            return t
    return 1000


def to_tick(p: float, up: bool = False) -> int:
    t = tick(p)
    return int((-(-p // t) if up else p // t) * t)


def levels(close: float, atrp: float, spec: dict) -> dict:
    """오늘 종가 기준 매수, 매도, 손절 가격."""
    k = VOL_NAMES[int(bucket(np.array([atrp]), spec["cuts"])[0])]
    b, a = spec["buckets"][k], atrp * close
    buy = close - b["dip"] * a
    gap = min(b["stop"] * a, spec["maxLoss"] * close)
    edge = max(0.0, b["test"].get("avg") or 0.0)
    return {"vol": k, "buy": to_tick(buy, True), "buyMax": to_tick(min(close * (1 + edge), close + 0.5 * a)) if edge > 0 else to_tick(close),
            "sell": to_tick(buy + b["target"] * a), "stop": to_tick(buy - gap, True),
            "hold": b["hold"], "days": b["test"].get("days"), "rr": round(b["target"] * a / gap, 2),
            "win": b["test"].get("win"), "avg": b["test"].get("avg"), "n": b["test"].get("n")}
