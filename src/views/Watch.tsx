import { AnimatePresence, Reorder, motion, useDragControls } from 'motion/react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Spark } from '../charts';
import { Badge, Strip } from '../gauge';
import { big, go, josa, mine, pct, profile, watch, won } from '../lib';
import type { Horizon, Stock, Summary } from '../types';
import { Btn, Change, Icon, Pct, Plus, Roll } from '../ui';

/* 지운 항목과 원래 자리를 기억해 두었다가 되돌린다. */
let last: { code: string; name: string; at: number; id: number } | null = null;
const subs = new Set<() => void>();
const setLast = (v: typeof last) => { last = v; subs.forEach((f) => f()); };
export function remove(code: string, name: string) {
  const at = watch.get().indexOf(code);
  if (at < 0) return;
  watch.set((w) => w.filter((c) => c !== code));
  setLast({ code, name, at, id: Date.now() });
}
export function undo() {
  if (!last) return;
  const { code, at } = last;
  watch.set((w) => (w.includes(code) ? w : [...w.slice(0, at), code, ...w.slice(at)]));
  setLast(null);
}
export function toggleWatch(code: string, name: string) {
  if (watch.get().includes(code)) remove(code, name);
  else { watch.set((w) => [...w, code]); if (last?.code === code) setLast(null); }
}
export function UndoBar() {
  const x = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => last);
  const [hold, setHold] = useState(false);
  useEffect(() => { if (!x || hold) return; const t = setTimeout(() => setLast(null), 7000); return () => clearTimeout(t); }, [x, hold]);
  return <div className="toast" aria-live="polite"><AnimatePresence>{x && (
    <motion.div key="u" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)}>
      <span>{josa(x.name, '을', '를')} 뺐습니다</span><Btn onClick={undo}>되돌리기</Btn></motion.div>)}</AnimatePresence></div>;
}

/** 매수가부터 목표가까지 지금 가격이 어디쯤인지 */
function Track({ s, h }: { s: Stock; h: Horizon }) {
  const p = s[h].plan, at = Math.max(0, Math.min(1, (s.price - p.stop) / (p.sell - p.stop))) * 100, buy = ((p.buy - p.stop) / (p.sell - p.stop)) * 100;
  return (
    <div className="track3" role="img" aria-label={`손절가 ${won(p.stop)}, 지금 ${won(s.price)}, 목표가 ${won(p.sell)}`}>
      <span className="ln3"><i style={{ left: `${buy}%` }} /><motion.b initial={false} animate={{ left: `${at}%` }} transition={{ type: 'spring', stiffness: 200, damping: 26 }} /></span>
      <small className="down">손절 {won(p.stop)}</small><small className="up">목표 {won(p.sell)}</small>
    </div>
  );
}
function Item({ s, h, move }: { s: Stock; h: Horizon; move: (d: number) => void }) {
  const drag = useDragControls(), have = mine.use()[s.code], [edit, setEdit] = useState(false);
  const p = s[h].plan;
  const near = s.price <= p.stop ? ['손절가에 닿았습니다', 'down'] : s.price >= p.sell ? ['목표가에 닿았습니다', 'up'] : s.price <= p.buyMax ? ['매수가 안에 있습니다', ''] : ['매수가보다 높습니다', 'mute'];
  const put = (k: 'p' | 'q', v: string) => mine.set((o) => { const x = { ...(o[s.code] ?? { p: 0, q: 0 }), [k]: Math.max(0, +v.replace(/\D/g, '')) }, { [s.code]: _, ...rest } = o; return x.p || x.q ? { ...rest, [s.code]: x } : rest; });
  const own = have && have.p > 0 ? have : null;
  return (
    <Reorder.Item as="li" value={s.code} dragListener={false} dragControls={drag} className="row mine glow"
      initial={{ opacity: 0, scale: 0.9, height: 0 }} animate={{ opacity: 1, scale: 1, height: 'auto' }}
      exit={{ opacity: 0, scale: 0.86, filter: 'blur(6px)', height: 0, transition: { opacity: { duration: 0.18 }, filter: { duration: 0.18 }, scale: { duration: 0.2 }, height: { type: 'spring', stiffness: 340, damping: 36, delay: 0.1 } } }}
      whileDrag={{ scale: 1.03, boxShadow: '0 14px 34px rgb(0 0 0 / .2)', zIndex: 5 }} transition={{ type: 'spring', stiffness: 440, damping: 36 }}>
      <div className="inner">
        <button type="button" className="grip" aria-label={`${s.name} 순서 바꾸기. 위아래 화살표로도 옮길 수 있습니다`} onPointerDown={(e) => { e.preventDefault(); drag.start(e); }}
          onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); move(d); } }}><Icon d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" /></button>
        <div className="who"><a href={`#s-${s.code}`} draggable={false}>{s.name}</a><small className={near[1]}>{near[0]}</small></div>
        <div className="px"><b><Roll value={s.price} format={won} /></b><Change v={s.chg} /></div>
        <div className="lvl"><Badge s={s[h].lv} /><small><b>{s[h].score}점</b></small></div>
        <Spark v={s.spark} up={s.spark[s.spark.length - 1] >= s.spark[0]} />
        <Track s={s} h={h} />
        <div className="tail"><Strip g={s.g} /><Btn className="own" aria-expanded={edit} onClick={() => setEdit((e) => !e)}>{own ? <><Pct v={s.price / own.p - 1} />{own.q > 0 && <span className={s.price >= own.p ? 'up' : 'down'}> {big(Math.abs((s.price - own.p) * own.q))}원</span>}</> : '산 가격 적기'}</Btn></div>
        <Btn className="round" aria-label={`${s.name} 지우기`} onClick={() => remove(s.code, s.name)}><Icon d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></Btn>
      </div>
      <AnimatePresence initial={false}>{edit && <motion.div key="e" className="edit" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}><div>
        <label>산 가격<input inputMode="numeric" placeholder={won(p.buy)} value={have?.p ? won(have.p) : ''} onChange={(e) => put('p', e.target.value)} />원</label>
        <label>수량<input inputMode="numeric" placeholder="0" value={have?.q ? won(have.q) : ''} onChange={(e) => put('q', e.target.value)} />주</label>
        {own && <p className="mute">산 가격에서 같은 규칙을 쓰면 목표 {won(own.p * (p.sell / p.buy))}원, 손절 {won(own.p * (p.stop / p.buy))}원입니다.</p>}</div></motion.div>}</AnimatePresence>
    </Reorder.Item>
  );
}

export function Watch({ s }: { s: Summary }) {
  const list = watch.use(), own = mine.use(), { horizon: h } = profile.use();
  const map = useMemo(() => new Map(s.stocks.map((x) => [x.code, x])), [s]);
  const items = list.map((c) => map.get(c)).filter((x): x is Stock => !!x);
  const gone = list.length - items.length;
  const more = s.picks[h].filter((c) => !list.includes(c)).slice(0, 5).map((c) => map.get(c)!).filter(Boolean);
  const order = (codes: string[]) => watch.set((w) => [...codes, ...w.filter((c) => !codes.includes(c))]);
  const shift = (i: number, d: number) => { const a = items.map((x) => x.code), j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; order(a); };
  const held = items.filter((x) => own[x.code]?.p > 0 && own[x.code].q > 0), cost = held.reduce((a, x) => a + own[x.code].p * own[x.code].q, 0), now = held.reduce((a, x) => a + x.price * own[x.code].q, 0);
  const alarm = items.filter((x) => x.price <= x[h].plan.stop || x.price >= x[h].plan.sell);
  return (
    <div className="wrap page">
      <h1>관심종목 {items.length > 0 && <Roll value={items.length} format={(n) => `${n}`} />}</h1>
      {items.length > 0 ? <p className="lede">왼쪽 손잡이를 끌어 순서를 바꿀 수 있습니다. 목록과 산 가격은 이 브라우저에만 저장됩니다.</p>
        : <div className="none"><p>아직 담은 종목이 없습니다. 추천 종목에서 + 버튼을 누르면 여기에 모입니다.</p><Btn className="solid" onClick={() => go('picks')}>추천 종목 보기</Btn></div>}
      {held.length > 0 && <dl className="tiles"><div><dt>산 금액</dt><dd><Roll value={cost} format={won} />원</dd></div><div><dt>지금 금액</dt><dd><Roll value={now} format={won} />원</dd></div><div><dt>손익</dt><dd className={now >= cost ? 'up' : 'down'}><Roll value={now - cost} format={(x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${won(Math.abs(x))}`} />원 ({pct(now / cost - 1)})</dd></div></dl>}
      {alarm.length > 0 && <p className="ai"><b>살펴볼 종목</b> {alarm.map((x, i) => <span key={x.code}>{i > 0 && ', '}<a href={`#s-${x.code}`}>{x.name}</a>({x.price <= x[h].plan.stop ? '손절가' : '목표가'})</span>)}</p>}
      <Reorder.Group as="ol" axis="y" className="rows" values={items.map((x) => x.code)} onReorder={order}>
        <AnimatePresence initial={false}>{items.map((x, i) => <Item key={x.code} s={x} h={h} move={(d) => shift(i, d)} />)}</AnimatePresence>
      </Reorder.Group>
      {gone > 0 && <p className="mute">담아 둔 종목 중 {gone}개는 거래대금이 줄어 오늘 분석에서 빠졌습니다. 다시 들어오면 나타납니다.</p>}
      {more.length > 0 && <section><h2>오늘 추천 중 아직 담지 않은 종목</h2><ul className="chips">{more.map((x) => <li key={x.code}><a href={`#s-${x.code}`}>{x.name}</a><Badge s={x[h].lv} /><b>{x[h].score}점</b><Plus name={x.name} on={false} onToggle={() => toggleWatch(x.code, x.name)} /></li>)}</ul></section>}
    </div>
  );
}
