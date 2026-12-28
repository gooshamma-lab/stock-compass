"""종목 간 상대 수익률을 예측하는 그래디언트 부스팅 모델과 워크포워드 검증."""
from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np
import pandas as pd

from . import features as F

STEP = 5                      # 표본 간격(거래일)
UNIVERSE = 600                # 시점별 거래대금 상위
HORIZONS = {"swing": 10, "mid": 60}
GRID = (5, 10, 20, 40, 60)    # 예상 범위를 추정하는 시점
QS = (0.1, 0.25, 0.5, 0.75, 0.9)
COST = 0.005                  # 왕복 거래비용(거래세 0.20%, 수수료, 호가 미끄러짐 포함 추정)
PARAMS = dict(objective="regression", learning_rate=0.04, num_leaves=31, min_data_in_leaf=400, feature_fraction=0.5,
              bagging_fraction=0.6, bagging_freq=1, lambda_l2=10.0, max_bin=127, verbose=-1, seed=7)
ROUNDS = 250


class Dataset:
    """표본 행 = (날짜, 종목). 학습과 검증, 오늘 예측이 모두 같은 행렬을 쓴다."""

    def __init__(self, panel: dict[str, pd.DataFrame], index_close: pd.Series):
        c = panel["close"]
        self.dates, self.codes = c.index, np.array(c.columns)
        n = len(c)
        self.rows = np.unique(np.r_[np.arange(n - 1, 250, -STEP), n - 1])
        self.C = c.ffill().to_numpy("float32")
        self.O = panel["open"].to_numpy("float32")
        self.H = panel["high"].to_numpy("float32")
        self.L = panel["low"].to_numpy("float32")
        self.V = panel["volume"].to_numpy("float32")
        raw = F.compute(panel, self.rows)
        hist = c.notna().cumsum().to_numpy()[self.rows] >= 250
        traded = self.V[self.rows] > 0
        self.mask = F.universe_mask(raw["liq"], np.nan_to_num(c.to_numpy()[self.rows]), hist & traded, UNIVERSE)
        self.names = [k for k in raw] + F.MARKET
        mk = F.market_features(index_close, c).to_numpy()[self.rows]
        self.di, self.si = np.nonzero(self.mask)
        cols = [F.rank_rows(raw[k], self.mask)[self.di, self.si] for k in raw]
        cols += [mk[self.di, j] for j in range(mk.shape[1])]
        self.X = np.column_stack(cols).astype("float32")
        self.raw = raw
        self.t = self.rows[self.di]
        v = raw["vol20"][self.di, self.si]
        v60 = v / np.where(raw["volr"][self.di, self.si] > 0, raw["volr"][self.di, self.si], 1)
        self.sigma = np.clip(np.sqrt(0.5 * v**2 + 0.5 * v60**2), 0.005, 0.12)
        self.atrp = raw["atrp"][self.di, self.si]

    def fwd(self, h: int, entry: str = "open") -> np.ndarray:
        """t일 종가 신호 -> 다음 날 시가 매수 -> t+h일 종가 매도 수익률. 미래가 없으면 NaN."""
        out = np.full(len(self.t), np.nan, "float32")
        ok = self.t + h < len(self.dates)
        t, s = self.t[ok], self.si[ok]
        base = self.O[t + 1, s] if entry == "open" else self.C[t, s]
        base = np.where((base > 0) & (self.V[t + 1, s] > 0), base, np.nan) if entry == "open" else base
        out[ok] = self.C[t + h, s] / base - 1
        return np.clip(out, -0.95, 5)

    def label(self, h: int) -> np.ndarray:
        """같은 날 다른 종목 대비 초과수익을 변동성으로 나눈 값."""
        r = np.log1p(self.fwd(h))
        med = pd.Series(r).groupby(self.di).transform("median").to_numpy()
        return np.clip((r - med) / (self.sigma * np.sqrt(h)), -3, 3).astype("float32")


def fit(X, y, threads: int):
    import lightgbm as lgb
    return lgb.train({**PARAMS, "num_threads": threads}, lgb.Dataset(X, y, free_raw_data=True), ROUNDS)


_G: dict = {}


def _fold(args):
    name, year = args
    ds, y, h = _G["ds"], _G["y"][name], HORIZONS[name]
    years = _G["years"]
    test = years == year
    first = ds.t[test].min()
    # 라벨이 검증 구간과 겹치지 않도록 h일만큼 비워 둔다.
    train = (ds.t + h + 1 < first) & np.isfinite(y)
    m = fit(ds.X[train], y[train], 1)
    return name, year, m.predict(ds.X[test], num_threads=1).astype("float32")


def walk_forward(ds: Dataset, first_year: int) -> dict[str, np.ndarray]:
    """해마다 그 이전 데이터로만 학습해 그 해를 예측한다. 결과는 한 번도 보지 않은 구간의 점수."""
    years = ds.dates.year.to_numpy()[ds.t]
    _G.update(ds=ds, years=years, y={k: ds.label(h) for k, h in HORIZONS.items()})
    out = {k: np.full(len(ds.t), np.nan, "float32") for k in HORIZONS}
    jobs = [(k, int(y)) for y in sorted(set(years[years >= first_year]), reverse=True) for k in HORIZONS]
    with ProcessPoolExecutor(min(4, os.cpu_count() or 1), mp_context=get_context("fork")) as ex:
        for name, year, pred in ex.map(_fold, jobs):
            out[name][years == year] = pred
    return out


def pct_by_date(ds: Dataset, score: np.ndarray) -> np.ndarray:
    return pd.Series(score).groupby(ds.di).rank(pct=True).to_numpy("float32")


def range_tables(ds: Dataset, pct: dict[str, np.ndarray], sel: np.ndarray) -> dict:
    """점수 10분위별로 이후 수익률이 실제로 어떻게 퍼졌는지 (변동성 단위)."""
    out = {}
    for h in GRID:
        p = pct["swing" if h <= 10 else "mid"]
        r = ds.fwd(h, "close")
        z = np.log1p(r) / (ds.sigma * np.sqrt(h))
        ok = sel & np.isfinite(z) & np.isfinite(p)
        pooled = np.quantile(z[ok], QS)
        up_all = float((r[ok] > COST).mean())
        dec = np.clip((p * 10).astype("float32"), 0, 9.999)
        rows = []
        for d in range(10):
            k = ok & (dec >= d) & (dec < d + 1)
            w = k.sum() / (k.sum() + 2000)    # 표본이 적으면 전체 분포 쪽으로 당긴다
            q = w * np.quantile(z[k], QS) + (1 - w) * pooled if k.sum() > 50 else pooled
            rows.append({"q": [round(float(x), 4) for x in q],
                         "up": round(float(w * (r[k] > COST).mean() + (1 - w) * up_all), 4) if k.sum() > 50 else round(up_all, 4),
                         "mean": round(float(np.mean(r[k])) if k.sum() > 50 else float(np.mean(r[ok])), 5), "n": int(k.sum())})
        out[h] = rows
    return out


def coverage(ds: Dataset, pct, tables, sel) -> dict:
    """예상 범위(10~90%)가 실제로 80% 안팎을 담았는지. tables는 sel 이전 구간에서 만든 것."""
    out = {}
    for name, h in HORIZONS.items():
        z = np.log1p(ds.fwd(h, "close")) / (ds.sigma * np.sqrt(h))
        ok = sel & np.isfinite(z) & np.isfinite(pct[name])
        d = np.clip((pct[name][ok] * 10).astype(int), 0, 9)
        q = np.array([r["q"] for r in tables[h]])[d]
        out[name] = round(float(((z[ok] >= q[:, 0]) & (z[ok] <= q[:, 4])).mean()), 4)
    return out


def evaluate(ds: Dataset, pct: np.ndarray, score: np.ndarray, h: int, index_close: pd.Series, top: int = 20) -> dict:
    """순위 상관(IC), 분위별 수익률, 상위 20종목 모의 운용. calm은 변동이 작은 순서로만 고른 단순한 비교 대상."""
    r = ds.fwd(h)
    df = pd.DataFrame({"d": ds.di, "p": pct, "s": score, "r": r, "calm": -ds.X[:, ds.names.index("atrp")]}).dropna()
    g = df.groupby("d")
    ic = g.apply(lambda x: x["p"].corr(x["r"].rank()), include_groups=False)
    calm_ic = g.apply(lambda x: x["calm"].corr(x["r"].rank()), include_groups=False).mean()
    calm_top = df.sort_values(["d", "calm"], ascending=[True, False]).groupby("d").head(top).groupby("d")["r"].mean().mean() - COST
    hac = max(1, h // STEP)
    ic_t = float(ic.mean() / ic.std() * np.sqrt(len(ic) / hac))    # 겹치는 표본만큼 유효 개수를 줄인다
    df["dec"] = np.clip((df["p"] * 10).astype(int), 0, 9)
    dec = df.groupby("dec")["r"].mean()
    # 매 표본일마다 상위 top 종목을 사고 h일 뒤 파는 계좌를 h/STEP개로 나눠 운용
    ranked = df.sort_values(["d", "s"], ascending=[True, False]).groupby("d").head(top)
    port = ranked.groupby("d")["r"].mean() - COST
    uni = g["r"].mean()
    idx = index_close.reindex(ds.dates).ffill().to_numpy()
    mkt = pd.Series({d: idx[ds.rows[d] + h] / idx[ds.rows[d]] - 1 for d in port.index})
    k = hac
    curves = {}
    for name, s in (("port", port), ("uni", uni), ("kospi", mkt)):
        tr = [(1 + s.iloc[i::k]).cumprod() for i in range(k)]
        m = pd.concat(tr, axis=1).sort_index().ffill().fillna(1.0).mean(axis=1)
        curves[name] = m
    yrs = (ds.dates[ds.rows[port.index[-1]]] - ds.dates[ds.rows[port.index[0]]]).days / 365.25

    def stat(m):
        return {"cagr": round(float(m.iloc[-1] ** (1 / yrs) - 1), 4), "mdd": round(float((m / m.cummax() - 1).min()), 4)}

    pick = np.unique(np.linspace(0, len(port) - 1, min(160, len(port))).astype(int))
    year = ds.dates.year.to_numpy()[ds.rows[port.index]]
    by_year = [{"y": int(y), "port": round(float(port[year == y].mean()), 4), "uni": round(float(uni.loc[port.index][year == y].mean()), 4)}
               for y in np.unique(year)]
    return {"h": h, "from": str(ds.dates[ds.rows[port.index[0]]].date()), "to": str(ds.dates[ds.rows[port.index[-1]]].date()),
            "n": int(len(df)), "ic": round(float(ic.mean()), 4), "icT": round(ic_t, 2), "icPos": round(float((ic > 0).mean()), 4),
            "decile": [round(float(x), 5) for x in dec.reindex(range(10)).fillna(0)],
            "calm": {"ic": round(float(calm_ic), 4), "avg": round(float(calm_top), 5)}, "hit": round(float((port > uni.loc[port.index]).mean()), 4), "win": round(float((ranked["r"] > COST).mean()), 4),
            "avg": round(float(port.mean()), 5), "avgUni": round(float(uni.loc[port.index].mean()), 5),
            "port": stat(curves["port"]), "uni": stat(curves["uni"]), "kospi": stat(curves["kospi"]), "byYear": by_year,
            "curve": {"d": [str(ds.dates[ds.rows[port.index[i]]].date()) for i in pick],
                      **{n: [round(float(m.iloc[i]), 4) for i in pick] for n, m in curves.items()}}}
