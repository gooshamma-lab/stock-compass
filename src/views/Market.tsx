import { AnimatePresence, motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { Dial, Lines, Spark, Treemap } from '../charts';
import { Badge, levelOf } from '../gauge';
import { HORIZON, big, go, josa, names, pct, profile, share, watch, won } from '../lib';
import type { Bar, Horizon, Mover, Regime, Stock, Summary } from '../types';
import { Btn, Carousel, Change, Fold, Meter, Pct, Plus, Roll, Slides, Tabs } from '../ui';
import { toggleWatch } from './Watch';

const dec = (n: number, d = 2) => n.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
type Unit = '0' | '1' | '2';
const UNITS: { id: Unit; name: string }[] = [{ id: '0', name: '하루' }, { id: '1', name: '1주' }, { id: '2', name: '1개월' }];

export function PickCard({ s, h }: { s: Stock; h: Horizon }) {
  const list = watch.use(), v = s[h], p = v.plan;
  return (
    <article className="card glow pick">
      <div className="top"><div><h3><a href={`#s-${s.code}`} draggable={false}>{s.name}</a></h3><p><Roll value={s.price} format={won} />원 <Change v={s.chg} /></p></div>
        <Plus name={s.name} on={list.includes(s.code)} onToggle={() => toggleWatch(s.code, s.name)} /></div>
      <p className="what">{s.about}</p>
      <dl><div><dt>매수</dt><dd>{won(p.buy)}</dd></div><div><dt>목표</dt><dd className="up">{won(p.sell)}</dd></div><div><dt>손절</dt><dd className="down">{won(p.stop)}</dd></div></dl>
      <p className="foot"><Badge s={v.lv} /><b>{v.score}점</b><span>기대 <Pct v={v.ev} /></span></p>
    </article>
  );
}

/** 지수 하나: 흐름과 봉별 계기판 */
function IndexBox({ s, i, span }: { s: Summary; i: number; span: number }) {
  const x = s.index[i], dial = s.dials[x.name as 'KOSPI' | 'KOSDAQ'], bars = ['d', 'w', 'm'] as Bar[], name = { d: '일봉', w: '주봉', m: '월봉' };
  const lv = levelOf(dial.d.all as number), then = dial.d.after[lv + 2];
  return (
    <div><div className="fig"><h2>{x.name === 'KOSPI' ? '코스피' : '코스닥'}</h2><p className="px2"><Roll value={x.close} format={(n) => dec(n)} /> <Change v={x.chg} /></p></div>
      <Lines d={s.dates.slice(-span)} series={[{ name: x.name, v: x.v.slice(-span), color: 'var(--ink)' }]} area fmt={(n) => Math.round(n).toLocaleString('ko-KR')} label={`${x.name} 최근 ${span}거래일 흐름`} h={220} />
      <ul className="trio3">{bars.map((b) => <li key={b}><span>{name[b]}</span><Badge s={levelOf(dial[b].all as number)} /></li>)}</ul>
      {then && <p className="mute">일봉 차트가 지금처럼 '{['적극 매도', '매도', '중립', '매수', '적극 매수'][lv + 2]}'였던 {won(then.n)}일 뒤 20거래일 동안 지수는 평균 {pct(then.avg)} 움직였고, {share(then.up)}가 올랐습니다.</p>}</div>
  );
}

/** 추세 조건 넷. 지금 값이 기준에 얼마나 못 미치는지 보여 준다. */
function Trend({ r }: { r: Regime }) {
  return (
    <div><h2>추세 조건 네 개 중 {r.points}개가 켜졌습니다</h2>
      <p>손으로 켜는 단추가 아니라 시장을 잰 결과라서, 시장이 기준을 넘어야 켜집니다. 지금은 <b>{r.label}</b>입니다.</p>
      <ul className="trend">{r.checks.map((c) => {
        const part = c.line <= 1, q = c.now / c.line - 1, f = (v: number) => (part ? share(v) : dec(v));
        return <li key={c.t} className={c.ok ? 'ok' : ''}><i className="lamp" aria-hidden="true" /><div><b>{c.t}</b>
          <span className="gap"><i style={{ width: `${Math.max(2, Math.min(100, ((q + .3) / .4) * 100))}%` }} /></span>
          <small>지금 {f(c.now)}, 기준 {f(c.line)}. {c.ok ? '켜짐' : part ? `${((c.line - c.now) * 100).toFixed(0)}%p 더 늘어야 켜집니다` : `${pct(c.line / c.now - 1).slice(1)} 더 올라야 켜집니다`}</small></div></li>;
      })}</ul>
      <p className="mute">과거 {r.label}이던 {won(r.pastN)}일을 보면, 코스피는 이후 20거래일 동안 평균 {pct(r.past20)} 움직였고 {share(r.pastUp)}가 올랐습니다.</p></div>
  );
}

function Sectors({ s, known }: { s: Summary; known: Set<string> }) {
  const [u, setU] = useState<Unit>('0');
  const rows = useMemo(() => [...s.sectors].filter((x) => x.cap > 0).sort((a, b) => b.cap - a.cap).slice(0, 44), [s]);
  const [on, setOn] = useState(rows[0]?.id ?? 0);
  const k = +u as 0 | 1 | 2, x = rows.find((r) => r.id === on) ?? rows[0], sorted = [...rows].sort((a, b) => b.chg[k] - a.chg[k]);
  if (!x) return null;
  return (
    <section className="wrap"><div className="fig"><div><h2>업종 지도</h2><p className="mute">붉을수록 많이 오르고 푸를수록 많이 내린 업종입니다. 큰 업종일수록 넓게 그렸습니다(시가총액의 제곱근).</p></div><Tabs label="기간" value={u} onChange={setU} items={UNITS} /></div>
      <div className="atlas"><Treemap rows={rows} k={k} on={x.id} pick={setOn} />
        <aside><AnimatePresence mode="popLayout" initial={false}><motion.div key={x.id} initial={{ x: 46, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -46, opacity: 0 }} transition={{ type: 'spring', stiffness: 360, damping: 36 }}>
          <h3>{x.name} <Pct v={x.chg[k]} /></h3><p className="mute">{x.n}개 종목 가운데 {x.up}개 상승 · 시가총액 {big(x.cap)}원</p>
          <MoverList rows={x.top.slice(0, 7)} k={k} known={known} /></motion.div></AnimatePresence></aside></div>
      <p className="mute">가장 많이 오른 업종은 {sorted.slice(0, 3).map((r) => `${r.name} ${pct(r.chg[k])}`).join(', ')}이고, 가장 많이 내린 업종은 {sorted.slice(-3).reverse().map((r) => `${r.name} ${pct(r.chg[k])}`).join(', ')}입니다.</p>
    </section>
  );
}
const MoverList = ({ rows, k, known, value }: { rows: Mover[]; k: 0 | 1 | 2; known: Set<string>; value?: boolean }) => (
  <ol className="mv">{rows.map((m) => <li key={m.code}>{known.has(m.code) ? <a href={`#s-${m.code}`}>{m.name}</a> : <span>{m.name}</span>}{value && m.value ? <small>{big(m.value)}</small> : <small>{big(m.cap)}</small>}<Pct v={m.chg[k]} /></li>)}</ol>
);

type Kind = keyof Summary['movers'];
function Movers({ s, known }: { s: Summary; known: Set<string> }) {
  const [{ t, dir }, set] = useState<{ t: Kind; dir: number }>({ t: 'value', dir: 1 });
  const kinds: { id: Kind; name: string }[] = [{ id: 'value', name: '거래대금' }, { id: 'up', name: '급등' }, { id: 'down', name: '급락' }, { id: 'high', name: '신고가' }], at = (v: Kind) => kinds.findIndex((x) => x.id === v);
  return (
    <div><div className="fig"><h2>많이 움직인 종목</h2><Tabs label="순위 종류" value={t} onChange={(v) => set({ t: v, dir: at(v) > at(t) ? 1 : -1 })} items={kinds} /></div>
      <div className="picked"><Slides id={t} move={{ dir, shift: 0 }}><MoverList rows={s.movers[t]} k={0} known={known} value={t !== 'high'} />{!s.movers[t].length && <p className="mute">오늘은 없습니다.</p>}</Slides></div>
      <p className="mute">{t === 'high' ? '가운데 숫자는 시가총액입니다.' : '가운데 숫자는 하루 거래대금입니다.'} 밑줄이 있는 종목은 분석 결과가 있습니다.</p></div>
  );
}
function Themes({ s, known }: { s: Summary; known: Set<string> }) {
  const [u, setU] = useState<Unit>('0'), k = +u as 0 | 1 | 2;
  const [all, top] = useMemo(() => { const x = [...s.themes].sort((a, b) => b.chg[k] - a.chg[k]); return [[...x.slice(0, 6), ...x.slice(-4)], Math.max(...x.map((y) => Math.abs(y.chg[k])), .001)] as const; }, [s, k]);
  return (
    <div><div className="fig"><h2>강한 테마와 약한 테마</h2><Tabs label="기간" value={u} onChange={setU} items={UNITS} /></div>
      <ul className="themes"><AnimatePresence initial={false} mode="popLayout">{all.map((t) => <motion.li layout="position" key={t.name} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 280, damping: 32 }}>
        <span><b>{t.name}</b><small>{t.top.slice(0, 3).map((m, i) => <span key={m.code}>{i > 0 && ', '}{known.has(m.code) ? <a href={`#s-${m.code}`}>{m.name}</a> : m.name}</span>)}</small></span>
        <i><b className={t.chg[k] >= 0 ? 'l4' : 'l0'} style={{ width: `${(Math.abs(t.chg[k]) / top) * 50}%`, [t.chg[k] >= 0 ? 'left' : 'right']: '50%' }} /></i><Pct v={t.chg[k]} /></motion.li>)}</AnimatePresence></ul></div>
  );
}

function Money({ s }: { s: Summary }) {
  const [m, setM] = useState<'KOSPI' | 'KOSDAQ'>('KOSPI'), rows = s.investors[m] ?? [];
  if (!rows.length) return null;
  const cum = (k: 'f' | 'i' | 'p') => { let t = 0; return rows.map((x) => (t += x[k])); }, sum = (k: 'f' | 'i' | 'p', n: number) => rows.slice(-n).reduce((a, x) => a + x[k], 0);
  return (
    <section className="wrap"><div className="fig"><div><h2>누가 사고 있나</h2><p className="mute">최근 {rows.length}거래일 동안 쌓인 순매수 금액입니다.</p></div><Tabs label="시장" value={m} onChange={setM} items={[{ id: 'KOSPI', name: '코스피' }, { id: 'KOSDAQ', name: '코스닥' }]} /></div>
      <div className="money"><Lines d={rows.map((x) => `${x.d.slice(0, 4)}-${x.d.slice(4, 6)}-${x.d.slice(6)}`)} zero={0} h={280} label={`${m} 투자자별 누적 순매수`} fmt={(x) => (x ? big(x * 1e8) : '0')}
        series={[{ name: '외국인', v: cum('f'), color: 'var(--s-violet)' }, { name: '기관', v: cum('i'), color: 'var(--s-aqua)' }, { name: '개인', v: cum('p'), color: 'var(--amber)' }]} />
        <table><thead><tr><th>순매수</th><th>하루</th><th>5일</th><th>20일</th></tr></thead><tbody>{([['외국인', 'f'], ['기관', 'i'], ['개인', 'p']] as const).map(([t, k]) => <tr key={k}><td>{t}</td>{[1, 5, 20].map((n) => { const x = sum(k, n) * 1e8; return <td key={n} className={x > 0 ? 'up' : 'down'}>{x > 0 ? '+' : '−'}{big(Math.abs(x))}</td>; })}</tr>)}</tbody></table></div>
    </section>
  );
}

export function Market({ s }: { s: Summary }) {
  const { horizon } = profile.use(), { fg, regime } = s;
  const [span, setSpan] = useState<'60' | '120' | '250' | '500'>('250');
  const picks = useMemo(() => s.picks[horizon].map((c) => s.stocks.find((x) => x.code === c)).filter((x): x is Stock => !!x), [s, horizon]);
  const known = useMemo(() => new Set(s.stocks.map((x) => x.code)), [s]);
  const total = regime.up + regime.down + regime.flat;
  const buys = s.stocks.filter((x) => x[horizon].lv === 2).length, sells = s.stocks.filter((x) => x[horizon].lv === -2).length;
  return (
    <>
      <section className="hero"><div className="wrap">
        <div className="say">
          <h1>{fg.label === '중립' ? '심리는 중립' : `시장은 ${fg.label}`}, 추세는 {regime.label}입니다</h1>
          <dl className="brief">{s.story.parts.map((p) => <div key={p.t}><dt>{p.t}</dt><dd>{p.x}</dd></div>)}</dl>
          <div className="acts"><Btn className="solid" onClick={() => go('picks')}>오늘의 추천 보기</Btn><Btn className="line" onClick={() => go('how')}>어떤 AI가 판단하나</Btn></div>
        </div>
        <div className="slab">
          <Dial v={fg.value}><Roll value={fg.value} format={(n) => `${n}`} className="huge" /><span>공포 탐욕 지수, {fg.label}</span></Dial>
          <dl>{([['전날', fg.prev], ['1주 전', fg.week], ['1달 전', fg.month], ['1년 전', fg.year]] as const).map(([k, v]) => v !== null && <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
      </div></section>

      <section className="wrap"><div className="fig"><h2>지수</h2><Tabs label="지수 기간" value={span} onChange={setSpan} items={[{ id: '60', name: '3개월' }, { id: '120', name: '6개월' }, { id: '250', name: '1년' }, { id: '500', name: '2년' }]} /></div>
        <div className="two">{s.index.map((x, i) => <IndexBox key={x.name} s={s} i={i} span={+span} />)}</div></section>

      <section className="wrap two">
        <Trend r={regime} />
        <div><h2>오른 종목과 내린 종목</h2>
          <div className="split" role="img" aria-label={`상승 ${regime.up}, 보합 ${regime.flat}, 하락 ${regime.down}`}><i style={{ flexGrow: regime.up, background: 'var(--up)' }} /><i style={{ flexGrow: regime.flat, background: 'var(--s-gray)' }} /><i style={{ flexGrow: regime.down, background: 'var(--down)' }} /></div>
          <p>상승 {won(regime.up)}개({share(regime.up / total)}), 보합 {won(regime.flat)}개, 하락 {won(regime.down)}개입니다. 분석한 {s.stocks.length}개 가운데 {names[horizon]} 판정이 '적극 매수'인 종목은 {buys}개, '적극 매도'는 {sells}개입니다.</p>
          {!!s.macro?.length && <><h3>함께 볼 해외 지표</h3><ul className="world">{s.macro.map((m) => <li key={m.name}><span>{m.name}</span><Spark v={m.series} up={m.series[m.series.length - 1] >= m.series[0]} /><b>{dec(m.close, m.close >= 1000 ? 0 : 2)}</b><Pct v={m.chg} d={2} /></li>)}</ul></>}</div>
      </section>

      <section className="band"><div className="wrap">
        <div className="fig"><h2>오늘 눈여겨볼 종목</h2><p>{HORIZON[horizon].name} {HORIZON[horizon].span}</p></div>
        {picks.length ? <Carousel label="추천 종목">{picks.map((p) => <PickCard key={p.code} s={p} h={horizon} />)}</Carousel>
          : <p>오늘은 기준을 넘은 종목이 없습니다. 쉬어 가는 것도 방법입니다.</p>}
      </div></section>

      <Sectors s={s} known={known} />
      <Money s={s} />
      <section className="wrap two"><Movers s={s} known={known} /><Themes s={s} known={known} /></section>

      <section className="wrap two">
        <div><h2>심리를 만든 여섯 지표</h2><p className="mute">0은 최근 2년 중 가장 공포, 100은 가장 탐욕이었던 때입니다.</p>
          <div className="meters">{fg.parts.map((p) => <div key={p.name}><Meter name={p.name} v={p.v} /><p>{p.desc}</p></div>)}</div></div>
        <div><h2>지난 1년의 심리</h2>
          <Lines d={fg.series.d} series={[{ name: '공포 탐욕 지수', v: fg.series.v, color: 'var(--ink)' }]} bands={[0, 100]} fmt={(n) => `${Math.round(n)}`} label="공포 탐욕 지수 최근 1년" h={230} />
          <Fold q="심리 구간마다 코스피는 어땠을까"><table><thead><tr><th>구간</th><th>20거래일 뒤 평균</th><th>오른 비율</th><th>해당 일수</th></tr></thead><tbody>
            {fg.after.map((a) => <tr key={a.level} className={a.level === fg.label ? 'on' : ''}><td>{a.level}</td><td><Pct v={a.avg} /></td><td>{share(a.up)}</td><td>{won(a.n)}일</td></tr>)}</tbody></table>
            <p className="mute">{josa(fg.parts[0].name, '과', '와')} 나머지 지표를 과거에도 같은 방법으로 계산해 비교했습니다.</p></Fold></div>
      </section>
    </>
  );
}
