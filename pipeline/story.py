"""숫자를 읽기 쉬운 글로 바꾼다. 모든 문장은 계산된 값에서만 나오며, 값이 없으면 그 문장을 쓰지 않는다."""
from __future__ import annotations

import datetime as dt
import re

from .plan import tick

pct = lambda x, d=1: f"{abs(x) * 100:.{d}f}%"


def signed(x: float, d: int = 1) -> str:
    r = round(x * 100, d)
    return f"{'+' if r > 0 else '−' if r < 0 else ''}{abs(r):.{d}f}%"


def josa(word: str, a: str, b: str) -> str:
    c = word[-1]
    if "가" <= c <= "힣":
        return word + (a if (ord(c) - 0xAC00) % 28 else b)
    return word + (a if c.upper() in "013678LMNR" else b)


def ro(number: str) -> str:
    """숫자 뒤의 '로/으로'."""
    return number + ("으로" if number[-1] in "036" else "로")


def eok(x: float) -> str:
    """억원 단위 금액을 읽기 좋게."""
    x = abs(round(x))
    jo, rest = divmod(x, 10_000)
    return f"{jo:,}조 {rest:,}억원" if jo and rest else f"{jo:,}조원" if jo else f"{rest:,}억원"


def day(iso: str) -> str:
    d = dt.date.fromisoformat(iso)
    return f"{d.month}월 {d.day}일"


def market(date: str, index: list[dict], regime: dict, investors: dict, sectors: list[dict], fg: dict, macro: list[dict]) -> dict:
    """시황 글. head는 한 줄 요약, parts는 (제목, 본문)."""
    ks = next((x for x in index if x["name"] == "KOSPI"), None)
    kq = next((x for x in index if x["name"] == "KOSDAQ"), None)
    parts, head = [], []
    if ks and kq:
        say = lambda x, n: f"{josa(n, '은', '는')} {ro(format(x['close'], ',.2f'))} {pct(x['chg'], 2)} {'올랐' if x['chg'] > 0 else '내렸'}"
        same = ks["chg"] * kq["chg"] > 0
        body = f"{day(date)} {say(ks, '코스피')}{'고' if same else '지만'} {say(kq, '코스닥')}습니다."
        if regime.get("up") is not None:
            wide = regime["up"] / max(1, regime["up"] + regime["down"])
            tail = "오른 종목이 훨씬 많았습니다" if wide > .62 else "내린 종목이 훨씬 많았습니다" if wide < .38 else "오른 종목과 내린 종목 수가 비슷했습니다"
            body += f" 오른 종목은 {regime['up']:,}개, 내린 종목은 {regime['down']:,}개로 {tail}."
            if ks["chg"] > 0 and wide < .42:
                body += " 지수는 올랐지만 일부 대형주가 끌어올린 결과입니다."
            if ks["chg"] < 0 and wide > .58:
                body += " 지수는 내렸지만 대형주 몇 곳의 하락이 컸고, 나머지는 버텼습니다."
        parts.append(("지수", body))
        head.append(f"코스피 {signed(ks['chg'], 2)}")
    flow = (investors.get("KOSPI") or [])[-1:]
    if flow and flow[0]["d"] == date.replace("-", ""):
        who = sorted((("개인", flow[0]["p"]), ("외국인", flow[0]["f"]), ("기관", flow[0]["i"])), key=lambda x: -x[1])
        buy, sell = [(n, v) for n, v in who if v > 0], [(n, v) for n, v in who[::-1] if v < 0]
        if buy and sell:
            line = lambda xs: ", ".join(f"{josa(n, '이', '가')} {eok(v)}" for n, v in xs)
            body = f"코스피에서 {line(buy)}을 순매수했고 {line(sell)}을 순매도했습니다."
            week = {n: sum(x[k] for x in investors["KOSPI"][-5:]) for n, k in (("외국인", "f"), ("기관", "i"))}
            body += " 최근 5거래일로는 " + ", ".join(f"{josa(n, '이', '가')} {eok(v)} {'순매수' if v > 0 else '순매도'}" for n, v in week.items()) + "입니다."
            parts.append(("수급", body))
            head.append(f"{buy[0][0]} {eok(buy[0][1])} 순매수")
    big = [g for g in sectors if g["n"] >= 5 and g["cap"] >= 3e12]
    if len(big) >= 6:
        o = sorted(big, key=lambda g: -g["chg"][0])
        name = lambda gs: ", ".join(f"{g['name']}({signed(g['chg'][0])})" for g in gs)
        parts.append(("업종", f"큰 업종 가운데 {name(o[:3])}의 성적이 가장 좋았고 {name(o[-3:][::-1])}의 성적이 가장 나빴습니다."))
        head.append(f"{o[0]['name']} 강세" if o[0]["chg"][0] > 0 else f"{o[-1]['name']} 약세")
    if fg.get("value") is not None:
        body = f"공포·탐욕 지수는 {ro(str(fg['value']))} {fg['label']} 구간입니다."
        if fg.get("month") is not None and abs(fg["value"] - fg["month"]) >= 5:
            body += f" 한 달 전 {fg['month']}보다 {abs(fg['value'] - fg['month'])} {'높습니다' if fg['value'] > fg['month'] else '낮습니다'}."
        a = next((x for x in fg.get("after") or [] if x["level"] == fg["label"]), None)
        if a:
            body += f" 과거에 {fg['label']} 구간이던 날 뒤 20거래일 동안 코스피는 평균 {pct(a['avg'])} {'올랐' if a['avg'] > 0 else '내렸'}고, 오른 경우는 {a['up'] * 100:.0f}%였습니다."
        parts.append(("심리", body))
    if macro:
        m = {x["name"]: x for x in macro}
        bits = [f"{josa(n, '은', '는')} {m[k]['close']:,.{d}f}{u}({signed(m[k]['chg'], 2)})" for k, n, d, u in
                (("원/달러", "원/달러 환율", 1, "원"), ("S&P 500", "S&P 500", 0, ""), ("나스닥", "나스닥", 0, "")) if k in m]
        if bits:
            parts.append(("해외", ", ".join(bits) + "입니다."))
    return {"head": " · ".join(head), "parts": [{"t": t, "x": x} for t, x in parts]}


# 공시 제목을 쉬운 말로. 위에서부터 처음 맞는 것을 쓴다.
PLAIN = [(re.compile(a), b) for a, b in (
    (r"횡령|배임", "횡령이나 배임 혐의와 관련된 공시가 나왔습니다. 결과에 따라 거래가 멈출 수 있습니다."),
    (r"상장폐지|관리종목|감사의견", "상장 자격과 관련된 공시가 나왔습니다."),
    (r"불성실", "불성실공시법인 지정과 관련된 공시가 나왔습니다."),
    (r"부도|회생|파산", "부도나 회생 절차와 관련된 공시가 나왔습니다."),
    (r"투자위험", "거래소가 투자위험종목으로 지정하거나 예고했습니다. 거래가 멈출 수 있습니다."),
    (r"투자경고", "거래소가 투자경고종목으로 지정하거나 예고했습니다. 짧은 기간에 급하게 올랐다는 뜻입니다."),
    (r"투자주의|정지", "거래소가 거래 정지나 투자 주의를 알렸습니다."),
    (r"유상증자", "유상증자와 관련된 공시가 나왔습니다. 주식 수가 늘면 한 주의 몫이 줄어듭니다."),
    (r"전환|신주인수권|교환", "주식으로 바뀔 수 있는 채권과 관련된 공시가 나왔습니다. 주식 수가 늘 수 있습니다."),
    (r"처분", "회사가 가지고 있던 자기주식을 내놓기로 했습니다."),
    (r"소송", "소송과 관련된 공시가 나왔습니다."),
    (r"해지", "맺었던 계약이 끊겼다는 공시가 나왔습니다."),
    (r"공급계약", "새 공급 계약을 맺었다고 공시했습니다."),
    (r"소각", "주식을 소각하기로 했습니다. 남은 주식의 몫이 커집니다."),
    (r"취득", "자기주식을 사들이기로 했습니다."),
    (r"배당", "배당을 결정했습니다."),
    (r"기업가치", "기업가치를 높이겠다는 계획을 공시했습니다."),
    (r"시설투자", "새 시설에 투자하기로 했습니다."))]


def plain(title: str) -> str:
    return next((b for a, b in PLAIN if a.search(title)), f"'{title[:40]}' 공시가 나왔습니다.")


won = lambda x: f"{round(x):,}원"
near = lambda p: round(p / tick(p)) * tick(p)           # 가장 가까운 호가. src/lib.ts의 snap과 같은 규칙
VOL = {"low": "변동이 작은", "mid": "변동이 보통인", "high": "변동이 큰"}
NAME = {"swing": "단기", "mid": "중기"}
LEVEL = {-2: "적극 매도", -1: "매도", 0: "중립", 1: "매수", 2: "적극 매수"}
_X = {"vr1", "vr5", "volr"}
_N = {"rsi", "mfi"}
_BARE = {"clv", "skew"}      # 숫자만 봐서는 뜻을 알 수 없어 순위만 적는다
_ABS = {"bbw", "atrp", "vol20", "stoch", "max20"}


def reading(k: str, v: float) -> str:
    """지표 값을 단위와 함께."""
    if k == "liq":
        return f"하루 {eok(v / 1e8)}"
    if k in _X:
        return f"{v:.1f}배"
    if k in _N:
        return f"{v:.0f}"
    if k.startswith("fr"):
        return f"{'+' if v > 0 else '−' if v < 0 else ''}{abs(v):.2f}%p"
    return pct(v) if k in _ABS or k.endswith("pos") else signed(v)


# 지표를 (값이 다른 종목보다 높을 때, 낮을 때)의 말로 푼다
_SAY = {
    "ma5": ("5일 평균보다 위에 있는 점", "5일 평균보다 아래에 있는 점"), "ma20": ("20일 평균보다 위에 있는 점", "20일 평균보다 아래에 있는 점"),
    "ma60": ("60일 평균보다 위에 있는 점", "60일 평균보다 아래에 있는 점"), "ma120": ("120일 평균보다 위에 있는 점", "120일 평균보다 아래에 있는 점"),
    "ma20_60": ("20일 평균이 60일 평균보다 높은 점", "20일 평균이 60일 평균보다 낮은 점"), "rsi": ("RSI가 높은 점", "RSI가 낮은 점"),
    "macd": ("MACD가 신호선 위로 벌어진 점", "MACD가 신호선 아래로 벌어진 점"), "bbp": ("볼린저밴드 위쪽에 있는 점", "볼린저밴드 아래쪽에 있는 점"),
    "bbw": ("최근 가격 폭이 넓은 점", "최근 가격 폭이 좁은 점"), "atrp": ("하루 움직임이 큰 점", "하루 움직임이 작은 점"),
    "vol20": ("최근 한 달 많이 흔들린 점", "최근 한 달 덜 흔들린 점"), "volr": ("흔들림이 커지고 있는 점", "흔들림이 잦아든 점"),
    "vr5": ("이번 주 거래가 늘어난 점", "이번 주 거래가 줄어든 점"), "vr1": ("오늘 거래가 몰린 점", "오늘 거래가 뜸한 점"),
    "obv": ("오른 날에 거래가 몰린 점", "내린 날에 거래가 몰린 점"), "mfi": ("자금흐름지수가 높은 점", "자금흐름지수가 낮은 점"),
    "stoch": ("최근 2주 가격대의 위쪽에 있는 점", "최근 2주 가격대의 아래쪽에 있는 점"), "hi52": ("52주 최고가에 가까운 점", "52주 최고가에서 멀리 내려온 점"),
    "lo52": ("52주 최저가에서 많이 올라온 점", "52주 최저가에 가까운 점"), "clv": ("하루 중 높은 가격에서 끝나는 날이 많은 점", "하루 중 낮은 가격에서 끝나는 날이 많은 점"),
    "max20": ("최근 한 달 사이 급등한 날이 있는 점", "최근 한 달 사이 급등한 날이 없는 점"), "skew": ("가끔 크게 오르는 모습", "가끔 크게 내리는 모습"),
    "liq": ("거래대금이 많은 점", "거래대금이 적은 점"),
}
_WHEN = {"ret1": "하루 사이", "ret5": "일주일 사이", "ret10": "2주 사이", "ret20": "한 달 사이", "ret60": "석 달 사이", "ret120": "여섯 달 사이", "mom12_1": "지난 1년 동안"}
_WHO = {"f": "외국인이", "i": "기관이", "p": "개인이", "fi": "외국인과 기관이"}


def state(k: str, v: float, high: bool) -> str:
    """지표 하나를 상태로 풀어 쓴다. high: 다른 종목보다 높은 편인지."""
    if k in _SAY:
        return _SAY[k][0 if high else 1]
    more = "많이" if high == (v > 0) else "덜"
    if k in _WHEN:
        return f"{_WHEN[k]} {more} {'오른' if v > 0 else '내린'} 점"
    m = re.fullmatch(r"(fi|f|i|p|fr)(\d+|pos)", k)
    if m[2] == "pos":
        return f"최근 한 달 {_WHO[m[1]]} 산 날이 {'많은' if high else '적은'} 점"
    if m[1] == "fr":
        return f"{m[2]}일 동안 외국인 지분율이 {more} {'는' if v > 0 else '준'} 점"
    return f"{'하루' if m[2] == '1' else m[2] + '일'} 동안 {_WHO[m[1]]} {more} {'산' if v > 0 else '판'} 점"


def factor(x: dict) -> str:
    """'20일 동안 기관이 많이 판 점(−3.2%, 하위 8%)' 꼴."""
    r = x["r"]
    where = f"상위 {max(1, round((1 - r) * 100))}%" if r >= .5 else f"하위 {max(1, round(r * 100))}%"
    return f"{state(x['k'], x['v'], r >= .5)}({where if x['k'] in _BARE else reading(x['k'], x['v']) + ', ' + where})"


def score_reason(x: dict, w: dict[str, float], top: list[dict], k: str, n: int, place: int, grave: bool) -> list[str]:
    """이 점수가 나온 까닭. x: 종목 행의 단기나 중기 값, w: 실제로 쓴 비중, top: 모델이 크게 본 지표, n과 place: 분석한 종목 수와 모델 순위."""
    label = {"model": "모델", "fund": "재무", "news": "뉴스"}
    mix = ", ".join(f"{label[a]} 점수 {x['parts'][a]}점을 {b:.0%}" for a, b in w.items())
    out = [f"{NAME[k]} 점수는 {x['score']}점입니다. " + (f"{mix}로 섞은 값입니다." if len(w) > 1 else "지금은 모델 점수만으로 매깁니다."),
           f"모델은 분석한 {n:,}개 종목 가운데 이 종목을 {place:,}번째로 유망하게 보았습니다."]
    top = [t for t in top if abs(t["r"] - .5) >= .1]                  # 다른 종목과 비슷한 지표는 이유로 들지 않는다
    for word, some in (("올린", [t for t in top if t["w"] > 0]), ("깎은", [t for t in top if t["w"] < 0])):
        if some:
            out.append(f"점수를 {word} 까닭은 {', '.join(map(factor, some[:2]))}입니다.")
    s, lv, ev = x["score"], x["lv"], x["ev"]
    raw = 2 if s >= 80 else 1 if s >= 60 else 0 if s >= 40 else -1 if s >= 20 else -2
    earn = f"비슷한 과거 사례를 매매 규칙대로 했을 때 평균 {signed(ev)}"
    to = "으로" if lv == 0 else "로"
    if grave:
        out.append(f"상장 자격과 관련된 공시가 있어 종합 판정은 '{LEVEL[lv]}'{to} 두었습니다.")
    elif lv == raw:
        out.append(f"{earn}였고, 종합 판정은 '{LEVEL[lv]}'입니다.")
    else:
        out.append(f"점수만 보면 '{LEVEL[raw]}'지만 {earn}여서 종합 판정은 '{LEVEL[lv]}'{to} 조정했습니다.")
    return out


def range_reason(row: dict, detail: dict, vol: tuple[float, float, float]) -> list[str]:
    """예상 범위가 나온 까닭. vol: 앞으로 60일의 하루 변동성 예측, 최근 20일과 1년의 실제 값."""
    fc, p = detail["fc"], row["price"]
    at = lambda q: near(p * (1 + fc["fan"][q][-1] / 1000))
    a, b, c = vol
    than = "최근보다 잔잔해질" if a < b * .9 else "최근보다 더 흔들릴" if a > b * 1.1 else "최근과 비슷하게 움직일"
    return [f"앞으로 60거래일 동안 하루 {pct(a)} 안팎으로 움직일 것으로 계산했습니다. 최근 20일은 {pct(b)}, 지난 1년은 {pct(c)}였으니 {than} 것으로 본 셈입니다.",
            f"점수와 변동성이 비슷했던 과거 사례 {fc['n']:,}건({fc['stocks']:,}개 종목)을 찾아, 그 뒤 실제로 움직인 길을 이 종목의 변동성에 맞춰 늘이거나 줄였습니다.",
            f"60거래일 뒤 가운데 값은 {won(at(10))}({signed(fc['fan'][10][-1] / 1000)})이고, 열 번 가운데 여덟 번은 {won(at(2))}에서 {won(at(18))} 사이였습니다. 이 기간에 오른 사례는 {fc['up']['60'] * 100:.0f}%입니다."]


def price_reason(row: dict, detail: dict, k: str, spec: dict) -> list[str]:
    """매수, 목표, 손절 가격이 나온 까닭. spec: plan.measure()의 결과."""
    plan, close = row[k]["plan"], row["price"]
    b, a = spec["buckets"][plan["vol"]], row["atrp"] * close
    capped = b["stop"] * row["atrp"] > spec["maxLoss"]
    since, test = int(spec["split"][:4]), b["test"]
    out = [f"매수가 {josa(won(plan['buy']), '은', '는')} 종가에서 하루 변동폭({won(a)})의 {b['dip']:g}배만큼 내려온 값입니다. 사흘 안에 닿지 않으면 사지 않습니다." if b["dip"] else
           f"매수가 {josa(won(plan['buy']), '은', '는')} 오늘 종가입니다. 기다렸다 사는 쪽이 과거에 더 낫지 않았습니다.",
           f"목표가 {josa(won(plan['sell']), '은', '는')} 매수가에 하루 변동폭의 {b['target']:g}배를 더한 값이고, 손절가 {josa(won(plan['stop']), '은', '는')} "
           + (f"손실이 {spec['maxLoss']:.0%}를 넘지 않도록 막은 값입니다." if capped else f"{b['stop']:g}배를 뺀 값입니다."),
           f"이 배수와 보유 기간 {plan['hold']}거래일은 {VOL[plan['vol']]} 종목에서 {spec['split'][:7].replace('-', '년 ')}월 이전 매매를 되돌려 보고 가장 나았던 조합입니다."]
    if test.get("n"):
        out.append(f"규칙을 고를 때 쓰지 않은 그 뒤의 매매 {test['n']:,}건에서는 비용을 빼고 평균 {signed(test['avg'], 2)}, 이익으로 끝난 비율은 {test['win'] * 100:.0f}%였습니다.")
    x = detail["fc"]["plan"][k]
    out.append(f"이 종목과 비슷한 사례에서는 목표가에 먼저 닿은 경우가 {x['win'][-1] / 10:.0f}%, 손절가에 먼저 닿은 경우가 {x['lose'][-1] / 10:.0f}%였습니다."
               + (f" 나머지는 기한까지 들고 있다가 팔았고, 평균 {signed(x['rest'])}였습니다." if x.get("rest") is not None else ""))
    return out


def fair_reason(row: dict, bps: float | None, roe: float | None) -> str | None:
    """적정가(잔여이익모델)가 나온 까닭. 9%와 10%는 run.fair_value의 need, fade와 같다."""
    if not row.get("fair") or not bps or roe is None:
        return None
    now = f"ROE {'−' if roe < 0 else ''}{abs(roe):.1f}%가 투자자가 바라는 수익률 9%"
    how = f"{now}를 웃도는 몫을 더한" if roe >= 9 else f"{now}에 못 미치는 몫을 뺀"
    return f"적정가 {josa(won(row['fair']), '은', '는')} 한 주의 순자산 {won(bps)}에서 시작해, {how} 값입니다. 그 차이는 해마다 10%씩 줄어든다고 보았습니다."


def points(row: dict, detail: dict, study: dict, asof: str) -> dict[str, list[dict]]:
    """종목의 좋은 점과 조심할 점. k는 화면에서 이동할 자리."""
    good, bad = [], []
    add = lambda side, w, k, t: side.append((w, k, t))
    for h, name in (("mid", "중기"), ("swing", "단기")):
        p, f = row[h]["parts"]["model"], detail["fc"]["plan"][h]
        if p >= 90:
            add(good, 9, "why", f"{name} 모델 점수가 분석한 종목 가운데 상위 {max(1, 100 - p)}%입니다.")
        elif p <= 20:
            add(bad, 9, "why", f"{name} 모델 점수가 하위 {max(1, p)}%입니다. 비슷한 점수였던 종목은 대체로 시장보다 덜 올랐습니다.")
        if f["ev"] >= .01:
            add(good, 7, "plan", f"과거 비슷한 사례에서 {name} 매매 규칙대로 했을 때 비용을 뺀 평균 수익이 {signed(f['ev'])}였습니다.")
        elif f["ev"] <= -.01:
            add(bad, 7, "plan", f"과거 비슷한 사례에서 {name} 매매 규칙대로 했을 때 평균 {pct(f['ev'])} 손해였습니다.")
    fin, fund = detail.get("fin") or {}, detail.get("fund") or {}
    ttm = fin.get("ttm") or {}
    if ttm.get("net") is not None and ttm["net"] < 0:
        add(bad, 8, "fin", f"최근 4개 분기 합계로 {eok(ttm['net'])} 순손실입니다.")
    elif fund.get("profit", 0) >= 85 and row.get("roe"):
        add(good, 6, "fin", f"ROE가 {row['roe']:.1f}%로 수익성이 상위 {100 - fund['profit']:.0f}% 안에 듭니다.")
    if fund.get("growth", 0) >= 85:
        add(good, 5, "fin", f"매출과 이익이 늘어난 속도가 상위 {max(1, 100 - fund['growth']):.0f}% 안에 듭니다.")
    elif 0 < fund.get("growth", 50) <= 12:
        add(bad, 4, "fin", "매출이나 이익이 지난해보다 크게 줄었습니다.")
    if ttm.get("debt") and ttm["debt"] >= 250:
        add(bad, 5, "fin", f"부채비율이 {ttm['debt']:,.0f}%로 높습니다.")
    if row.get("per") and fund.get("value", 0) >= 85:
        add(good, 5, "worth", f"PER {row['per']}배, PBR {row['pbr']}배로 이익과 자산에 견줘 싼 편입니다.")
    if row.get("fair") and row["price"] > row["fair"] * 2.5:
        add(bad, 3, "worth", f"재무로 계산한 적정가의 {row['price'] / row['fair']:.1f}배 가격입니다. 이익이 크게 늘 것이라는 기대가 담긴 값입니다.")
    if row.get("target"):
        gap = row["target"] / row["price"] - 1
        if gap >= .25:
            add(good, 4, "worth", f"증권사 평균 목표주가가 종가보다 {pct(gap, 0)} 높습니다.")
        elif gap <= 0:
            add(bad, 6, "worth", "주가가 이미 증권사 평균 목표주가를 넘었습니다.")
    recent = [r for r in detail.get("reports") or [] if r["d"] >= str(dt.date.fromisoformat(asof) - dt.timedelta(days=45))]
    ups, downs = sum(r["move"] > 0 for r in recent), sum(r["move"] < 0 for r in recent)
    if ups > downs:
        add(good, 4, "news", f"최근 45일 동안 목표주가를 올린 리포트가 {ups}건 나왔습니다.")
    elif downs > ups:
        add(bad, 4, "news", f"최근 45일 동안 목표주가를 내린 리포트가 {downs}건 나왔습니다.")
    if row["atrp"] >= .055:
        add(bad, 6, "chart", f"하루에 평균 {pct(row['atrp'])} 움직입니다. 같은 금액을 사도 손익이 크게 흔들립니다.")
    since = detail["sigFrom"]
    lit = {s["k"]: s["d"] for s in sorted(detail.get("sig") or [], key=lambda s: s["d"]) if s["d"] >= since}
    marks = sorted(((study[k].get("60"), k, d) for k, d in lit.items() if (study.get(k) or {}).get("60")), key=lambda x: x[0]["t"])
    if marks and marks[0][0]["t"] <= -3 and marks[0][0]["ex"] <= -.01:
        x, k, d = marks[0]
        add(bad, 5, "sig", f"{day(d)} '{study[k]['t']}' 신호가 켜졌습니다. 과거 이 신호 뒤 60일 수익률은 다른 종목보다 평균 {pct(x['ex'])} 낮았습니다.")
    if marks and marks[-1][0]["t"] >= 2 and marks[-1][0]["ex"] >= .005:
        x, k, d = marks[-1]
        add(good, 5, "sig", f"{day(d)} '{study[k]['t']}' 신호가 켜졌습니다. 과거 이 신호 뒤 60일 수익률은 다른 종목보다 평균 {pct(x['ex'])} 높았습니다.")
    month = str(dt.date.fromisoformat(asof) - dt.timedelta(days=60))
    for side, k, w in ((bad, -1, 6), (good, 1, 3)):
        x = next((x for x in detail.get("disc") or [] if x["k"] * k > 0 and x["d"] >= month), None)
        if x:
            add(side, w, "news", f"{day(x['d'])} {plain(x['t'])}")
    if row.get("news") and abs(row["news"]["s"]) >= 40:
        add(good if row["news"]["s"] > 0 else bad, 5, "news", f"뉴스 분석: {row['news']['r']}")
    if (row.get("dy") or 0) >= 4:
        add(good, 3, "worth", f"배당수익률이 {row['dy']:.1f}%입니다.")
    top = lambda side: [{"k": k, "t": t} for _, k, t in sorted(side, key=lambda x: -x[0])[:5]]
    return {"good": top(good), "bad": top(bad)}
