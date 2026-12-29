"""종목마다 다른 예상 범위와 도달 확률.

1) 앞으로의 변동성을 먼저 예측한다. 지난 3~250일 변동성과 시장 변동성을 섞는 선형 회귀(HAR 방식)다.
2) 점수와 변동성이 비슷했던 과거 사례를 찾아, 그 뒤 60거래일 동안 주가가 실제로 걸어간 길을 모은다.
3) 그 길들을 이 종목의 변동성에 맞춰 늘이거나 줄인다. 예상 범위, 도달 확률, 시나리오가 모두 같은 길에서 나온다.
"""
from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np
import pandas as pd

from .gauge import verdict
from .model import HORIZONS, Dataset
from .plan import follow

DAYS = 60
GRID = (5, 10, 20, 40, 60)                     # 변동성을 예측하는 기간
CASES = 1500                                   # 종목마다 모으는 과거 사례 수
FAN = (.025, .05, .1, .15, .2, .25, .3, .35, .4, .45, .5, .55, .6, .65, .7, .75, .8, .85, .9, .95, .975)      # src/lib.ts의 FAN과 같아야 한다
REACH = (5, 10, 20, 40, 60)                    # 도달 확률을 재는 기한
STEPS = np.linspace(0, 1, 26)                  # 도달 폭의 분위수
WEIGHT = np.array([1.0, 0.5, 1.0, 1.0], "float32")    # 변동성 크기, 변동성 추이, 단기 점수, 중기 점수
SCENES = ("up", "dipup", "flat", "updown", "down")
EXTRA = [3, 4, 5, 8, 10, 14, 15, 17]           # vol_inputs 가운데 매매 결과 모델이 함께 쓰는 열


def vol_inputs(ds: Dataset, panel: dict[str, pd.DataFrame], kospi: pd.Series) -> np.ndarray:
    """변동성 예측에 쓰는 값 (로그). 마지막 열은 상수."""
    o, h, l = (panel[k] for k in ("open", "high", "low"))
    c = panel["close"].ffill()
    at = lambda x: x.to_numpy("float32")[ds.rows][ds.di, ds.si]
    rms = lambda x, n: np.log(np.sqrt(at((x ** 2).rolling(n, min_periods=max(3, n // 2)).mean())) + 1e-4)
    r = np.log(c / c.shift(1)).clip(-.36, .36)
    span = np.log(h / l).clip(0, .6) / np.sqrt(4 * np.log(2))
    gap = np.log(o / c.shift(1)).clip(-.36, .36)
    k = np.log(kospi / kospi.shift(1)).reindex(ds.dates).fillna(0)
    mk = lambda n: np.log(np.sqrt((k ** 2).rolling(n, min_periods=3).mean()).to_numpy()[ds.t] + 1e-4)
    cols = [rms(r, n) for n in (3, 5, 10, 20, 60, 120, 250)] + [rms(span, n) for n in (5, 20, 60)]
    cols += [np.log(np.sqrt(at((r ** 2).ewm(alpha=.06, min_periods=20).mean())) + 1e-4), rms(gap, 20), rms(r.clip(upper=0), 20)]
    cols += [mk(n) for n in (5, 20, 60, 250)]
    cols.append(np.log(np.sqrt((r ** 2).rolling(20).mean()).median(axis=1).to_numpy()[ds.t] + 1e-4))
    cols.append(np.log(r.where(panel["volume"] > 0).std(axis=1).rolling(5).mean().to_numpy()[ds.t] + 1e-4))
    cols.append(np.log(np.minimum(panel["close"].notna().cumsum().to_numpy()[ds.rows][ds.di, ds.si], 500)))
    Z = np.column_stack(cols).astype("float64")
    mid = np.nanmedian(np.where(np.isfinite(Z), Z, np.nan), 0)
    return np.column_stack([np.where(np.isfinite(Z), Z, mid), np.ones(len(Z))])


class Forecast:
    """Z: vol_inputs()의 결과. pct: 학습에 쓰지 않은 기간의 점수 순위 {"swing", "mid"} (없는 행은 NaN)"""

    def __init__(self, ds: Dataset, Z: np.ndarray, pct: dict[str, np.ndarray]):
        self.ds, self.Z = ds, Z
        logc = np.log(ds.C)
        r = np.clip(np.diff(logc, axis=0, prepend=np.nan), -.36, .36)
        cum = np.cumsum(np.nan_to_num(r.astype("float64")) ** 2, axis=0)
        last = len(ds.dates) - 1
        self.real = {}
        for h in GRID:                         # 실제로 나온 하루 평균 변동성
            v = np.full(len(ds.t), np.nan)
            ok = ds.t + h <= last
            v[ok] = np.log(np.sqrt((cum[ds.t[ok] + h, ds.si[ok]] - cum[ds.t[ok], ds.si[ok]]) / h) + 1e-4)
            self.real[h] = v
        self.score = np.column_stack([pct["swing"], pct["mid"]]).astype("float32")
        lib = (ds.t + DAYS <= last) & np.isfinite(self.score).all(1)
        idx, col = ds.t[lib][:, None] + 1 + np.arange(DAYS)[None], ds.si[lib][:, None]
        base = logc[ds.t[lib], ds.si[lib]][:, None]
        raw = {}
        for k, a in (("c", ds.C), ("h", ds.H), ("l", ds.L)):
            x = a[idx, col]
            raw[k] = (np.log(np.where(np.isfinite(x) & (x > 0), x, ds.C[idx, col])) - base).astype("float32")
        good = np.isfinite(raw["c"]).all(1) & (np.abs(raw["c"][:, -1]) < 5)
        self.lib, self.raw = np.flatnonzero(lib)[good], {k: v[good] for k, v in raw.items()}

    def fit(self, before: int) -> "Forecast":
        """before일까지 결과가 모두 나온 사례만 쓴다."""
        ds = self.ds
        tr = ds.t + DAYS <= before
        self.w = {}
        for h in GRID:
            ok = tr & np.isfinite(self.real[h])
            A = self.Z[ok]
            self.w[h] = np.linalg.solve(A.T @ A + 10 * np.eye(A.shape[1]), A.T @ self.real[h][ok])
        self.use = np.flatnonzero(ds.t[self.lib] + DAYS <= before)
        rows = self.lib[self.use]
        self.scale = self.spread(rows).astype("float32")
        f = self.traits(rows, self.scale, self.score[rows])
        self.mu, self.sd = f.mean(0), f.std(0)
        self.G = ((f - self.mu) / self.sd * WEIGHT).astype("float32")
        self.g2 = (self.G ** 2).sum(1)
        return self

    def spread(self, rows: np.ndarray) -> np.ndarray:
        """행마다 1~60일 뒤까지 쌓이는 표준편차. 기간별 예측을 이어 붙이되 줄어들지 않게 한다."""
        v = np.column_stack([np.exp(self.Z[rows] @ self.w[h]) ** 2 * h for h in GRID])
        v = np.maximum.accumulate(v, axis=1)
        d, g = np.arange(1, DAYS + 1), np.r_[0, GRID]
        v = np.column_stack([np.zeros(len(v)), v])
        j = np.clip(np.searchsorted(g, d) - 1, 0, len(GRID) - 1)
        t = (d - g[j]) / (g[j + 1] - g[j])
        return np.sqrt(v[:, j] * (1 - t) + v[:, j + 1] * t)

    @staticmethod
    def traits(rows, scale, score) -> np.ndarray:
        level = np.log(scale[:, DAYS - 1] / np.sqrt(DAYS))
        return np.column_stack([level, np.log(scale[:, 9] / np.sqrt(10)) - level, score])

    def cases(self, rows: np.ndarray, score: np.ndarray, k: int = CASES):
        """행마다 (이 종목의 변동성에 맞춘 과거 사례의 종가, 고가, 저가 로그 경로, 사례 번호)를 하나씩 내놓는다."""
        sc = self.spread(rows).astype("float32")
        f = ((self.traits(rows, sc, score) - self.mu) / self.sd * WEIGHT).astype("float32")
        k = min(k, len(self.use) - 1)
        for i in range(0, len(rows), 256):
            d = self.g2 - 2 * (f[i:i + 256] @ self.G.T)
            for j, row in enumerate(d):
                ix = np.argpartition(row, k)[:k]
                ratio = sc[i + j] / self.scale[ix]
                at = self.use[ix]
                yield tuple(self.raw[a][at] * ratio for a in "chl") + (self.lib[at],)


def scene_of(c: np.ndarray, size: float) -> np.ndarray:
    """길의 모양을 다섯 가지로 나눈다. size는 60일 동안의 표준편차."""
    end, top, low = c[:, -1] / size, c.max(1) / size, c.min(1) / size
    out = np.full(len(c), 2)                                   # 옆으로
    out[end >= .4] = 0                                         # 꾸준히 오름
    out[(end >= .4) & (low <= -.35)] = 1                       # 빠졌다가 오름
    out[end <= -.4] = 4                                        # 꾸준히 내림
    out[(end <= -.4) & (top >= .35)] = 3                       # 올랐다가 내림
    return out


mille = lambda x: [int(v) for v in np.round((np.exp(x) - 1) * 1000)]      # 로그 수익률 -> 천분율 정수


def describe(ds: Dataset, c, h, l, cases, plans: dict[str, tuple]) -> dict:
    """한 종목의 과거 사례 길을 화면에 쓸 숫자로 줄인다. 가격은 모두 오늘 종가 대비 천분율.

    plans: 기간 -> plan.follow()에 넣는 (매수, 목표, 손절, 보유일)"""
    top, low = np.maximum.accumulate(h, 1), np.minimum.accumulate(l, 1)
    out = {"n": len(c), "stocks": int(len(np.unique(ds.si[cases]))), "fan": [mille(q) for q in np.quantile(c, FAN, axis=0)],
           "reach": {str(n): {"up": mille(np.quantile(top[:, n - 1], STEPS)), "down": mille(np.quantile(low[:, n - 1], STEPS))} for n in REACH}}
    out["up"] = {str(n): round(float((c[:, n - 1] > 0).mean()), 3) for n in REACH}
    out["plan"] = {}
    for k, plan in plans.items():
        r, win, lose = follow(c, h, l, plan)
        got = np.isfinite(r)
        r, win, lose = r[got], win[got], lose[got]
        held = (win >= 999) & (lose >= 999)                    # 어느 쪽에도 닿지 않아 기한에 판 경우
        days = np.arange(min(DAYS, plan[3] + (2 if plan[0] < 0 else 0)))[:, None]
        line = lambda x: [int(round(v)) for v in (x <= days).mean(1) * 1000]
        out["plan"][k] = {"win": line(win), "lose": line(lose), "fill": round(float(got.mean()), 3),
                          "ev": round(float(r.mean()), 4), "good": round(float((r > 0).mean()), 3),
                          "rest": round(float(r[held].mean()), 4) if held.any() else None}
    size = float(np.sqrt((c[:, -1] ** 2).mean()))
    kind = scene_of(c, size)
    out["scenes"] = []
    for i, name in enumerate(SCENES):
        m = np.flatnonzero(kind == i)
        if len(m) < 20:
            continue
        mid = np.median(c[m], axis=0)
        b = m[((c[m] - mid) ** 2).mean(1).argmin()]            # 이 모양의 한가운데에 가장 가까웠던 실제 사례
        t, s = int(ds.t[cases[b]]), int(ds.si[cases[b]])
        idx = t + 1 + np.arange(DAYS)
        opened = np.where(np.isfinite(ds.O[idx, s]) & (ds.O[idx, s] > 0), ds.O[idx, s], ds.C[idx, s])
        ratio = stretch(c[b], np.log(ds.C[idx, s] / ds.C[t, s]))
        o = np.clip(np.log(opened / ds.C[t, s]) * ratio, l[b], h[b])
        mids = lambda x: round(float(np.exp(np.median(x[m, -1])) - 1), 4)
        out["scenes"].append({"k": name, "p": round(len(m) / len(c), 3), "end": mids(c), "top": mids(top), "low": mids(low),
                              "code": str(ds.codes[s]), "date": str(ds.dates[t].date()), "o": mille(o), "h": mille(h[b]), "l": mille(l[b]), "c": mille(c[b])})
    return out


def stretch(scaled: np.ndarray, real: np.ndarray) -> float:
    """사례의 실제 로그 경로에 곱해진 배율."""
    i = np.abs(real).argmax()
    return float(scaled[i] / real[i]) if abs(real[i]) > 1e-6 else 1.0


def rewind(f: "Forecast", back: int = DAYS) -> tuple[dict[int, list], dict]:
    """back일 전에 그때까지의 자료만으로 냈을 예상 범위. 그 뒤 실제 주가와 나란히 보여 준다.

    돌려주는 값: 종목 번호 -> [10, 25, 50, 75, 90% 경로], 그리고 전체 종목 가운데 범위 안에 든 비율."""
    ds, t = f.ds, len(f.ds.dates) - 1 - back
    rows = np.flatnonzero((ds.t == t) & np.isfinite(f.score).all(1))
    if not len(rows):
        return {}, {}
    f.fit(t)
    out, inside = {}, []
    for r, (c, *_), y in zip(rows, f.cases(rows, f.score[rows]), np.log(ds.C[-1, ds.si[rows]] / ds.C[t, ds.si[rows]])):
        q = np.quantile(c, (.1, .25, .5, .75, .9), axis=0)
        out[int(ds.si[r])] = [mille(x) for x in q]
        inside.append((q[0, back - 1] <= y <= q[4, back - 1], q[1, back - 1] <= y <= q[3, back - 1], y > q[4, back - 1]))
    x = np.array(inside).mean(0)
    return out, {"at": str(ds.dates[t].date()), "n": len(rows), "in80": round(float(x[0]), 3), "in50": round(float(x[1]), 3), "above": round(float(x[2]), 3)}


_G: dict = {}


def _check(job):
    """years 구간을 그 이전 자료로만 예측해 실제와 맞춰 본다."""
    f, plan_of, n = _G["f"], _G["plan_of"], _G["n"]
    ds, (a, b) = f.ds, job
    year = ds.dates.year.to_numpy()[ds.t[f.lib]]
    at = np.flatnonzero((year >= a) & (year <= b))
    if len(at) < 200:
        return None
    f.fit(ds.t[f.lib[at]].min() - 1)
    at = np.sort(np.random.default_rng(7).choice(at, min(n, len(at)), replace=False))
    rows, inside, touch, level = f.lib[at], [], [], []
    col = [g - 1 for g in GRID]
    for i, r, (c, h, l, _) in zip(at, rows, f.cases(rows, f.score[rows])):
        q = np.quantile(c[:, col], (.1, .25, .75, .9), axis=0)
        y = f.raw["c"][i, col]
        inside.append(np.r_[(q[0] <= y) & (y <= q[3]), (q[1] <= y) & (y <= q[2])])
        for k, (name, plan) in enumerate(zip(HORIZONS, plan_of(r))):
            e1, w1, s1 = follow(*(f.raw[x][i][None] for x in "chl"), plan)
            e, w, s = follow(c, h, l, plan)
            got = np.isfinite(e)
            real, over = _G["ret"][name][0][r], _G["ret"][name][1][r]
            if np.isfinite(real) and got.any():
                level.append((k, verdict(f.score[r, k] * 100, e[got].mean(), name), ds.t[r], real, over, e1[0]))
            if np.isfinite(e1[0]):                             # 실제로 매수가까지 내려와 산 경우만
                touch.append((k, (w[got] < 999).mean(), w1[0] < 999, (s[got] < 999).mean(), s1[0] < 999, e[got].mean(), e1[0]))
    return np.array(inside, float), np.array(touch, float), np.array(level, float)


def _grade(year: int):
    """year년 표본의 종합 판정. 그 전해까지 결과가 나온 사례만 쓴다."""
    f, plan_of, want = _G["f"], _G["plan_of"], _G["want"]
    when = f.ds.dates.year.to_numpy()
    rows = np.flatnonzero(want.any(1) & (when[f.ds.t] == year))
    f.fit(int(np.flatnonzero(when == year)[0]) - 1)
    out = np.full((len(rows), len(HORIZONS)), -9, "int8")
    for j, (r, (c, h, l, _)) in enumerate(zip(rows, f.cases(rows, f.score[rows]))):
        for k, (name, plan) in enumerate(zip(HORIZONS, plan_of(r))):
            if want[r, k]:
                e = follow(c, h, l, plan)[0]
                if np.isfinite(e).any():
                    out[j, k] = verdict(f.score[r, k] * 100, np.nanmean(e), name)
    return rows, out


def grade(f: Forecast, plan_of, want: np.ndarray) -> np.ndarray:
    """want(표본 x 기간)가 참인 과거 표본에 그날 알 수 있던 자료만으로 종합 판정을 매긴다. 나머지는 -9."""
    want = want & np.isfinite(f.score).all(1)[:, None]
    out = np.full(want.shape, -9, "int8")
    years = np.unique(f.ds.dates.year.to_numpy()[f.ds.t[want.any(1)]])
    _G.update(f=f, plan_of=plan_of, want=want)
    with ProcessPoolExecutor(min(max(len(years), 1), os.cpu_count() or 1), mp_context=get_context("fork")) as ex:
        for rows, lev in ex.map(_grade, [int(y) for y in years]):
            out[rows] = lev
    _G.clear()
    return out


def ranked(level: np.ndarray, h: int) -> list[dict]:
    """종합 판정별로 그 뒤 h일 동안의 등락(avg), 같은 날 다른 종목과의 차이(ex, t), 매매 규칙대로 했을 때의 결과(rule, win)."""
    out = []
    for s in (-2, -1, 0, 1, 2):
        _, _, t, real, over, rule = level[level[:, 1] == s].T
        if len(t) < 50:
            out.append({"s": s, "n": len(t)})
            continue
        b = pd.DataFrame({"x": over, "n": 1}).groupby(t // h).sum()              # 기간이 겹치는 사례는 한 덩어리로
        rule = rule[np.isfinite(rule)]
        out.append({"s": s, "n": len(t), "avg": round(float(real.mean()), 4), "up": round(float((real > 0).mean()), 3), "ex": round(float(over.mean()), 4),
                    "t": round(float(over.sum() / np.sqrt(((b["x"] - over.mean() * b["n"]) ** 2).sum())), 1), "rule": round(float(rule.mean()), 4), "win": round(float((rule > 0).mean()), 3)})
    return out


def validate(f: Forecast, plan_of, folds, n: int = 6000) -> dict:
    """본 적 없는 기간에서 범위가 실제 주가를 담은 비율, 도달 확률이 실제와 맞은 정도, 종합 판정별 성적."""
    ret = {}
    for k, h in HORIZONS.items():
        r = f.ds.fwd(h)
        ret[k] = r, r - pd.Series(r).groupby(f.ds.di).transform("mean").to_numpy()
    _G.update(f=f, plan_of=plan_of, n=n, ret=ret)
    with ProcessPoolExecutor(min(len(folds), os.cpu_count() or 1), mp_context=get_context("fork")) as ex:
        done = [(fold, x) for fold, x in zip(folds, ex.map(_check, folds)) if x]
    _G.clear()
    if not done:
        return {}
    inside, touch, level = (np.vstack([x[i] for _, x in done]) for i in range(3))
    p, y = np.r_[touch[:, 1], touch[:, 3]], np.r_[touch[:, 2], touch[:, 4]]
    k = np.clip((p * 10).astype(int), 0, 9)
    ev = []
    for h in (0, 1):
        e, r = touch[touch[:, 0] == h][:, 5:].T
        g = np.digitize(e, np.quantile(e, (.2, .4, .6, .8)))
        ev.append([{"p": round(float(e[g == i].mean()), 4), "y": round(float(r[g == i].mean()), 4)} for i in range(5)])
    m, share = len(GRID), inside.mean(0)
    return {"from": done[0][0][0], "to": done[-1][0][1], "n": len(inside), "days": list(GRID),
            "in80": [round(float(x), 3) for x in share[:m]], "in50": [round(float(x), 3) for x in share[m:]],
            "folds": [{"from": a, "to": b, "in80": round(float(x[0][:, m - 1].mean()), 3)} for (a, b), x in done],
            "bins": [{"p": round(float(p[k == i].mean()), 3), "y": round(float(y[k == i].mean()), 3), "n": int((k == i).sum())} for i in range(10) if (k == i).sum() >= 100],
            "ev": {"swing": ev[0], "mid": ev[1]}, "levels": {k: ranked(level[level[:, 0] == i], h) for i, (k, h) in enumerate(HORIZONS.items())}}
