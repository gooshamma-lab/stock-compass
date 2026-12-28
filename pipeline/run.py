"""전체 파이프라인: 수집 -> 학습 -> 검증 -> 추천 -> public/data 에 JSON 저장.

사용법: python -m pipeline.run [--start 20050101] [--out public/data] [--limit N]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from . import analog, features as F, market, model as M, plan as P, sources as S, track
from .news import Gemini

SHOW = 400            # 화면에 보여 줄 종목 수 (거래대금 상위)
WEIGHTS = {"swing": {"chart": .60, "flow": .20, "news": .15, "fund": .05},
           "mid": {"chart": .50, "flow": .15, "news": .10, "fund": .25}}
MIN_CAP = 1e11        # 추천 최소 시가총액 1,000억원
PICKS = 10
SHARD = 20            # src/lib.ts의 SHARD와 같아야 한다
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.1f}s]", *a, flush=True)


def clean(x):
    if isinstance(x, dict):
        return {str(k): clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(v) for v in x]
    if isinstance(x, np.integer):
        return int(x)
    if isinstance(x, (float, np.floating)):
        return float(x) if np.isfinite(x) else None
    if isinstance(x, np.bool_):
        return bool(x)
    return x


def dump(path: pathlib.Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean(obj), ensure_ascii=False, separators=(",", ":"), allow_nan=False), "utf-8")


def ranks(x: dict[str, float | None], reverse: bool = False) -> dict[str, float]:
    s = pd.Series({k: v for k, v in x.items() if v is not None and np.isfinite(v)}, dtype=float)
    r = s.rank(pct=True) * 100
    return (100 - r if reverse else r).to_dict()


def last_actual(fin: dict | None, key: str):
    """추정치가 아닌 최근 값과 비교할 이전 값. 최근 4개 분기 합계가 있으면 그것을 최근 값으로 쓴다."""
    if not fin or key not in fin:
        return None, None
    v = [x for x, e in zip(fin[key], fin["est"]) if not e and x is not None]
    ttm, years = fin.get("ttm") or {}, [y for y, e in zip(fin["years"], fin["est"]) if not e]
    if ttm.get(key) is not None and years and ttm["at"] > years[-1]:
        v.append(ttm[key])
    return (v[-1] if v else None), (v[-2] if len(v) > 1 else None)


def fair_value(fin: dict | None, need: float = 0.09, fade: float = 0.9) -> int | None:
    """잔여이익모델(S-RIM). 초과이익이 해마다 10%씩 줄어든다고 가정한 주당 가치."""
    bps, _ = last_actual(fin, "bps")
    if not bps or bps <= 0:
        return None
    roe, _ = last_actual(fin, "roe")
    if roe is None:
        return None
    roe = np.clip(roe / 100, -0.3, 0.35)
    v = bps * (1 + (roe - need) * fade / (1 + need - fade))
    return P.to_tick(v) if v > 0 else None


def fund_scores(fins: dict[str, dict | None], price: dict[str, float]) -> dict[str, dict]:
    g = {k: {} for k in ("roe", "opm", "debt", "growth", "opg", "value", "cheap")}
    for c, f in fins.items():
        if not f:
            continue
        rev, rev0 = last_actual(f, "revenue")
        op, op0 = last_actual(f, "op")
        eps, _ = last_actual(f, "eps")
        bps, _ = last_actual(f, "bps")
        g["roe"][c] = last_actual(f, "roe")[0]
        g["opm"][c] = last_actual(f, "opm")[0]
        g["debt"][c] = last_actual(f, "debt")[0]
        g["growth"][c] = rev / rev0 - 1 if rev and rev0 and rev0 > 0 else None
        g["opg"][c] = (op - op0) / abs(op0) if op is not None and op0 else None
        g["value"][c] = eps / price[c] if eps is not None else None
        g["cheap"][c] = bps / price[c] if bps is not None else None
    r = {k: ranks(v, reverse=k == "debt") for k, v in g.items()}
    out = {}
    for c in fins:
        prof = [r[k][c] for k in ("roe", "opm") if c in r[k]]
        grow = [r[k][c] for k in ("growth", "opg") if c in r[k]]
        val = [r[k][c] for k in ("value", "cheap") if c in r[k]]
        safe = [r["debt"][c]] if c in r["debt"] else []
        parts = {n: float(np.mean(x)) for n, x in (("profit", prof), ("growth", grow), ("value", val), ("safety", safe)) if x}
        if len(parts) >= 2:
            out[c] = {"score": float(np.mean(list(parts.values()))), **parts}
    return out


def cone(tables: dict, pct_s: float, pct_m: float, sigma: float) -> dict:
    """1~60거래일 뒤 예상 범위. 비슷한 점수였던 과거 종목들의 실제 분포에서 가져온다."""
    days = np.arange(1, 61)
    q = np.array([tables[h][min(9, int((pct_s if h <= 10 else pct_m) * 10))]["q"] for h in M.GRID])
    z = np.column_stack([np.interp(days, M.GRID, q[:, j]) for j in range(5)])
    x = np.exp(z * sigma * np.sqrt(days)[:, None])
    pick = [d for d in days if d <= 20 or d % 5 == 0]
    return {"d": [int(d) for d in pick], **{n: [round(float(x[d - 1, j]), 4) for d in pick]
                                              for j, n in enumerate(("p10", "p25", "p50", "p75", "p90"))}}


def official_change(info: pd.DataFrame, date: str) -> dict[str, float]:
    """거래소 기준 등락률. 2026-09-14 애프터마켓이 열린 뒤로 일봉의 종가는 저녁 8시 가격인데,
    등락률은 정규장 종가를 기준으로 삼으므로 일봉끼리 나누면 공식 수치와 달라진다."""
    if "rate" not in info:
        return {}
    x = info[(info["traded"] == date) & info["rate"].notna()]["rate"]
    return {c: round(float(v) / 100, 4) for c, v in x.items()}


def choose(stocks: list[dict], spec: dict, k: str) -> list[str]:
    """추천 기준. 매매 규칙을 검증한 집단(차트 점수 상위 10%)과 같은 조건에서 고르고, 확인 기간 성적이 마이너스인 성격은 뺀다."""
    def ok(r):
        t, p = spec["buckets"][r[k]["plan"]["vol"]]["test"], r[k]["parts"]
        return (p["chart"] >= 90 and r["price"] >= 1000 and (r["cap"] or 0) >= MIN_CAP and r["chg"] < 0.15 and (t.get("avg") or 0) > 0
                and r["atrp"] >= 0.01                       # 공개매수 등으로 가격이 묶인 종목 제외
                and (r["news"] or {}).get("s", 0) > -40 and (k == "swing" or (p["fund"] or 0) >= 30))
    return [r["code"] for r in sorted(filter(ok, stocks), key=lambda r: -r[k]["score"])][:PICKS]


def records(stocks: list[dict], picks: dict[str, list[str]], date: str) -> list[dict]:
    by = {r["code"]: r for r in stocks}
    return [{"date": date, "h": k, "code": c, "name": by[c]["name"], "close": by[c]["price"], "score": by[c][k]["score"], "status": "wait",
             **{a: by[c][k]["plan"][a] for a in ("buy", "stop", "sell", "hold")}} for k in picks for c in picks[k]]


def reasons(contrib: np.ndarray, names: list[str], raw: dict, i: int, s: int) -> list[dict]:
    """모델이 이 종목 점수를 올리거나 내린 가장 큰 이유."""
    out = []
    for j in np.argsort(-np.abs(contrib[:-1])):
        n = names[j]
        if n in F.MARKET:
            continue
        out.append({"k": n, "t": F.LABELS[n], "w": round(float(contrib[j]), 4), "v": round(float(raw[n][i, s]), 4)})
        if len(out) == 6:
            break
    return out


def build(panel, kospi, kosdaq, meta: pd.DataFrame, extras, out: pathlib.Path, first_year: int, gemini: Gemini | None = None):
    """extras(codes) -> {code: {"fin", "flows", "news"}}"""
    ds = M.Dataset(panel, kospi)
    log("표본", len(ds.t), "행 /", len(ds.codes), "종목 /", ds.dates[0].date(), "~", ds.dates[-1].date())
    scores = M.walk_forward(ds, first_year)
    log("워크포워드 검증 완료")
    pct = {k: M.pct_by_date(ds, v) for k, v in scores.items()}
    oos = np.isfinite(scores["swing"])
    t_oos = np.unique(ds.t[oos])
    split = int(t_oos[int(len(t_oos) * 0.6)])
    tables = M.range_tables(ds, pct, oos)
    cover = M.coverage(ds, pct, M.range_tables(ds, pct, oos & (ds.t + 60 < split)), oos & (ds.t >= split))
    evals = {k: M.evaluate(ds, pct[k], scores[k], h, kospi) for k, h in M.HORIZONS.items()}
    plans = {k: P.optimise(ds, pct[k], k, split) for k in M.HORIZONS}
    for k in M.HORIZONS:
        evals[k]["cover"] = cover[k]
        evals[k]["plan"] = plans[k]
    log("백테스트, 매매 규칙 완료")

    # 전체 데이터로 다시 학습해 오늘을 예측
    T = len(ds.rows) - 1
    now = ds.di == T
    sidx = ds.si[now]
    today, contrib, imp = {}, {}, {}
    for k, h in M.HORIZONS.items():
        y = ds.label(h)
        m = M.fit(ds.X[np.isfinite(y)], y[np.isfinite(y)], 0)
        s = m.predict(ds.X[now])
        today[k] = pd.Series(s).rank(pct=True).to_numpy()
        contrib[k] = m.predict(ds.X[now], pred_contrib=True)
        g = m.feature_importance("gain")
        imp[k] = [{"t": F.LABELS[ds.names[j]], "v": round(float(g[j] / g.sum()), 4)} for j in np.argsort(-g)[:10]]
    log("오늘 예측 완료", int(now.sum()), "종목")

    info = meta.set_index("code")
    liq = ds.raw["liq"][T, sidx]
    order = [i for i in np.argsort(-liq) if ds.codes[sidx[i]] in info.index][:SHOW]
    codes = [str(ds.codes[sidx[i]]) for i in order]
    ex = extras(codes)
    log("재무, 수급, 뉴스 수집 완료")
    price = {c: float(ds.C[-1, sidx[i]]) for c, i in zip(codes, order)}
    fins = {c: ex[c].get("fin") for c in codes}
    fscore = fund_scores(fins, price)
    f5, f20 = {}, {}
    for c in codes:
        fl, cap = ex[c].get("flows") or [], info.at[c, "marcap"]
        if len(fl) >= 5 and cap:
            tot = [(x["f"] or 0) + (x["i"] or 0) for x in fl]
            f5[c], f20[c] = sum(tot[-5:]) * price[c] / cap, sum(tot[-20:]) * price[c] / cap
    r5, r20 = ranks(f5), ranks(f20)
    ai = {}
    if gemini and gemini.ready:
        ai = gemini.score({c: {"name": info.at[c, "name"], "news": [n["t"] for n in ex[c].get("news") or []]} for c in codes})
        log("뉴스 AI 분석", len(ai), "종목")
    twins = analog.find(ds, np.array([sidx[i] for i in order]))
    log("닮은꼴 차트 완료")

    names_all = info["name"].to_dict()
    date = str(ds.dates[-1].date())
    stocks, details = [], {}
    official = official_change(info, date)
    fidx = {n: j for j, n in enumerate(ds.names)}
    for c, i in zip(codes, order):
        s = int(sidx[i])
        close, prev = price[c], float(ds.C[-2, s])
        atrp, sig = float(ds.raw["atrp"][T, s]), float(ds.sigma[now][i])
        flow = {"swing": r5.get(c), "mid": r20.get(c)}
        row = {"code": c, "name": info.at[c, "name"], "market": info.at[c, "market"], "price": round(close),
               "chg": official.get(c, round(close / prev - 1, 4)), "cap": info.at[c, "marcap"], "liq": float(liq[i]), "atrp": round(atrp, 4),
               "spark": [round(float(x)) for x in ds.C[-40::2, s]]}
        for k in M.HORIZONS:
            p = float(today[k][i])
            parts = {"chart": p * 100, "flow": flow[k], "news": 50 + ai[c]["s"] / 2 if c in ai else None,
                     "fund": fscore.get(c, {}).get("score")}
            have = {n: v for n, v in parts.items() if v is not None}
            w = {n: WEIGHTS[k][n] for n in have}
            total = sum(have[n] * w[n] for n in have) / sum(w.values())
            tb = tables[M.HORIZONS[k]][min(9, int(p * 10))]
            med = float(np.exp(tb["q"][2] * sig * np.sqrt(M.HORIZONS[k])) - 1)
            row[k] = {"score": round(total), "parts": {n: None if v is None else round(v) for n, v in parts.items()},
                      "up": tb["up"], "exp": round(tb["mean"], 4), "med": round(med, 4), "plan": P.levels(close, atrp, plans[k])}
        fv = fair_value(fins[c])
        fin = fins[c] or {}
        eps, bps = last_actual(fin, "eps")[0], last_actual(fin, "bps")[0]
        row |= {"fair": fv, "per": round(close / eps, 1) if eps and eps > 0 else None, "pbr": round(close / bps, 2) if bps and bps > 0 else None,
                "roe": last_actual(fin, "roe")[0], "news": ai.get(c)}
        stocks.append(row)
        n = 250
        rng = slice(-n, None)
        details[c] = {"d": [str(x.date()) for x in ds.dates[rng]],
                      **{a: [None if not np.isfinite(x) else round(float(x)) for x in arr[rng, s]]
                         for a, arr in (("o", ds.O), ("h", ds.H), ("l", ds.L), ("c", ds.C), ("v", ds.V))},
                      "cone": cone(tables, float(today["swing"][i]), float(today["mid"][i]), sig),
                      "tech": {k: round(float(ds.raw[k][T, s]), 4) for k in
                               ("rsi", "bbp", "atrp", "ma20", "ma60", "ma120", "macd", "vr5", "hi52", "lo52", "mfi", "stoch", "fr20")},
                      "why": {k: reasons(contrib[k][i], ds.names, ds.raw, T, s) for k in M.HORIZONS},
                      "twins": twins.get(s), "fin": fins[c], "fund": fscore.get(c), "flows": ex[c].get("flows"), "news": ex[c].get("news")}
        if details[c]["twins"]:
            for x in details[c]["twins"]["cases"]:
                x["name"] = names_all.get(x["code"], x["code"])
    del fidx

    picks = {k: choose(stocks, plans[k], k) for k in M.HORIZONS}

    hist_path = out / "history.json"
    history = json.loads(hist_path.read_text("utf-8")) if hist_path.exists() else []
    history = track.update(history, records(stocks, picks, date), panel, date)
    fg, rg = market.fear_greed(kospi, kosdaq, panel), market.regime(kospi, panel["close"])
    if official:
        v = np.array(list(official.values()))
        rg |= {"up": int((v > 0).sum()), "down": int((v < 0).sum()), "flat": int((v == 0).sum())}
    index = [{"name": n, "close": round(float(x.iloc[-1]), 2), "chg": round(float(x.iloc[-1] / x.iloc[-2] - 1), 4),
              "series": {"d": [str(d.date()) for d in x.index[-250:]], "v": [round(float(v), 2) for v in x.iloc[-250:]]}}
             for n, x in (("KOSPI", kospi.dropna()), ("KOSDAQ", kosdaq.dropna()))]
    summary = {"asOf": date, "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
               "ai": bool(ai), "weights": WEIGHTS, "index": index, "fg": fg, "regime": rg, "evals": evals, "importance": imp,
               "samples": int(len(ds.t)), "since": str(ds.dates[0].date()), "allCodes": int(len(ds.codes)),
               "picks": picks, "stocks": stocks, "track": track.summary(history)}
    return summary, details, history


def save(out: pathlib.Path, summary, details, history):
    for old in (out / "stocks").glob("*.json"):
        old.unlink()
    codes = [r["code"] for r in summary["stocks"]]
    for i in range(0, len(codes), SHARD):     # 종목 20개씩 한 파일로 묶는다
        dump(out / "stocks" / f"{i // SHARD}.json", {c: details[c] for c in codes[i:i + SHARD]})
    dump(out / "history.json", history)
    dump(out / "summary.json", summary)


def live_extras(codes: list[str]) -> dict:
    with ThreadPoolExecutor(8) as ex:
        fin, fl, nw = (list(ex.map(fn, codes)) for fn in (S.financials, S.flows, S.news))
    return {c: {"fin": a, "flows": b, "news": n} for c, a, b, n in zip(codes, fin, fl, nw)}


MACRO = {"KRW=X": "원/달러", "^GSPC": "S&P 500", "^IXIC": "나스닥", "^VIX": "VIX"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", default="20050101")
    ap.add_argument("--first-year", type=int, default=2012)
    ap.add_argument("--out", default="public/data")
    ap.add_argument("--limit", type=int, default=0, help="시험용: 시가총액 상위 N개만")
    a = ap.parse_args()
    out = pathlib.Path(a.out)
    end = S.today_kst().strftime("%Y%m%d")
    meta = S.listing()
    if not len(meta):
        raise SystemExit("종목 목록을 받지 못했습니다. m.stock.naver.com 접속을 확인하세요.")
    if a.limit:
        meta = meta.sort_values("marcap", ascending=False).head(a.limit)
    log("상장 종목", len(meta))
    ks, kq = (S.daily_cached(x, a.start, end) for x in ("KOSPI", "KOSDAQ"))
    if ks is None or kq is None:
        raise SystemExit("지수 시세를 받지 못했습니다.")
    panel = S.panel(list(meta["code"]), a.start, end, dict(zip(meta["code"], meta["market"])), ks.index[-1])
    # 애프터마켓이 끝나는 저녁 8시 전에는 오늘 봉이 미완성이다. 지수와 날짜를 맞추고 20:10 이전이면 오늘을 뺀다.
    kst = dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)
    cut = pd.Timestamp(kst.date()) if (kst.hour, kst.minute) < (20, 10) else pd.Timestamp(kst.date()) + pd.Timedelta(days=1)
    keep = [d for d in panel["close"].index if d in ks.index and d < cut]
    panel = {k: v.loc[keep] for k, v in panel.items()}
    kospi, kosdaq = (x.loc[x.index < cut, "close"].astype(float) for x in (ks, kq))
    log("시세 수집 완료", panel["close"].shape)
    got = panel["close"].shape[1] / len(meta)
    if got < 0.8:
        raise SystemExit(f"시세를 {got:.0%}만 받았습니다. 불완전한 결과를 내보내지 않고 멈춥니다.")
    summary, details, history = build(panel, kospi, kosdaq, meta, live_extras, out, a.first_year, Gemini())
    macro = [{"name": n, **{k: v for k, v in (S.yahoo(s) or {}).items()}} for s, n in MACRO.items()]
    summary["macro"] = [{"name": m["name"], "close": round(m["close"], 2), "chg": round(m["close"] / m["prev"] - 1, 4),
                         "series": [round(x, 2) for x in m["series"][::2]]} for m in macro if "close" in m]
    save(out, summary, details, history)
    import resource
    log("저장 완료", out, f"최대 메모리 {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e6:.1f}GB")


if __name__ == "__main__":
    main()
