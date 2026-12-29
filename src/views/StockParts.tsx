import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useMemo, useState } from 'react';
import { Lines, TwinChart, Years } from '../charts';
import { Badge, CHARTS, Conditions, Dial5, levelOf, nameOf } from '../gauge';
import { big, gap, josa, names, pct, share, shortDay, useData, won } from '../lib';
import type { Bar, Detail, Effect, Fin, Group, Guide, Horizon, N, Pack, Stock, Summary } from '../types';
import { Btn, Change, Fold, Meter, Pct, Slides, Tabs } from '../ui';

const day8 = (d: string) => shortDay(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);

/* ---------- 조건별 계기판 ---------- */
type Pick = Group | 'all';
const ORDER: Pick[] = ['all', 'ma', 'osc', 'trend', 'flow', 'fund', 'street', 'ai'];
const SAY: Record<Pick, string> = {
  all: '이동평균, 기술 지표, 추세를 합친 차트의 판정입니다.', ma: '가격이 평균선보다 위인지, 평균선이 오르는지 봅니다.', osc: '오르고 내리는 힘이 얼마나 센지, 지나치지는 않은지 봅니다.',
  trend: '오르는 흐름인지 내리는 흐름인지 봅니다.', flow: '외국인과 기관이 사는지, 거래가 어느 방향에 실렸는지 봅니다.', fund: '이익, 성장, 가격 부담을 봅니다.',
  street: '증권사 목표주가와 공시를 봅니다.', ai: '이 사이트의 모델과 비슷한 과거 사례가 말하는 방향입니다.',
};
export function Gauges({ s, d, h }: { s: Stock; d: Detail; h: Horizon }) {
  const { data: guide, error } = useData<Guide>('gauge.json');
  const [span, setSpan] = useState<Bar>('d');
  const [{ g, dir }, setPick] = useState<{ g: Pick; dir: number }>({ g: 'all', dir: 1 });
  const keys = useMemo(() => Object.fromEntries(ORDER.map((x) => [x, guide ? Object.keys(guide.info).filter((k) => (x === 'all' ? CHARTS.includes(guide.info[k].g) : guide.info[k].g === x)) : []])) as Record<Pick, string[]>, [guide]);
  if (!guide) return <section id="sec-gauges"><h2>조건별 계기판</h2><p className="mute" role="status">{error ? '계기판 자료를 불러오지 못했습니다.' : '불러오는 중입니다'}</p></section>;
  const pack = (x: Pick): Pack => (x === 'all' || CHARTS.includes(x) ? d.g[span] : x === 'flow' ? d.g.flow : d.g.co);
  const score = (x: Pick) => (pack(x)[x] ?? null) as N;
  const all = score('all'), lv = all === null ? null : levelOf(all), rec = lv === null ? null : guide.record[span].all?.[lv + 3];
  const clash = lv !== null && lv * s[h].lv < 0;
  return (
    <section id="sec-gauges">
      <div className="fig"><div><h2>조건별 계기판</h2><p className="mute">조건 {Object.keys(guide.info).length}개를 하나씩 판정해 묶었습니다. 계기판을 누르면 조건이 나옵니다.</p></div>
        <Tabs<Bar> label="봉 단위" value={span} onChange={setSpan} items={(['d', 'w', 'm'] as const).map((id) => ({ id, name: guide.spans[id] }))} /></div>
      <div className="dials">{ORDER.map((x) => <Dial5 key={x} name={x === 'all' ? '차트 종합' : guide.groups[x]} v={score(x)} p={pack(x)} keys={keys[x]} on={g === x} onClick={() => setPick({ g: x, dir: ORDER.indexOf(x) >= ORDER.indexOf(g) ? 1 : -1 })} />)}</div>
      {clash && <p className="ai"><b>차트 종합은 '{nameOf(lv)}'인데 {names[h]} 종합 판정은 '{nameOf(s[h].lv)}'입니다.</b> 종합 판정은 차트 모양이 아니라 모델 순위와 비슷한 사례의 결과로 냅니다.{rec && <> 과거에 {guide.spans[span]} 차트 종합이 '{nameOf(lv)}'였던 종목은 60거래일 뒤 시장 평균과 {gap(rec[1])} 차이였습니다{Math.abs(rec[1]) < .01 ? '. 차트 판정만으로는 결과가 거의 갈리지 않았습니다.' : '.'}</>}</p>}
      <div className="picked"><Slides id={g} move={{ dir, shift: 0 }}><div className="panel">
        <h3>{g === 'all' ? '차트 종합' : guide.groups[g]} <small>{SAY[g]}</small></h3>
        {g === 'all' ? <Matrix d={d} guide={guide} /> : <Conditions g={g} span={span} p={pack(g)} keys={keys[g]} guide={guide} all={CHARTS.includes(g) ? { d: d.g.d, w: d.g.w, m: d.g.m } : undefined} />}
      </div></Slides></div>
    </section>
  );
}
function Matrix({ d, guide }: { d: Detail; guide: Guide }) {
  const bars = ['d', 'w', 'm'] as const, cell = (q: Bar, k: string) => { const v = d.g[q][k]; return typeof v === 'number' ? <Badge s={levelOf(v)} /> : <span className="mute">자료 부족</span>; };
  return (
    <div className="two">
      <div className="scroll"><h3>봉마다 어떻게 다를까</h3><table className="matrix"><thead><tr><th></th>{bars.map((q) => <th key={q}>{guide.spans[q]}</th>)}</tr></thead><tbody>
        {([['all', '차트 종합'], ...CHARTS.map((g) => [g, guide.groups[g]])] as const).map(([k, t]) => <tr key={k} className={k === 'all' ? 'on' : ''}><td>{t}</td>{bars.map((q) => <td key={q}>{cell(q, k)}</td>)}</tr>)}</tbody></table></div>
      <div><h3>이 계기판이 과거에 맞았을까</h3>
      <div className="scroll"><table><thead><tr><th>차트 종합 판정</th>{bars.map((q) => <th key={q}>{guide.spans[q]}</th>)}</tr></thead><tbody>
        {[2, 1, 0, -1, -2].map((s) => <tr key={s}><td><Badge s={s} /></td>{bars.map((q) => { const x = guide.record[q].all?.[s + 3]; return <td key={q} className={x && Math.abs(x[2]) >= 2 ? '' : 'mute'}>{x ? gap(x[1]) : '–'}</td>; })}</tr>)}</tbody></table></div>
      <p className="mute">2005년부터 같은 판정이 나온 종목이 60거래일 뒤 시장 평균보다 더 오르거나 덜 오른 정도입니다. 흐린 숫자는 우연과 구별되지 않습니다. 적극 매수라고 더 오르지는 않았기 때문에, 추천은 이 계기판이 아니라 종합 판정으로 고릅니다.</p></div>
    </div>
  );
}

/* ---------- 차트 신호 ---------- */
export function Signals({ d, all }: { d: Detail; all: Summary }) {
  const [open, setOpen] = useState('');
  const last = new Map<string, string>();
  for (const x of d.sig) if ((last.get(x.k) ?? '') < x.d) last.set(x.k, x.d);
  const list = Object.entries(all.signals).map(([k, v]) => ({ k, ...v, at: last.get(k), on: (last.get(k) ?? '') >= d.sigFrom })).sort((a, b) => +b.on - +a.on || (b.at ?? '').localeCompare(a.at ?? ''));
  const lit = list.filter((x) => x.on).length;
  const say = (e: Effect | null, n: number) => (e ? `${n}거래일 뒤 시장 평균보다 ${gap(e.ex)} (${won(e.n)}번, ${Math.abs(e.t) >= 3 ? '뚜렷한 차이' : '우연과 구별 안 됨'})` : `${n}거래일 뒤는 사례가 적습니다`);
  return (
    <section id="sec-signals"><h2>차트 신호 {list.length}개</h2>
      <p>추세와 캔들 신호 {list.length}개를 모두 지켜봅니다. {lit ? <>최근 5거래일 안에 나온 <b>{lit}개</b>에 노란 불을 켰고, 나머지에는 마지막으로 나온 날을 적었습니다.</> : <><b>최근 5거래일 안에 새로 나온 신호는 없어서</b> 마지막으로 나온 날을 적었습니다.</>} 누르면 뜻과 과거 성적이 나옵니다.</p>
      <ul className="sigs">{list.map((x) => {
        const e = x[60], strong = e && Math.abs(e.t) >= 3;
        return <Fragment key={x.k}><li className={`${x.on ? 'lit' : ''}${open === x.k ? ' on' : ''}`}><Btn className="glow" aria-expanded={open === x.k} onClick={() => setOpen(open === x.k ? '' : x.k)}>
          <i className="lamp" aria-hidden="true" /><span><b>{x.t}</b><small>{x.on ? `켜짐, ${shortDay(x.at!)}` : x.at ? shortDay(x.at) : '1년 동안 없음'}</small></span>
          <em className={strong ? (e.ex > 0 ? 'up' : 'down') : 'mute'}>{e ? gap(e.ex) : '–'}</em></Btn>
          </li><AnimatePresence initial={false}>{open === x.k && <motion.li key="x" className="more" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}>
            <p><b>{x.t}</b> {x.say}. 흔히 {x.side > 0 ? '오를' : '내릴'} 신호로 봅니다. 과거에는 {say(x[10], 10)}, {say(x[60], 60)}.</p></motion.li>}</AnimatePresence></Fragment>;
      })}</ul>
      <p className="mute">숫자는 신호가 나온 뒤 60거래일 동안 시장 평균보다 더 오르거나 덜 오른 정도입니다. 매수 신호로 알려진 것 가운데 이름값을 한 신호는 드물었습니다.</p>
    </section>
  );
}

/* ---------- 가격 사다리 ---------- */
export function Ladder({ s, d, h }: { s: Stock; d: Detail; h: Horizon }) {
  const p = s[h].plan, year = d.c.length - Math.min(250, d.c.length), hi = Math.max(...d.h.slice(year).map((x) => x ?? 0)), lo = Math.min(...d.l.slice(year).map((x) => x ?? Infinity));
  const all = ([['52주 최고가', hi], ['증권사 평균 목표주가', s.target], ['재무로 계산한 적정가', s.fair], ['목표가', p.sell, 'up'], ['지금 가격', s.price, 'now'], ['매수가', p.buy], ['손절가', p.stop, 'down'], ['52주 최저가', lo]] as [string, N, string?][])
    .filter((x): x is [string, number, string?] => !!x[1]).filter((x) => !(x[0] === '매수가' && x[1] === s.price)).sort((a, b) => b[1] - a[1]);
  const top = Math.min(1.6, Math.max(...all.map((x) => Math.abs(x[1] / s.price - 1)))) || 1;
  return (
    <ul className="ladder">{all.map(([t, v, c]) => { const r = v / s.price - 1, w = Math.min(1, Math.abs(r) / top) * 50; return (
      <li key={t} className={c}><span>{t}</span><i aria-hidden="true"><b style={r >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }} /></i><strong>{won(v)}</strong><small>{c === 'now' ? '' : pct(r, Math.abs(r) < .1 ? 1 : 0)}</small></li>); })}</ul>
  );
}

/* ---------- 수급 ---------- */
export function Flows({ s, d, dates }: { s: Stock; d: Detail; dates: string[] }) {
  const n = d.flows.f.length, cum = (v: N[]) => { let t = 0; return v.map((x) => (t += (x ?? 0) / 100)); };
  const sum = (v: N[], k: number) => v.slice(-k).reduce<number>((a, b) => a + (b ?? 0), 0) * 1e6;
  const rows = [['외국인', d.flows.f], ['기관', d.flows.i], ['개인', d.flows.p]] as const;
  if (!n || d.flows.f.every((x) => x === null)) return <p className="mute">수급 자료를 받지 못했습니다.</p>;
  const f = sum(d.flows.f, 20), i = sum(d.flows.i, 20);
  return (
    <>
      <p>최근 20거래일 동안 외국인은 <b className={f > 0 ? 'up' : 'down'}>{big(Math.abs(f))}원 {f > 0 ? '순매수' : '순매도'}</b>, 기관은 <b className={i > 0 ? 'up' : 'down'}>{big(Math.abs(i))}원 {i > 0 ? '순매수' : '순매도'}</b>입니다.{s.own != null && ` 외국인이 가진 지분은 ${s.own.toFixed(1)}%입니다.`}</p>
      <Lines d={dates.slice(-n)} zero={0} h={270} label="외국인, 기관, 개인의 60거래일 누적 순매수" fmt={(x) => (x ? big(x * 1e8) : '0')}
        series={[{ name: '외국인', v: cum(d.flows.f), color: 'var(--s-violet)' }, { name: '기관', v: cum(d.flows.i), color: 'var(--s-aqua)' }, { name: '개인', v: cum(d.flows.p), color: 'var(--amber)' }]} />
      <div className="scroll"><table className="who4"><thead><tr><th>순매수(억원)</th>{[1, 5, 20, 60].map((k) => <th key={k}>{k === 1 ? '마지막 날' : `${k}일`}</th>)}</tr></thead><tbody>
        {rows.map(([t, v]) => <tr key={t}><td>{t}</td>{[1, 5, 20, 60].map((k) => { const x = sum(v, k) / 1e8; return <td key={k} className={x > 0 ? 'up' : x < 0 ? 'down' : ''}>{x > 0 ? '+' : x < 0 ? '−' : ''}{won(Math.abs(x))}</td>; })}</tr>)}</tbody></table></div>
    </>
  );
}

/* ---------- 실적 ---------- */
export function Earnings({ f, s, d }: { f: Fin; s: Stock; d: Detail }) {
  const eok = (v: N | undefined) => (v == null ? '–' : big(v * 1e8)), per = (v: N | undefined) => (v == null ? '–' : share(v / 100, 1)), w = (v: N | undefined) => (v == null ? '–' : won(v));
  const rows = ([['매출액', 'revenue', eok], ['영업이익', 'op', eok], ['순이익', 'net', eok], ['영업이익률', 'opm', per], ['ROE', 'roe', per], ['부채비율', 'debt', per], ['주당순이익(원)', 'eps', w], ['주당순자산(원)', 'bps', w]] as const).filter(([, k]) => f[k]);
  return (
    <>
      <div className="trio">{([['매출액', f.revenue], ['영업이익', f.op], ['순이익', f.net]] as const).map(([t, v]) => v && <Years key={t} name={t} years={f.years} est={f.est} v={v} />)}</div>
      <dl className="tiles">{([['PER', s.per && `${s.per}배`], ['내년 예상 PER', d.cper && `${d.cper}배`], ['PBR', s.pbr && `${s.pbr}배`], ['ROE', s.roe != null && share(s.roe / 100, 1)], ['배당수익률', s.dy && `${s.dy}%`]] as const).map(([t, v]) => v && <div key={t}><dt>{t}</dt><dd>{v}</dd></div>)}</dl>
      {d.fund && <><h3>분석한 종목 가운데 재무 순위</h3><div className="meters four">{([['수익성', d.fund.profit], ['성장성', d.fund.growth], ['저평가', d.fund.value], ['안정성', d.fund.safety]] as const).map(([n, x]) => <Meter key={n} name={n} v={x ?? null} />)}</div></>}
      <Fold q="왜 이 적정가인가요?"><p>{d.say.fair ?? '적자이거나 자료가 부족해 적정가를 계산하지 않았습니다.'}</p><p className="mute">성장이 빠른 회사에는 낮게, 자산이 많은 회사에는 높게 나오는 계산입니다. 점수에는 재무의 한 부분으로만 들어갑니다.</p></Fold>
      <Fold q="재무제표를 표로 보기"><div className="scroll"><table><thead><tr><th className="name">항목</th>{f.years.map((y, i) => <th key={y}>{y.slice(0, 4)}{f.est[i] ? ' 추정' : ''}</th>)}{f.ttm && <th>최근 4개 분기</th>}</tr></thead>
        <tbody>{rows.map(([n, k, fmt]) => <tr key={n}><td className="name">{n}</td>{f[k]!.map((x, i) => <td key={i}>{fmt(x)}</td>)}{f.ttm && <td><b>{fmt(f.ttm[k])}</b></td>}</tr>)}</tbody></table></div></Fold>
    </>
  );
}

/* ---------- 같은 업종 ---------- */
export function Peers({ s, all, h }: { s: Stock; all: Summary; h: Horizon }) {
  const sector = all.sectors.find((x) => x.id === s.sector), list = all.stocks.filter((x) => x.sector === s.sector && x.code !== s.code).sort((a, b) => (b.cap ?? 0) - (a.cap ?? 0)).slice(0, 7);
  if (!sector || !list.length) return null;
  return (
    <section><h2>같은 업종 비교</h2><p>{josa(sector.name, '은', '는')} 하루 <Pct v={sector.chg[0]} />, 한 달 <Pct v={sector.chg[2]} /> 움직였습니다.</p>
      <div className="scroll"><table><thead><tr><th className="name">종목</th><th>{names[h]} 판정</th><th>등락률</th><th>PER</th><th>PBR</th><th>ROE</th><th>시가총액</th></tr></thead><tbody>
        {[s, ...list].map((x) => <tr key={x.code} className={x === s ? 'on' : ''}><td className="name">{x === s ? x.name : <a href={`#s-${x.code}`}>{x.name}</a>}</td><td><Badge s={x[h].lv} /></td><td><Change v={x.chg} /></td><td>{x.per ? `${x.per}배` : '적자'}</td><td>{x.pbr ? `${x.pbr}배` : '–'}</td><td>{x.roe == null ? '–' : share(x.roe / 100, 1)}</td><td>{x.cap ? big(x.cap) : '–'}</td></tr>)}</tbody></table></div></section>
  );
}

/* ---------- 뉴스, 리포트, 공시 ---------- */
type Tab = 'news' | 'reports' | 'disc';
export function Papers({ s, d, ai }: { s: Stock; d: Detail; ai: boolean }) {
  const [{ t, dir }, set] = useState<{ t: Tab; dir: number }>({ t: 'news', dir: 1 });
  const order: Tab[] = ['news', 'reports', 'disc'], count = { news: d.news?.length ?? 0, reports: d.reports?.length ?? 0, disc: d.disc?.length ?? 0 };
  const Item = ({ u, t: text, sub, tag }: { u: string | null; t: string; sub: string; tag?: [string, string] | null }) => <li>{u ? <a href={u} target="_blank" rel="noreferrer">{text}</a> : <span>{text}</span>}<small>{tag && <b className={tag[1]}>{tag[0]}</b>}{sub}</small></li>;
  return (
    <section id="sec-news"><div className="fig"><h2>뉴스, 리포트, 공시</h2><Tabs<Tab> label="소식 종류" value={t} onChange={(v) => set({ t: v, dir: order.indexOf(v) > order.indexOf(t) ? 1 : -1 })} items={[{ id: 'news', name: '뉴스' }, { id: 'reports', name: '리포트' }, { id: 'disc', name: '공시' }]} /></div>
      <div className="picked"><Slides id={t} move={{ dir, shift: 0 }}><div>
        {t === 'news' && (s.news ? <p className="ai"><b>{s.news.s > 15 ? '호재' : s.news.s < -15 ? '악재' : '중립'} {s.news.s > 0 ? '+' : ''}{s.news.s}</b> {s.news.r}</p> : !ai && <p className="mute">뉴스를 읽는 AI(제미나이)가 연결되지 않아 호재와 악재를 가르지 않았고, 점수에도 넣지 않았습니다.</p>)}
        {!count[t] ? <p className="mute">최근 자료가 없습니다.</p> : <ul className="news">
          {t === 'news' && d.news!.map((x, i) => <Item key={i} u={x.u} t={x.t} sub={`${x.s}${x.d.length >= 8 ? ` · ${day8(x.d)}` : ''}`} />)}
          {t === 'reports' && d.reports!.map((x, i) => <Item key={i} u={x.id ? `https://m.stock.naver.com/research/company/${x.id}` : null} t={x.t} sub={`${x.s} · ${shortDay(x.d)}`} tag={x.move ? (x.move > 0 ? ['목표주가 올림', 'up'] : ['목표주가 내림', 'down']) : null} />)}
          {t === 'disc' && d.disc!.map((x, i) => <Item key={i} u={x.id ? `https://m.stock.naver.com/domestic/stock/${s.code}/notice/${x.id}` : null} t={x.t} sub={shortDay(x.d)} tag={x.k ? (x.k > 0 ? ['반가운 소식', 'up'] : [x.k < -1 ? '상장 자격 관련' : '부담되는 소식', 'down']) : null} />)}</ul>}
      </div></Slides></div>
    </section>
  );
}

/* ---------- 닮은꼴 ---------- */
export function Twins({ s, d }: { s: Stock; d: Detail }) {
  const base = d.c.slice(-60), last = base[base.length - 1];
  return (
    <section><h2>모양이 닮은 과거 차트</h2>
      {d.twins ? <><p>지난 60거래일과 가장 비슷했던 {d.twins.n}번 가운데 {share(d.twins.up60)}가 60거래일 뒤 올랐고, 가운데 값은 <Pct v={d.twins.med60} />였습니다.</p>
        <div className="legend"><span><i className="k stroke" style={{ background: 'var(--s-gray)' }} />{s.name}의 최근 60일</span><span><i className="k stroke" style={{ background: 'var(--s-violet)' }} />과거 사례와 그 뒤 60일</span></div>
        <ul className="twins">{d.twins.cases.map((c) => <li key={c.code + c.date}><TwinChart v={c.path} now={base.map((x) => x / last)} /><p><b>{c.name}</b> {c.date.slice(0, 4)}년 {+c.date.slice(5, 7)}월</p><p>60거래일 뒤 <Pct v={c.r60} /></p></li>)}</ul>
        <p className="mute">모양만 비교한 참고 자료라 점수에는 넣지 않습니다.</p></> : <p className="mute">비교할 만큼 거래 기록이 길지 않습니다.</p>}</section>
  );
}
