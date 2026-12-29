import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Race, path } from '../charts';
import { Verdict, nameOf } from '../gauge';
import { FAN, HORIZON, RISK, VOL, below, big, names, profile, share, shortDay, sizing, snap, touch, useDetail, watch, won } from '../lib';
import { PriceChart, type Layer } from '../PriceChart';
import type { Detail, Horizon, Level, Point, Scene, Stock, Summary } from '../types';
import { Back, Btn, Change, Fold, Meter, Pct, Plus, Roll, Say, Slider, Tabs } from '../ui';
import { Judge } from './How';
import { Earnings, Flows, Gauges, Ladder, Papers, Peers, Signals, Twins } from './StockParts';
import { toggleWatch } from './Watch';

const MEAN: Record<Level, string> = {
  2: '점수도 높고, 비슷했던 과거 사례의 결과도 좋습니다.', 1: '사는 쪽이 조금 유리하지만 뚜렷하지는 않습니다.', 0: '사거나 팔 이유가 뚜렷하지 않습니다.',
  [-1]: '새로 사기보다 기다리는 쪽입니다.', [-2]: '새로 사기에 가장 나쁜 구간입니다.',
};
const PART = { model: '모델', fund: '재무', news: '뉴스' } as const;
const NAV = [['verdict', '판정'], ['gauges', '계기판'], ['forecast', '예상 가격'], ['signals', '신호'], ['size', '수량과 가격'], ['flows', '수급'], ['earnings', '실적'], ['news', '소식']].map(([id, name]) => ({ id, name }));
const TO: Record<Point['k'], string> = { why: 'verdict', plan: 'verdict', fin: 'earnings', worth: 'size', news: 'news', chart: 'forecast', sig: 'signals' };
const jump = (id: string) => document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });

/** 스크롤을 따라 지금 보는 자리를 표시하는 목차 */
function Jump() {
  const [at, setAt] = useState('verdict');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id = 0;
    const f = () => { cancelAnimationFrame(id); id = requestAnimationFrame(() => {
      const seen = NAV.filter((x) => (document.getElementById(`sec-${x.id}`)?.getBoundingClientRect().top ?? 1e9) < 190);
      setAt(innerHeight + scrollY > document.documentElement.scrollHeight - 4 ? NAV[NAV.length - 1].id : seen[seen.length - 1]?.id ?? 'verdict');
    }); };
    addEventListener('scroll', f, { passive: true }); f();
    return () => { removeEventListener('scroll', f); cancelAnimationFrame(id); };
  }, []);
  useEffect(() => { const el = box.current, b = el?.querySelector<HTMLElement>('[aria-pressed=true]'); if (el && b) el.scrollTo({ left: b.offsetLeft - (el.clientWidth - b.clientWidth) / 2, behavior: 'smooth' }); }, [at]);
  return <div className="jump" ref={box}><Tabs label="이 화면의 목차" value={at} onChange={jump} items={NAV} /></div>;
}

/** 목표, 기한 종료, 손절의 비율과 평균 결과 */
function Odds({ v, days, left }: { v: Stock['mid']; days: number; left: number | null }) {
  const rest = Math.max(0, 1 - v.win - v.lose), spring = { type: 'spring', stiffness: 240, damping: 32 } as const;
  return (
    <div className="odds">
      <div className="bar3" role="img" aria-label={`목표가 먼저 ${share(v.win)}, 기한 종료 ${share(rest)}, 손절가 먼저 ${share(v.lose)}`}>
        {([['l0', v.lose], ['l2', rest], ['l4', v.win]] as const).map(([c, x]) => <motion.i key={c} className={c} initial={false} animate={{ flexGrow: x }} transition={spring} />)}</div>
      <dl><div><dt>손절가에 먼저</dt><dd className="down"><Roll value={v.lose} format={(x) => share(x)} /></dd></div><div><dt>{days}일 동안 둘 다 아님</dt><dd><Roll value={rest} format={(x) => share(x)} /></dd>{left !== null && <dt>기한에 팔면 평균 <Pct v={left} /></dt>}</div><div><dt>목표가에 먼저</dt><dd className="up"><Roll value={v.win} format={(x) => share(x)} /></dd></div></dl>
    </div>
  );
}

function Decide({ s, d, all, h }: { s: Stock; d: Detail; all: Summary; h: Horizon }) {
  const v = s[h], p = v.plan, rec = all.valid.levels?.[h].find((x) => x.s === v.lv), sum = Object.entries(d.why[h].sum), top = Math.max(...sum.map(([, x]) => Math.abs(x)), .01);
  const parts = Object.entries(v.parts) as [keyof typeof PART, number | null][];
  return (
    <section id="sec-verdict" className="first">
      <div className="decide">
        <div className="judge"><Verdict score={v.score} lv={v.lv} title={HORIZON[h].name} /><p>{MEAN[v.lv]}</p></div>
        <div className="deal">
          <dl>
            <div><dt>{v.lv > 0 ? '매수가' : '그래도 산다면'}</dt><dd><Roll value={p.buy} format={won} />원</dd><dd>{p.buyMax > p.buy ? `${won(p.buyMax)}원까지` : '이 가격까지'}</dd></div>
            <div><dt>목표가</dt><dd className="up"><Roll value={p.sell} format={won} />원</dd><dd><Pct v={p.sell / p.buy - 1} /></dd></div>
            <div><dt>손절가</dt><dd className="down"><Roll value={p.stop} format={won} />원</dd><dd><Pct v={p.stop / p.buy - 1} /></dd></div>
            <div><dt>보유 기간</dt><dd>최대 <Roll value={p.hold} format={(n) => `${n}`} />거래일</dd><dd>기한이 되면 팔기</dd></div>
          </dl>
          <Odds v={v} days={p.hold} left={d.fc.plan[h].rest} />
          <p>비슷한 과거 사례를 이 가격대로 사고팔면 비용을 빼고 한 번에 평균 <b><Pct v={v.ev} /></b>였습니다.{s.price > p.buyMax && ' 지금 가격은 매수가보다 높으니 내려오기를 기다리는 편이 규칙에 맞습니다.'}</p>
        </div>
      </div>
      {rec?.ex !== undefined && <p className="proof">과거에 '{nameOf(v.lv)}'였던 {won(rec.n)}건은 {all.evals[h].h}거래일 뒤 같은 날 다른 종목보다 평균 <b>{share(Math.abs(rec.ex), 1)}p {rec.ex > 0 ? '더 올랐고' : '뒤처졌고'}</b>, 매매 규칙대로 했을 때 평균 <Pct v={rec.rule} />, 이익으로 끝난 비율은 {share(rec.win!)}였습니다.</p>}
      <div className="folds">
        <Fold q="왜 이 점수인가요?" open><Say of={d.say[h].score} />
          <p className="mute">모델은 과거에 같은 상태였던 종목이 그 뒤 어떻게 됐는지로 배웁니다. 그래서 '많이 내린 점'이나 '기관이 판 점'처럼 나빠 보이는 까닭이 점수를 올리기도 합니다.</p>
          <div className="two tight">
            <div><h3>점수를 이루는 부분</h3><div className="meters">{parts.map(([k, x]) => <Meter key={k} name={PART[k]} v={x} />)}</div></div>
            <div><h3>모델이 본 방향</h3><ul className="sway">{sum.map(([k, x]) => <li key={k}><span>{k}</span><i><b className={x >= 0 ? 'l4' : 'l0'} style={{ width: `${(Math.abs(x) / top) * 50}%`, [x >= 0 ? 'left' : 'right']: '50%' }} /></i><small>{x > .02 ? '올림' : x < -.02 ? '내림' : '영향 없음'}</small></li>)}</ul></div>
          </div></Fold>
        <Fold q="왜 이 매수가, 목표가, 손절가인가요?"><Say of={d.say[h].price} /></Fold>
        <Fold q="어떤 AI가 판단하나요?"><Judge s={all} /></Fold>
      </div>
      {(d.points.good.length > 0 || d.points.bad.length > 0) && <div className="two points">
        {([['좋은 점', d.points.good, 'good'], ['조심할 점', d.points.bad, 'bad']] as const).map(([t, list, c]) => <div key={t}><h2>{t}</h2>{list.length ? <ul className={c}>{list.map((x) => <li key={x.t}><button type="button" onClick={() => jump(TO[x.k])}>{x.t}</button></li>)}</ul> : <p className="mute">뚜렷한 것이 없습니다.</p>}</div>)}</div>}
    </section>
  );
}

const SCENE: Record<Scene['k'], string> = { up: '꾸준히 오름', dipup: '빠졌다가 오름', flat: '옆으로 움직임', updown: '올랐다가 내림', down: '꾸준히 내림' };
const DAYS = ['5', '10', '20', '40', '60'] as const;
const RISES = [.5, .3, .2, .15, .1, .05, -.05, -.1, -.15, -.2, -.3];

function Ahead({ s, d, all, h }: { s: Stock; d: Detail; all: Summary; h: Horizon }) {
  const fc = d.fc, base = d.c[d.c.length - 1], p = s[h].plan;
  const [scene, setScene] = useState<Scene | null>(null);
  const [layers, setLayers] = useState<Layer[]>(['ma', 'bb', 'vp', 'sig', 'past']);
  const [probe, setProbe] = useState(() => snap(base * (1 + Math.max(20, fc.fan[15][59]) / 1000)));
  const at = (q: number, j = 60) => snap(base * (1 + fc.fan[q][j - 1] / 1000)), m = (probe / base - 1) * 1000;
  const chance = DAYS.map((n) => touch(fc.reach[n], m)), end = 1 - below(fc.fan.map((q) => q[59]), (i) => FAN[i], m);
  const v = all.valid, i60 = (v.days ?? []).indexOf(60), back = all.rewind;
  return (
    <section id="sec-forecast">
      <h2>앞으로 60거래일 예상 가격</h2>
      <p>과거 비슷한 사례 {won(fc.n)}건이 실제로 움직인 길입니다. 색이 짙은 곳일수록 자주 지나간 가격이고, 끌어서 옮기거나 확대할 수 있습니다.</p>
      <PriceChart d={d} dates={all.dates} plan={p} price={s.price} scene={scene} probe={probe} onProbe={setProbe} study={all.signals} layers={layers} setLayers={setLayers} />
      <ul className="when">{[5, 10, 20, 60].map((j) => <li key={j} className={j === p.hold ? 'on' : ''}><small>{j}거래일 뒤{j === p.hold && `, ${names[h]} 기한`}</small><b>{won(at(10, j))}원</b><Pct v={fc.fan[10][j - 1] / 1000} />
        <p>열에 여덟은<br />{won(at(2, j))}~{won(at(18, j))}원</p><p>오를 확률 {share(fc.up[j])}</p></li>)}</ul>
      <div className="folds"><Fold q="왜 이 예상 가격인가요?" open><Say of={d.say.range} /></Fold></div>
      <h3>다섯 가지 흐름 <small>누르면 실제 있었던 사례가 차트에 그려집니다</small></h3>
      <ul className="scenes">{fc.scenes.map((x) => { const on = scene?.k === x.k, lo = Math.min(0, ...x.c), hi = Math.max(0, ...x.c), Y = (y: number) => 4 + (1 - (y - lo) / (hi - lo || 1)) * 40; return (
        <li key={x.k}><Btn className={`glow scene`} aria-pressed={on} onClick={() => setScene(on ? null : x)}>
          <span className="pr"><Roll value={x.p} format={(y) => share(y)} /></span><b>{SCENE[x.k]}</b>
          <svg viewBox="0 0 120 48" aria-hidden="true"><line x1="0" x2="120" y1={Y(0)} y2={Y(0)} className="grid" /><path d={path([[0, Y(0)], ...x.c.map((y, i): [number, number] => [((i + 1) / 60) * 118, Y(y)])])} className="ln" style={{ stroke: x.end > .02 ? 'var(--c-up)' : x.end < -.02 ? 'var(--c-down)' : 'var(--mute)' }} /></svg>
          <small>끝에 <Pct v={x.end} d={0} /> 안팎</small><small>{x.name} {x.date.slice(0, 4)}년 {+x.date.slice(5, 7)}월</small></Btn></li>); })}</ul>
      <div className="folds">
        {i60 >= 0 && <Fold q="이 범위를 믿어도 될까요?"><Say of={[
          `모델이 배우지 않은 ${v.from}년부터 ${v.to}년까지 ${won(v.n!)}건으로 확인했습니다. 열에 여덟이 들어온다고 한 범위에 실제로 ${share(v.in80![i60], 1)}, 절반이 들어온다고 한 범위에 ${share(v.in50![i60], 1)}가 들어왔습니다.`,
          `기간마다 달랐습니다. ${v.folds!.map((x) => `${x.from}~${x.to}년 ${share(x.in80)}`).join(', ')}. 시장이 크게 출렁이면 범위를 벗어나는 일이 늘어납니다.`,
          back.at ? `${shortDay(back.at)}에 같은 방법으로 냈다면 ${won(back.n!)}개 종목 가운데 ${share(back.in80!)}가 오늘 그 범위 안에 있습니다. 차트의 '60일 전 예상'에서 이 종목의 결과를 볼 수 있습니다.` : null,
          '범위는 얼마나 움직일지를 말할 뿐, 오를지 내릴지를 맞히는 것은 아닙니다.']} /></Fold>}
      </div>
      <div className="two">
        <div><h2>이 가격에 닿을 확률</h2>
          <Slider id="probe" label="가격" min={Math.round(base * .5)} max={Math.round(base * 1.8)} step={1} value={Math.max(Math.round(base * .5), Math.min(Math.round(base * 1.8), probe))} onChange={(x) => setProbe(snap(x))} show={<>{won(probe)}원 <Pct v={probe / base - 1} /></>} />
          <ul className="reach">{DAYS.map((n, i) => <li key={n}><span>{n}거래일 안에</span><i><motion.b className={m >= 0 ? 'l4' : 'l0'} initial={false} animate={{ width: `${chance[i] * 100}%` }} transition={{ type: 'spring', stiffness: 260, damping: 32 }} /></i><strong><Roll value={chance[i]} format={(x) => share(x)} /></strong></li>)}</ul>
          <p>60거래일째에 이 가격보다 {m >= 0 ? '위에' : '아래에'} 있을 확률은 <b>{share(m >= 0 ? end : 1 - end)}</b>입니다. 차트의 노란 손잡이를 끌어도 됩니다.</p></div>
        <div><h2>목표가와 손절가, 어디에 먼저 닿을까</h2><Race win={fc.plan[h].win} lose={fc.plan[h].lose} />
          <p>{names[h]} 규칙의 목표가 {won(p.sell)}원과 손절가 {won(p.stop)}원 기준입니다. 이익으로 끝난 사례는 {share(fc.plan[h].good)}였습니다.</p></div>
      </div>
      <Fold q="가격마다 닿을 확률을 표로 보기"><div className="scroll"><table className="heat"><thead><tr><th>가격</th>{DAYS.map((n) => <th key={n}>{n}일 안에</th>)}</tr></thead><tbody>
        {RISES.map((r) => <tr key={r}><td>{won(snap(base * (1 + r)))}원 <Pct v={r} d={0} /></td>{DAYS.map((n) => { const x = touch(fc.reach[n], r * 1000); return <td key={n} style={{ background: `color-mix(in oklab,var(--bg),var(--t-${r > 0 ? 'up' : 'down'}) ${Math.round(Math.min(1, x * 1.15) * 100)}%)` }}>{x < .005 ? '1% 미만' : share(x)}</td>; })}</tr>)}</tbody></table></div></Fold>
    </section>
  );
}

function Size({ s, d, h }: { s: Stock; d: Detail; h: Horizon }) {
  const me = profile.use(), p = s[h].plan;
  const [loss, setLoss] = useState(RISK[me.risk].loss * 1000);
  const [cap, setCap] = useState(Math.round(me.capital / 1e6));
  const z = sizing(cap * 1e6, loss / 1000, p.buy, p.stop);
  return (
    <section className="two" id="sec-size">
      <div><h2>몇 주를 살까요</h2>
        <Slider id="cap" label="투자금" min={1} max={300} step={1} value={cap} onChange={setCap} show={`${won(cap * 100)}만원`} />
        <Slider id="loss" label="한 번에 잃어도 되는 비율" min={2} max={30} step={1} value={loss} onChange={setLoss} show={`${(loss / 10).toFixed(1)}%`} />
        <dl className="tiles"><div className="glow"><dt>수량</dt><dd><Roll value={z.shares} format={won} />주</dd></div><div className="glow"><dt>필요한 돈</dt><dd><Roll value={z.cost} format={won} />원</dd></div><div className="glow"><dt>손절하면 잃는 돈</dt><dd><Roll value={z.loss} format={won} />원</dd></div></dl>
        {z.capped && z.shares > 0 && <p className="mute">한 종목에 투자금의 25%를 넘지 않도록 수량을 줄였습니다.</p>}
        {!z.shares && <p className="mute">이 투자금으로는 한 주도 규칙에 맞게 살 수 없습니다.</p>}</div>
      <div><h2>가격을 한 줄로 세우면</h2><Ladder s={s} d={d} h={h} /></div>
    </section>
  );
}

function Body({ s, d, all }: { s: Stock; d: Detail; all: Summary }) {
  const h = profile.use().horizon;
  return (
    <>
      <Jump />
      <Decide s={s} d={d} all={all} h={h} />
      <Gauges s={s} d={d} h={h} />
      <Ahead s={s} d={d} all={all} h={h} />
      <Signals d={d} all={all} />
      <Size s={s} d={d} h={h} />
      <section id="sec-flows"><h2>누가 사고 있나</h2><Flows s={s} d={d} dates={all.dates} /></section>
      <section id="sec-earnings"><h2>실적과 가격 부담</h2>{d.fin ? <Earnings f={d.fin} s={s} d={d} /> : <p className="mute">재무 자료를 받지 못했습니다.</p>}</section>
      <Peers s={s} all={all} h={h} />
      <Twins s={s} d={d} />
      <Papers s={s} d={d} ai={all.ai} />
    </>
  );
}

export function StockView({ s: all, code, back }: { s: Summary; code: string; back: () => void }) {
  const at = useMemo(() => all.stocks.findIndex((x) => x.code === code), [all, code]), s = all.stocks[at];
  const { data, error } = useDetail(code, Math.max(0, at));
  const list = watch.use(), me = profile.use();
  if (!s) return <div className="wrap page"><Back onClick={back} /><h1>분석하지 않는 종목입니다</h1><p>거래대금 상위 종목만 매일 분석합니다.</p></div>;
  const sector = all.sectors.find((x) => x.id === s.sector);
  return (
    <div className="wrap page stock">
      <Back onClick={back} />
      <div className="title"><div><h1>{s.name}</h1>{s.about && <p className="about">{s.about}</p>}
        <p className="mute">{s.code} · {s.market}{sector ? ` · ${sector.name}` : ''}{s.cap ? ` · 시가총액 ${big(s.cap)}원` : ''} · {VOL[s[me.horizon].plan.vol]}</p></div>
        <Plus name={s.name} on={list.includes(code)} onToggle={() => toggleWatch(code, s.name)} /></div>
      <div className="fig now"><p className="price"><Roll value={s.price} format={won} />원 <Change v={s.chg} /></p>
        <Tabs label="보유 기간" value={me.horizon} onChange={(v) => profile.set((o) => ({ ...o, horizon: v }))} items={(['swing', 'mid'] as const).map((id) => ({ id, name: HORIZON[id].name, note: HORIZON[id].span }))} /></div>
      {data ? <Body key={code} s={s} d={data} all={all} /> : error ? <div className="none"><p>상세 자료를 불러오지 못했습니다.</p><Btn className="line" onClick={() => location.reload()}>다시 불러오기</Btn></div> : <p role="status" className="none">상세 분석을 불러오는 중입니다</p>}
    </div>
  );
}
