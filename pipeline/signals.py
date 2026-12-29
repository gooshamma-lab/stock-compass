"""흔히 쓰는 차트 신호가 과거에 실제로 통했는지 전 종목으로 잰다.

신호마다 (날짜 x 종목) 참/거짓 표를 만들고, 신호가 켜진 다음의 수익률을 같은 날 분석 종목 평균과 비교한다.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .features import atr, rsi

HOLD = (10, 60)
# 이름, 통념(1 = 오른다, -1 = 내린다), 설명
INFO = {
    "golden": ("골든크로스", 1, "20일 평균선이 60일 평균선을 위로 뚫었습니다"),
    "dead": ("데드크로스", -1, "20일 평균선이 60일 평균선 아래로 내려갔습니다"),
    "align": ("정배열 전환", 1, "5일, 20일, 60일, 120일 평균선이 위에서부터 차례로 섰습니다"),
    "misalign": ("역배열 전환", -1, "5일, 20일, 60일, 120일 평균선이 아래에서부터 차례로 섰습니다"),
    "over120": ("120일선 돌파", 1, "종가가 120일 평균선 위로 올라섰습니다"),
    "under120": ("120일선 이탈", -1, "종가가 120일 평균선 아래로 내려갔습니다"),
    "pullback": ("눌림목 반등", 1, "오르던 종목이 20일 평균선까지 내려왔다가 다시 올랐습니다"),
    "high20": ("20일 신고가", 1, "최근 20일 동안 가장 높은 가격에서 마감했습니다"),
    "high250": ("52주 신고가", 1, "최근 1년 동안 가장 높은 가격에서 마감했습니다"),
    "low250": ("52주 신저가", -1, "최근 1년 동안 가장 낮은 가격에서 마감했습니다"),
    "box": ("박스권 돌파", 1, "두 달 동안 좁게 움직이던 가격대를 위로 벗어났습니다"),
    "rsiout": ("RSI 과매도 탈출", 1, "RSI가 30 아래에서 다시 올라왔습니다"),
    "rsihot": ("RSI 과열", -1, "RSI가 70을 넘었습니다"),
    "macdup": ("MACD 상승 교차", 1, "0선 아래에서 MACD가 신호선을 위로 뚫었습니다"),
    "macddn": ("MACD 하락 교차", -1, "0선 위에서 MACD가 신호선 아래로 내려갔습니다"),
    "stoch": ("스토캐스틱 과매도 탈출", 1, "스토캐스틱이 20 아래에서 다시 올라왔습니다"),
    "diverge": ("상승 다이버전스", 1, "주가는 더 떨어졌는데 RSI는 지난 저점보다 높습니다"),
    "bbback": ("볼린저 하단 복귀", 1, "볼린저밴드 아래로 벗어났다가 안으로 돌아왔습니다"),
    "bbup": ("볼린저 상단 돌파", 1, "볼린저밴드 위로 벗어났습니다"),
    "squeeze": ("변동 수축 뒤 돌파", 1, "볼린저밴드가 반년 중 가장 좁아진 뒤 위로 벗어났습니다"),
    "volup": ("거래량 실린 급등", 1, "거래량이 평소의 3배를 넘으면서 5% 이상 올랐습니다"),
    "voldn": ("거래량 실린 급락", -1, "거래량이 평소의 3배를 넘으면서 5% 이상 내렸습니다"),
    "dry": ("거래량 마름", 1, "오른 뒤 쉬는 동안 거래량이 평소의 절반 아래로 줄었습니다"),
    "engulfup": ("상승장악형", 1, "내리던 중 전날 음봉을 통째로 덮는 양봉이 나왔습니다"),
    "engulfdn": ("하락장악형", -1, "오르던 중 전날 양봉을 통째로 덮는 음봉이 나왔습니다"),
    "hammer": ("망치형", 1, "내리던 중 아래꼬리가 긴 봉이 나왔습니다"),
    "shooting": ("유성형", -1, "오르던 중 위꼬리가 긴 봉이 나왔습니다"),
    "soldiers": ("적삼병", 1, "사흘 연속 몸통이 있는 양봉으로 올랐습니다"),
    "crows": ("흑삼병", -1, "사흘 연속 몸통이 있는 음봉으로 내렸습니다"),
    "gapup": ("갭상승", 1, "전날 고가보다 2% 넘게 높게 시작해 틈을 메우지 않고 마감했습니다"),
    "gapdn": ("갭하락", -1, "전날 저가보다 2% 넘게 낮게 시작해 틈을 메우지 않고 마감했습니다"),
    "dbottom": ("쌍바닥 완성", 1, "비슷한 저점을 두 번 찍고 그 사이의 고점을 넘었습니다"),
    "dtop": ("쌍봉 완성", -1, "비슷한 고점을 두 번 찍고 그 사이의 저점을 깼습니다"),
}


def detect(p: dict[str, pd.DataFrame]) -> dict[str, np.ndarray]:
    o, h, l, c, v = (p[k] for k in ("open", "high", "low", "close", "volume"))
    prev = lambda x, n=1: x.shift(n)
    ma = {n: c.rolling(n).mean() for n in (5, 20, 60, 120)}
    up, dn = lambda a, b: (a > b) & (prev(a) <= prev(b)), lambda a, b: (a < b) & (prev(a) >= prev(b))
    r = c / prev(c) - 1
    body, span = c - o, (h - l).where(h > l)
    a = atr(h, l, c)
    vm = v.rolling(60, min_periods=30).mean()
    R = rsi(c)
    macd = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    sig = macd.ewm(span=9, adjust=False).mean()
    sd = c.rolling(20).std()
    top, bot, width = ma[20] + 2 * sd, ma[20] - 2 * sd, sd / ma[20]
    lo14, hi14 = l.rolling(14).min(), h.rolling(14).max()
    k = ((c - lo14) / (hi14 - lo14)).rolling(3).mean()
    r10 = c / prev(c, 10) - 1
    falling, rising = prev(r10) < -.05, prev(r10) > .05
    hi60, lo60 = prev(h.rolling(60).max()), prev(l.rolling(60).min())
    big = body.abs() > .5 * a
    order = (ma[5] > ma[20]) & (ma[20] > ma[60]) & (ma[60] > ma[120])
    reverse = (ma[5] < ma[20]) & (ma[20] < ma[60]) & (ma[60] < ma[120])
    fresh = lambda x: x & ~prev(x).fillna(False).astype(bool)
    # 쌍바닥: 앞쪽 저점(40~11일 전)과 최근 저점(10일)이 3% 안에서 같고, 그 사이 고점을 처음 넘는 날
    l1, l2 = prev(l, 11).rolling(30).min(), prev(l).rolling(10).min()
    h1, h2 = prev(h, 11).rolling(30).max(), prev(h).rolling(10).max()
    mid_hi, mid_lo = prev(h, 6).rolling(20).max(), prev(l, 6).rolling(20).min()
    out = {
        "golden": up(ma[20], ma[60]), "dead": dn(ma[20], ma[60]), "align": fresh(order), "misalign": fresh(reverse),
        "over120": up(c, ma[120]), "under120": dn(c, ma[120]),
        "pullback": (ma[20] > ma[60]) & (ma[60] > prev(ma[60], 10)) & (prev(l) <= prev(ma[20]) * 1.01) & (prev(c, 5) > prev(ma[20], 5)) & (c > ma[20]) & (r > .01) & (body > 0),
        "high20": fresh(c > prev(h.rolling(20).max())), "high250": fresh(c > prev(h.rolling(250, min_periods=200).max())),
        "low250": fresh(c < prev(l.rolling(250, min_periods=200).min())),
        "box": (hi60 / lo60 < 1.18) & (c > hi60) & (v > 1.5 * vm),
        "rsiout": (R > 30) & (prev(R) <= 30), "rsihot": (R > 70) & (prev(R) <= 70),
        "macdup": up(macd, sig) & (macd < 0), "macddn": dn(macd, sig) & (macd > 0),
        "stoch": (k > .2) & (prev(k) <= .2),
        "diverge": (l <= l.rolling(20).min()) & (l < prev(l, 5).rolling(25).min()) & (R > prev(R, 5).rolling(25).min() + 5) & (R < 45),
        "bbback": (c > bot) & (prev(c) <= prev(bot)), "bbup": (c > top) & (prev(c) <= prev(top)),
        "squeeze": (prev(width) <= prev(width.rolling(120).min()) * 1.1) & (c > top),
        "volup": (v > 3 * vm) & (r > .05) & (body > 0), "voldn": (v > 3 * vm) & (r < -.05),
        "dry": (prev(c, 5) / prev(c, 25) > 1.15) & (c / prev(c, 5) > .93) & (v.rolling(3).mean() < .5 * v.rolling(20).max()) & (v < .5 * vm),
        "engulfup": falling & (prev(body) < 0) & (body > 0) & (o <= prev(c)) & (c >= prev(o)) & big,
        "engulfdn": rising & (prev(body) > 0) & (body < 0) & (o >= prev(c)) & (c <= prev(o)) & big,
        "hammer": falling & (body.abs() < .35 * span) & ((np.minimum(o, c) - l) > .55 * span) & ((h - l) > .8 * a),
        "shooting": rising & (body.abs() < .35 * span) & ((h - np.maximum(o, c)) > .55 * span) & ((h - l) > .8 * a),
        "soldiers": (body > .4 * a) & (prev(body) > .4 * a) & (prev(body, 2) > .4 * a) & (c > prev(c)) & (prev(c) > prev(c, 2)),
        "crows": (body < -.4 * a) & (prev(body) < -.4 * a) & (prev(body, 2) < -.4 * a) & (c < prev(c)) & (prev(c) < prev(c, 2)),
        "gapup": (o > prev(h) * 1.02) & (l > prev(h)), "gapdn": (o < prev(l) * .98) & (h < prev(l)),
        "dbottom": ((l1 / l2 - 1).abs() < .03) & (mid_hi > l1 * 1.08) & (c > mid_hi) & (prev(c) <= prev(mid_hi)),
        "dtop": ((h1 / h2 - 1).abs() < .03) & (mid_lo < h1 * .92) & (c < mid_lo) & (prev(c) >= prev(mid_lo)),
    }
    alive = (v > 0).to_numpy()
    return {n: x.fillna(False).to_numpy(bool) & alive for n, x in out.items()}


def study(sig: dict[str, np.ndarray], p: dict[str, pd.DataFrame], universe: np.ndarray, first: int = 250) -> dict[str, dict]:
    """신호 다음 날 시가에 사서 h일 뒤 종가에 판 수익률에서, 같은 날 분석 종목 평균을 뺀 값.

    폭락한 날처럼 신호가 한꺼번에 쏟아지는 날이 결과를 좌우하지 않도록 하루를 한 표로 센다."""
    o, c = p["open"].to_numpy("float32"), p["close"].ffill().to_numpy("float32")
    traded = p["volume"].to_numpy("float32") > 0
    n = len(c)
    out = {k: {"t": INFO[k][0], "side": INFO[k][1], "say": INFO[k][2]} for k in sig}
    year = p["close"].index.year.to_numpy()
    for h in HOLD:
        r = np.full(c.shape, np.nan, "float32")
        buy = np.where(traded[1:n - h + 1] & (o[1:n - h + 1] > 0), o[1:n - h + 1], np.nan)
        r[:n - h] = np.clip(c[h:] / buy - 1, -.9, 3)
        r[~universe] = np.nan
        r[:first] = np.nan
        ex = r - np.nanmean(r, axis=1, keepdims=True)
        base = float((ex[np.isfinite(ex)] > 0).mean())               # 아무 종목이나 골랐을 때 평균을 이길 확률
        for k, s in sig.items():
            hit = s & np.isfinite(ex)
            m = int(hit.sum())
            if m < 200:
                out[k][str(h)] = None
                continue
            d = np.nonzero(hit)[0]
            day = pd.DataFrame({"x": ex[hit], "w": ex[hit] > 0}).groupby(d).mean()
            block = day["x"].groupby(day.index // h).mean()              # 보유 기간이 겹치는 날들은 한 덩어리로
            late = day["x"][year[day.index] >= year[-1] - 5]
            out[k][str(h)] = {"n": m, "ex": round(float(day["x"].mean()), 4), "win": round(float(day["w"].mean()), 3), "base": round(base, 3),
                              "t": round(float(block.mean() / block.std() * np.sqrt(len(block))), 1),
                              "recent": round(float(late.mean()), 4) if len(late) > 50 else None}
    return out


def daily_universe(p: dict[str, pd.DataFrame], top: int) -> np.ndarray:
    """날마다 그 시점의 거래대금 상위 종목."""
    c, v = p["close"], p["volume"]
    liq = (c * v).rolling(60, min_periods=40).median()
    return ((liq.rank(axis=1, ascending=False) <= top) & (c.notna().cumsum() >= 250) & (v > 0)).to_numpy()


def recent(sig: dict[str, np.ndarray], dates, col: int, days: int = 120) -> list[dict]:
    """최근에 켜진 신호 (차트에 찍을 자리)."""
    n = len(dates)
    return [{"k": k, "d": str(dates[i].date())} for k, s in sig.items() for i in np.flatnonzero(s[n - days:, col]) + n - days]
