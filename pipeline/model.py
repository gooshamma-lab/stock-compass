"""종목 간 상대 수익률을 예측하는 그래디언트 부스팅 모델과 워크포워드 검증."""
from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np
import pandas as pd

from . import features as F

STEP = 5                      # 표본 간격(거래일)
START = 255                   # 첫 표본. 52주 지표를 만들 수 있을 만큼 지난 날
UNIVERSE = 600                # 시점별 거래대금 상위
HORIZONS = {"swing": 10, "mid": 60}
FLOW_FROM = "2018-10-01"      # 투자자별 수급은 이때부터 모은다. 그 전 표본은 빈칸으로 학습한다
COST = 0.005                  # 왕복 거래비용(거래세 0.20%, 수수료, 호가 미끄러짐 포함 추정)
PARAMS = dict(objective="regression", learning_rate=0.04, num_leaves=31, min_data_in_leaf=400, feature_fraction=0.5,
              bagging_fraction=0.6, bagging_freq=1, lambda_l2=10.0, max_bin=127, verbose=-1, seed=7)
ROUNDS = 250
# 매매 결과 모델: 매매 규칙대로 사고팔았을 때의 순수익을 직접 학습한다. 결과가 들쭉날쭉해서 더 뭉툭하게 배운다.
TRADE = {**PARAMS, "min_data_in_leaf": 600, "lambda_l2": 20.0, "seed": 3}
TRADE_ROUNDS = 200
# 난수만 다른 모델을 여러 개 평균한다. 하나만 쓰면 자료가 같아도 난수에 따라 단기 판정의 39%가 한 단계 넘게 달라졌다.
TURNS = 8                     # 오늘 점수를 낼 때
CHECKS = 2                    # 지난 해를 검증할 때


class Dataset:
    """표본 행 = (날짜, 종목). 학습과 검증, 오늘 예측이 모두 같은 행렬을 쓴다."""

    def __init__(self, panel: dict[str, pd.DataFrame], index_close: pd.Series):
        c = panel["close"]
        self.dates, self.codes = c.index, np.array(c.columns)
        n = len(c)
        # 표본 날짜는 첫날부터 세어 고정한다. 오늘부터 거꾸로 세면 날마다 다른 자료로 배우게 되어 점수가 이유 없이 흔들린다.
        # 여기에 오늘과, 그때 냈을 예상을 지금과 견줄 60일 전을 더한다.
        grid = np.arange(START, n, STEP)
        self.rows = np.unique([*grid, *(x for x in (n - 1 - max(HORIZONS.values()), n - 1) if x >= START)])
        self.even = np.isin(self.rows, grid)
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

    def add(self, raw: dict[str, np.ndarray]) -> "Dataset":
        """지표(표본 날짜 x 종목)를 더한다. 다른 지표처럼 같은 날 종목끼리의 순위로 바꿔 쓴다."""
        self.raw |= raw
        self.names = self.names + list(raw)
        self.X = np.column_stack([self.X, *(F.rank_rows(a, self.mask)[self.di, self.si] for a in raw.values())]).astype("float32")
        return self

    def span(self, since: str, n: int = 60) -> np.ndarray:
        """since 이후의 표본이 지난 n일 지표를 만들 때 들여다보는 (날짜, 종목) 자리."""
        ok = self.dates[self.t] >= since
        t, s = self.t[ok], self.si[ok]
        d = np.zeros((len(self.dates) + 1, len(self.codes)), "int32")
        np.add.at(d, (np.maximum(t - n + 1, 0), s), 1)
        np.add.at(d, (t + 1, s), -1)
        return np.cumsum(d, axis=0)[:-1] > 0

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


def fit(X, y, trade: bool = False, turn: int = 0):
    import lightgbm as lgb
    p = TRADE if trade else PARAMS
    return lgb.train({**p, "seed": p["seed"] + 100 * turn, "num_threads": 1}, lgb.Dataset(X, y, free_raw_data=True), TRADE_ROUNDS if trade else ROUNDS)


_G: dict = {}


def _pool() -> ProcessPoolExecutor:
    return ProcessPoolExecutor(min(4, os.cpu_count() or 1), mp_context=get_context("fork"))


def _fold(args):
    name, year, turn = args
    t, years, (X, y, gap, trade) = _G["t"], _G["years"], _G["tasks"][name]
    test = years == year
    # 라벨이 검증 구간과 겹치지 않도록 gap일만큼 비워 둔다.
    train = (t + gap < t[test].min()) & np.isfinite(y)
    return name, year, fit(X[train], y[train], trade, turn).predict(X[test], num_threads=1).astype("float32")


def walk_forward(ds: Dataset, first_year: int, tasks: dict[str, tuple] | None = None) -> dict[str, np.ndarray]:
    """해마다 그 이전 데이터로만 학습해 그 해를 예측한다. 결과는 한 번도 보지 않은 구간의 점수.

    tasks: 이름 -> (지표, 라벨, 라벨이 내다보는 일수, 매매 결과 모델인지)"""
    tasks = tasks or {k: (ds.X, ds.label(h), h + 1, False) for k, h in HORIZONS.items()}
    years = ds.dates.year.to_numpy()[ds.t]
    _G.update(t=ds.t, years=years, tasks=tasks)
    out = {k: np.where(years >= first_year, 0, np.nan).astype("float32") for k in tasks}
    jobs = [(k, int(y), i) for y in sorted(set(years[years >= first_year]), reverse=True) for k in tasks for i in range(CHECKS)]
    with _pool() as ex:
        for name, year, pred in ex.map(_fold, jobs):
            out[name][years == year] += pred / CHECKS
    _G.clear()
    return out


def _last(args):
    name, turn = args
    now, (X, y, _, trade) = _G["now"], _G["tasks"][name]
    ok = np.isfinite(y)
    return name, fit(X[ok], y[ok], trade, turn).predict(X[now], pred_contrib=True, num_threads=1)


def forces(tasks: dict[str, tuple], now: np.ndarray) -> dict[str, np.ndarray]:
    """모든 자료로 학습한 모델들이 now 표본의 지표마다 매긴 기여(평균). 한 줄을 더하면 그 종목의 예측값이다. 마지막 칸은 모든 종목에 같은 기준값."""
    _G.update(now=now, tasks=tasks)
    out: dict[str, np.ndarray] = {}
    with _pool() as ex:
        for name, c in ex.map(_last, [(k, i) for k in tasks for i in range(TURNS)]):
            out[name] = out.get(name, 0) + c / TURNS
    _G.clear()
    return out


def pct_by_date(ds: Dataset, score: np.ndarray) -> np.ndarray:
    return pd.Series(score).groupby(ds.di).rank(pct=True).to_numpy("float32")


def trade_label(ds: Dataset, result: np.ndarray) -> np.ndarray:
    """매매 순수익을 하루 변동폭으로 나누고 그날 평균을 뺀 값."""
    y = result / (ds.atrp + 0.01)
    return np.clip(y - pd.Series(y).groupby(ds.di).transform("mean").to_numpy(), -8, 12).astype("float32")


def blend(rank: np.ndarray, trade: np.ndarray) -> np.ndarray:
    """상대 수익률 순위와 매매 결과 순위를 1:2로 섞는다. 2013~2020년과 2021년 이후 모두 하나만 쓸 때보다 나았다."""
    return rank + 2 * trade


def evaluate(ds: Dataset, pct: np.ndarray, score: np.ndarray, h: int, index_close: pd.Series, top: int = 20) -> dict:
    """순위 상관(IC), 분위별 수익률, 상위 20종목 모의 운용. calm은 변동이 작은 순서로만 고른 단순한 비교 대상."""
    r = ds.fwd(h)
    df = pd.DataFrame({"d": ds.di, "p": pct, "s": score, "r": r, "calm": -ds.X[:, ds.names.index("atrp")]})[ds.even[ds.di]].dropna()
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
