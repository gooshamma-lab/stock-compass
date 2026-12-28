"""시황: 공포 탐욕 지수와 시장 국면."""
from __future__ import annotations

import numpy as np
import pandas as pd

LEVELS = ((20, "극단적 공포"), (40, "공포"), (60, "중립"), (80, "탐욕"), (101, "극단적 탐욕"))


def level(v: float) -> str:
    return next(n for lim, n in LEVELS if v < lim)


def pct_rank(s: pd.Series, n: int = 500) -> pd.Series:
    """지난 2년 중 오늘 값이 몇 % 위치인지 (0~100)."""
    return s.rolling(n, min_periods=250).rank(pct=True) * 100


def fear_greed(kospi: pd.Series, kosdaq: pd.Series, panel: dict[str, pd.DataFrame]) -> dict:
    c, v, h, l, f = (panel[k] for k in ("close", "volume", "high", "low", "foreign"))
    ks, kq = kospi.reindex(c.index).ffill(), kosdaq.reindex(c.index).ffill()
    r = c.pct_change(fill_method=None)
    val = c * v
    up = val.where(r > 0).sum(axis=1)
    dn = val.where(r < 0).sum(axis=1)
    hi = (c >= c.rolling(250, min_periods=200).max()).sum(axis=1)
    lo = (c <= c.rolling(250, min_periods=200).min()).sum(axis=1)
    kr = ks.pct_change()
    vol = kr.rolling(20).std()
    # 외국인 지분율 변화를 거래대금 상위 종목 평균으로
    big = val.rolling(60, min_periods=40).mean().rank(axis=1, ascending=False) <= 200
    fr = f.where(f > 0).ffill(limit=5)
    parts = {
        "주가 추세": (ks / ks.rolling(125).mean() - 1, "KOSPI가 125일 평균보다 얼마나 위에 있는지"),
        "신고가 대 신저가": (((hi - lo) / c.notna().sum(axis=1)).rolling(10).mean(), "52주 신고가 종목이 신저가 종목보다 얼마나 많은지"),
        "상승 거래대금": (((up - dn) / (up + dn)).rolling(20).mean(), "오른 종목에 돈이 얼마나 몰렸는지"),
        "변동성": (-(vol / vol.rolling(120).mean()), "KOSPI 흔들림이 평소보다 작을수록 탐욕"),
        "위험 선호": (kq.pct_change(20) - ks.pct_change(20), "KOSDAQ이 KOSPI보다 강할수록 탐욕"),
        "외국인 수급": ((fr - fr.shift(20)).where(big).mean(axis=1), "대형주 외국인 지분율의 20일 변화"),
    }
    comp = pd.DataFrame({k: pct_rank(s) for k, (s, _) in parts.items()})
    idx = comp.mean(axis=1, skipna=True).where(comp.notna().sum(axis=1) >= 4).dropna()
    last = idx.index[-1]
    at = lambda n: round(float(idx.iloc[-1 - n])) if len(idx) > n else None
    # 같은 구간이었던 과거에 KOSPI가 이후 어떻게 됐는지
    fwd = (ks.shift(-20) / ks - 1).reindex(idx.index)
    lab = idx.map(level)
    after = [{"level": n, "avg": round(float(fwd[lab == n].mean()), 4), "up": round(float((fwd[lab == n].dropna() > 0).mean()), 3),
              "n": int(fwd[lab == n].notna().sum())} for _, n in LEVELS if (lab == n).sum() > 20]
    tail = idx.iloc[-250:].iloc[::-2].iloc[::-1]
    return {"value": at(0), "label": level(idx.iloc[-1]), "prev": at(1), "week": at(5), "month": at(20), "year": at(245),
            "parts": [{"name": k, "v": None if not np.isfinite(comp.at[last, k]) else round(float(comp.at[last, k])), "desc": d}
                      for k, (_, d) in parts.items()],
            "after": after, "series": {"d": [str(x.date()) for x in tail.index], "v": [round(float(x), 1) for x in tail]}}


def regime(kospi: pd.Series, close: pd.DataFrame) -> dict:
    ks = kospi.reindex(close.index).ffill()
    m60, m200 = ks.rolling(60).mean(), ks.rolling(200).mean()
    m120 = close.rolling(120).mean()
    br = (close > m120).astype("float32").where(m120.notna()).mean(axis=1)
    pts = (ks > m200).astype(int) + (m60 > m60.shift(20)).astype(int) + (br > 0.5).astype(int) + (ks > m60).astype(int)
    lab = pd.Series(np.select([pts >= 3, pts <= 1], ["상승장", "하락장"], "횡보장"), ks.index)[m200.notna()]
    fwd = ks.shift(-20) / ks - 1
    now = lab.iloc[-1]
    past = fwd[lab.index][lab == now].dropna()
    r = close.pct_change(fill_method=None).iloc[-1]
    return {"label": now, "points": int(pts.iloc[-1]),
            "checks": [{"t": "KOSPI가 200일 평균 위", "ok": bool(ks.iloc[-1] > m200.iloc[-1])},
                       {"t": "KOSPI가 60일 평균 위", "ok": bool(ks.iloc[-1] > m60.iloc[-1])},
                       {"t": "60일 평균이 오르는 중", "ok": bool(m60.iloc[-1] > m60.iloc[-21])},
                       {"t": "절반 넘는 종목이 120일 평균 위", "ok": bool(br.iloc[-1] > 0.5)}],
            "breadth": round(float(br.iloc[-1]), 3), "past20": round(float(past.mean()), 4), "pastUp": round(float((past > 0).mean()), 3),
            "pastN": int(len(past)), "up": int((r > 0).sum()), "down": int((r < 0).sum()), "flat": int((r == 0).sum())}
