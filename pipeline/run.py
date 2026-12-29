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

from . import analog, features as F, forecast as Q, gauge as J, market, model as M, plan as P, signals as G, sources as S, story, track
from .news import Gemini

# 종합점수 비중. model은 차트와 수급을 학습한 점수다. 값이 없는 항목은 빼고 나머지로 다시 나눈다.
# 재무 20%는 2024년 4월 이후 자료에서 모델만 쓸 때와 같거나 나았다. 뉴스는 과거 자료가 없어 검증하지 못했다.
WEIGHTS = {"swing": {"model": .90, "news": .10}, "mid": {"model": .72, "fund": .18, "news": .10}}
MIN_CAP = 1e11        # 추천 최소 시가총액 1,000억원
PICKS = 10
BARS = 500            # 종목 차트에 담는 거래일 수
SHARD = 5             # src/lib.ts의 SHARD와 같아야 한다
LOW = Q.FAN.index(.1)  # 80% 범위의 아래쪽 줄
BEST = .9             # 추천에 필요한 모델 순위 (상위 10%)
FRESH = 5             # 최근 며칠 안에 켜진 차트 신호를 '지금 켜진 신호'로 보는지
BANK = {"은행", "증권", "손해보험", "생명보험", "카드", "기타금융", "창업투자"}      # 부채비율과 영업이익률로 견줄 수 없는 업종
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
        main = [parts[n] for n in ("profit", "growth", "value") if n in parts]     # 부채비율은 수익률과 관계가 없어 점수에서 뺀다
        if len(main) >= 2:
            out[c] = {"score": float(np.mean(main)), **parts}
    return out


def official_change(info: pd.DataFrame, date: str) -> dict[str, float]:
    """거래소 기준 등락률. 2026-09-14 애프터마켓이 열린 뒤로 일봉의 종가는 저녁 8시 가격인데,
    등락률은 정규장 종가를 기준으로 삼으므로 일봉끼리 나누면 공식 수치와 달라진다."""
    if "rate" not in info:
        return {}
    x = info[(info["traded"] == date) & info["rate"].notna()]["rate"]
    return {c: round(float(v) / 100, 4) for c, v in x.items()}


def choose(stocks: list[dict], spec: dict, k: str) -> list[str]:
    """추천 기준. 종합 판정이 '적극 매수'이면서 모델 점수가 상위 10%인 종목을 점수 순으로 고른다.
    매매 규칙을 고른 기간과 확인한 기간 가운데 한 번이라도 손해였던 성격(변동 크기)은 뺀다."""
    def ok(r):
        b, p = spec["buckets"][r[k]["plan"]["vol"]], r[k]["parts"]
        return (r[k]["lv"] == 2 and p["model"] >= BEST * 100 and r["price"] >= 1000 and (r["cap"] or 0) >= MIN_CAP and r["chg"] < 0.15
                and min(b["test"].get("avg") or 0, b["train"].get("avg") or 0) > 0
                and r["atrp"] >= 0.01     # 공개매수 등으로 가격이 묶인 종목 제외
                and (r["news"] or {}).get("s", 0) > -40 and (k == "swing" or (r["fund"] or 0) >= 30))
    return [r["code"] for r in sorted(filter(ok, stocks), key=lambda r: -r[k]["score"])][:PICKS]


def records(stocks: list[dict], picks: dict[str, list[str]], date: str) -> list[dict]:
    by = {r["code"]: r for r in stocks}
    return [{"date": date, "h": k, "code": c, "name": by[c]["name"], "close": by[c]["price"], "score": by[c][k]["score"], "status": "wait",
             **{a: by[c][k]["plan"][a] for a in ("buy", "stop", "sell", "hold")}} for k in picks for c in picks[k]]


def abouts(stocks: list[dict], names: dict, products: dict[str, str]) -> None:
    """종목마다 뭐 하는 회사인지. 미리 써 둔 글(companies.tsv)이 없으면 공시한 주요 제품이나 업종으로 대신한다."""
    known = {c: text for c, _, text in (x.split("\t") for x in (pathlib.Path(__file__).parent / "companies.tsv").read_text("utf-8").splitlines() if x)}
    for r in stocks:
        made = products.get(r["code"], "")
        r["about"] = known.get(r["code"]) or (f"주요 제품: {made[:60]}" if made else f"{names[r['sector']]} 업종의 회사" if r["sector"] in names else None)


def middles(stocks: list[dict], key: str) -> dict:
    """업종별 가운데 값. 값이 있는 종목이 다섯 개가 안 되는 업종은 전체의 가운데 값을 쓴다."""
    x = pd.DataFrame([(r["sector"], r[key]) for r in stocks if r[key]], columns=["g", "v"])
    g = x.groupby("g")["v"].agg(["median", "size"])
    return {**{r["sector"]: float(x["v"].median()) for r in stocks}, **g[g["size"] >= 5]["median"].to_dict()}


def explain(names: list[str], parts: list[tuple]) -> np.ndarray:
    """종목마다 지표가 점수를 얼마나 올리고 내렸는지 (종목 간 점수 차이의 표준편차 단위). parts: (모델이 매긴 기여, 비중)"""
    out = np.zeros((len(parts[0][0]), len(names)))
    for c, w in parts:
        c = c[:, :-1] / (c[:, :-1].sum(1).std() + 1e-9) * w
        out += c[:, :len(names)]
        for j, col in enumerate(range(len(names), c.shape[1])):      # 매매 모델에만 있는 변동성 지표는 닮은 지표에 합친다
            if j < 5:
                out[:, names.index("atrp" if j == 3 else "vol20")] += c[:, col]
    return out / sum(w for _, w in parts)


def reasons(force: np.ndarray, x: np.ndarray, names: list[str], raw: dict, i: int, s: int) -> dict:
    """모델이 이 종목 점수를 올리거나 내린 이유. sum은 지표 묶음별 합, top은 가장 큰 지표 (r은 종목 사이의 순위, 1이 가장 높음)."""
    top = [j for j in np.argsort(-np.abs(force)) if names[j] not in F.MARKET and np.isfinite(x[j])][:8]
    return {"sum": {g: round(float(sum(force[names.index(n)] for n in keys if n in names)), 2) for g, keys in F.GROUPS.items()},
            "top": [{"k": names[j], "t": F.LABELS[names[j]], "w": round(float(force[j]), 2), "v": round(float(raw[names[j]][i, s]), 4),
                     "r": round(float(x[j]) + .5, 2)} for j in top]}


def learn(ds: M.Dataset, kospi: pd.Series, Z: np.ndarray, first_year: int) -> dict:
    """모델 두 개를 검증하고 매매 규칙을 정한다. 돌려주는 점수는 모두 그 시점에 보지 않은 자료의 것이다."""
    rank = M.walk_forward(ds, first_year)
    pct = {k: M.pct_by_date(ds, v) for k, v in rank.items()}
    t = np.unique(ds.t[np.isfinite(rank["swing"])])
    split = int(t[int(len(t) * 0.6)])
    log("상대 수익률 모델 검증 완료")
    rules = {k: P.optimise(ds, pct[k], k, split) for k in M.HORIZONS}
    X = np.column_stack([ds.X, Z[:, Q.EXTRA]]).astype("float32")
    label = M.trade_label(ds, P.results(ds, rules["mid"]))
    trade = M.walk_forward(ds, first_year, {"mid": (X, label, 61, True)})["mid"]
    log("매매 결과 모델 검증 완료")
    score = {"swing": rank["swing"], "mid": M.blend(pct["mid"], M.pct_by_date(ds, trade))}
    pct = {k: M.pct_by_date(ds, v) for k, v in score.items()}
    evals = {k: M.evaluate(ds, pct[k], score[k], h, kospi) for k, h in M.HORIZONS.items()}
    for k in M.HORIZONS:
        evals[k]["plan"] = P.measure(ds, pct[k], k, rules[k], split)
    log("매매 규칙과 성적 완료")
    return {"pct": pct, "evals": evals, "X": X, "label": label}


def predict(ds: M.Dataset, kept: dict, now: np.ndarray) -> tuple[dict, dict, dict]:
    """전체 자료로 다시 학습해 오늘 점수(순위)와 이유, 모델이 중요하게 본 지표를 낸다."""
    share = lambda x: pd.Series(x).rank(pct=True).to_numpy()
    got = M.forces({**{k: (ds.X, ds.label(h), h + 1, False) for k, h in M.HORIZONS.items()}, "trade": (kept["X"], kept["label"], 61, True)}, now)
    today, force, imp = {}, {}, {}
    for k in M.HORIZONS:
        parts = [(got[k], 1)] + ([(got["trade"], 2)] if k == "mid" else [])
        order = [share(c.sum(1)) for c, _ in parts]
        today[k] = share(M.blend(*order)) if k == "mid" else order[0]
        force[k] = explain(ds.names, parts)
        size = np.abs(force[k]).mean(0)
        best = [j for j in np.argsort(-size) if ds.names[j] not in F.MARKET][:10]
        imp[k] = [{"t": F.LABELS[ds.names[j]], "v": round(float(size[j] / size.sum()), 4)} for j in best]
    return today, force, imp


def plans_at(ds: M.Dataset, evals: dict):
    """과거 표본의 그날 종가로 매매 가격을 만들어 주는 함수 (검증용)."""
    def at(r: int) -> list[tuple]:
        close, a = float(ds.C[ds.t[r], ds.si[r]]), float(ds.atrp[r])
        return [P.on_path(close, P.levels(close, a, evals[k]["plan"])) for k in M.HORIZONS]
    return at


def build(panel, indices: dict[str, pd.DataFrame], meta: pd.DataFrame, feed, out: pathlib.Path, first_year: int, gemini: Gemini | None = None):
    """indices: KOSPI와 KOSDAQ의 일봉, feed: 네트워크에서 받아 오는 자료 (아래 Feed)."""
    kospi, kosdaq = (indices[k]["close"].astype(float) for k in ("KOSPI", "KOSDAQ"))
    ds = M.Dataset(panel, kospi)
    log("표본", len(ds.t), "행 /", len(ds.codes), "종목 /", ds.dates[0].date(), "~", ds.dates[-1].date())
    flow = feed.flow(ds.span(M.FLOW_FROM), ds.dates, ds.codes)
    ds.add(F.flow_features(flow, ds.rows))
    Z = Q.vol_inputs(ds, panel, kospi)
    log("수급 이력 완료, 지표", len(ds.names), "개")
    kept = learn(ds, kospi, Z, first_year)
    pct, evals = kept["pct"], kept["evals"]
    T = len(ds.rows) - 1
    now = ds.di == T
    today, force, imp = predict(ds, kept, now)
    log("오늘 예측 완료", int(now.sum()), "종목")

    # 예상 범위와 도달 확률
    last, year = len(ds.dates) - 1, int(ds.dates[-1].year)
    f = Q.Forecast(ds, Z, pct)
    valid = Q.validate(f, plans_at(ds, evals), [(a, min(a + 2, year)) for a in range(first_year + 3, year + 1, 3)])
    split = int(ds.dates.searchsorted(pd.Timestamp(evals["mid"]["plan"]["split"])))
    lev = Q.grade(f, plans_at(ds, evals), np.column_stack([(pct[k] >= BEST) & (ds.t >= split) for k in M.HORIZONS]))
    for j, k in enumerate(M.HORIZONS):
        evals[k]["picks"] = P.best_of_day(ds, pct[k], k, evals[k]["plan"], split, lev[:, j] == 2)
    log("추천 방식 검증 완료", {k: (evals[k]["picks"]["n"], evals[k]["picks"].get("avg")) for k in M.HORIZONS})
    past, back = Q.rewind(f)
    f.fit(last)
    log("예상 범위 검증 완료", valid.get("in80"), back)
    pool = G.daily_universe(panel, M.UNIVERSE)
    sig = G.detect(panel)
    study = G.study(sig, panel, pool)
    log("차트 신호 검증 완료")
    level, record = J.measure(panel, kospi, pool, ds.rows, ds.raw, flow)
    log("계기판 검증 완료")

    info = meta.set_index("code")
    rows, sidx = np.flatnonzero(now), ds.si[now]
    liq = ds.raw["liq"][T, sidx]
    order = [i for i in np.argsort(-liq) if ds.codes[sidx[i]] in info.index]
    codes = [str(ds.codes[sidx[i]]) for i in order]
    ex = feed.stocks(codes)
    industry, theme = feed.groups()
    log("재무, 뉴스, 공시, 리포트, 업종 수집 완료")
    price = {c: float(ds.C[-1, sidx[i]]) for c, i in zip(codes, order)}
    fins = {c: ex[c].get("fin") for c in codes}
    fscore = fund_scores(fins, price)
    ai = {}
    if gemini and gemini.ready:
        ai = gemini.score({c: {"name": info.at[c, "name"], "news": [n["t"] for n in ex[c].get("news") or []]} for c in codes})
        log("뉴스 AI 분석", len(ai), "종목")
    twins = analog.find(ds, np.array([sidx[i] for i in order]))
    log("닮은꼴 차트 완료")

    names_all = info["name"].to_dict()
    date = str(ds.dates[-1].date())
    official = official_change(info, date)
    ch = market.changes(panel, official)
    sector = {c: g["no"] for g in industry for c in g["codes"]}
    fresh = str(ds.dates[-FRESH].date())
    score = np.column_stack([today["swing"], today["mid"]]).astype("float32")
    plans = {c: {k: P.levels(price[c], float(ds.raw["atrp"][T, sidx[i]]), evals[k]["plan"]) for k in M.HORIZONS} for c, i in zip(codes, order)}
    stocks, details = [], {}
    ahead = f.spread(rows[order])[:, -1] / np.sqrt(Q.DAYS)            # 앞으로 60일의 하루 변동성
    year1 = np.nanstd(np.diff(np.log(ds.C[-251:]), axis=0), axis=0)
    using = {}
    for c, i, (pc, ph, pl, cases) in zip(codes, order, f.cases(rows[order], score[order])):
        s, close = int(sidx[i]), price[c]
        fc = Q.describe(ds, pc, ph, pl, cases, {k: P.on_path(close, plans[c][k]) for k in M.HORIZONS})
        fund, fin, op = fscore.get(c, {}), fins[c] or {}, ex[c].get("opinion") or {}
        row = {"code": c, "name": info.at[c, "name"], "market": info.at[c, "market"], "sector": sector.get(c), "price": round(close),
               "chg": round(float(ch.at[c, 1]), 4), "cap": info.at[c, "marcap"], "liq": round(float(liq[i])), "atrp": round(float(ds.raw["atrp"][T, s]), 4),
               "spark": [round(float(x)) for x in ds.C[-60::3, s]], "fund": None if not fund else round(fund["score"])}
        for k, h in M.HORIZONS.items():
            parts = {"model": float(today[k][i]) * 100, "news": 50 + ai[c]["s"] / 2 if c in ai else None, "fund": fund.get("score")}
            w = {n: v for n, v in WEIGHTS[k].items() if parts[n] is not None}
            w = using[c, k] = {n: v / sum(w.values()) for n, v in w.items()}
            x = fc["plan"][k]
            row[k] = {"score": round(sum(parts[n] * w[n] for n in w)), "parts": {n: None if parts[n] is None else round(parts[n]) for n in WEIGHTS[k]},
                      "up": fc["up"][str(h)], "lo": fc["fan"][LOW][h - 1], "hi": fc["fan"][-1 - LOW][h - 1], "win": x["win"][-1] / 1000, "lose": x["lose"][-1] / 1000,
                      "ev": x["ev"], "plan": plans[c][k]}
            grave = any(d["k"] == -2 for d in ex[c].get("disc") or [])        # 상장 자격이 걸린 공시가 있으면 매수로 판정하지 않는다
            row[k]["lv"] = min(int(J.verdict(row[k]["score"], x["ev"], k)), 0 if grave else 2)
        eps, bps, dps = (last_actual(fin, n)[0] for n in ("eps", "bps", "dps"))
        row |= {"fair": fair_value(fin or None), "target": op.get("target"), "rec": op.get("rec"), "per": round(close / eps, 1) if eps and eps > 0 else None,
                "pbr": round(close / bps, 2) if bps and bps > 0 else None, "roe": last_actual(fin, "roe")[0],
                "dy": op.get("dy") or (round(dps / close * 100, 2) if dps else None), "own": op.get("own"), "news": ai.get(c)}
        bars = {n: [None if not np.isfinite(x) else round(float(x)) for x in arr[-BARS:, s]] for n, arr in (("o", ds.O), ("h", ds.H), ("l", ds.L), ("c", ds.C), ("v", ds.V))}
        start = next((j for j, x in enumerate(bars["o"]) if x is not None), 0)      # 상장 전 빈칸은 싣지 않는다
        won = lambda who: [None if not np.isfinite(q) else round(float(q) * float(p) / 1e6) for q, p in zip(flow[who][-60:, s], ds.C[-60:, s])]
        detail = {**{n: v[start:] for n, v in bars.items()}, "fc": fc, "past": past.get(s), "sig": G.recent(sig, ds.dates, s, BARS // 2), "sigFrom": fresh,
                  "tech": {k: round(float(ds.raw[k][T, s]), 4) for k in
                           ("rsi", "bbp", "ma5", "ma20", "ma60", "ma120", "macd", "vr5", "vr1", "hi52", "lo52", "mfi", "stoch", "ret5", "ret20", "ret60", "ret120", "mom12_1")},
                  "why": {k: reasons(force[k][i], ds.X[now][i], ds.names, ds.raw, T, s) for k in M.HORIZONS},
                  "twins": twins.get(s), "fund": fund or None, "flows": {w: won(w) for w in "fip"},      # 백만원
                  **{n: ex[c].get(n) for n in ("fin", "news", "reports", "disc")}, "cper": op.get("cper")}
        for x in (detail["twins"] or {}).get("cases", []) + fc["scenes"]:
            x["name"] = names_all.get(x["code"], x["code"])
        detail["points"] = story.points(row, detail, study, date)
        place = {k: int((today[k] > today[k][i]).sum()) + 1 for k in M.HORIZONS}
        detail["say"] = {**{k: {"score": story.score_reason(row[k], using[c, k], detail["why"][k]["top"], k, len(codes), place[k], grave),
                                "price": story.price_reason(row, detail, k, evals[k]["plan"])} for k in M.HORIZONS},
                         "range": story.range_reason(row, detail, (float(ahead[len(stocks)]), float(ds.raw["vol20"][T, s]), float(year1[s]))),
                         "fair": story.fair_reason(row, bps, row["roe"])}
        detail["g"] = {span: J.pack(got, s) for span, got in level.items()}
        stocks.append(row)
        details[c] = detail
    names = {g["no"]: g["name"] for g in industry}
    per, pbr = middles(stocks, "per"), middles(stocks, "pbr")
    for r in stocks:
        g = details[r["code"]]["g"]
        g["co"] = J.company(r, details[r["code"]], {"per": per.get(r["sector"]), "pbr": pbr.get(r["sector"])}, names.get(r["sector"]) in BANK, date)
        r["g"] = [g["d"][x] for x in J.CHART] + [g["flow"]["flow"]] + [g["co"][x] for x in ("fund", "street", "ai")]
    abouts(stocks, names, feed.products())
    log("종목별 분석 완료")

    picks = {k: choose(stocks, evals[k]["plan"], k) for k in M.HORIZONS}
    hist_path = out / "history.json"
    history = json.loads(hist_path.read_text("utf-8")) if hist_path.exists() else []
    history = track.update(history, records(stocks, picks, date), panel, date)
    fg, rg = market.fear_greed(kospi, kosdaq, panel), market.regime(kospi, panel["close"])
    if official:
        v = np.array(list(official.values()))
        rg |= {"up": int((v > 0).sum()), "down": int((v < 0).sum()), "flat": int((v == 0).sum())}
    days = ds.dates[-BARS:]
    dials = {n: J.of_index(x) for n, x in indices.items()}
    index = [{"name": n, "close": round(float(x.dropna().iloc[-1]), 2), "chg": round(float(x.dropna().iloc[-1] / x.dropna().iloc[-2] - 1), 4),
              "v": [round(float(v), 2) for v in x.reindex(days).ffill().bfill()]} for n, x in (("KOSPI", kospi), ("KOSDAQ", kosdaq))]
    boxes = market.sectors(industry, info, ch)
    investors, macro = feed.investors([d.strftime("%Y%m%d") for d in days[-60:]]), feed.macro()
    summary = {"asOf": date, "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "dates": [str(d.date()) for d in days],
               "ai": bool(ai), "weights": WEIGHTS, "story": story.market(date, index, rg, investors, boxes, fg, macro), "index": index, "dials": dials, "fg": fg, "regime": rg,
               "investors": investors, "macro": macro, "sectors": boxes, "themes": market.themes(theme, info, ch), "movers": market.movers(info, ch),
               "evals": evals, "importance": imp, "signals": study, "valid": valid, "rewind": back,
               "samples": int(len(ds.t)), "since": str(ds.dates[0].date()), "allCodes": int(len(ds.codes)), "picks": picks, "stocks": stocks, "track": track.summary(history)}
    guide = {"groups": J.GROUPS, "spans": {k: v[0] for k, v in J.SPANS.items()}, "info": {k: dict(zip("gtus", v)) for k, v in J.INFO.items()}, "record": record}
    return summary, details, history, guide


def save(out: pathlib.Path, summary, details, history, guide):
    for old in (out / "stocks").glob("*.json"):
        old.unlink()
    codes = [r["code"] for r in summary["stocks"]]
    for i in range(0, len(codes), SHARD):     # 종목 몇 개씩 한 파일로 묶는다
        dump(out / "stocks" / f"{i // SHARD}.json", {c: details[c] for c in codes[i:i + SHARD]})
    dump(out / "history.json", history)
    dump(out / "gauge.json", guide)
    dump(out / "summary.json", summary)


class Feed:
    """네트워크에서 받아 오는 자료. 시험에서는 같은 모양의 가짜로 바꿔 끼운다."""
    MACRO = {"KRW=X": "원/달러", "^GSPC": "S&P 500", "^IXIC": "나스닥", "^VIX": "VIX"}
    EACH = {"fin": S.financials, "news": S.news, "opinion": S.opinion, "reports": S.reports, "disc": S.disclosures}

    def flow(self, want, dates, codes) -> dict[str, np.ndarray]:
        return S.flow_history(want, dates, codes)

    def stocks(self, codes: list[str]) -> dict[str, dict]:
        with ThreadPoolExecutor(8) as ex:
            got = {k: list(ex.map(fn, codes)) for k, fn in self.EACH.items()}
        for k, v in got.items():
            print(f"  {k}: {sum(bool(x) for x in v)}/{len(codes)}종목", flush=True)
        return {c: {k: got[k][i] for k in got} for i, c in enumerate(codes)}

    def groups(self) -> tuple[list[dict], list[dict]]:
        return S.groups("industry"), S.groups("theme")

    def products(self) -> dict[str, str]:
        return S.products()

    def investors(self, days: list[str]) -> dict:
        return S.market_flows(days)

    def macro(self) -> list[dict]:
        got = [(n, S.yahoo(s)) for s, n in self.MACRO.items()]
        return [{"name": n, "close": round(m["close"], 2), "chg": round(m["close"] / m["prev"] - 1, 4), "series": [round(x, 2) for x in m["series"][::2]]}
                for n, m in got if m and "close" in m]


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
    indices = {n: x.loc[x.index < cut] for n, x in (("KOSPI", ks), ("KOSDAQ", kq))}
    log("시세 수집 완료", panel["close"].shape)
    got = panel["close"].shape[1] / len(meta)
    if got < 0.8:
        raise SystemExit(f"시세를 {got:.0%}만 받았습니다. 불완전한 결과를 내보내지 않고 멈춥니다.")
    save(out, *build(panel, indices, meta, Feed(), out, a.first_year, Gemini()))
    import resource
    log("저장 완료", out, f"최대 메모리 {resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e6:.1f}GB")


if __name__ == "__main__":
    main()
