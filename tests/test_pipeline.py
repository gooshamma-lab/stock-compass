"""네트워크 없이 도는 검사. 가격은 난수로 만든 가짜이며 화면에는 쓰지 않는다."""
import functools
import json
import pathlib
import re

import numpy as np
import pandas as pd
import pytest

from pipeline import features as F, forecast as Q, gauge as J, model as M, news, plan as P, run as R, signals as G, sources as S, story, track

ROOT = pathlib.Path(__file__).parents[1]


def fake(n=900, m=120, seed=0, edge=0.0):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2019-01-01", periods=n)
    mkt = rng.normal(0.0002, 0.008, n)
    r = mkt[:, None] + rng.normal(0, 0.02, (n, m))
    if edge:      # 최근 5일 하락한 종목이 다음 날 오르는 규칙을 심는다
        for t in range(6, n):
            past = r[t - 5:t].sum(0)
            r[t] -= edge * (past - past.mean())
    c = 20000 * np.exp(np.cumsum(r, 0))
    o = c * np.exp(rng.normal(0, 0.003, (n, m)))
    h, l = np.maximum(o, c) * 1.008, np.minimum(o, c) * 0.992
    v = rng.lognormal(12, 0.5, (n, m))
    f = 20 + np.cumsum(rng.normal(0, 0.05, (n, m)), 0)
    cols = [f"{i:05d}0" for i in range(m)]
    p = {k: pd.DataFrame(a, idx, cols).astype("float32") for k, a in dict(open=o, high=h, low=l, close=c, volume=v, foreign=f).items()}
    return p, pd.Series(2500 * np.exp(np.cumsum(mkt)), idx)


def later(p, cut):
    """cut일 다음 날부터 가격과 거래량을 마구 바꾼 사본."""
    rng, q = np.random.default_rng(9), {k: v.copy() for k, v in p.items()}
    x = np.exp(np.cumsum(rng.normal(0, 0.06, q["close"].iloc[cut + 1:].shape), 0)).astype("float32")
    for k in ("open", "high", "low", "close"):
        q[k].iloc[cut + 1:] *= x
    q["volume"].iloc[cut + 1:] *= rng.uniform(0.2, 5, x.shape).astype("float32")
    q["foreign"].iloc[cut + 1:] += 7
    return q


def flow_of(p, seed=1):
    """거래량의 일부를 외국인, 기관, 개인이 사고판 것으로 나눈 가짜 수급."""
    rng, v = np.random.default_rng(seed), p["volume"].to_numpy("float32")
    f, i = rng.normal(0, 0.1, v.shape) * v, rng.normal(0, 0.08, v.shape) * v
    return {k: x.astype("float32") for k, x in dict(f=f, i=i, p=-(f + i), v=v).items()}


def dataset(p, ks, seed=4):
    """점수를 난수로 채운 표본과 예상 범위 모델."""
    ds, rng = M.Dataset(p, ks), np.random.default_rng(seed)
    pct = {k: rng.random(len(ds.t)).astype("float32") for k in M.HORIZONS}
    return ds, Q.Forecast(ds, Q.vol_inputs(ds, p, ks), pct)


@pytest.fixture(scope="module")
def base():
    return fake()


# ---------------------------------------------------------------- 미래 자료가 섞이지 않는지
def test_no_lookahead(base):
    """미래 가격을 바꿔도 과거 지표가 변하지 않아야 한다."""
    p, _ = base
    cut = 600
    a, b = F.compute(p), F.compute(later(p, cut))
    for k in a:
        np.testing.assert_allclose(a[k][:cut + 1], b[k][:cut + 1], rtol=1e-3, atol=1e-4, err_msg=k)


def test_flows_use_only_the_past(base):
    p, _ = base
    rows, a = np.arange(0, 601, 5), flow_of(p)
    b = {k: x.copy() for k, x in a.items()}
    for x in b.values():
        x[601:] *= -7
    x, y = F.flow_features(a, rows), F.flow_features(b, rows)
    assert set(x) == set(F.FLOW)
    for k in x:
        np.testing.assert_allclose(x[k], y[k], rtol=1e-3, atol=1e-5, err_msg=k)
    raw = {**F.compute(p, rows), **x}
    for (k, _, u), (_, _, w) in zip(J.flows(p, rows, raw, a), J.flows(later(p, 600), rows, raw, b)):
        np.testing.assert_array_equal(u, w, err_msg=k)


def test_signals_use_only_the_past(base):
    p = later(base[0], 100)                # 갭과 거래량 급증이 나오도록 거칠게 움직인 가격
    c, rng = p["close"], np.random.default_rng(1)
    o = c.shift(1).fillna(c) * np.exp(rng.normal(0, 0.008, c.shape))      # 절반은 전날 종가 근처에서 시작해 몸통과 꼬리가 큰 봉
    wick = lambda: 1 + rng.exponential(0.015, c.shape)
    for k, x in {"open": o, "high": np.maximum(o, c) * wick(), "low": np.minimum(o, c) / wick()}.items():
        p[k].iloc[:, ::2] = x.iloc[:, ::2].astype("float32")
    a, b = G.detect(p), G.detect(later(p, 600))
    assert set(a) == set(G.INFO)
    for k in a:
        assert (a[k][:601] == b[k][:601]).all() and a[k][:601].any(), k


@pytest.mark.parametrize("span", ["d", "w", "m"])
def test_gauges_use_only_the_past(base, span):
    """주봉과 월봉은 그 주와 달이 끝난 날까지의 자료로만 판정한다."""
    p, ks = base
    ends = J.bars(p, span)[1]
    cut = int(ends[ends <= 700][-1])
    (x, at), (y, _) = J.bars(p, span), J.bars(later(p, cut), span)
    rows, year = np.arange(int((at <= cut).sum())), J.SPANS[span][1]
    pair = list(zip(J.chart(x, rows, year, ks), J.chart(y, rows, year, ks)))
    assert {a[0] for a, _ in pair} == {k for k, v in J.INFO.items() if v[0] in J.CHART}
    for (k, _, a), (_, _, b) in pair:
        np.testing.assert_array_equal(a, b, err_msg=k)
        assert set(np.unique(a)) <= {J.NONE, *J.STATES}, k


def test_forecast_uses_only_the_past(base):
    p, ks = base
    got = []
    for q in (p, later(p, 800)):
        ds, f = dataset(q, ks)
        f.fit(800)
        rows = np.flatnonzero(ds.t == ds.t[ds.t <= 800].max())[:4]
        assert (ds.t[f.lib[f.use]] + Q.DAYS <= 800).all()
        got.append([np.stack(x[:3]) for x in f.cases(rows, f.score[rows], 300)])
    np.testing.assert_allclose(got[0], got[1], rtol=1e-4, atol=1e-5)


def test_excess_starts_the_next_day(base):
    """초과수익은 판정 다음 날 시가부터 잰다."""
    p, _ = base
    ex = J.excess(p, np.ones(p["close"].shape, bool), 10)
    r = p["close"].to_numpy()[310] / p["open"].to_numpy()[301] - 1
    np.testing.assert_allclose(ex[300], r - r.mean(), atol=1e-5)
    assert np.isnan(ex[-10:]).all()


# ---------------------------------------------------------------- 예상 범위
def test_forecast_numbers_agree(base):
    """범위, 도달 확률, 기대수익이 같은 길에서 나와 서로 맞아야 한다."""
    p, ks = base
    ds, f = dataset(p, ks)
    f.fit(len(ds.dates) - 1)
    rows = np.flatnonzero(ds.t == len(ds.dates) - 1)[:4]
    wide = f.spread(rows)
    assert wide.shape == (4, Q.DAYS) and (wide > 0).all() and (np.diff(wide, axis=1) >= 0).all()
    plans = {"swing": (0.0, 0.08, -0.06, 10), "mid": (-0.02, 0.2, -0.15, 45)}
    for c, h, l, cases in f.cases(rows, f.score[rows], 600):
        d = Q.describe(ds, c, h, l, cases, plans)
        fan = np.array(d["fan"])
        assert fan.shape == (len(Q.FAN), Q.DAYS) and (np.diff(fan, axis=0) >= 0).all()
        for x in d["plan"].values():
            assert (np.diff(x["win"]) >= 0).all() and (np.diff(x["lose"]) >= 0).all() and x["win"][-1] + x["lose"][-1] <= 1001
        x = d["plan"]["swing"]
        win, lose = x["win"][-1] / 1000, x["lose"][-1] / 1000
        assert x["ev"] == pytest.approx(win * (np.exp(0.08) - 1 - M.COST) + lose * (np.exp(-0.06) - 1 - M.COST) + (1 - win - lose) * x["rest"], abs=2e-3)
        assert d["plan"]["mid"]["fill"] < 1 and abs(sum(s["p"] for s in d["scenes"]) - 1) < 0.1
        for s in d["scenes"]:
            o, hi, lo, cl = (np.array(s[k]) for k in "ohlc")
            assert (lo <= np.minimum(o, cl) + 1).all() and (hi >= np.maximum(o, cl) - 1).all()


def test_forecast_range_holds_in_unseen_years():
    """난수로 움직이는 종목에서 80% 범위는 열에 여덟, 50% 범위는 절반을 담아야 한다."""
    p, ks = fake(n=1500, m=150, seed=5)
    _, f = dataset(p, ks)
    v = Q.validate(f, lambda r: [(0.0, 0.08, -0.06, 10), (0.0, 0.2, -0.15, 45)], [(2022, 2023)], n=800)
    assert all(abs(x - 0.8) < 0.07 for x in v["in80"]) and all(abs(x - 0.5) < 0.08 for x in v["in50"]), v
    assert all(abs(b["p"] - b["y"]) < 0.12 for b in v["bins"] if b["n"] >= 300), v["bins"]


def test_follow_rules():
    flat = [0.0] * 8

    def go(h, l, plan=(0.0, 0.1, -0.05, 5), c=flat):
        r, w, s = P.follow(*(np.array(x)[None] for x in (c, h, l)), plan)
        return r[0], w[0], s[0]
    at = lambda i, v: [v if j == i else 0.0 for j in range(8)]
    assert go(at(2, 0.12), flat) == (pytest.approx(np.exp(0.1) - 1 - M.COST), 2, 999)
    assert go(flat, at(2, -0.06)) == (pytest.approx(np.exp(-0.05) - 1 - M.COST), 999, 2)
    assert go(at(2, 0.12), at(2, -0.06))[1:] == (999, 2)                          # 같은 날 둘 다 닿으면 손절
    assert go(at(6, 0.2), flat) == (pytest.approx(-M.COST), 999, 999)             # 보유 기간이 지난 뒤는 세지 않는다
    dip = (-0.02, 0.1, -0.08, 5)
    assert np.isnan(go(at(1, 0.3), flat, dip)[0])                                 # 매수가까지 내려오지 않으면 사지 않은 것
    assert go(at(1, 0.3), at(1, -0.03), dip)[1] == 999                            # 매수 당일 고가는 무시
    assert go([0, 0, 0, 0.3, 0, 0, 0, 0], at(1, -0.03), dip)[1] == 3


# ---------------------------------------------------------------- 다섯 단계 판정
def test_levels():
    assert J.cut([29, 30, 50, 69, 70, np.nan], (30, 40, 45, 55, 60, 70)).tolist() == [-3, -2, 0, 2, 3, J.NONE]
    assert J.cut([-0.6, -0.5, 0, 0.1, 0.5], (-0.5, -0.1, 0.1, 0.5)).tolist() == [-2, -1, 0, 1, 2]
    one = lambda *v: [np.array([[x]], "int8") for x in v]
    assert J.blend(one(2, 3, J.NONE))[0, 0] == pytest.approx(0.5)                 # 과매수는 0으로 센다
    assert np.isnan(J.blend(one(2, J.NONE))[0, 0])                                # 자료가 절반뿐이면 판정하지 않는다


def test_verdict_needs_score_and_expectation():
    v = lambda s, e, k="swing": int(J.verdict(s, e, k))
    assert [v(85, 0.01), v(85, 0.003), v(85, -0.01)] == [2, 1, 0]
    assert [v(70, 0.01), v(50, 0.01), v(50, -0.01)] == [1, 0, 0]
    assert [v(30, -0.01), v(30, 0.01), v(10, -0.02)] == [-1, 0, -2]
    assert [v(85, 0.008, "mid"), v(85, 0.012, "mid")] == [1, 2]


def test_track_record_finds_planted_effect():
    rng = np.random.default_rng(2)
    level = rng.integers(-2, 3, (400, 60)).astype("int8")
    ex = {h: (level * 0.01 + rng.normal(0, 0.05, level.shape)).astype("float32") for h in J.HOLD}
    got = J.Track(ex, np.arange(400) * 5)(level)
    assert got[0] is None and got[6] is None                                      # 과매도, 과매수는 나온 적이 없다
    assert [round(x[1], 2) for x in got[1:6]] == [-0.02, -0.01, 0.0, 0.01, 0.02] and got[5][2] > 3 > abs(got[3][2])


def test_choose_keeps_only_strong_buys():
    bucket = lambda a, b: {"test": {"avg": a}, "train": {"avg": b}}
    spec = {"buckets": {"low": bucket(0.01, 0.01), "mid": bucket(0.01, 0.01), "high": bucket(0.01, -0.01)}}
    row = lambda c, lv=2, model=95, vol="mid", score=90, **k: {"code": c, "price": 5000, "cap": 5e11, "chg": 0.01, "atrp": 0.03, "news": None, "fund": 50,
                                                              "swing": {"lv": lv, "score": score, "parts": {"model": model}, "plan": {"vol": vol}}, **k}
    rows = [row("A"), row("B", score=99), row("C", lv=1), row("D", model=80), row("E", vol="high"), row("F", cap=5e10), row("G", chg=0.2), row("H", atrp=0.001), row("I", news={"s": -60})]
    assert R.choose(rows, spec, "swing") == ["B", "A"]


def test_forward_return_uses_next_open(base):
    p, ks = base
    ds = M.Dataset(p, ks)
    r = ds.fwd(10)
    i = np.flatnonzero(np.isfinite(r))[1234]
    t, s = ds.t[i], ds.si[i]
    assert r[i] == pytest.approx(p["close"].iat[t + 10, s] / p["open"].iat[t + 1, s] - 1, rel=1e-4)
    assert np.isnan(r[ds.t + 10 >= len(ds.dates)]).all()


def test_finds_planted_edge_and_no_edge_in_noise():
    for edge, check in ((0.08, lambda x: x > 0.035), (0.0, lambda x: abs(x) < 0.035)):      # 300종목이면 우연의 표준오차가 0.01쯤이다
        p, ks = fake(m=300, edge=edge, seed=3)
        ds = M.Dataset(p, ks)
        sc = M.walk_forward(ds, 2021)["swing"]
        ok = np.isfinite(sc)
        r = ds.fwd(10)
        ic = pd.DataFrame({"d": ds.di, "s": sc, "r": r})[ok].dropna().groupby("d").apply(lambda x: x.s.corr(x.r, "spearman"), include_groups=False).mean()
        assert check(ic), (edge, ic)


def sim(bars, stop, target, hold=5):
    a = np.array(bars, float)[None]
    return [x[0] for x in P.simulate(a[..., 0], a[..., 1], a[..., 2], a[..., 3], np.array([100.0]), np.array([0]),
                                     np.array([stop]), np.array([target]), hold)]


def test_simulate_rules():
    flat = [100, 101, 99, 100]
    r, d, s, t = sim([flat, [100, 120, 90, 110], flat, flat, flat], 95, 115)
    assert s and not t and d == 2 and r == pytest.approx(-0.05 - M.COST)          # 같은 날 둘 다 닿으면 손절
    r, d, s, t = sim([flat, [85, 90, 80, 88], flat, flat, flat], 95, 115)
    assert s and r == pytest.approx(-0.15 - M.COST)                               # 갭 하락은 시가 체결
    r, d, s, t = sim([[100, 130, 99, 100], flat, flat, flat, flat], 95, 115)
    assert not t and d == 5 and r == pytest.approx(-M.COST)                       # 매수 당일 고가는 무시
    r, d, s, t = sim([flat, [118, 125, 117, 120], flat, flat, flat], 95, 115)
    assert t and r == pytest.approx(0.18 - M.COST)


def test_ticks():
    assert P.to_tick(71_234) == 71_200 and P.to_tick(71_234, True) == 71_300
    assert P.to_tick(1999.5) == 1999 and P.to_tick(612_300) == 612_000


def test_parse_sise():
    t = '\n [["날짜", "시가", "고가", "저가", "종가", "거래량", "외국인소진율"],\n["20240102", 1, 3, 1, 2, 10, 5.5],\n["20240103", 0, 0, 0, 2, 0, null]\n]\n'
    d = S.parse_sise(t)
    assert list(d["close"]) == [2, 2] and d.index[0] == pd.Timestamp("2024-01-02")
    assert S.parse_sise("<html>") is None


def test_num():
    assert S.num("1조 2,345억") == 1.2345e12 and S.num("3,210억") == 3.21e11
    assert S.num("-1,234.5") == -1234.5 and S.num("-") is None and S.num("12.3%") == 12.3


def test_news_parse_rejects_bad_rows():
    txt = '[{"code":"005930","score":250,"reason":"x"},{"code":"999999","score":5,"reason":"y"},{"code":"000660","score":"높음"}]'
    assert news.parse(txt, {"005930", "000660"}) == {"005930": {"s": 100, "r": "x"}}
    assert news.parse('{"items":' + txt + '}', {"005930"}) == {"005930": {"s": 100, "r": "x"}}
    assert news.parse("not json", {"1"}) == {} and news.parse("{}", {"1"}) == {}


def test_track_settles():
    idx = pd.bdate_range("2024-01-01", periods=5)
    df = pd.DataFrame({"open": [100, 100, 100, 100, 100], "high": [101, 101, 101, 121, 101], "low": [99, 98, 97, 99, 99], "close": [100] * 5}, index=idx, dtype=float)
    rec = {"date": "2024-01-01", "h": "swing", "code": "A", "close": 100, "buy": 98, "stop": 90, "sell": 118, "hold": 10, "status": "wait"}
    r = track.settle(rec, df)
    assert r["status"] == "target" and r["ret"] == pytest.approx(118 / 98 - 1 - M.COST, abs=1e-3) and r["in"] == "2024-01-02"
    assert track.settle({**rec, "buy": 50, "stop": 40}, df)["status"] == "missed"


def test_track_same_day_rerun_replaces():
    old = [{"date": "2024-01-01", "h": "swing", "code": "A", "status": "wait"}, {"date": "2023-12-28", "h": "swing", "code": "B", "status": "target", "ret": 0.1}]
    new = [{"date": "2024-01-01", "h": "swing", "code": "C", "status": "wait"}]
    panel = {k: pd.DataFrame() for k in ("open", "high", "low", "close")}
    assert [r["code"] for r in track.update(old, new, panel, "2024-01-01")] == ["B", "C"]


def test_official_change_only_for_the_same_day():
    info = pd.DataFrame({"rate": [-4.41, 1.0, np.nan], "traded": ["2026-12-28", "2026-12-24", "2026-12-28"]}, index=["A", "B", "C"])
    assert R.official_change(info, "2026-12-28") == {"A": -0.0441}
    assert R.official_change(info.drop(columns="rate"), "2026-12-28") == {}


def test_split_volume_is_adjusted():
    idx = pd.bdate_range("2018-03-01", periods=60)
    v = np.r_[np.full(30, 1000.0), np.zeros(3), np.full(27, 50000.0)]
    f = pd.DataFrame({"close": 100.0, "volume": v}, idx)
    days = S.suspects(f)
    assert days == [str(idx[33].date())]
    g = S.adjust_volume(f, days, [(days[0], 50.0)])
    assert g["volume"].iloc[0] == 50000 and g["volume"].iloc[-1] == 50000
    assert S.adjust_volume(f, days, [("2010-01-01", 50.0)])["volume"].iloc[0] == 1000   # 날짜가 다르면 건드리지 않는다


def test_trailing_four_quarters():
    q = {"years": ["a", "b", "c", "d", "e", "f"], "est": [False] * 5 + [True], "revenue": [1, 10, 20, 30, 40, 999], "op": [1, 1, 2, 3, 4, 99],
         "net": [0, 1, 1, 1, 1, 9], "eps": [0, 5, 5, 5, 5, 9], "roe": [1, 2, 3, 4, 5, None], "debt": [9, 8, 7, 6, 5, None], "bps": [1, 2, 3, 4, 50, 60]}
    t = S.trailing(q)
    assert t["revenue"] == 100 and t["opm"] == 10 and t["eps"] == 20 and t["bps"] == 50 and t["roe"] == 5 and t["at"] == "e"
    assert S.trailing({**q, "est": [False] * 3 + [True] * 3}) is None


# ---------------------------------------------------------------- 글과 화면
def test_words():
    assert story.signed(-0.0004) == "0.0%" and story.signed(-0.0126) == "−1.3%" and story.signed(0.0126) == "+1.3%"
    assert story.josa("삼성전자", "은", "는") == "삼성전자는" and story.josa("현대건설", "은", "는") == "현대건설은" and story.josa("NAVER", "은", "는") == "NAVER은"
    assert story.eok(12345) == "1조 2,345억원" and story.eok(-200) == "200억원"
    for k in [*F.LABELS]:
        if k not in F.MARKET:
            assert all(story.state(k, v, h).strip() for v in (0.03, -0.03) for h in (True, False)), k


def test_disclosure_titles():
    assert S.weigh("횡령ㆍ배임 혐의 발생") == -2 and S.weigh("유상증자 결정") == -1 and S.weigh("단일판매ㆍ공급계약 체결") == 1
    assert S.weigh("투자경고종목 지정해제") == 0 and S.weigh("자회사의 주요경영사항(유상증자 결정)") == 0


def test_company_table():
    rows = [x.split("\t") for x in (ROOT / "pipeline/companies.tsv").read_text("utf-8").splitlines() if x]
    assert all(len(r) == 3 and re.fullmatch(r"\w{6}", r[0]) and 5 <= len(r[2]) <= 90 for r in rows)
    assert len({r[0] for r in rows}) == len(rows) > 500


def test_screen_shares_constants_with_pipeline():
    t = (ROOT / "src/lib.ts").read_text("utf-8")
    assert [float(x) for x in re.search(r"FAN = \[(.*?)\]", t)[1].split(",")] == list(Q.FAN)
    assert int(re.search(r"const SHARD = (\d+)", t)[1]) == R.SHARD and float(re.search(r"const COST = ([\d.]+)", t)[1]) == M.COST


class Net:
    """네트워크 대신 쓰는 가짜 자료. 종목 셋 가운데 하나는 자료가 없다."""

    def __init__(self, p):
        self.p, self.codes = p, list(p["close"].columns)

    def flow(self, want, dates, codes):
        return {k: np.where(want, x, np.nan).astype("float32") for k, x in flow_of(self.p).items()}

    def stocks(self, codes):
        day = str(self.p["close"].index[-3].date())
        fin = {"years": ["2022.12", "2023.12", "2024.12", "2025.12"], "est": [False] * 3 + [True], "revenue": [1000, 1100, 1300, 1500], "op": [100, 120, -15, 20], "net": [80, 90, -12, 15],
               "opm": [10.0, 10.9, -1.2, 1.3], "roe": [9.0, 9.5, -5.5, 3.0], "debt": [60.0, 70.0, 160.0, None], "eps": [900, 1000, -300, 400], "bps": [15000, 16000, 15500, 15900], "dps": [300, 300, None, None], "ttm": None}
        full = {"fin": fin, "news": [{"t": "시험 소식", "s": "시험신문", "d": day, "u": None}], "opinion": {"target": 30000.0, "rec": 4.1, "at": day, "cper": 12.0, "dy": None, "own": 30.0},
                "reports": [{"t": "시험 리포트", "s": "시험증권", "d": day, "id": 1, "move": 1}], "disc": [{"t": "유상증자 결정", "d": day, "k": -1, "id": 2}]}
        grave = {**full, "disc": [{"t": "감사의견 거절", "d": day, "k": -2, "id": 3}]}
        return {c: [full, {}, grave][int(c[:5]) % 3] for c in codes}

    def groups(self):
        cut = lambda n, name: [{"no": i, "name": f"{name}{i}", "chg": 0.0, "codes": self.codes[i::n]} for i in range(1, n)]
        return cut(9, "업종"), cut(12, "테마")

    def products(self):
        return {self.codes[0]: "시험 장비"}

    def investors(self, days):
        return {"KOSPI": [{"d": d, "p": 100, "f": -300, "i": 200} for d in days], "KOSDAQ": []}

    def macro(self):
        return [{"name": "S&P 500", "close": 5000.0, "chg": -0.0001, "series": [1.0, 2.0]}]


def test_whole_run(tmp_path, monkeypatch):
    """가짜 자료로 처음부터 끝까지 돌려, 화면이 읽는 파일이 빠짐없이 나오는지 본다."""
    p, ks = fake(n=1700, m=150, edge=0.05, seed=6)
    monkeypatch.setattr(Q, "validate", functools.partial(Q.validate, n=300))
    monkeypatch.setattr(M, "TURNS", 2)
    monkeypatch.setattr(M, "CHECKS", 1)
    codes, day = list(p["close"].columns), str(p["close"].index[-1].date())
    info = pd.DataFrame({"code": codes, "name": [f"종목{c}" for c in codes], "market": ["KOSPI", "KOSDAQ"] * 75, "marcap": np.linspace(5e10, 9e13, 150), "rate": 1.5, "traded": day})
    bars = pd.DataFrame({"open": ks, "high": ks * 1.01, "low": ks * 0.99, "close": ks, "volume": 1e6}).astype(float)
    R.save(tmp_path, *R.build(p, {"KOSPI": bars, "KOSDAQ": bars * 0.3}, info, Net(p), tmp_path, 2021))

    read = lambda f: json.loads((tmp_path / f).read_text("utf-8"), parse_constant=lambda x: pytest.fail(f"{f}: {x}"))
    s, guide, history = read("summary.json"), read("gauge.json"), read("history.json")
    assert s["asOf"] == day and len(s["stocks"]) == 150 and s["ai"] is False and s["story"]["parts"] and s["valid"]["in80"] and s["rewind"]["n"] == 150
    detail = {c: x for f in (tmp_path / "stocks").glob("*.json") for c, x in read(f"stocks/{f.name}").items()}
    assert list(detail) and set(detail) == {r["code"] for r in s["stocks"]}
    for i, r in enumerate(s["stocks"]):
        assert r["code"] in read(f"stocks/{i // R.SHARD}.json") and (r["about"] or r["sector"] is None) and len(r["g"]) == 7
        d = detail[r["code"]]
        for k in M.HORIZONS:
            v, plan = r[k], r[k]["plan"]
            assert v["lv"] in (-2, -1, 0, 1, 2) and 0 <= v["score"] <= 100 and plan["stop"] < plan["buy"] < plan["sell"] and plan["buy"] < r["price"] * 1.002       # 가짜 종가는 호가 단위에 맞지 않아 조금 넘을 수 있다
            assert len(d["say"][k]["score"]) >= 3 and len(d["say"][k]["price"]) >= 4
        words = json.dumps([d["say"], d["points"], s["story"]], ensure_ascii=False)
        assert not re.search(r"nan|None|inf|\{|-\d", re.sub(r'[{}]|"k": "\w+"', "", words)), words
        assert set(d["g"]) == {"d", "w", "m", "flow", "co"} and {x for g in d["g"].values() for x in g} <= {*guide["info"], *guide["groups"], "all"}
        if int(r["code"][:5]) % 3 == 2:                    # 상장 자격과 관련된 공시가 있으면 매수로 판정하지 않는다
            assert max(r["swing"]["lv"], r["mid"]["lv"]) <= 0
    by = {r["code"]: r for r in s["stocks"]}
    assert s["picks"]["swing"] or s["picks"]["mid"]
    for k, got in s["picks"].items():
        assert all(by[c][k]["lv"] == 2 and by[c][k]["parts"]["model"] >= 90 for c in got)
        assert [by[c][k]["score"] for c in got] == sorted((by[c][k]["score"] for c in got), reverse=True)
    assert {(x["h"], x["code"]) for x in history} == {(k, c) for k, got in s["picks"].items() for c in got}
