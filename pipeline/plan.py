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
TOP = 0.9                                  # 규칙을 고르고 재는 집단: 점수 상위 10%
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


def follow(c, h, l, plan: tuple):
    """신호일 종가를 0으로 둔 로그 경로(길 x 날짜)를 매매 규칙대로 따라간다.

    plan = (매수, 목표, 손절, 보유일). 매수가 0보다 낮으면 사흘 안에 그 값까지 내려온 길만 산 것으로 본다.
    돌려주는 값: 순수익률(사지 못하면 NaN), 목표에 먼저 닿은 날, 손절에 먼저 닿은 날. 신호 다음 날이 0이고 닿지 않으면 999다.
    같은 날 둘 다 닿으면 손절로 본다."""
    buy, up, down, hold = plan
    m, n = c.shape
    days, col = np.arange(n), lambda x: np.reshape(x, (-1, 1))
    if np.ndim(buy) == 0 and buy >= 0:
        got, start = np.ones(m, bool), np.full(m, -1)
    else:
        dip = l[:, :3] <= col(buy)
        got, start = dip.any(1), dip.argmax(1)
    first = np.maximum(start, 0)
    last = np.minimum(first + hold - 1, n - 1)
    u = (h >= col(up)) & (days > col(start)) & (days <= col(last))
    d = (l <= col(down)) & (days >= col(first)) & (days <= col(last))
    iu, idn = np.where(u.any(1), u.argmax(1), 999), np.where(d.any(1), d.argmax(1), 999)
    win, lose = iu < idn, (idn <= iu) & (idn < 999)
    r = np.exp(np.where(win, up, np.where(lose, down, c[np.arange(m), last])) - buy) - 1 - COST
    return np.where(got, r, np.nan), np.where(win & got, iu, 999), np.where(lose & got, idn, 999)


def results(ds: Dataset, spec: dict) -> np.ndarray:
    """표본마다 신호일 종가에 사서 규칙대로 팔았을 때의 순수익률. 60일이 다 지나지 않은 표본은 NaN."""
    out = np.full(len(ds.t), np.nan, "float32")
    ok = (ds.t + 60 < len(ds.dates)) & np.isfinite(ds.atrp)
    for k, name in enumerate(VOL_NAMES):
        b = spec["buckets"][name]
        i = np.flatnonzero(ok & (bucket(ds.atrp, spec["cuts"]) == k))
        _, h, l, c = windows(ds, ds.t[i], ds.si[i], b["hold"])
        base = ds.C[ds.t[i], ds.si[i]][:, None]
        a = ds.atrp[i]
        plan = (0.0, np.log1p(b["target"] * a), np.log1p(-np.minimum(b["stop"] * a, spec["maxLoss"])), b["hold"])
        out[i] = follow(np.log(c / base), np.log(h / base), np.log(l / base), plan)[0]
    return out


def bucket(atrp, cuts):
    return np.digitize(atrp, cuts)


def metrics(r, d) -> dict:
    if not len(r):
        return {"n": 0}
    w, g = r[r > 0], -r[r <= 0]
    return {"n": int(len(r)), "win": round(float((r > 0).mean()), 4), "avg": round(float(r.mean()), 5),
            "gain": round(float(w.mean()) if len(w) else 0.0, 4), "loss": round(float(g.mean()) if len(g) else 0.0, 4),
            "pf": round(float(w.sum() / g.sum()), 3) if g.sum() > 0 else None, "days": round(float(d.mean()), 1)}


class Past:
    """고른 표본(기본은 점수 상위 10%)과 그 뒤의 시세."""

    def __init__(self, t, a, base, bars, cap):
        self.t, self.a, self.base, self.bars, self.cap = t, a, base, bars, cap

    @classmethod
    def of(cls, ds: Dataset, pick: np.ndarray, name: str) -> "Past":
        """pick: 표본마다 고를지 말지."""
        n = max(SPACE[name]["hold"]) + 3
        ok = pick & (ds.t + n + 1 < len(ds.dates)) & np.isfinite(ds.atrp)
        t, s, a = ds.t[ok], ds.si[ok], ds.atrp[ok]
        tradable = ds.V[t + 1, s] > 0
        t, s, a = t[tradable], s[tradable], a[tradable]
        return cls(t, a, ds.C[t, s], windows(ds, t, s, n), MAX_LOSS[name])

    def __getitem__(self, sel) -> "Past":
        return Past(self.t[sel], self.a[sel], self.base[sel], tuple(x[sel] for x in self.bars), self.cap)

    def __len__(self):
        return len(self.t)

    def run(self, stop: float, target: float, hold: int, dip: float = 0.0):
        """다음 날 시가에, dip이 있으면 그만큼 눌릴 때까지 사흘 기다려 산다. 마지막 값은 체결됐는지."""
        o, h, l, c = self.bars
        A = self.a * self.base
        if dip == 0:
            fill, start, entry = np.ones(len(self), bool), np.zeros(len(self), int), o[:, 0]
        else:
            lim = self.base - dip * A
            low = l[:, :3] <= lim[:, None]
            fill, start = low.any(1), low.argmax(1)
            entry = np.minimum(o[np.arange(len(self)), start], lim)
        gap = np.minimum(stop * A, self.cap * self.base)
        x = [v[fill] for v in (o, h, l, c, entry, start, entry - gap, entry + target * A)]
        return *simulate(*x, hold), fill


def optimise(ds: Dataset, pct: np.ndarray, name: str, split: int) -> dict:
    """split 이전에 끝난 매매만 되돌려 보며 변동 크기별로 손절폭, 목표가, 보유 기간, 매수가를 고른다."""
    sp, past = SPACE[name], Past.of(ds, pct >= TOP, name)
    past = past[past.t + past.bars[0].shape[1] < split]
    cuts = np.quantile(past.a, (1 / 3, 2 / 3))
    out = {"maxLoss": MAX_LOSS[name], "cuts": [round(float(x), 5) for x in cuts], "split": str(ds.dates[split].date()), "buckets": {}}
    for k, vname in enumerate(VOL_NAMES):
        x, best = past[bucket(past.a, cuts) == k], None
        for ks, kt, hd in itertools.product(sp["stop"], sp["target"], sp["hold"]):
            if kt < ks:            # 손익비 1 미만은 제외
                continue
            r, d, *_ = x.run(ks, kt, hd)
            q = r.mean() / r.std() * np.sqrt(250 / d.mean())
            if best is None or q > best[0]:
                best = (q, ks, kt, hd)
        _, ks, kt, hd = best
        dip = max((x.run(ks, kt, hd, v)[0].sum() / len(x), v) for v in DIPS)[1]      # 체결되지 않은 매매는 수익 0으로 센다
        out["buckets"][vname] = {"stop": ks, "target": kt, "hold": hd, "dip": dip}
    return out


def measure(ds: Dataset, pct: np.ndarray, name: str, spec: dict, split: int) -> dict:
    """정해진 규칙을 split 이전(train)과 이후(test) 매매에 적용한 성적. 규칙은 이전 자료로만 골랐으므로 이후가 진짜 성적이다."""
    past = Past.of(ds, pct >= TOP, name)
    b = bucket(past.a, spec["cuts"])
    when = {"train": past.t + past.bars[0].shape[1] < split, "test": past.t >= split}
    out = {**spec, "buckets": {}}
    for k, vname in enumerate(VOL_NAMES):
        rule = spec["buckets"][vname]
        res = {part: past[sel & (b == k)].run(rule["stop"], rule["target"], rule["hold"], rule["dip"]) for part, sel in when.items()}
        r, d, stopped, hit, fill = res["test"]
        rate = lambda x: round(float(x.mean()), 4) if len(x) else None
        out["buckets"][vname] = {**rule, "test": {**metrics(r, d), "stopRate": rate(stopped), "targetRate": rate(hit), "fill": rate(fill)},
                                 "train": metrics(*res["train"][:2])}
    return out


def best_of_day(ds: Dataset, pct: np.ndarray, name: str, spec: dict, split: int, fit: np.ndarray, n: int = 10) -> dict:
    """split 이후 표본 날짜(5거래일)마다 fit(그날 '적극 매수'로 판정된 표본) 가운데 점수가 가장 높은 n종목을 규칙대로 샀다면.
    추천과 같은 방식이며, 거르는 성격도 split 이전 성적으로만 정한다."""
    kind = bucket(ds.atrp, spec["cuts"])
    use = [k for k, v in enumerate(VOL_NAMES) if (spec["buckets"][v]["train"].get("avg") or 0) > 0]
    ok = np.isin(kind, use) & np.isfinite(pct) & (ds.t >= split) & fit
    order = np.lexsort((-np.where(ok, pct, -9), ds.di))
    place = np.empty(len(order), int)
    place[order] = np.arange(len(order)) - np.searchsorted(ds.di[order], ds.di[order])
    past = Past.of(ds, ok & (place < n), name)
    b, r, d, t = bucket(past.a, spec["cuts"]), [], [], []
    for k in use:
        x, rule = past[b == k], spec["buckets"][VOL_NAMES[k]]
        got = x.run(rule["stop"], rule["target"], rule["hold"], rule["dip"])
        r, d, t = [*r, *got[0]], [*d, *got[1]], [*t, *x.t[got[-1]]]
    r, year = np.array(r), ds.dates.year.to_numpy()[np.array(t, int)]
    return {**metrics(r, np.array(d)), "from": str(ds.dates[split].date()),
            "years": [{"y": int(y), "avg": round(float(r[year == y].mean()), 4), "n": int((year == y).sum())} for y in np.unique(year)]}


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
    """오늘 종가 기준 매수, 매도, 손절 가격. 이 규칙의 과거 성적은 spec에서 vol로 찾는다."""
    k = VOL_NAMES[int(bucket(np.array([atrp]), spec["cuts"])[0])]
    b, a = spec["buckets"][k], atrp * close
    buy = close - b["dip"] * a
    gap = min(b["stop"] * a, spec["maxLoss"] * close)
    edge = max(0.0, b["test"].get("avg") or 0.0)
    return {"vol": k, "buy": to_tick(buy, True), "buyMax": to_tick(min(close * (1 + edge), close + 0.5 * a)) if edge > 0 else to_tick(close),
            "sell": to_tick(buy + b["target"] * a), "stop": to_tick(buy - gap, True), "hold": b["hold"], "rr": round(b["target"] * a / gap, 2)}


def on_path(close: float, plan: dict) -> tuple:
    """levels()의 가격을 follow()에 넣을 로그 값으로."""
    at = lambda k: float(np.log(plan[k] / close))
    return min(0.0, at("buy")), at("sell"), at("stop"), plan["hold"]
