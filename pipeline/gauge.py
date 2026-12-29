"""다섯 단계 계기판: 적극 매도, 매도, 중립, 매수, 적극 매수.

조건마다 -2(적극 매도)부터 2(적극 매수)까지 판정하고, 묶음마다 평균을 내어 바늘을 돌린다.
RSI처럼 지나치게 오르거나 내린 상태를 알려 주는 지표는 과매수(3)와 과매도(-3)를 따로 두고, 셈할 때는 0으로 본다.
판정 기준은 널리 쓰이는 해석을 따른다. 그 해석이 실제로 맞았는지는 track()이 과거 자료로 재고, 화면에 함께 싣는다.
"""
from __future__ import annotations

import os
import re
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context

import numpy as np
import pandas as pd

from .features import atr, rsi

NONE, HOT, COLD = -9, 3, -3
STATES = (-3, -2, -1, 0, 1, 2, 3)
SPANS = {"d": ("일봉", 250), "w": ("주봉", 52), "m": ("월봉", 12)}         # 이름, 1년이 몇 봉인지
AVERAGES = (5, 10, 20, 60, 120, 200)
HOLD = (10, 60)
GROUPS = {"ma": "이동평균", "osc": "기술 지표", "trend": "추세", "flow": "거래량·수급", "fund": "실적·가치", "street": "증권사·공시", "ai": "모델 예측"}
CHART = ("ma", "osc", "trend")
OSC7 = "{} 아래 과매도, {}까지 적극 매도, {}까지 매도, {}까지 중립, {}까지 매수, {}까지 적극 매수, 그 위는 과매수"

# 키 -> (묶음, 이름, 단위, 판정 기준). 단위: pct 비율, num 숫자, won 원, x 배, atr 하루 변동폭의 몇 배, pt %p, rank 백분위, cnt 개수
INFO: dict[str, tuple[str, str, str, str]] = {}
for _k, _n in (("sma", "단순"), ("ema", "지수")):
    for _d in AVERAGES:
        INFO[f"{_k}{_d}"] = ("ma", f"{_d} {_n}", "pct", "가격이 평균선 위에 있고 선도 오르면 적극 매수, 위에 있지만 선이 내리면 매수, 붙어 있으면 중립, 아래에 있지만 선이 오르면 매도, 아래에 있고 선도 내리면 적극 매도")
INFO |= {
    "rsi": ("osc", "RSI(14)", "num", OSC7.format(30, 40, 45, 55, 60, 70)),
    "stoch": ("osc", "스토캐스틱(14, 3)", "num", OSC7.format(20, 35, 45, 55, 65, 80)),
    "stochrsi": ("osc", "스토캐스틱 RSI(14)", "num", OSC7.format(20, 35, 45, 55, 65, 80)),
    "macd": ("osc", "MACD(12, 26, 9)", "atr", "신호선 위이면서 0보다 크면 적극 매수, 신호선 위이지만 0 아래면 매수, 신호선에 붙어 있으면 중립, 신호선 아래이지만 0 위면 매도, 신호선 아래이면서 0 아래면 적극 매도"),
    "cci": ("osc", "CCI(20)", "num", OSC7.format(-200, -100, -50, 50, 100, 200)),
    "willr": ("osc", "윌리엄스 %R(14)", "num", OSC7.format(-80, -65, -55, -45, -35, -20)),
    "uo": ("osc", "얼티밋 오실레이터", "num", OSC7.format(30, 40, 45, 55, 60, 70)),
    "roc": ("osc", "ROC(12)", "pct", "12봉 등락률이 평소 흔들림보다 크면 적극 매수나 적극 매도, 4분의 1보다 작으면 중립"),
    "power": ("osc", "상승·하락 힘(13)", "atr", "고가와 저가가 13봉 평균에서 떨어진 정도의 합. 하루 변동폭의 0.3배 안이면 중립, 1.5배를 넘으면 적극"),
    "mfi": ("osc", "자금흐름지수(14)", "num", OSC7.format(20, 35, 45, 55, 65, 80)),
    "bb": ("osc", "볼린저밴드 위치", "num", OSC7.format(0, 25, 45, 55, 75, 100)),
    "ao": ("osc", "오썸 오실레이터", "atr", "0보다 크고 커지는 중이면 적극 매수, 0보다 크지만 줄어드는 중이면 매수, 0 근처면 중립, 0보다 작지만 회복 중이면 매도, 0보다 작고 더 나빠지는 중이면 적극 매도"),
    "order": ("trend", "평균선 배열", "cnt", "5·20·60·120 평균선 가운데 위에서부터 차례로 선 짝이 셋이면 적극 매수, 둘이면 매수, 하나면 매도, 없으면 적극 매도"),
    "cross": ("trend", "20·60 평균선 교차", "pct", "20 평균선이 60 평균선 위에 있고 벌어지는 중이면 적극 매수, 좁혀지는 중이면 매수, 거의 붙으면 중립, 아래에서 좁혀지면 매도, 아래에서 벌어지면 적극 매도"),
    "slope": ("trend", "추세선 기울기(60)", "pct", "60봉 동안 그은 추세선. 가격이 선을 또렷하게 따라 오르면 적극 매수, 느슨하게 오르면 매수, 방향이 없으면 중립"),
    "adx": ("trend", "ADX·DMI(14)", "num", "ADX가 25를 넘으면 뚜렷한 추세로 보아 방향에 따라 적극 매수나 적극 매도, 20에서 25면 매수나 매도, 20 아래면 추세가 없어 중립"),
    "cloud": ("trend", "일목균형표", "pct", "구름 위이고 전환선이 기준선 위면 적극 매수, 구름 위면 매수, 구름 속이면 중립, 구름 아래면 매도나 적극 매도"),
    "sar": ("trend", "파라볼릭 SAR", "pct", "가격이 SAR 위면 매수, 하루 변동폭의 두 배 넘게 위면 적극 매수. 아래는 반대"),
    "super": ("trend", "슈퍼트렌드(10, 3)", "pct", "가격이 추세선 위에 있으면 매수, 그 상태가 10봉 넘게 이어지면 적극 매수. 아래는 반대"),
    "year": ("trend", "1년 가격대 위치", "num", "1년 최저가를 0, 최고가를 100으로 놓은 위치. 90 이상 적극 매수, 60 이상 매수, 40까지 중립, 10까지 매도, 그 아래 적극 매도"),
    "swing": ("trend", "고점·저점 흐름", "cnt", "최근 20봉의 고점과 저점이 앞선 20봉보다 모두 높으면 적극 매수, 하나만 높으면 매수, 엇갈리면 중립, 모두 낮으면 적극 매도"),
    "three": ("trend", "1·3·6개월 수익률", "cnt", "20·60·120봉 수익률 가운데 플러스가 셋이면 적극 매수, 둘이면 매수, 하나면 매도, 없으면 적극 매도"),
    "rel": ("trend", "시장 대비 강도(60)", "pct", "60봉 수익률에서 코스피 수익률을 뺀 값이 평소 흔들림보다 크면 적극 매수나 적극 매도"),
    "f5": ("flow", "외국인 5일", "pct", ""), "f20": ("flow", "외국인 20일", "pct", ""), "f60": ("flow", "외국인 60일", "pct", ""),
    "i5": ("flow", "기관 5일", "pct", ""), "i20": ("flow", "기관 20일", "pct", ""), "i60": ("flow", "기관 60일", "pct", ""),
    "both": ("flow", "외국인·기관 동시 매수", "cnt", "최근 10일 가운데 둘 다 산 날에서 둘 다 판 날을 뺀 수. 4 이상 적극 매수, 2 이상 매수, 1에서 -1은 중립"),
    "own": ("flow", "외국인 지분율 변화(20일)", "pt", "20일 동안 0.7%p 넘게 늘면 적극 매수, 0.15%p 넘게 늘면 매수. 줄면 반대"),
    "obv": ("flow", "OBV(20일)", "pct", "오른 날 거래량에서 내린 날 거래량을 뺀 비율. 30% 이상 적극 매수, 10% 이상 매수"),
    "cmf": ("flow", "차이킨 자금흐름(20일)", "num", "하루 중 높은 가격에서 거래가 몰렸는지. 15 이상 적극 매수, 5 이상 매수"),
    "volume": ("flow", "거래량이 실린 방향", "x", "5일 평균 거래량이 60일 평균의 1.5배를 넘으면서 오르면 적극 매수, 1.1배를 넘으면서 오르면 매수. 내리면 반대"),
    "per": ("fund", "PER", "x", "같은 업종 가운데 값의 절반 아래면 적극 매수, 0.85배 아래면 매수, 1.2배까지 중립, 2배까지 매도. 적자면 적극 매도"),
    "pbr": ("fund", "PBR", "x", "같은 업종 가운데 값의 절반 아래면 적극 매수, 0.85배 아래면 매수, 1.2배까지 중립, 2배까지 매도"),
    "fair": ("fund", "적정가와 가격", "pct", "재무로 계산한 적정가보다 가격이 40% 이상 싸면 적극 매수, 10% 이상 싸면 매수, 20% 비싼 데까지 중립, 두 배까지 매도"),
    "roe": ("fund", "ROE", "num", "20% 이상 적극 매수, 10% 이상 매수, 5% 이상 중립, 0% 이상 매도, 적자면 적극 매도"),
    "opm": ("fund", "영업이익률", "num", "20% 이상 적극 매수, 10% 이상 매수, 5% 이상 중립, 0% 이상 매도, 적자면 적극 매도"),
    "sales": ("fund", "매출 증가율", "pct", "20% 이상 적극 매수, 7% 이상 매수, -3%까지 중립, -15%까지 매도"),
    "profit": ("fund", "영업이익 증가율", "pct", "30% 이상이거나 흑자로 돌아서면 적극 매수, 10% 이상 매수, -10%까지 중립, -30%까지 매도. 적자면 적극 매도"),
    "ahead": ("fund", "내년 이익 전망", "pct", "증권사 추정 영업이익이 최근 1년보다 30% 이상 많으면 적극 매수, 10% 이상 매수, -5%까지 중립"),
    "debt": ("fund", "부채비율", "num", "50% 이하 적극 매수, 100% 이하 매수, 150% 이하 중립, 250% 이하 매도"),
    "dy": ("fund", "배당수익률", "num", "4% 이상 적극 매수, 2% 이상 매수, 그 아래는 중립"),
    "target": ("street", "목표주가까지", "pct", "평균 목표주가가 40% 이상 높으면 적극 매수, 15% 이상 매수, 0%까지 중립, -15%까지 매도"),
    "rec": ("street", "투자의견 평균", "num", "5점 만점. 4.3 이상 적극 매수, 3.8 이상 매수, 3.3 이상 중립, 2.5 이상 매도"),
    "moves": ("street", "목표주가 조정(45일)", "cnt", "올린 리포트에서 내린 리포트를 뺀 수. 3 이상 적극 매수, 1 이상 매수"),
    "disc": ("street", "공시(60일)", "cnt", "반가운 공시에서 부담되는 공시를 뺀 수. 2 이상 적극 매수, 1이면 매수. 상장 자격과 관련된 일이면 적극 매도"),
    "news": ("street", "뉴스 분석", "num", "제미나이가 매긴 -100에서 100점. 60 이상 적극 매수, 20 이상 매수"),
    "m10": ("ai", "단기 모델 순위", "rank", "분석한 종목 가운데 상위 20% 적극 매수, 40%까지 매수, 60%까지 중립, 80%까지 매도"),
    "m60": ("ai", "중기 모델 순위", "rank", "분석한 종목 가운데 상위 20% 적극 매수, 40%까지 매수, 60%까지 중립, 80%까지 매도"),
    "up10": ("ai", "2주 뒤 오를 확률", "rate", "비슷한 과거 사례 가운데 오른 비율. 55% 이상 적극 매수, 51% 이상 매수, 47%까지 중립, 43%까지 매도"),
    "up60": ("ai", "3개월 뒤 오를 확률", "rate", "비슷한 과거 사례 가운데 오른 비율. 57% 이상 적극 매수, 52% 이상 매수, 47%까지 중립, 42%까지 매도"),
    "ev10": ("ai", "단기 매매 기대수익", "pct", "매매 규칙대로 했을 때 비용을 뺀 평균. 0.8% 이상 적극 매수, 0% 이상 매수, -0.5%까지 중립, -1.2%까지 매도"),
    "ev60": ("ai", "중기 매매 기대수익", "pct", "매매 규칙대로 했을 때 비용을 뺀 평균. 3% 이상 적극 매수, 0.5% 이상 매수, -1%까지 중립, -3%까지 매도"),
}
_FLOW = "순매수가 전체 거래량에서 차지한 비율. {}% 이상 적극 매수, {}% 이상 매수. 팔았으면 반대"
FLOW_CUT = {"f5": (.06, .01), "f20": (.04, .007), "f60": (.03, .005), "i5": (.06, .01), "i20": (.04, .007), "i60": (.03, .005)}
for _k, (_a, _b) in FLOW_CUT.items():
    INFO[_k] = (*INFO[_k][:3], _FLOW.format(round(_a * 100, 1), round(_b * 100, 1)))
INFO = {_k: (_g, _t, _u, re.sub(r"-(?=\d)", "−", _s)) for _k, (_g, _t, _u, _s) in INFO.items()}


def cut(x: np.ndarray, edges: tuple) -> np.ndarray:
    """값을 여섯 경계로 나눠 과매도(-3)부터 과매수(3)까지, 네 경계면 -2부터 2까지. 경계값은 위쪽에 속한다."""
    x = np.asarray(x, "float64")
    out = (np.searchsorted(edges, x, side="right") - len(edges) // 2).astype("int8")
    out[~np.isfinite(x)] = NONE
    return out


def both_ways(a: float, b: float) -> tuple:
    return -a, -b, b, a


def side(gap: np.ndarray, near: float, strong: np.ndarray, weak: np.ndarray) -> np.ndarray:
    """gap이 near 안이면 0, 위면 1(strong이면 2), 아래면 -1(weak이면 -2)."""
    out = np.where(np.abs(gap) <= near, 0, np.where(gap > 0, np.where(strong, 2, 1), np.where(weak, -2, -1))).astype("int8")
    out[~np.isfinite(gap)] = NONE
    return out


def bars(p: dict[str, pd.DataFrame], span: str) -> tuple[dict[str, pd.DataFrame], np.ndarray]:
    """일봉을 주봉이나 월봉으로 묶는다. 두 번째 값은 묶음마다 마지막 거래일의 자리."""
    dates = p["close"].index
    if span == "d":
        return p, np.arange(len(dates))
    key = dates.to_period("W" if span == "w" else "M")
    last = np.flatnonzero(np.r_[key[1:] != key[:-1], True])
    how = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    out = {k: getattr(p[k].groupby(key), f)().set_axis(dates[last]) for k, f in how.items() if k in p}
    return out, last


def sar(h: np.ndarray, l: np.ndarray, step: float = .02, top: float = .2) -> np.ndarray:
    """파라볼릭 SAR. 날짜를 따라가며 모든 종목을 한꺼번에 센다."""
    out = np.full(h.shape, np.nan)
    s = np.full(h.shape[1], np.nan)
    up, ep, af = np.ones(len(s), bool), s.copy(), np.full(len(s), step)
    for t in range(len(h)):
        ok = np.isfinite(h[t]) & np.isfinite(l[t])
        new = ok & ~np.isfinite(s)
        old = ok & ~new
        a, b = max(t - 1, 0), max(t - 2, 0)
        n = s + af * (ep - s)
        n = np.where(up, np.fmin(n, np.fmin(l[a], l[b])), np.fmax(n, np.fmax(h[a], h[b])))
        flip = np.where(up, l[t] < n, h[t] > n)
        far = np.where(up, h[t] > ep, l[t] < ep)
        s1 = np.where(flip, ep, n)
        af1 = np.where(flip, step, np.where(far, np.minimum(af + step, top), af))
        ep1 = np.where(flip, np.where(up, l[t], h[t]), np.where(far, np.where(up, h[t], l[t]), ep))
        s, af, ep, up = np.where(old, s1, s), np.where(old, af1, af), np.where(old, ep1, ep), np.where(old, up ^ flip, up)
        s, ep, af, up = np.where(new, l[t], s), np.where(new, h[t], ep), np.where(new, step, af), up | new
        out[t] = np.where(ok, s, np.nan)
    return out


def supertrend(h: np.ndarray, l: np.ndarray, c: np.ndarray, a: np.ndarray, mult: float = 3) -> tuple[np.ndarray, np.ndarray]:
    """(추세선, 같은 방향이 이어진 봉 수). 봉 수는 가격이 선 위면 양수, 아래면 음수."""
    mid = (h + l) / 2
    hi, lo = mid + mult * a, mid - mult * a
    line, run = np.full(c.shape, np.nan), np.zeros(c.shape, "int32")
    m = c.shape[1]
    H, L, up, age = np.full(m, np.nan), np.full(m, np.nan), np.ones(m, bool), np.zeros(m, int)
    for t in range(len(c)):
        ok = np.isfinite(hi[t]) & np.isfinite(c[t])
        prev = c[t - 1] if t else c[t]
        H1 = np.where(np.isfinite(H) & (prev <= H), np.fmin(hi[t], H), hi[t])
        L1 = np.where(np.isfinite(L) & (prev >= L), np.fmax(lo[t], L), lo[t])
        was = up
        up1 = np.where(up, c[t] >= L1, c[t] > H1)
        H, L, up = np.where(ok, H1, H), np.where(ok, L1, L), np.where(ok, up1, up)
        age = np.where(ok, np.where(up == was, age + 1, 1), age)
        line[t] = np.where(ok, np.where(up, L, H), np.nan)
        run[t] = np.where(ok, np.where(up, age, -age), 0)
    return line, run


def fitline(x: np.ndarray, n: int) -> tuple[np.ndarray, np.ndarray]:
    """마지막 n봉에 그은 직선의 (한 봉 기울기, 가격과 직선의 상관계수)."""
    ok = np.isfinite(x)
    y, j = np.where(ok, x, 0.0).astype("float64"), np.arange(len(x), dtype="float64")[:, None]
    roll = lambda a: np.cumsum(a, 0) - np.vstack([np.zeros((min(n, len(a)), a.shape[1])), np.cumsum(a, 0)[:-n]])
    sy, sjy, syy, cnt = roll(y), roll(j * y), roll(y * y), roll(ok.astype("float64"))
    mj = j - (n - 1) / 2
    sxy, sxx = sjy - mj * sy, n * (n * n - 1) / 12
    var = np.maximum(syy - sy * sy / n, 1e-12)
    k, r = sxy / sxx, sxy / np.sqrt(sxx * var)
    bad = (cnt < n) | (j < n - 1)
    return np.where(bad, np.nan, k), np.where(bad, np.nan, r)


def chart(p: dict[str, pd.DataFrame], rows: np.ndarray, year: int, bench: pd.Series | None = None):
    """차트 조건을 하나씩 (키, 값, 판정)으로. 값과 판정은 rows 자리의 (봉 x 종목) 배열이다."""
    h, l, c, v = (p[k].astype("float64") for k in ("high", "low", "close", "volume"))
    at = lambda x: (x.to_numpy() if hasattr(x, "to_numpy") else x)[rows]
    a = atr(h, l, c)
    A, C = at(a), at(c)
    A = np.where(A > 0, A, np.nan)
    ma = {n: c.rolling(n).mean() for n in AVERAGES}
    for n in AVERAGES:
        for kind, m in (("sma", ma[n]), ("ema", c.ewm(span=n, adjust=False, min_periods=n).mean())):
            M, up = at(m), at(m > m.shift(max(2, n // 8)))
            yield f"{kind}{n}", C / M - 1, side((C - M) / A, .2, up, ~up)

    R = rsi(c)
    yield "rsi", at(R), cut(at(R), (30, 40, 45, 55, 60, 70))
    lo, hi = l.rolling(14).min(), h.rolling(14).max()
    fast = 100 * (c - lo) / (hi - lo).where(hi > lo)
    x = at(fast.rolling(3).mean())
    yield "stoch", x, cut(x, (20, 35, 45, 55, 65, 80))
    rl, rh = R.rolling(14).min(), R.rolling(14).max()
    x = at((100 * (R - rl) / (rh - rl).where(rh > rl)).rolling(3).mean())
    yield "stochrsi", x, cut(x, (20, 35, 45, 55, 65, 80))
    macd = c.ewm(span=12, adjust=False, min_periods=26).mean() - c.ewm(span=26, adjust=False, min_periods=26).mean()
    gap, base = at(macd - macd.ewm(span=9, adjust=False, min_periods=9).mean()) / A, at(macd)
    yield "macd", gap, side(gap, .03, base > 0, base < 0)
    tp = (h + l + c) / 3
    mean = tp.rolling(20).mean()
    mad = sum((tp.shift(i) - mean).abs() for i in range(20)) / 20
    x = at((tp - mean) / (.015 * mad.where(mad > 0)))
    yield "cci", x, cut(x, (-200, -100, -50, 50, 100, 200))
    x = at(fast) - 100
    yield "willr", x, cut(x, (-80, -65, -55, -45, -35, -20))
    pc = c.shift(1)
    floor = np.minimum(l, pc)
    bp, tr = c - floor, np.maximum(h, pc) - floor
    x = at(100 * sum(w * bp.rolling(n).sum() / tr.rolling(n).sum().where(lambda s: s > 0) for w, n in ((4, 7), (2, 14), (1, 28))) / 7)
    yield "uo", x, cut(x, (30, 40, 45, 55, 60, 70))
    r = np.log(c / pc)
    vol = r.rolling(60, min_periods=20).std()
    x = c / c.shift(12) - 1
    yield "roc", at(x), cut(at(np.log1p(x) / (vol * np.sqrt(12))), both_ways(1, .25))
    e13 = c.ewm(span=13, adjust=False, min_periods=13).mean()
    x = at(h + l - 2 * e13) / A
    yield "power", x, cut(x, both_ways(1.5, .3))
    mf = tp * v
    pos, tot = mf.where(tp > tp.shift(1), 0).rolling(14).sum(), mf.rolling(14).sum()
    x = at(100 * pos / tot.where(tot > 0))
    yield "mfi", x, cut(x, (20, 35, 45, 55, 65, 80))
    sd = c.rolling(20).std(ddof=0)
    x = at(100 * (c - ma[20] + 2 * sd) / (4 * sd).where(sd > 0))
    yield "bb", x, cut(x, (0, 25, 45, 55, 75, 100))
    mid = (h + l) / 2
    ao = mid.rolling(5).mean() - mid.rolling(34).mean()
    x, up = at(ao) / A, at(ao > ao.shift(1))
    yield "ao", x, side(x, .1, up, ~up)

    pairs = [at(ma[i] > ma[j]) for i, j in ((5, 20), (20, 60), (60, 120))]
    n = np.where(np.isfinite(at(ma[120])), sum(x.astype(float) for x in pairs), np.nan)
    yield "order", n, cut(n, (.5, 1.5, 1.5, 2.5))
    g = (ma[20] - ma[60]) / a
    wide = at(g.abs() > g.shift(5).abs())
    yield "cross", at(ma[20] / ma[60] - 1), side(at(g), .2, wide, wide)
    k, corr = fitline(np.log(c.to_numpy()), 60)
    yield "slope", np.expm1(k[rows] * 60), cut(corr[rows], both_ways(.8, .4))
    dh, dl = h.diff(), -l.diff()
    wilder = lambda x: x.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    plus, minus = wilder(dh.where((dh > dl) & (dh > 0), 0).where(dh.notna())) / a, wilder(dl.where((dl > dh) & (dl > 0), 0).where(dl.notna())) / a
    adx = at(100 * wilder((plus - minus).abs() / (plus + minus).where(plus + minus > 0)))
    way = np.where(at(plus) > at(minus), 1, -1)
    yield "adx", adx, np.where(np.isfinite(adx), way * np.digitize(adx, (20, 25)), NONE).astype("int8")
    middle = lambda n: (h.rolling(n).max() + l.rolling(n).min()) / 2
    turn, stand = middle(9), middle(26)
    s1, s2 = ((turn + stand) / 2).shift(25), middle(52).shift(25)
    ceil, base = at(np.maximum(s1, s2)), at(np.minimum(s1, s2))
    out = np.where(C > ceil, C / ceil - 1, np.where(C < base, C / base - 1, 0))
    out = np.where(np.isfinite(ceil) & np.isfinite(base), out, np.nan)
    ahead = at(turn >= stand)
    yield "cloud", out, side(out, 0, ahead, ~ahead)
    H, L = h.to_numpy(), l.to_numpy()
    x = sar(H, L)[rows]
    d = (C - x) / A
    yield "sar", C / x - 1, side(d, 0, d > 2, d < -2)
    line, run = supertrend(H, L, c.to_numpy(), atr(h, l, c, 10).to_numpy())
    line, run = line[rows], run[rows]
    yield "super", C / line - 1, np.where(np.isfinite(line), np.sign(run) * (1 + (np.abs(run) > 10)), NONE).astype("int8")
    part = max(6, int(year * .8))
    lo, hi = l.rolling(year, min_periods=part).min(), h.rolling(year, min_periods=part).max()
    x = at(100 * (c - lo) / (hi - lo).where(hi > lo))
    yield "year", x, cut(x, (10, 40, 60, 90))
    near = .3 * A
    dh, dl = at(h.rolling(20).max() - h.shift(20).rolling(20).max()), at(l.rolling(20).min() - l.shift(20).rolling(20).min())
    s = np.where(np.isfinite(dh) & np.isfinite(dl), np.where(dh > near, 1, np.where(dh < -near, -1, 0)) + np.where(dl > near, 1, np.where(dl < -near, -1, 0)), NONE)
    yield "swing", np.where(s == NONE, np.nan, s), s.astype("int8")
    rets = [at(c / c.shift(n) - 1) for n in (20, 60, 120)]
    n = np.where(np.isfinite(rets[2]), sum((x > 0).astype(float) for x in rets), np.nan)
    yield "three", n, cut(n, (.5, 1.5, 1.5, 2.5))
    if bench is not None:
        b = bench.reindex(c.index).ffill()
        rel = np.log(c / c.shift(60)).sub(np.log(b / b.shift(60)), axis=0)
        yield "rel", np.expm1(at(rel)), cut(at(rel / (vol * np.sqrt(60))), both_ways(1, .25))


def flows(p: dict[str, pd.DataFrame], rows: np.ndarray, raw: dict[str, np.ndarray], flow: dict[str, np.ndarray]):
    """거래량과 투자자별 매매 조건. raw는 features가 만든 rows 자리의 지표, flow는 날마다의 순매수."""
    for k, (a, b) in FLOW_CUT.items():
        yield k, raw[k], cut(raw[k], both_ways(a, b))
    f, i = pd.DataFrame(flow["f"]), pd.DataFrame(flow["i"])
    n = (((f > 0) & (i > 0)).astype("float32") - ((f < 0) & (i < 0)).astype("float32")).where(f.notna()).rolling(10, min_periods=7).sum().to_numpy()[rows]
    yield "both", n, cut(n, (-3.5, -1.5, 1.5, 3.5))
    yield "own", raw["fr20"], cut(raw["fr20"], both_ways(.7, .15))
    yield "obv", raw["obv"], cut(raw["obv"], both_ways(.3, .1))
    h, l, c, v = (p[k] for k in ("high", "low", "close", "volume"))
    place = ((2 * c - h - l) / (h - l).where(h > l)).fillna(0) * v
    x = (100 * place.rolling(20).sum() / v.rolling(20).sum().where(lambda s: s > 0)).to_numpy()[rows]
    yield "cmf", x, cut(x, both_ways(15, 5))
    r5, x = raw["ret5"], raw["vr5"]
    lev = np.where(x > 1.5, 2, np.where(x > 1.1, 1, 0)) * np.sign(r5)
    yield "volume", x, np.where(np.isfinite(x) & np.isfinite(r5), lev, NONE).astype("int8")


def rate(s):
    """평균 판정(-1~1)을 다섯 단계로."""
    return cut(s, (-.5, -.1, .1, .5))


def blend(levels: list[np.ndarray], need: float = .6) -> np.ndarray:
    """조건들의 평균 판정(-1~1). 과매수와 과매도는 0으로 세고, 자료가 있는 조건이 60%에 못 미치면 NaN."""
    x = np.stack(levels).astype("float32")
    have = x != NONE
    x = np.where(have, np.where(np.abs(x) == HOT, 0, x), 0)
    n = have.sum(0)
    return np.where(n >= max(1, need * len(levels)), x.sum(0) / np.maximum(n, 1) / 2, np.nan)


def excess(p: dict[str, pd.DataFrame], universe: np.ndarray, h: int) -> np.ndarray:
    """다음 날 시가에 사서 h일 뒤 종가에 판 수익률에서 같은 날 분석 종목 평균을 뺀 값 (날짜 x 종목)."""
    o, c = p["open"].to_numpy("float32"), p["close"].ffill().to_numpy("float32")
    traded, n = p["volume"].to_numpy("float32") > 0, len(c)
    r = np.full(c.shape, np.nan, "float32")
    buy = np.where(traded[1:n - h + 1] & (o[1:n - h + 1] > 0), o[1:n - h + 1], np.nan)
    r[:n - h] = np.clip(c[h:] / buy - 1, -.9, 3)
    r[~universe] = np.nan
    return r - np.nanmean(r, axis=1, keepdims=True)


class Track:
    """판정마다 그 뒤 초과수익을 잰다. ex: 보유일 -> (날짜 x 종목) 초과수익, days: 그 날짜들의 거래일 번호."""

    def __init__(self, ex: dict[int, np.ndarray], days: np.ndarray):
        self.block = {h: days // h - days[0] // h for h in ex}
        self.at = {h: np.nonzero(np.isfinite(x)) for h, x in ex.items()}
        self.ex = {h: x[self.at[h]].astype("float64") for h, x in ex.items()}

    def __call__(self, level: np.ndarray) -> list[list | None]:
        """STATES 순서로 [10일 평균, 60일 평균, 60일의 t값, 사례 수]. 사례가 300건보다 적으면 None.

        t값은 보유 기간이 겹치는 날들을 한 덩어리로 묶어, 덩어리 사이의 흔들림으로 낸다."""
        m, got = len(STATES), {}
        for h, (d, s) in self.at.items():
            lev = level[d, s]
            ok = lev != NONE
            i = self.block[h][d[ok]] * m + lev[ok] + m // 2
            size = (self.block[h][-1] + 1) * m
            n = np.bincount(i, minlength=size).reshape(-1, m).astype(float)
            total = np.bincount(i, self.ex[h][ok], minlength=size).reshape(-1, m)
            N = np.maximum(n.sum(0), 1)
            mean = total.sum(0) / N
            got[h] = N, mean, mean / np.maximum(np.sqrt(((total - mean * n) ** 2).sum(0)) / N, 1e-12)
        return [None if min(got[h][0][j] for h in HOLD) < 300 else
                [*(round(float(got[h][1][j]), 4) for h in HOLD), round(float(got[HOLD[-1]][2][j]), 1), int(got[HOLD[-1]][0][j])] for j in range(m)]


_G: dict = {}


def _part(job):
    """종목 일부의 판정을 매긴다."""
    span, a, b = job
    if span == "flow":
        return span, a, [(k, np.asarray(x[-1], "float32"), lev) for k, x, lev in flows(_G["panel"], _G["rows"], _G["raw"], _G["flow"])]
    p, last = bars({k: _G["panel"][k].iloc[:, a:b] for k in ("open", "high", "low", "close", "volume")}, span)
    at = _G["rows"] if span == "d" else np.arange(len(last))
    return span, a, [(k, np.asarray(x[-1], "float32"), lev) for k, x, lev in chart(p, at, SPANS[span][1], _G["bench"])]


def measure(panel: dict[str, pd.DataFrame], bench: pd.Series, universe: np.ndarray, rows: np.ndarray, raw: dict, flow: dict) -> tuple[dict, dict]:
    """모든 종목의 차트, 수급 판정을 매기고 과거 성적을 잰다.

    돌려주는 값: 오늘 판정 {봉: {키: (값, 판정)}} (종목별 배열), 과거 성적 {봉: {키 또는 묶음: Track()}}"""
    m = panel["close"].shape[1]
    edge = np.linspace(0, m, (os.cpu_count() or 1) + 1).astype(int)
    jobs = [(span, int(a), int(b)) for span in SPANS for a, b in zip(edge, edge[1:])] + [("flow", 0, m)]
    _G.update(panel=panel, bench=bench, rows=rows, raw=raw, flow=flow)
    parts: dict[str, list] = {}
    with ProcessPoolExecutor(os.cpu_count() or 1, mp_context=get_context("fork")) as pool:
        for span, _, got in pool.map(_part, jobs):
            parts.setdefault(span, []).append(got)
    _G.clear()
    ex, today, past = {h: excess(panel, universe, h) for h in HOLD}, {}, {}
    for span, chunks in parts.items():
        days = rows if span in ("d", "flow") else bars({"close": panel["close"].iloc[:, :1]}, span)[1]
        judge = Track({h: x[days] for h, x in ex.items()}, days)
        now, seen, group = {}, {}, {}
        for same in zip(*chunks):
            k, lev = same[0][0], np.concatenate([x[2] for x in same], axis=1)
            now[k], seen[k] = (np.concatenate([x[1] for x in same]), lev[-1].copy()), judge(lev)
            group.setdefault(INFO[k][0], []).append(lev)
        whole = {g: blend(v) for g, v in group.items()}
        if len(whole) > 1:
            whole["all"] = np.mean([whole[g] for g in CHART], axis=0)
        for g, s in whole.items():
            now[g], seen[g] = (s[-1], rate(s[-1])), judge(rate(s))
        today[span], past[span] = now, seen
    return today, past


def of_index(frame: pd.DataFrame, h: int = 20) -> dict[str, dict]:
    """지수 하나의 차트 계기판. after는 봉마다 종합 판정이 같았던 과거 날들의 h일 뒤 지수 등락."""
    p, out = {k: frame[[k]].astype(float).set_axis(["x"], axis=1) for k in ("open", "high", "low", "close", "volume")}, {}
    close = frame["close"].to_numpy(float)
    later = np.r_[close[h:] / close[:-h] - 1, np.full(h, np.nan)]
    for span, (_, year) in SPANS.items():
        b, last = bars(p, span)
        got, group = {}, {}
        for k, x, lev in chart(b, np.arange(len(last)), year):
            got[k] = (x[-1], lev[-1])
            group.setdefault(INFO[k][0], []).append(lev)
        whole = {g: blend(v) for g, v in group.items()}
        whole["all"] = np.mean([whole[g] for g in CHART], axis=0)
        got |= {g: (s[-1], rate(s[-1])) for g, s in whole.items()}
        lev, y = rate(whole["all"])[:, 0], later[last]
        cases = [y[(lev == s) & np.isfinite(y)] for s in (-2, -1, 0, 1, 2)]
        out[span] = {**pack(got, 0), "after": [{"avg": round(float(x.mean()), 4), "up": round(float((x > 0).mean()), 3), "n": len(x)} if len(x) >= 10 else None for x in cases]}
    return out


def pack(got: dict[str, tuple], j: int) -> dict:
    """종목 하나의 판정을 화면에 보낼 모양으로: {키: [값, 판정]}, 묶음은 -100~100 점수."""
    out = {}
    for k, (x, lev) in got.items():
        v, s = float(x[j]), int(lev[j])
        if k in GROUPS or k == "all":
            out[k] = None if s == NONE else round(v * 100)
        elif s != NONE:
            out[k] = [float(f"{v:.4g}"), s]
    return out


# 종합 판정: 점수가 높아도 비슷한 과거 사례의 기대수익이 따라 주지 않으면 낮춘다. 적극 매수에 필요한 기대수익은 아래와 같다.
NEED = {"swing": .004, "mid": .01}


def verdict(score, ev, name: str) -> np.ndarray:
    """score 0~100, ev는 매매 규칙대로 했을 때의 기대수익. 두 값이 같은 쪽을 가리킬 때만 중립을 벗어난다."""
    score, ev = np.asarray(score, float), np.asarray(ev, float)
    lev = np.select([score >= 80, score >= 60, score >= 40, score >= 20], [2, 1, 0, -1], -2)
    lev = np.where((lev == 2) & (ev < NEED[name]), 1, lev)
    return np.where(((lev > 0) & (ev < 0)) | ((lev < 0) & (ev > 0)), 0, lev).astype("int8")


def grade(x, edges) -> int:
    return int(cut(np.array([x], "float64"), edges)[0])


def company(row: dict, detail: dict, mid: dict[str, float], bank: bool, asof: str) -> dict:
    """재무, 증권사, 모델 조건. mid는 같은 업종의 PER, PBR 가운데 값. 자료가 없는 조건은 넣지 않는다."""
    out, fin = {}, detail.get("fin") or {}

    def put(k, v, lev):
        if v is not None and np.isfinite(v):
            out[k] = [float(f"{v:.4g}"), lev if isinstance(lev, int) else grade(v, lev)]
    ttm = fin.get("ttm") or {}
    act = lambda k: [x for x, e in zip(fin.get(k) or [], fin.get("est") or []) if not e and x is not None]
    late = lambda k: ttm[k] if ttm.get(k) is not None else (act(k) or [None])[-1]
    fresh = bool(ttm) and bool(act("revenue")) and ttm["at"] > [y for y, e in zip(fin["years"], fin["est"]) if not e][-1]
    before = lambda k: (act(k)[-1:] if fresh else act(k)[-2:-1] or [None])[0] if act(k) else None
    eps = late("eps")
    if row["per"] and mid.get("per"):
        put("per", row["per"], -grade(row["per"] / mid["per"], (.5, .85, 1.2, 2)))
    elif eps is not None and eps <= 0:
        out["per"] = [None, -2]
    if row["pbr"] and mid.get("pbr"):
        put("pbr", row["pbr"], -grade(row["pbr"] / mid["pbr"], (.5, .85, 1.2, 2)))
    if row["fair"]:
        gap = row["price"] / row["fair"] - 1
        put("fair", gap, -grade(gap, (-.4, -.1, .2, 1)))
    put("roe", late("roe"), (0, 5, 10, 20))
    if not bank:
        put("opm", late("opm"), (0, 5, 10, 20))
        rev, rev0 = late("revenue"), before("revenue")
        if rev is not None and rev0 and rev0 > 0:
            put("sales", rev / rev0 - 1, (-.15, -.03, .07, .2))
    op, op0 = late("op"), before("op")
    if op is not None and op0:
        put("profit", (op - op0) / abs(op0), -2 if op <= 0 else 2 if op0 <= 0 else (-.3, -.1, .1, .3))
    ahead = [x for x, e in zip(fin.get("op") or [], fin.get("est") or []) if e and x is not None][-1:]
    if ahead and op is not None and op != 0:
        put("ahead", (ahead[0] - op) / abs(op), -2 if ahead[0] <= 0 else 2 if op <= 0 else (-.25, -.05, .1, .3))
    if not bank and late("debt") is not None:
        put("debt", late("debt"), -grade(late("debt"), (50.001, 100.001, 150.001, 250.001)))
    put("dy", row["dy"] or 0, 2 if (row["dy"] or 0) >= 4 else 1 if (row["dy"] or 0) >= 2 else 0)
    if row["target"]:
        put("target", row["target"] / row["price"] - 1, (-.15, 0, .15, .4))
    put("rec", row["rec"], (2.5, 3.3, 3.8, 4.3))
    ago = lambda n: str((pd.Timestamp(asof) - pd.Timedelta(days=n)).date())
    if detail.get("reports"):
        put("moves", sum(r["move"] for r in detail["reports"] if r["d"] >= ago(45)), (-2.5, -.5, .5, 2.5))
    kinds = [x["k"] for x in detail.get("disc") or [] if x["d"] >= ago(60)]
    put("disc", sum(np.sign(k) for k in kinds), -2 if -2 in kinds else (-1.5, -.5, .5, 1.5))
    if row.get("news"):
        put("news", row["news"]["s"], (-60, -20, 20, 60))
    up = detail["fc"]["up"]
    put("m10", row["swing"]["parts"]["model"], (20, 40, 60, 80))
    put("m60", row["mid"]["parts"]["model"], (20, 40, 60, 80))
    put("up10", up["10"], (.43, .47, .51, .55))
    put("up60", up["60"], (.42, .47, .52, .57))
    put("ev10", row["swing"]["ev"], (-.012, -.005, 0, .008))
    put("ev60", row["mid"]["ev"], (-.03, -.01, .005, .03))
    votes = {g: [s for k, (_, s) in out.items() if INFO[k][0] == g] for g in ("fund", "street", "ai")}
    return out | {g: round(float(np.mean(v)) * 50) if len(v) >= (4 if g == "fund" else 2) else None for g, v in votes.items()}
