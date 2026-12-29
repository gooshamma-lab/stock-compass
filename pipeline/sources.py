"""시세, 재무, 수급, 뉴스, 업종, 증권사 의견, 공시 수집. 네이버 금융과 야후 파이낸스의 공개 응답을 사용한다.

네이버 응답은 공식 문서가 없는 형식이라 언제든 바뀔 수 있다. 그래서 파싱에 실패하면
값을 지어내지 않고 None 또는 빈 목록을 돌려준다.
"""
from __future__ import annotations

import ast
import csv
import datetime as dt
import html
import io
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
                             "rate": num(s.get("fluctuationsRatio")), "traded": str(s.get("localTradedAt") or "")[:10],
                             "now": num(s.get("closePrice")), "value": num(s.get("accumulatedTradingValueRaw"))})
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


def flow_page(code: str, before: str) -> list[tuple] | None:
    """before(YYYYMMDD) 직전 60거래일의 외국인, 기관, 개인 순매수 수량과 그날 거래량."""
    j = get_json(f"https://m.stock.naver.com/api/stock/{code}/trend", {"pageSize": 60, "bizdate": before})
    if not isinstance(j, list):
        return None
    keys = ("foreignerPureBuyQuant", "organPureBuyQuant", "individualPureBuyQuant", "accumulatedTradingVolume")
    return [(pd.Timestamp(r["bizdate"]), *(num(r.get(k)) for k in keys)) for r in j if r.get("bizdate")]


def flow_history(want: np.ndarray, dates: pd.DatetimeIndex, codes: np.ndarray, workers: int = 8, minutes: float = 40) -> dict[str, np.ndarray]:
    """want가 참인 (날짜, 종목)의 투자자별 순매수를 채워 {"f", "i", "p", "v"} 행렬로 돌려준다.

    받은 것은 한 파일에 쌓아 다음 날에는 새 날짜만 받는다. 처음에는 요청이 3만 번 가까이 되므로 minutes를 넘기면 멈추고 다음 실행 때 이어받는다."""
    path, cols = CACHE / "flows.parquet", ["f", "i", "p", "v"]
    old = pd.read_parquet(path) if path.exists() else pd.DataFrame({"c": pd.Series(dtype=str), "d": pd.Series(dtype="datetime64[ns]"), **{k: pd.Series(dtype="float32") for k in cols}})
    place, column = pd.Series(np.arange(len(dates)), dates), {str(c): j for j, c in enumerate(codes)}
    n, end = len(dates), time.time() + minutes * 60
    seen = np.zeros(want.shape, bool)
    di, si = old["d"].map(place), old["c"].map(column)
    ok = (di.notna() & si.notna()).to_numpy()
    seen[di[ok].astype(int), si[ok].astype(int)] = True
    seen[-3:] = False                                          # 마지막 며칠은 확정값으로 다시 받는다
    miss = want & ~seen

    def fill(j: int) -> list[tuple]:
        code, left, out = str(codes[j]), np.flatnonzero(miss[:, j]), []
        while len(left) and time.time() < end:
            top = left[-1]
            before = dates[top + 1] if top + 1 < n else dates[top] + pd.Timedelta(days=1)
            page = flow_page(code, before.strftime("%Y%m%d"))
            low = top - 59
            if page:
                low = min(int(np.searchsorted(dates, page[-1][0])), top)
                got = {r[0] for r in page}
                out += [(code, *r) for r in page]
                out += [(code, dates[i], None, None, None, None) for i in range(low, top + 1) if dates[i] not in got]    # 거래정지로 빈 날
            left = left[left < low]
        return out
    todo = np.flatnonzero(miss.any(0))
    with ThreadPoolExecutor(workers) as ex:
        new = [r for rows in ex.map(fill, todo) for r in rows]
    if new:
        new = pd.DataFrame(new, columns=["c", "d", *cols]).astype({k: "float32" for k in cols})
        old = pd.concat([old, new], ignore_index=True).drop_duplicates(["c", "d"], keep="last").sort_values(["c", "d"], ignore_index=True)
        CACHE.mkdir(exist_ok=True)
        old.to_parquet(path, compression="zstd")
    out = {k: np.full(want.shape, np.nan, "float32") for k in cols}
    di, si = old["d"].map(place), old["c"].map(column)
    ok = (di.notna() & si.notna()).to_numpy()
    for k in cols:
        out[k][di[ok].astype(int), si[ok].astype(int)] = old[k].to_numpy("float32")[ok]
    print(f"수급 이력: {len(todo)}종목에서 {len(new)}행 새로 받음, 필요한 날의 {np.isfinite(out['f'][want]).mean():.1%} 확보", flush=True)
    return out


def unescape(t: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", t)).strip()


def news(code: str, n: int = 8) -> list[dict]:
    j = get_json(f"https://m.stock.naver.com/api/news/stock/{code}", {"pageSize": n, "page": 1})
    out = []
    for group in j if isinstance(j, list) else []:
        for it in (group.get("items") or [])[:1]:
            title = unescape(it.get("titleFull") or it.get("title") or "")
            office, article = it.get("officeId"), it.get("articleId")
            out.append({"t": title, "s": it.get("officeName", ""), "d": str(it.get("datetime", ""))[:12],
                        "u": f"https://n.news.naver.com/mnews/article/{office}/{article}" if office and article else None})
    return [x for x in out if x["t"]][:n]


# ---------------------------------------------------------------- 업종, 테마, 증권사 의견, 공시, 시장 수급
def _pages(url: str, key: str) -> list[dict]:
    out, page = [], 1
    while True:
        items = (get_json(url, {"page": page, "pageSize": 100}) or {}).get(key) or []
        out += items
        if len(items) < 100:
            return out
        page += 1


def groups(kind: str, workers: int = 6) -> list[dict]:
    """kind: industry(업종) 또는 theme(테마). 이름, 오늘 등락률, 소속 종목 코드."""
    base = f"https://m.stock.naver.com/api/stocks/{kind}"
    heads = [g for g in _pages(base, "groups") if g.get("no") and g.get("name")]
    with ThreadPoolExecutor(workers) as ex:
        lists = list(ex.map(lambda g: _pages(f"{base}/{g['no']}", "stocks"), heads))
    return [{"no": g["no"], "name": tidy(g["name"]), "chg": (num(g.get("changeRate")) or 0) / 100,
             "codes": [x["itemCode"] for x in m if x.get("itemCode")]} for g, m in zip(heads, lists)]


# 네이버 업종 이름은 띄어쓰기가 없어 화면에서 읽기 어렵다.
_NAMES = {"반도체와반도체장비": "반도체", "우주항공과국방": "우주항공·국방", "에너지장비및서비스": "에너지장비", "건강관리기술": "의료 IT", "건강관리장비와용품": "의료기기",
          "건강관리업체및서비스": "의료서비스", "생명과학도구및서비스": "생명과학 도구", "생물공학": "바이오", "인터넷과카탈로그소매": "인터넷 쇼핑", "디스플레이장비및부품": "디스플레이 장비",
          "무역회사와판매업체": "무역", "양방향미디어와서비스": "인터넷 플랫폼", "전자장비와기기": "전자부품", "백화점과일반상점": "백화점", "항공화물운송과물류": "물류",
          "호텔,레스토랑,레저": "호텔·레저", "방송과엔터테인먼트": "엔터테인먼트", "상업서비스와공급품": "상업서비스", "다각화된통신서비스": "유선통신", "다각화된소비자서비스": "소비자서비스",
          "섬유,의류,신발,호화품": "의류·패션", "컴퓨터와주변기기": "컴퓨터", "레저용장비와제품": "레저용품", "가정용기기와용품": "가전", "식품과기본식료품소매": "식료품 소매",
          "석유와가스": "정유·가스", "종이와목재": "제지", "도로와철도운송": "육상운송", "게임엔터테인먼트": "게임", "무선통신서비스": "이동통신"}
tidy = lambda name: _NAMES.get(name, name)


def opinion(code: str) -> dict | None:
    """증권사 목표주가 평균, 투자의견 평균(1 매도 ~ 5 적극 매수), 추정 PER, 배당수익률."""
    j = get_json(f"https://m.stock.naver.com/api/stock/{code}/integration")
    if not j:
        return None
    info, cons = {t.get("code"): num(t.get("value")) for t in j.get("totalInfos") or []}, j.get("consensusInfo") or {}
    out = {"target": num(cons.get("priceTargetMean")), "rec": num(cons.get("recommMean")), "at": cons.get("createDate"),
           "cper": info.get("cnsPer"), "dy": info.get("dividendYieldRatio"), "own": info.get("foreignRate")}
    return out if any(v is not None for v in out.values()) else None


def reports(code: str, n: int = 6) -> list[dict]:
    """증권사 리포트 제목. 본문은 가져오지 않고 목표주가를 올렸는지 내렸는지만 읽는다."""
    j = get_json(f"https://m.stock.naver.com/api/research/stock/{code}", {"pageSize": n})
    out = []
    for r in j if isinstance(j, list) else []:
        text = f"{r.get('title', '')} {r.get('previewContent', '')}"
        m = re.search(r"목표\s?주?가[^.]{0,30}?\d[\d,.]*\s?만?\s?원[^.]{0,14}?(상향|하향)", text)
        out.append({"t": unescape(r.get("title") or ""), "s": r.get("brokerName", ""), "d": str(r.get("writeDate", "")), "id": r.get("researchId"),
                    "move": {"상향": 1, "하향": -1}.get(m[1] if m else "", 0)})
    return [x for x in out if x["t"]][:n]


# 공시 제목을 읽어 주가에 부담이 되는 종류와 반가운 종류를 가른다. 의례적인 안내는 싣지 않는다.
NOISE = re.compile(r"가격제한폭|주주명부폐쇄|기준일|기업설명회|배당락|투자유의안내|주주총회\s?소집|감사보고서|정기주주총회|업종변경|소수계좌|특정계좌|단일계좌|종가급변|상한가잔량|지정해제 및")
NEUTRAL = re.compile(r"종속회사|자회사의|미지정|유예|해제|만기전|신탁계약\s?해지|정지\((?:무상증자|단일판매)|우B?\)$")
SERIOUS = re.compile(r"횡령|배임|상장폐지|관리종목|불성실|부도|회생|파산|투자위험|감사의견")
BAD = re.compile(r"유상증자|전환사채|신주인수권|교환사채|자기주식\s?처분|소송|정지|투자경고|투자주의|감자(?!\(주식소각)|해지")
GOOD = re.compile(r"공급계약\s?체결|자기주식\s?취득|(?:소각|무상증자|배당)\s?결정|기업가치\s?제고|신규시설투자|특허권?\s?취득")
_COMPANY = re.compile(r"^(?:(?:주식회사|\(주\)|㈜)\s+\S+|\S+\s+(?:주식회사|\(주\))|\S+)\s+(?=\S)")


def headline(title: str) -> str:
    """공시 제목 앞에 붙은 회사 이름을 뗀다."""
    t = unescape(title).strip()
    return t[t.index("[투자주의]"):] if "[투자주의]" in t else _COMPANY.sub("", t, count=1)


def weigh(t: str) -> int:
    """-2 회사가 위태로운 일, -1 주가에 부담이 되는 종류, 1 반가운 종류, 0 판단하지 않음 (자회사 공시와 지정 해제 등)."""
    if NEUTRAL.search(t):
        return 0
    if SERIOUS.search(t):
        return -1 if "출자법인" in t else -2
    return -1 if BAD.search(t) else 1 if GOOD.search(t) else 0


def disclosures(code: str, n: int = 8) -> list[dict]:
    """공시 제목과 종류 (k는 weigh의 값)."""
    j = get_json(f"https://m.stock.naver.com/api/stock/{code}/disclosure", {"pageSize": 30, "page": 1})
    out = []
    for r in j if isinstance(j, list) else []:
        t = headline(r.get("title") or "")
        out.append({"t": t, "d": str(r.get("datetime", ""))[:10], "k": weigh(t), "id": r.get("disclosureId")})
    return [x for x in out if x["t"] and not NOISE.search(x["t"])][:n]


def market_flows(days: list[str]) -> dict[str, list[dict]]:
    """시장별 개인, 외국인, 기관 순매수 (억원). 이미 받은 날은 캐시를 쓴다. days는 YYYYMMDD."""
    path = CACHE / "market_flows.json"
    known = json.loads(path.read_text()) if path.exists() else {}
    todo = [(m, d) for m in ("KOSPI", "KOSDAQ") for d in days if f"{m}{d}" not in known or d == days[-1]]

    def one(job):
        m, d = job
        j = get_json(f"https://m.stock.naver.com/api/index/{m}/trend", {"bizdate": d}) or {}
        v = [num(j.get(k)) for k in ("personalValue", "foreignValue", "institutionalValue")]
        return f"{m}{d}", v if j.get("bizdate") == d and None not in v else None
    with ThreadPoolExecutor(6) as ex:
        known |= {k: v for k, v in ex.map(one, todo) if v}
    path.write_text(json.dumps(known))
    return {m: [{"d": d, "p": v[0], "f": v[1], "i": v[2]} for d in days if (v := known.get(f"{m}{d}"))] for m in ("KOSPI", "KOSDAQ")}


def yahoo(symbol: str, rng: str = "1y") -> dict | None:
    j = get_json(f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}", {"range": rng, "interval": "1d"})
    try:
        res = j["chart"]["result"][0]
        close = [c for c in res["indicators"]["quote"][0]["close"] if c is not None]
        return {"close": close[-1], "prev": close[-2], "series": close[-60:]}
    except (TypeError, KeyError, IndexError):
        return None


def products(back: int = 12) -> dict[str, str]:
    """상장사가 거래소에 낸 주요 제품. 미리 써 둔 소개 글이 없는 새 종목에만 쓴다. 받지 못하면 빈 사전."""
    base = "https://raw.githubusercontent.com/FinanceData/fdr_krx_data_cache/master/data/listing/desc"
    for i in range(back):
        r = get(f"{base}/{today_kst() - dt.timedelta(days=i)}.csv", tries=1)
        if r is not None:
            rows = csv.DictReader(io.StringIO(r.content.decode("utf-8-sig")))
            return {x["Code"]: re.sub(r"\s+", " ", x.get("Products") or "").strip(" -,") for x in rows if x.get("Code")}
    return {}


def today_kst() -> dt.date:
    return (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=9)).date()
