"""시세, 재무, 수급, 뉴스 수집. 네이버 금융과 야후 파이낸스의 공개 응답을 사용한다.

네이버 응답은 공식 문서가 없는 형식이라 언제든 바뀔 수 있다. 그래서 파싱에 실패하면
값을 지어내지 않고 None 또는 빈 목록을 돌려준다.
"""
from __future__ import annotations

import ast
import datetime as dt
import json
import pathlib
import re
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd
import requests

CACHE = pathlib.Path(__file__).parent / "cache"
UA = {"User-Agent": "Mozilla/5.0 (compatible; stock-compass/0.1; personal use)"}
_session = requests.Session()
_session.headers.update(UA)
_session.mount("https://", requests.adapters.HTTPAdapter(pool_connections=16, pool_maxsize=16))


def get(url: str, params: dict | None = None, tries: int = 3, timeout: int = 15) -> requests.Response | None:
    for i in range(tries):
        try:
            r = _session.get(url, params=params, timeout=timeout)
            if r.status_code == 200:
                return r
            if r.status_code in (400, 404, 409):
                return None
        except requests.RequestException:
            pass
        time.sleep(0.6 * (i + 1))
    return None


def get_json(url: str, params: dict | None = None):
    r = get(url, params)
    if r is None:
        return None
    try:
        return r.json()
    except ValueError:
        return None


def num(x) -> float | None:
    """'1,234', '-3.2%', '1조 2,345억' 같은 문자열을 숫자로."""
    if x is None:
        return None
    if isinstance(x, (int, float)):
        return float(x) if np.isfinite(x) else None
    s = str(x).replace(",", "").replace("%", "").replace("배", "").replace("원", "").replace("주", "").strip()
    if s in ("", "-", "N/A"):
        return None
    m = re.fullmatch(r"([+-]?)(?:([\d.]+)조)?\s*(?:([\d.]+)억)?", s)
    if m and (m[2] or m[3]):
        v = float(m[2] or 0) * 1e12 + float(m[3] or 0) * 1e8
        return -v if m[1] == "-" else v
    try:
        return float(s)
    except ValueError:
        return None


# ---------------------------------------------------------------- 종목 목록
_EXCLUDE = re.compile(r"스팩|리츠|제\d+호|ETN|KODEX|TIGER|KBSTAR|ACE |RISE |SOL |HANARO|ARIRANG|PLUS |KOSEF")


def listing() -> pd.DataFrame:
    """현재 상장된 KOSPI, KOSDAQ 보통주 목록."""
    rows = []
    for market in ("KOSPI", "KOSDAQ"):
        page = 1
        while True:
            j = get_json(f"https://m.stock.naver.com/api/stocks/marketValue/{market}", {"page": page, "pageSize": 100})
            items = (j or {}).get("stocks") or []
            for s in items:
                if s.get("stockEndType", "stock") != "stock":
                    continue
                code, name = s.get("itemCode"), s.get("stockName", "")
                # 우선주는 코드가 0으로 끝나지 않는다.
                if not code or not code.endswith("0") or _EXCLUDE.search(name):
                    continue
                rows.append({"code": code, "name": name, "market": market,
                             "marcap": num(s.get("marketValueRaw")) or (num(s.get("marketValue")) or 0) * 1e8,
                             "rate": num(s.get("fluctuationsRatio")), "traded": str(s.get("localTradedAt") or "")[:10]})
            if len(items) < 100:
                break
            page += 1
    df = pd.DataFrame(rows)
    return df.drop_duplicates("code").reset_index(drop=True) if len(df) else df


# ---------------------------------------------------------------- 일별 시세
def parse_sise(text: str) -> pd.DataFrame | None:
    """siseJson 응답(파이썬 리터럴 형태의 배열)을 표로."""
    try:
        rows = ast.literal_eval(re.sub(r"\bnull\b", "None", text.strip()))
    except (ValueError, SyntaxError):
        return None
    if len(rows) < 2:
        return None
    df = pd.DataFrame(rows[1:]).iloc[:, :7]
    if df.shape[1] < 6:
        return None
    if df.shape[1] == 6:
        df[6] = np.nan
    df.columns = ["date", "open", "high", "low", "close", "volume", "foreign"]
    df["date"] = pd.to_datetime(df["date"].astype(str).str.strip(), format="%Y%m%d")
    df = df.set_index("date").astype("float32")
    return df[df["close"] > 0]


def daily(symbol: str, start: str, end: str) -> pd.DataFrame | None:
    r = get("https://api.finance.naver.com/siseJson.naver",
            {"symbol": symbol, "requestType": 1, "startTime": start, "endTime": end, "timeframe": "day"})
    return parse_sise(r.text) if r is not None else None


def daily_cached(symbol: str, start: str, end: str, last: pd.Timestamp | None = None) -> pd.DataFrame | None:
    """last(가장 최근 거래일)의 확정 봉을 이미 받아 두었으면 그대로 쓴다. 캐시 이후 구간만 새로 받는다. 액면분할 등으로 과거 수정주가가 바뀌면 전체를 다시 받는다."""
    CACHE.mkdir(exist_ok=True)
    path = CACHE / f"{symbol}.parquet"
    if path.exists():
        old = pd.read_parquet(path)
        settled = last is not None and pd.Timestamp(path.stat().st_mtime, unit="s") + pd.Timedelta(hours=9) > last + pd.Timedelta(hours=20, minutes=10)
        if settled and len(old) and old.index[-1] >= last:
            return old
        since = old.index[-1] - pd.Timedelta(days=12)
        new = daily(symbol, since.strftime("%Y%m%d"), end)
        if new is None or not len(new):
            return old
        common = old.index[:-1].intersection(new.index)
        if len(common) and np.allclose(old.loc[common, "close"], new.loc[common, "close"], rtol=2e-3):
            df = pd.concat([old[old.index < new.index[0]], new])
            df.to_parquet(path)
            return df
    df = daily(symbol, start, end)
    if df is not None and len(df):
        df.to_parquet(path)
    return df


def suspects(f: pd.DataFrame) -> list[str]:
    """거래정지 뒤 거래량 수준이 크게 바뀐 날. 액면분할이나 병합일 수 있다."""
    v = f["volume"].to_numpy()
    out, i = [], 0
    while i < len(v):
        if v[i] > 0:
            i += 1
            continue
        j = i
        while j < len(v) and v[j] == 0:
            j += 1
        a, b = v[max(0, i - 20):i], v[j:j + 20]
        if j < len(v) and len(a) >= 5 and len(b) >= 1 and np.median(a) > 0 and not 0.6 < np.median(b) / np.median(a) < 1.7:
            out.append(str(f.index[j].date()))
        i = j
    return out


def splits(code: str, market: str) -> list[tuple[str, float]] | None:
    """야후의 분할, 병합 기록 (날짜, 1주가 몇 주가 됐는지). 받지 못하면 None."""
    j = get_json(f"https://query1.finance.yahoo.com/v8/finance/chart/{code}.{'KS' if market == 'KOSPI' else 'KQ'}",
                 {"period1": 1104537600, "period2": int(time.time()), "interval": "3mo", "events": "split"})
    try:
        ev = (j["chart"]["result"][0].get("events") or {}).get("splits") or {}
        return sorted((str((pd.Timestamp(e["date"], unit="s") + pd.Timedelta(hours=9)).date()), e["numerator"] / e["denominator"])
                      for e in ev.values() if e.get("denominator") and e.get("numerator"))
    except (TypeError, KeyError, IndexError):
        return None


def adjust_volume(f: pd.DataFrame, days: list[str], events: list[tuple[str, float]]) -> pd.DataFrame:
    """네이버는 가격만 수정주가로 주고 거래량은 분할 전 그대로 준다. 분할 비율만큼 과거 거래량을 맞춘다."""
    v = f["volume"].copy()
    for d in days:
        near = [r for x, r in events if abs((pd.Timestamp(x) - pd.Timestamp(d)).days) <= 10]
        if near:
            v[v.index < pd.Timestamp(d)] *= near[0]
    return f.assign(volume=v.astype("float32"))


def fix_volumes(frames: dict[str, pd.DataFrame], markets: dict[str, str], workers: int = 6) -> dict[str, pd.DataFrame]:
    path = CACHE / "splits.json"
    known = json.loads(path.read_text()) if path.exists() else {}
    sus = {c: d for c, f in frames.items() if (d := suspects(f))}
    todo = [c for c, d in sus.items() if known.get(c, {}).get("days") != d]
    with ThreadPoolExecutor(workers) as ex:
        for c, ev in zip(todo, ex.map(lambda c: splits(c, markets[c]), todo)):
            if ev is not None:
                known[c] = {"days": sus[c], "events": ev}
    path.write_text(json.dumps(known))
    miss = sum(c not in known for c in sus)
    print(f"분할 확인: 의심 {len(sus)}종목, 새로 조회 {len(todo)}, 조회 실패 {miss}", flush=True)
    return {c: adjust_volume(f, sus[c], known[c]["events"]) if c in sus and c in known else f for c, f in frames.items()}


def panel(codes: list[str], start: str, end: str, markets: dict[str, str], last: pd.Timestamp | None = None, workers: int = 8) -> dict[str, pd.DataFrame]:
    """날짜 x 종목 행렬 묶음 (open, high, low, close, volume, foreign)."""
    with ThreadPoolExecutor(workers) as ex:
        frames = dict(zip(codes, ex.map(lambda c: daily_cached(c, start, end, last), codes)))
    return to_wide(fix_volumes({c: f for c, f in frames.items() if f is not None and len(f) > 30}, markets))


def to_wide(frames: dict[str, pd.DataFrame]) -> dict[str, pd.DataFrame]:
    out = {}
    for col in ("open", "high", "low", "close", "volume", "foreign"):
        out[col] = pd.concat({c: f[col] for c, f in frames.items()}, axis=1).sort_index().astype("float32")
    # 거래정지일은 시가, 고가, 저가가 0으로 온다.
    c = out["close"]
    for col in ("open", "high", "low"):
        out[col] = out[col].where(out[col] > 0, c)
    return out


# ---------------------------------------------------------------- 재무, 수급, 뉴스
FIN_ROWS = {"매출액": "revenue", "영업이익": "op", "당기순이익": "net", "영업이익률": "opm", "ROE": "roe",
            "부채비율": "debt", "당좌비율": "quick", "EPS": "eps", "PER": "per", "BPS": "bps", "PBR": "pbr",
            "주당배당금": "dps"}


def financials(code: str) -> dict | None:
    """연간 표에 최근 4개 분기 합계(ttm)를 더한다."""
    year, quarter = _finance(code, "annual"), _finance(code, "quarter")
    if year and quarter:
        year["ttm"] = trailing(quarter)
    return year


def trailing(q: dict) -> dict | None:
    """실적이 발표된 최근 4개 분기의 합. 재무 상태 항목(BPS, ROE, 부채비율)은 가장 최근 분기 값."""
    act = [i for i, e in enumerate(q["est"]) if not e and any((q.get(k) or [None] * 99)[i] is not None for k in ("revenue", "net", "bps"))][-4:]
    if len(act) < 4:
        return None
    pick = lambda k: [q[k][i] for i in act] if k in q else [None]
    total = lambda k: None if None in pick(k) else round(sum(pick(k)), 2)
    out = {"at": q["years"][act[-1]], **{k: total(k) for k in ("revenue", "op", "net", "eps")}, **{k: pick(k)[-1] for k in ("roe", "debt", "bps")}}
    out["opm"] = round(out["op"] / out["revenue"] * 100, 2) if out["op"] is not None and out["revenue"] else None
    return out


def _finance(code: str, period: str) -> dict | None:
    """주요 재무 (단위: 억원, %, 배, 원). est=True는 증권사 추정치."""
    j = get_json(f"https://m.stock.naver.com/api/stock/{code}/finance/{period}")
    info = (j or {}).get("financeInfo") or {}
    cols, rows = info.get("trTitleList") or [], info.get("rowList") or []
    if not cols or not rows:
        return None
    out = {"years": [c.get("title", "").strip(".") for c in cols], "est": [c.get("isConsensus") == "Y" for c in cols]}
    for r in rows:
        key = FIN_ROWS.get(r.get("title", "").strip())
        if key:
            out[key] = [num((r.get("columns") or {}).get(c.get("key"), {}).get("value")) for c in cols]
    return out if "revenue" in out or "bps" in out else None


def flows(code: str, days: int = 60) -> list[dict]:
    """외국인, 기관, 개인 일별 순매수 수량. 최신순 응답을 과거순으로 바꾼다."""
    rows, last = [], None
    for _ in range(max(1, days // 60)):
        params = {"pageSize": 60}
        if last:
            params["bizdate"] = last
        j = get_json(f"https://m.stock.naver.com/api/stock/{code}/trend", params)
        if not isinstance(j, list) or not j:
            break
        rows += j
        last = j[-1].get("bizdate")
    out = [{"d": r.get("bizdate"), "f": num(r.get("foreignerPureBuyQuant")), "i": num(r.get("organPureBuyQuant")),
            "p": num(r.get("individualPureBuyQuant"))} for r in rows]
    return [r for r in out if r["d"] and r["f"] is not None][::-1][-days:]


def news(code: str, n: int = 8) -> list[dict]:
    j = get_json(f"https://m.stock.naver.com/api/news/stock/{code}", {"pageSize": n, "page": 1})
    out = []
    for group in j if isinstance(j, list) else []:
        for it in (group.get("items") or [])[:1]:
            title = re.sub(r"<[^>]+>", "", it.get("titleFull") or it.get("title") or "")
            title = (title.replace("&quot;", '"').replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
                     .replace("&apos;", "'").replace("&#39;", "'"))
            office, article = it.get("officeId"), it.get("articleId")
            out.append({"t": title, "s": it.get("officeName", ""), "d": str(it.get("datetime", ""))[:12],
                        "u": f"https://n.news.naver.com/mnews/article/{office}/{article}" if office and article else None})
    return [x for x in out if x["t"]][:n]


def industry(code: str) -> str | None:
    j = get_json(f"https://m.stock.naver.com/api/stock/{code}/integration")
    return (j or {}).get("industryCode")


def yahoo(symbol: str, rng: str = "1y") -> dict | None:
    j = get_json(f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}", {"range": rng, "interval": "1d"})
    try:
        res = j["chart"]["result"][0]
        close = [c for c in res["indicators"]["quote"][0]["close"] if c is not None]
        return {"close": close[-1], "prev": close[-2], "series": close[-60:]}
    except (TypeError, KeyError, IndexError):
        return None


def today_kst() -> dt.date:
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)).date()
