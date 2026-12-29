"""가격, 거래량, 투자자별 수급으로 만드는 지표. 모든 값은 해당 날짜 종가까지의 정보만 쓴다."""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd

warnings.filterwarnings("ignore", category=RuntimeWarning)

# 이름 -> 화면 설명
LABELS = {
    "ret1": "1일 수익률", "ret5": "5일 수익률", "ret10": "10일 수익률", "ret20": "20일 수익률",
    "ret60": "60일 수익률", "ret120": "120일 수익률", "mom12_1": "12개월 모멘텀(최근 1개월 제외)",
    "ma5": "5일선 이격", "ma20": "20일선 이격", "ma60": "60일선 이격", "ma120": "120일선 이격",
    "ma20_60": "20일선과 60일선 간격", "rsi": "RSI(14)", "macd": "MACD 히스토그램", "bbp": "볼린저밴드 위치",
    "bbw": "볼린저밴드 폭", "atrp": "하루 평균 변동폭(ATR)", "vol20": "20일 변동성", "volr": "변동성 변화",
    "vr5": "거래량 증가(5일/60일)", "vr1": "당일 거래량 급증", "obv": "OBV 추세", "mfi": "자금흐름지수(MFI)",
    "stoch": "스토캐스틱", "hi52": "52주 고점 대비", "lo52": "52주 저점 대비", "clv": "종가 위치(5일)",
    "max20": "20일 내 최대 급등", "skew": "수익률 쏠림", "fr5": "외국인 지분율 변화(5일)",
    "fr20": "외국인 지분율 변화(20일)", "fr60": "외국인 지분율 변화(60일)", "liq": "거래대금",
    "mkt20": "시장 20일 수익률", "mkt60": "시장 60일 수익률", "mktvol": "시장 변동성", "breadth": "상승 추세 종목 비율",
}
MARKET = ["mkt20", "mkt60", "mktvol", "breadth"]
SPANS = (1, 5, 20, 60)
WHO = {"f": "외국인", "i": "기관", "p": "개인"}
FLOW = [f"{a}{n}" for a in WHO for n in SPANS] + [f"{a}pos" for a in WHO] + ["fi5", "fi20", "fi60"]
LABELS |= {f"{a}{n}": f"{w} 순매수({n}일)" for a, w in WHO.items() for n in SPANS} | {f"{a}pos": f"{w}이 산 날의 비율(20일)" for a, w in WHO.items()}
LABELS |= {f"fi{n}": f"외국인+기관 순매수({n}일)" for n in (5, 20, 60)}


# 점수를 만든 이유를 묶어 보여 줄 때 쓴다
GROUPS = {
    "추세": ("ret20", "ret60", "ret120", "mom12_1", "ma20", "ma60", "ma120", "ma20_60", "hi52", "lo52"),
    "단기 과열": ("ret1", "ret5", "ret10", "ma5", "rsi", "macd", "bbp", "stoch", "clv", "max20", "skew"),
    "흔들림": ("bbw", "atrp", "vol20", "volr"),
    "거래량": ("vr5", "vr1", "obv", "mfi", "liq"),
    "수급": ("fr5", "fr20", "fr60", *FLOW),
}


def rsi(c: pd.DataFrame, n: int = 14) -> pd.DataFrame:
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    return 100 * up / (up + dn)


def atr(h, l, c, n: int = 14) -> pd.DataFrame:
    pc = c.shift(1)
    tr = np.maximum(h - l, np.maximum((h - pc).abs(), (l - pc).abs()))
    return tr.ewm(alpha=1 / n, adjust=False, min_periods=n).mean()


def compute(p: dict[str, pd.DataFrame], keep: np.ndarray | None = None) -> dict[str, np.ndarray]:
    """지표별 (선택한 날짜 x 종목) 배열. 원시 값이며 순위 변환은 하지 않는다."""
    o, h, l, c, v, f = (p[k] for k in ("open", "high", "low", "close", "volume", "foreign"))
    out: dict[str, np.ndarray] = {}

    def put(name, df):
        a = df.to_numpy(dtype="float32")
        out[name] = a if keep is None else a[keep]

    for n in (1, 5, 10, 20, 60, 120):
        put(f"ret{n}", c / c.shift(n) - 1)
    put("mom12_1", c.shift(20) / c.shift(250) - 1)
    ma = {n: c.rolling(n).mean() for n in (5, 20, 60, 120)}
    for n, m in ma.items():
        put(f"ma{n}", c / m - 1)
    put("ma20_60", ma[20] / ma[60] - 1)
    put("rsi", rsi(c))
    a = atr(h, l, c)
    macd = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    put("macd", (macd - macd.ewm(span=9, adjust=False).mean()) / a)
    sd = c.rolling(20).std()
    put("bbp", (c - ma[20]) / (2 * sd))
    put("bbw", 4 * sd / ma[20])
    put("atrp", a / c)
    r = c.pct_change(fill_method=None)
    v20, v60 = r.rolling(20).std(), r.rolling(60).std()
    put("vol20", v20)
    put("volr", v20 / v60)
    vm = v.rolling(60).mean()
    put("vr5", v.rolling(5).mean() / vm)
    put("vr1", v / vm)
    signed = np.sign(r) * v
    put("obv", signed.rolling(20).sum() / v.rolling(20).sum())
    tp = (h + l + c) / 3
    mf = tp * v
    pos = mf.where(tp > tp.shift(1), 0).rolling(14).sum()
    put("mfi", 100 * pos / mf.rolling(14).sum())
    lo14, hi14 = l.rolling(14).min(), h.rolling(14).max()
    put("stoch", (c - lo14) / (hi14 - lo14))
    put("hi52", c / h.rolling(250, min_periods=200).max() - 1)
    put("lo52", c / l.rolling(250, min_periods=200).min() - 1)
    put("clv", ((2 * c - h - l) / (h - l)).rolling(5, min_periods=2).mean())
    put("max20", r.rolling(20).max())
    put("skew", r.rolling(20).skew())
    fr = f.where(f > 0).ffill(limit=5)
    for n in (5, 20, 60):
        put(f"fr{n}", fr - fr.shift(n))
    put("liq", (c * v).rolling(60, min_periods=40).median())
    return out


def flow_features(flow: dict[str, np.ndarray], keep: np.ndarray) -> dict[str, np.ndarray]:
    """투자자별 순매수가 전체 거래량에서 차지한 비율. 같은 날의 원래 거래량으로 나누므로 액면분할에 영향받지 않는다."""
    a = int(np.isfinite(flow["v"]).any(1).argmax())             # 수급 자료가 시작되는 날
    rows = keep[keep >= a]
    part = lambda n: max(1, int(n * .7))
    total = lambda x, n: pd.DataFrame(x[a:]).rolling(n, min_periods=part(n)).sum().to_numpy("float32")[rows - a]
    vol, got = {n: total(flow["v"], n) for n in SPANS}, {}
    for w in WHO:
        got |= {f"{w}{n}": total(flow[w], n) / vol[n] for n in SPANS}
        x = pd.DataFrame(flow[w][a:])
        got[f"{w}pos"] = (x > 0).astype("float32").where(x.notna()).rolling(20, min_periods=14).mean().to_numpy("float32")[rows - a]
    got |= {f"fi{n}": got[f"f{n}"] + got[f"i{n}"] for n in (5, 20, 60)}
    out = {}
    for k in FLOW:
        out[k] = np.full((len(keep), flow["v"].shape[1]), np.nan, "float32")
        out[k][keep >= a] = np.where(np.isfinite(got[k]), got[k], np.nan)
    return out


def universe_mask(liq: np.ndarray, close: np.ndarray, hist_ok: np.ndarray, top: int) -> np.ndarray:
    """그 시점의 거래대금 상위 종목만. 오늘의 우량주를 과거에 소급 적용하지 않기 위한 장치."""
    ok = np.isfinite(liq) & (close > 0) & hist_ok
    x = np.where(ok, liq, -np.inf)
    order = np.argsort(-x, axis=1)
    rank = np.empty_like(order)
    np.put_along_axis(rank, order, np.arange(x.shape[1])[None, :], axis=1)
    return ok & (rank < top)


def rank_rows(a: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """날짜별 순위를 -0.5 ~ 0.5로. 종목 간 비교만 남기고 시대별 수준 차이를 없앤다."""
    df = pd.DataFrame(np.where(mask & np.isfinite(a), a, np.nan))
    return (df.rank(axis=1, pct=True) - 0.5).to_numpy(dtype="float32")


def market_features(index_close: pd.Series, close: pd.DataFrame) -> pd.DataFrame:
    ic = index_close.reindex(close.index).ffill()
    r = ic.pct_change()
    m120 = close.rolling(120).mean()
    above = (close > m120).astype("float32").where(m120.notna())
    return pd.DataFrame({"mkt20": ic / ic.shift(20) - 1, "mkt60": ic / ic.shift(60) - 1,
                         "mktvol": r.rolling(20).std(), "breadth": above.mean(axis=1)}).astype("float32")
