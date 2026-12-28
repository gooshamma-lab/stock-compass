import { useState } from 'react';
import { Lines, PriceChart, TwinChart } from '../charts';
import { HORIZON, RISK, VOL, big, josa, pct, profile, share, shortDay, sizing, useDetail, verdict, watch, won } from '../lib';
import type { Detail, Fin, Part, Stock, Summary } from '../types';
import { Back, Btn, Change, Meter, Pct, Plus, Roll, Slider, Tabs } from '../ui';
import { toggleWatch } from './Watch';

const PART: Record<Part, string> = { chart: '차트와 거래량', flow: '외국인과 기관 수급', news: '뉴스', fund: '재무' };
const feat = (k: string, v: number | null) => {
  if (v === null) return '–';
  if (k === 'rsi' || k === 'mfi') return v.toFixed(0);
  if (k === 'stoch' || k === 'bbp' || k === 'macd' || k === 'skew' || k === 'clv' || k === 'obv') return v.toFixed(2);
  if (k.startsWith('vr') || k === 'volr') return `${v.toFixed(1)}배`;
  if (k.startsWith('fr')) return `${v > 0 ? '+' : ''}${v.toFixed(2)}%p`;
  if (k === 'liq') return `${big(v)}원`;
  if (['atrp', 'vol20', 'bbw', 'max20'].includes(k)) return share(v, 1);
  return pct(v);
};
/** 지표 값을 말로 풀어 준다. 점수와는 별개인 일반적인 해석이다. */
const TECH: { k: string; name: string; say: (v: number) => string }[] = [
  { k: 'rsi', name: 'RSI(14)', say: (v) => (v >= 70 ? '과열' : v <= 30 ? '과매도' : '보통') },
  { k: 'bbp', name: '볼린저밴드 위치', say: (v) => (v > 1 ? '상단 돌파' : v < -1 ? '하단 이탈' : '밴드 안') },
  { k: 'macd', name: 'MACD 히스토그램', say: (v) => (v > 0 ? '상승 힘 우세' : '하락 힘 우세') },
  { k: 'ma20', name: '20일 평균 대비', say: (v) => (v > 0 ? '위에 있음' : '아래에 있음') },
  { k: 'ma60', name: '60일 평균 대비', say: (v) => (v > 0 ? '위에 있음' : '아래에 있음') },
  { k: 'ma120', name: '120일 평균 대비', say: (v) => (v > 0 ? '위에 있음' : '아래에 있음') },
  { k: 'vr5', name: '최근 5일 거래량', say: (v) => (v >= 1.5 ? '평소보다 많음' : v <= 0.6 ? '평소보다 적음' : '평소 수준') },
  { k: 'mfi', name: '자금흐름지수(MFI)', say: (v) => (v >= 80 ? '과열' : v <= 20 ? '과매도' : '보통') },
  { k: 'hi52', name: '52주 고점 대비', say: (v) => (v > -0.05 ? '고점 근처' : v < -0.4 ? '크게 떨어짐' : '중간') },
  { k: 'atrp', name: '하루 평균 변동폭', say: (v) => (v > 0.05 ? '큼' : v < 0.025 ? '작음' : '보통') },
];

function Finance({ f, s }: { f: Fin; s: Stock }) {
  const eok = (v: number | null | undefined) => (v == null ? '–' : big(v * 1e8)), per = (v: number | null | undefined) => (v == null ? '–' : `${v.toFixed(1)}%`), w = (v: number | null | undefined) => (v == null ? '–' : won(v));
  const rows = ([['매출액', 'revenue', eok], ['영업이익', 'op', eok], ['순이익', 'net', eok], ['영업이익률', 'opm', per], ['ROE', 'roe', per], ['부채비율', 'debt', per], ['주당순이익(원)', 'eps', w], ['주당순자산(원)', 'bps', w]] as const).filter(([, k]) => f[k]);
  return (
    <>
      <div className="scroll"><table><thead><tr><th className="name">항목</th>{f.years.map((y, i) => <th key={y}>{y.slice(0, 4)}{f.est[i] ? ' 추정' : ''}</th>)}{f.ttm && <th>최근 4개 분기</th>}</tr></thead>
        <tbody>{rows.map(([n, k, fmt]) => <tr key={n}><td className="name">{n}</td>{f[k]!.map((x, i) => <td key={i}>{fmt(x)}</td>)}{f.ttm && <td><b>{fmt(f.ttm[k])}</b></td>}</tr>)}</tbody></table></div>
      {s.fair ? <p>최근 자산과 이익으로 계산한 주당 가치는 <b>{won(s.fair)}원</b>으로, 지금 주가는 이보다 {s.price > s.fair ? <><b>{pct(s.price / s.fair - 1, 0).replace('+', '')}</b> 비쌉니다.</> : <><b>{pct(1 - s.price / s.fair, 0).replace('+', '')}</b> 쌉니다.</>} <span className="mute">잔여이익모델(요구수익률 9%, 초과이익이 해마다 10%씩 감소) 기준이며, 성장주에는 낮게 나옵니다.</span></p>
        : <p className="mute">적자이거나 자료가 부족해 주당 가치를 계산하지 않았습니다.</p>}
    </>
  );
}

function Body({ s, d, all }: { s: Stock; d: Detail; all: Summary }) {
  const me = profile.use(), h = me.horizon, v = s[h], p = v.plan;
  const [span, setSpan] = useState<'60' | '120' | '240'>('120');
  const [loss, setLoss] = useState(RISK[me.risk].loss * 1000);
  const [cap, setCap] = useState(Math.round(me.capital / 1e6));
  const z = sizing(cap * 1e6, loss / 1000, p.buy, p.stop);
  const test = all.evals[h].plan.buckets[p.vol].test;
  const flows = d.flows?.length ? d.flows : null;
  const cum = (k: 'f' | 'i') => { let t = 0; return flows!.map((x) => (t += ((x[k] ?? 0) * s.price) / 1e8)); };
  const sumW = (['chart', 'flow', 'news', 'fund'] as const).reduce((t, k) => t + (v.parts[k] === null ? 0 : all.weights[h][k]), 0);
  const tilt = (x: { w: number }) => (x.w > 0 ? '점수를 올림' : '점수를 내림');
  const base = d.c.slice(-60), last = base[base.length - 1];
  return (
    <>
      <section className="plan">
        <div className="slab"><span>적정 매수가</span><p className="huge"><Roll value={p.buy} format={won} /><small>원</small></p><span>{p.buyMax > p.buy ? `${won(p.buyMax)}원 위로는 사지 않기` : '이 가격 위로는 사지 않기'}</span></div>
        <dl>
          <div><dt>매도가</dt><dd className="up"><Roll value={p.sell} format={won} />원</dd><dd><Pct v={p.sell / p.buy - 1} /></dd></div>
          <div><dt>손절가</dt><dd className="down"><Roll value={p.stop} format={won} />원</dd><dd><Pct v={p.stop / p.buy - 1} /></dd></div>
          <div><dt>보유 기간</dt><dd>최대 <Roll value={p.hold} format={(n) => `${n}`} />거래일</dd><dd>{p.days ? `보통 ${Math.round(p.days)}거래일 만에 끝남` : ''}</dd></div>
          <div><dt>종합점수</dt><dd><Roll value={v.score} format={(n) => `${n}`} />점</dd><dd>{verdict(v.score)}</dd></div>
        </dl>
      </section>
      <p className="lede">점수가 비슷했던 과거 종목 중 {share(v.up)}가 {all.evals[h].h}거래일 뒤 비용을 빼고도 올랐습니다. {test.win != null && test.avg != null && <>변동 크기가 비슷한 종목을 위 규칙대로 {won(test.n)}번 사고팔았을 때는 {share(test.win)}가 이익이었고 한 번에 평균 <Pct v={test.avg} d={2} />였습니다({all.evals[h].plan.split.slice(0, 4)}년 이후, 비용 포함).</>}{s.price > p.buyMax && ' 지금 주가는 매수 상한보다 높아서, 내려오기를 기다리는 편이 규칙에 맞습니다.'}</p>

      <section><div className="fig"><h2>주가와 앞으로 60거래일 예상 범위</h2><Tabs label="차트 기간" value={span} onChange={setSpan} items={[{ id: '60', name: '3개월' }, { id: '120', name: '6개월' }, { id: '240', name: '1년' }]} /></div>
        <PriceChart d={d} plan={p} price={s.price} span={+span} ahead={60} />
        <p className="mute">노란 범위는 점수와 변동성이 비슷했던 과거 종목들이 실제로 퍼진 정도입니다. 모델이 못 본 기간으로 확인했을 때 80% 범위에 실제로 들어온 비율은 {share(all.evals[h].cover)}였습니다.</p>
        <details><summary>예상 범위를 표로 보기</summary><div className="scroll"><table><thead><tr><th>시점</th><th>하위 10%</th><th>하위 25%</th><th>중간값</th><th>상위 25%</th><th>상위 10%</th></tr></thead><tbody>
          {[5, 10, 20, 40, 60].map((n) => { const i = d.cone.d.indexOf(n); return i < 0 ? null : <tr key={n}><td>{n}거래일 뒤</td>{(['p10', 'p25', 'p50', 'p75', 'p90'] as const).map((q) => <td key={q}>{won(d.cone[q][i] * last)}</td>)}</tr>; })}</tbody></table></div></details></section>

      <section className="two">
        <div><h2>몇 주를 살까요</h2>
          <Slider id="cap" label="투자금" min={1} max={300} step={1} value={cap} onChange={setCap} show={`${won(cap * 100)}만원`} />
          <Slider id="loss" label="한 번에 잃어도 되는 비율" min={2} max={30} step={1} value={loss} onChange={setLoss} show={`${(loss / 10).toFixed(1)}%`} />
          <dl className="tiles"><div className="glow"><dt>수량</dt><dd><Roll value={z.shares} format={won} />주</dd></div><div className="glow"><dt>필요한 돈</dt><dd><Roll value={z.cost} format={won} />원</dd></div><div className="glow"><dt>손절하면 잃는 돈</dt><dd><Roll value={z.loss} format={won} />원</dd></div></dl>
          {z.capped && z.shares > 0 && <p className="mute">한 종목에 투자금의 25%를 넘지 않도록 수량을 줄였습니다.</p>}
          {!z.shares && <p className="mute">이 투자금으로는 한 주도 규칙에 맞게 살 수 없습니다.</p>}</div>
        <div><h2>점수는 이렇게 나왔습니다</h2>
          <div className="meters">{(['chart', 'flow', 'news', 'fund'] as const).map((k) => <Meter key={k} name={PART[k]} v={v.parts[k]} note={v.parts[k] === null ? '' : `비중 ${share(all.weights[h][k] / sumW)}`} />)}</div>
          <p className="mute">과거 성적으로 검증한 것은 차트 부분입니다. 수급, 뉴스, 재무는 과거 자료가 짧아 비중을 정해 더했습니다.</p>
          <h3>모델이 가장 크게 본 것</h3>
          <ul className="why">{d.why[h].slice(0, 5).map((x) => <li key={x.k}><span>{x.t}</span><b>{feat(x.k, x.v)}</b><small className={x.w > 0 ? 'plus-w' : ''}>{tilt(x)}</small></li>)}</ul></div>
      </section>

      <section className="two">
        <div><h2>기술적 지표</h2><table><tbody>{TECH.map((t) => { const x = d.tech[t.k]; return x == null ? null : <tr key={t.k}><td>{t.name}</td><td>{feat(t.k, x)}</td><td className="mute">{t.say(x)}</td></tr>; })}</tbody></table></div>
        <div><h2>외국인과 기관이 최근 {flows?.length ?? 0}일 동안 산 금액</h2>
          {flows ? <><Lines d={flows.map((x) => `${x.d.slice(0, 4)}-${x.d.slice(4, 6)}-${x.d.slice(6, 8)}`)} series={[{ name: '외국인', v: cum('f'), color: 'var(--s-violet)' }, { name: '기관', v: cum('i'), color: 'var(--s-aqua)' }]} zero={0} fmt={(n) => (n ? big(n * 1e8) : '0')} label="외국인과 기관 누적 순매수" h={260} /><p className="mute">누적 순매수 수량에 현재가를 곱한 추정 금액입니다.</p></> : <p className="mute">수급 자료를 받지 못했습니다.</p>}</div>
      </section>

      <section><h2>재무제표</h2>{d.fin ? <Finance f={d.fin} s={s} /> : <p className="mute">재무 자료를 받지 못했습니다.</p>}
        {d.fund && <div className="meters four">{([['수익성', d.fund.profit], ['성장성', d.fund.growth], ['저평가', d.fund.value], ['안정성', d.fund.safety]] as const).map(([n, x]) => <Meter key={n} name={n} v={x ?? null} />)}</div>}</section>

      <section className="two">
        <div><h2>최근 뉴스</h2>{s.news && <p className="ai"><b>{s.news.s > 15 ? '호재' : s.news.s < -15 ? '악재' : '중립'} {s.news.s > 0 ? '+' : ''}{s.news.s}</b> {s.news.r}</p>}
          {!all.ai && <p className="mute">제미나이 API 키를 연결하면 호재와 악재를 판단해 점수에 넣습니다.</p>}
          {d.news?.length ? <ul className="news">{d.news.map((n, i) => <li key={i}>{n.u ? <a href={n.u} target="_blank" rel="noreferrer">{n.t}</a> : <span>{n.t}</span>}<small>{n.s}{n.d.length >= 8 && ` · ${shortDay(`${n.d.slice(0, 4)}-${n.d.slice(4, 6)}-${n.d.slice(6, 8)}`)}`}</small></li>)}</ul> : <p className="mute">최근 뉴스가 없습니다.</p>}</div>
        <div><h2>모양이 닮은 과거 차트</h2>
          {d.twins ? <><p>지난 60거래일과 가장 비슷했던 {d.twins.n}번 중 {share(d.twins.up60)}가 60거래일 뒤 올랐고, 중간값은 <Pct v={d.twins.med60} />였습니다.</p>
            <div className="legend"><span><i className="k stroke" style={{ background: 'var(--s-gray)' }} />{josa(s.name, '의', '의')} 최근 60일</span><span><i className="k stroke" style={{ background: 'var(--s-violet)' }} />과거 사례와 그 뒤 60일</span></div>
            <ul className="twins">{d.twins.cases.map((c) => <li key={c.code + c.date}><TwinChart v={c.path} now={base.map((x) => x / last)} /><p><b>{c.name}</b> {c.date.slice(0, 4)}년 {+c.date.slice(5, 7)}월</p><p>60거래일 뒤 <Pct v={c.r60} /></p></li>)}</ul>
            <p className="mute">참고용이며 점수에는 넣지 않습니다.</p></> : <p className="mute">비교할 만큼 거래 기록이 길지 않습니다.</p>}</div>
      </section>
    </>
  );
}

export function StockView({ s: all, code, back }: { s: Summary; code: string; back: () => void }) {
  const at = all.stocks.findIndex((x) => x.code === code), s = all.stocks[at];
  const { data, error } = useDetail(code, Math.max(0, at));
  const list = watch.use(), me = profile.use();
  if (!s) return <div className="wrap page"><Back onClick={back} /><h1>분석하지 않는 종목입니다</h1><p>거래대금 상위 종목만 매일 분석합니다.</p></div>;
  return (
    <div className="wrap page stock">
      <Back onClick={back} />
      <div className="title"><div><h1>{s.name}</h1><p className="mute">{s.code} · {s.market}{s.cap ? ` · 시가총액 ${big(s.cap)}원` : ''} · {VOL[s[me.horizon].plan.vol]}{s.per ? ` · PER ${s.per}배` : ''}{s.pbr ? ` · PBR ${s.pbr}배` : ''}</p></div>
        <Plus name={s.name} on={list.includes(code)} onToggle={() => toggleWatch(code, s.name)} /></div>
      <div className="fig now"><p className="price"><Roll value={s.price} format={won} />원 <Change v={s.chg} /></p>
        <Tabs label="보유 기간" value={me.horizon} onChange={(v) => profile.set((o) => ({ ...o, horizon: v }))} items={(['swing', 'mid'] as const).map((id) => ({ id, name: HORIZON[id].name, note: HORIZON[id].span }))} /></div>
      {data ? <Body key={code} s={s} d={data} all={all} /> : error ? <div className="none"><p>상세 자료를 불러오지 못했습니다.</p><Btn className="line" onClick={() => location.reload()}>다시 불러오기</Btn></div> : <p role="status" className="none">상세 분석을 불러오는 중입니다</p>}
    </div>
  );
}
