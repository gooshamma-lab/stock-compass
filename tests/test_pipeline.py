"""네트워크 없이 도는 검사. 가격은 난수로 만든 가짜이며 화면에는 쓰지 않는다."""
import numpy as np
import pandas as pd
import pytest

from pipeline import features as F, model as M, news, plan as P, run as R, sources as S, track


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


@pytest.fixture(scope="module")
def base():
    return fake()


def test_no_lookahead(base):
    """미래 가격을 바꿔도 과거 지표가 변하지 않아야 한다."""
    p, _ = base
    cut = 600
    q = {k: v.copy() for k, v in p.items()}
    for k in q:
        q[k].iloc[cut + 1:] *= 3
    a, b = F.compute(p), F.compute(q)
    for k in a:
        np.testing.assert_allclose(a[k][:cut + 1], b[k][:cut + 1], rtol=1e-3, atol=1e-4, err_msg=k)


def test_forward_return_uses_next_open(base):
    p, ks = base
    ds = M.Dataset(p, ks)
    r = ds.fwd(10)
    i = np.flatnonzero(np.isfinite(r))[1234]
    t, s = ds.t[i], ds.si[i]
    assert r[i] == pytest.approx(p["close"].iat[t + 10, s] / p["open"].iat[t + 1, s] - 1, rel=1e-4)
    assert np.isnan(r[ds.t + 10 >= len(ds.dates)]).all()


def test_finds_planted_edge_and_no_edge_in_noise():
    for edge, check in ((0.08, lambda x: x > 0.05), (0.0, lambda x: abs(x) < 0.05)):
        p, ks = fake(edge=edge, seed=3)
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
