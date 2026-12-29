import { animate, motion, useReducedMotion } from 'motion/react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as Ptr, type ReactNode } from 'react';
import { path, sma, ticks, useWidth } from './charts';
import { pct, rise, share, shortDay, snap, tick, touch, won } from './lib';
import type { Detail, Plan, Scene, Signal } from './types';
import { Btn, Icon, Tabs } from './ui';

const AHEAD = 60;
const DAYS = [...Array.from({ length: 10 }, (_, i) => i + 1), ...Array.from({ length: 25 }, (_, i) => 12 + i * 2)];
export type Layer = 'ma' | 'bb' | 'vp' | 'sig' | 'past';
const LAYERS: { id: Layer; name: string }[] = [{ id: 'ma', name: '이동평균' }, { id: 'bb', name: '볼린저밴드' }, { id: 'vp', name: '매물대' }, { id: 'sig', name: '차트 신호' }, { id: 'past', name: '60일 전 예상' }];
const AVG = [{ n: 20, c: 'aqua' }, { n: 60, c: 'violet' }, { n: 120, c: 'gray' }] as const;
type Span = '60' | '120' | '240' | '500';
type Pane = 'vol' | 'rsi' | 'macd';

const ema = (c: number[], n: number) => { let e = c[0]; return c.map((v) => (e += (2 / (n + 1)) * (v - e))); };
function rsi(c: number[], n = 14) {
  let up = 0, dn = 0;
  return c.map((v, i) => {
    const x = i ? v - c[i - 1] : 0;
    up += (Math.max(x, 0) - up) / Math.min(i + 1, n); dn += (Math.max(-x, 0) - dn) / Math.min(i + 1, n);
    return i < n ? null : (100 * up) / (up + dn || 1);
  });
}
function band(c: number[], n = 20) {
  const m = sma(c, n);
  return m.map((a, i) => { if (a === null) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) s += (c[k] - a) ** 2; const w = 2 * Math.sqrt(s / n); return [a - w, a + w] as const; });
}
/** 값이 바뀌면 스프링으로 따라간다. still이면 바로 그 값이 된다. */
function useGlide(to: number[], still: boolean) {
  const [v, set] = useState(to);
  const now = useRef(to);
  const key = to.map((x) => x.toFixed(4)).join();
  useEffect(() => {
    const from = now.current, put = (x: number[]) => { now.current = x; set(x); };
    if (still) { put(to); return; }
    const run = animate(0, 1, { type: 'spring', stiffness: 230, damping: 31, onUpdate: (t) => put(from.map((x, i) => x + (to[i] - x) * t)) });
    return () => run.stop();
  }, [key, still]);
  return still ? to : v;
}
/** 겹치는 이름표를 위아래로 벌린다. */
function spread<T extends { y: number }>(tags: T[], gap: number, lo: number, hi: number): (T & { ty: number })[] {
  const out = [...tags].sort((a, b) => a.y - b.y).map((t) => ({ ...t, ty: Math.max(lo, Math.min(hi, t.y)) }));
  for (let i = 1; i < out.length; i++) out[i].ty = Math.max(out[i].ty, out[i - 1].ty + gap);
  for (let i = out.length - 1; i >= 0; i--) out[i].ty = Math.min(out[i].ty, i === out.length - 1 ? hi : out[i + 1].ty - gap);
  return out;
}

/** 지난 주가 + 앞으로 60거래일의 예상 분포. 끌어서 옮기고, 확대하고, 가격선을 움직여 도달 확률을 본다. */
export function PriceChart({ d, dates, plan, price, scene, probe, onProbe, study, layers, setLayers }: {
  d: Detail; dates: string[]; plan: Plan; price: number; scene: Scene | null; probe: number; onProbe: (p: number) => void;
  study: Record<string, Signal>; layers: Layer[]; setLayers: (f: (old: Layer[]) => Layer[]) => void;
}) {
  const [box, w] = useWidth<HTMLDivElement>();
  const svg = useRef<SVGSVGElement>(null);
  const id = useId().replace(/\W/g, '');
  const calm = !!useReducedMotion();
  const small = w < 620, n = d.c.length, base = d.c[n - 1], fan = d.fc.fan;
  const [preset, setPreset] = useState<Span | ''>(() => (matchMedia('(max-width:640px)').matches ? '60' : '120'));
  const [free, setFree] = useState<[number, number] | null>(null);
  const [held, setHeld] = useState<'' | 'pan' | 'probe'>('');
  const [sel, setSel] = useState<number | null>(null);
  const [pane, setPane] = useState<Pane>('vol');
  const on = (l: Layer) => layers.includes(l);

  /* ---------- 자리 ---------- */
  const H = small ? 430 : 560, top = 16, axis = 24, sub = small ? 64 : 84, gap = 22, chars = Math.max(...[plan.sell, price, probe].map((x) => won(x).length)), right = Math.round(small ? 27 + chars * 7 : 54 + chars * 7.2), left = 2;
  const pw = Math.max(80, w - right), ph = H - top - axis - sub - gap, paneTop = H - axis - sub;
  const fit = (a: number, b: number): [number, number] => {
    const max = n + AHEAD + 1, s = Math.max(30, Math.min(max, b - a));
    const m = (a + b) / 2;
    let lo = m - s / 2;
    lo = Math.max(-1, Math.min(n + AHEAD - s, lo));
    return [lo, lo + s];
  };
  const want = free ?? fit(n - 1 - +(preset || 120), n + AHEAD);
  const [a, b] = useGlide(want, held === 'pan' || calm);
  const step = (pw - left) / (b - a);
  const X = (i: number) => left + (i - a) * step;
  const at = (m: number) => base * (1 + m / 1000);

  const frozen = useRef<[number, number]>([0, 1]);
  const domain = useMemo((): [number, number] => {
    if (held === 'probe') return frozen.current;
    let lo = Infinity, hi = -Infinity;
    const eat = (x: number) => { if (x < lo) lo = x; if (x > hi) hi = x; };
    for (let i = Math.max(0, Math.ceil(want[0])); i <= Math.min(n - 1, Math.floor(want[1])); i++) { eat(d.l[i] ?? d.c[i]); eat(d.h[i] ?? d.c[i]); }
    const j = Math.min(AHEAD, Math.floor(want[1]) - n + 1);
    if (j > 0) { eat(at(fan[1][j - 1])); eat(at(fan[19][j - 1])); eat(plan.sell); eat(plan.stop); eat(price); eat(probe); }
    if (j > 0 && scene) for (let i = 0; i < j; i++) { eat(at(scene.h[i])); eat(at(scene.l[i])); }
    if (!(hi > lo)) { lo = base * .9; hi = base * 1.1; }
    const pad = (hi - lo) * 0.05;
    return (frozen.current = [Math.max(0, lo - pad), hi + pad]);
  }, [want[0], want[1], d, plan, price, probe, scene, held]);
  const [lo, hi] = useGlide(domain, calm);
  const Y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * ph;

  /* ---------- 지표 ---------- */
  const ind = useMemo(() => {
    const e12 = ema(d.c, 12), e26 = ema(d.c, 26), m = e12.map((x, i) => x - e26[i]), s = ema(m, 9);
    return { avg: AVG.map((x) => sma(d.c, x.n)), bb: band(d.c), rsi: rsi(d.c), m, s, hist: m.map((x, i) => x - s[i]), v20: sma(d.v.map((x) => x ?? 0), 20) };
  }, [d]);
  const date = (i: number) => dates[dates.length - n + i];
  const lit = useMemo(() => {
    const m = new Map<number, { ks: string[]; tone: number }>(), where = new Map(dates.map((x, i) => [x, i - dates.length + n]));
    for (const { k, d: when } of d.sig) {
      const i = where.get(when), e = study[k]?.[60] ?? study[k]?.[10];
      if (i === undefined || i < 0) continue;
      const g = m.get(i) ?? { ks: [], tone: 0 };
      g.ks.push(k);
      if (e && Math.abs(e.t) >= 3 && Math.abs(e.t) > Math.abs(g.tone)) g.tone = e.ex > 0 ? Math.abs(e.t) : -Math.abs(e.t);
      m.set(i, g);
    }
    return m;
  }, [d, dates, study, n]);

  const i0 = Math.max(0, Math.floor(a)), i1 = Math.min(n - 1, Math.ceil(b));
  const seen = i1 >= i0 ? Array.from({ length: i1 - i0 + 1 }, (_, k) => i0 + k) : [];
  const bw = Math.max(1, Math.min(13, step * 0.68));
  const draw = (rows: { x: number; o: number; h: number; l: number; c: number }[]) => {
    const p = { uw: '', ub: '', dw: '', db: '' };
    for (const r of rows) {
      const t = Y(Math.max(r.o, r.c)), z = Y(Math.min(r.o, r.c)), wick = `M${r.x.toFixed(1)} ${Y(r.h).toFixed(1)}V${Y(r.l).toFixed(1)}`;
      const body = `M${(r.x - bw / 2).toFixed(1)} ${t.toFixed(1)}h${bw.toFixed(1)}v${Math.max(1, z - t).toFixed(1)}h${(-bw).toFixed(1)}z`;
      if (r.c >= r.o) { p.uw += wick; p.ub += body; } else { p.dw += wick; p.db += body; }
    }
    return p;
  };
  const Candles = ({ p, soft }: { p: ReturnType<typeof draw>; soft?: boolean }) => <g className={soft ? 'cs soft' : 'cs'}><path d={p.uw} className="uw" /><path d={p.ub} className="ub" /><path d={p.dw} className="dw" /><path d={p.db} className="db" /></g>;
  const past = seen.map((i) => ({ x: X(i), o: d.o[i] ?? d.c[i], h: d.h[i] ?? d.c[i], l: d.l[i] ?? d.c[i], c: d.c[i] }));
  const line = (v: (number | null)[], y: (x: number) => number) => path(seen.flatMap((i): [number, number][] => (v[i] === null ? [] : [[X(i), y(v[i]!)]])));

  const ahead = b > n - 0.5;
  const fx = (j: number) => X(n - 1 + j);
  const edge = (k: number): [number, number][] => [[X(n - 1), Y(base)], ...DAYS.map((j): [number, number] => [fx(j), Y(at(fan[k][j - 1]))])];
  const ring = (k: number) => `${path(edge(k))}${path(edge(20 - k).reverse()).replace('M', 'L')}Z`;

  /** 매물대: 보이는 기간에 거래량이 어느 가격에서 많았는지 */
  const shelf = useMemo(() => {
    if (!on('vp')) return null;
    const s0 = Math.max(0, Math.ceil(want[0])), s1 = Math.min(n - 1, Math.floor(want[1])), idx = Array.from({ length: Math.max(0, s1 - s0 + 1) }, (_, k) => s0 + k);
    if (idx.length < 10) return null;
    const lows = idx.map((i) => d.l[i] ?? d.c[i]), highs = idx.map((i) => d.h[i] ?? d.c[i]);
    const from = Math.min(...lows), size = (Math.max(...highs) - from) / 26 || 1, bins = Array(26).fill(0) as number[];
    idx.forEach((i, k) => {
      const x0 = Math.floor((lows[k] - from) / size), x1 = Math.min(25, Math.floor((highs[k] - from) / size));
      for (let x = x0; x <= x1; x++) bins[x] += (d.v[i] ?? 0) / (x1 - x0 + 1);
    });
    return { from, size, bins, max: Math.max(...bins) || 1 };
  }, [d, want[0], want[1], layers]);

  /* ---------- 손가락과 마우스 ---------- */
  const fingers = useRef(new Map<number, number>());
  const start = useRef({ x: 0, a: 0, b: 0, wide: 0, mid: 0, moved: false });
  const px = (e: { clientX: number }) => e.clientX - svg.current!.getBoundingClientRect().left;
  const pick = (x: number) => (x > pw ? null : Math.max(0, Math.min(n - 1 + AHEAD, Math.round(a + (x - left) / step))));
  const grab = () => {
    const xs = [...fingers.current.values()];
    start.current = { x: xs[0], a, b, wide: xs.length > 1 ? Math.abs(xs[0] - xs[1]) : 0, mid: xs.length > 1 ? (xs[0] + xs[1]) / 2 : 0, moved: xs.length > 1 };
  };
  const move = (e: Ptr) => {
    if (!fingers.current.has(e.pointerId)) { if (e.pointerType === 'mouse') setSel(pick(px(e))); return; }
    fingers.current.set(e.pointerId, px(e));
    const s = start.current, xs = [...fingers.current.values()], unit = (s.b - s.a) / (pw - left);
    if (xs.length > 1 && s.wide > 8) {
      const span = (s.b - s.a) * (s.wide / Math.max(12, Math.abs(xs[0] - xs[1]))), c = s.a + (s.mid - left) * unit;
      const k = (s.mid - left) / (pw - left);
      setHeld('pan'); setSel(null); setPreset(''); setFree(fit(c - span * k, c + span * (1 - k)));
    } else if (xs.length === 1 && (s.moved || Math.abs(xs[0] - s.x) > 5)) {
      s.moved = true;
      const by = (s.x - xs[0]) * unit;
      setHeld('pan'); setSel(null); setPreset(''); setFree(fit(s.a + by, s.b + by));
    }
  };
  const up = (e: Ptr) => {
    if (!fingers.current.delete(e.pointerId)) return;
    if (fingers.current.size) { grab(); return; }
    if (!start.current.moved && e.type === 'pointerup') { const i = pick(px(e)); setSel(e.pointerType !== 'mouse' && i === sel ? null : i); }
    setHeld('');
  };
  const zoom = (k: number, around?: number) => {
    const c = around ?? (n - 1 > want[0] && n - 1 < want[1] ? n - 1 : (want[0] + want[1]) / 2), [s, e] = want;
    setPreset(''); setFree(fit(c - (c - s) * k, c + (e - c) * k));
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = (e) => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.004), a + (px(e) - left) / step); }
    else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) { e.preventDefault(); const by = e.deltaX / step; setPreset(''); setFree(fit(want[0] + by, want[1] + by)); }
  };
  useEffect(() => { const el = svg.current; if (!el) return; const f = (e: WheelEvent) => wheel.current(e); el.addEventListener('wheel', f, { passive: false }); return () => el.removeEventListener('wheel', f); }, [w > 0]);
  const keys = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (e.key === 'Escape') setSel(null);
    if (!by) return;
    e.preventDefault(); e.stopPropagation();
    const i = Math.max(0, Math.min(n - 1 + AHEAD, (sel ?? n - 1) + by * (e.shiftKey ? 5 : 1)));
    setSel(i);
    if (i < want[0] + 1 || i > want[1] - 1) { setPreset(''); setFree(fit(want[0] + by * 8, want[1] + by * 8)); }
  };
  const probeAt = (e: Ptr) => { const y = e.clientY - svg.current!.getBoundingClientRect().top; onProbe(snap(Math.max(lo + (hi - lo) * .02, Math.min(hi - (hi - lo) * .02, lo + (1 - (y - top) / ph) * (hi - lo))))); };
  const probeKeys = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (by) { e.preventDefault(); e.stopPropagation(); onProbe(snap(probe + by * Math.max(tick(probe), base * (e.shiftKey ? .02 : .005)))); }
  };

  /* ---------- 이름표 ---------- */
  const chance = touch(d.fc.reach[60], (probe / base - 1) * 1000);
  const tags = spread([
    { k: 'sell', t: '목표', v: plan.sell, y: Y(plan.sell) }, { k: 'stop', t: '손절', v: plan.stop, y: Y(plan.stop) }, { k: 'now', t: '현재', v: price, y: Y(price) },
    ...(Math.abs(plan.buy / price - 1) > .004 ? [{ k: 'buy', t: '매수', v: plan.buy, y: Y(plan.buy) }] : []), { k: 'probe', t: '', v: probe, y: Y(probe) }], 22, top + 6, top + ph - 6);
  const free_ = (y: number) => tags.every((t) => Math.abs(t.ty - y) > 16);
  const months: { x: number; t: string }[] = [];
  for (const i of seen) if (i > 0 && date(i).slice(0, 7) !== date(i - 1).slice(0, 7)) {
    const x = X(i);
    if (x > left + 14 && x < X(n - 1) - 34 && x - (months.at(-1)?.x ?? -99) > (small ? 44 : 54)) months.push({ x, t: date(i).slice(5, 7) === '01' ? `${date(i).slice(0, 4)}년` : `${+date(i).slice(5, 7)}월` });
  }

  /* ---------- 아래 칸 ---------- */
  const inPane = (v: number, s: number, e: number) => paneTop + (1 - (v - s) / (e - s || 1)) * sub;
  const vmax = Math.max(1, ...seen.map((i) => d.v[i] ?? 0)), mm = Math.max(1e-9, ...seen.map((i) => Math.max(Math.abs(ind.m[i]), Math.abs(ind.s[i]))));
  const bars = (v: (i: number) => number, y: (x: number) => number, up: (i: number) => boolean) => {
    const out = ['', ''], z = y(0);
    for (const i of seen) { const y1 = y(v(i)); out[up(i) ? 0 : 1] += `M${(X(i) - bw / 2).toFixed(1)} ${z.toFixed(1)}h${bw.toFixed(1)}V${y1.toFixed(1)}h${(-bw).toFixed(1)}z`; }
    return out;
  };

  const s = sel ?? n - 1, j = s - n + 1, chg = s > 0 && s < n ? d.c[s] / d.c[s - 1] - 1 : 0;
  const q = (k: number) => won(at(fan[k][Math.max(1, j) - 1]));
  const say: ReactNode = j > 0
    ? <><b>{j}거래일 뒤</b><span>가운데 <b>{q(10)}</b></span><span>절반은 {q(5)}~{q(15)}</span><span>열에 여덟은 {q(2)}~{q(18)}</span><span>오를 확률 {share(d.fc.up[j] ?? rise(fan, j))}</span>{scene && <span>고른 사례 <b>{pct(scene.c[j - 1] / 1000)}</b></span>}</>
    : <><b>{shortDay(date(s))}</b>{!small && <><span>시가 {won(d.o[s] ?? d.c[s])}</span><span>고가 {won(d.h[s] ?? d.c[s])}</span><span>저가 {won(d.l[s] ?? d.c[s])}</span></>}<span>종가 <b>{won(d.c[s])}</b> <span className={chg > 0 ? 'up' : chg < 0 ? 'down' : ''}>{pct(chg)}</span></span>
      {on('sig') && lit.get(s) && <span>{lit.get(s)!.ks.map((k) => study[k].t).join(', ')}</span>}</>;
  const paneSay = s >= n ? '' : pane === 'vol' ? `거래량 ${won(d.v[s] ?? 0)}주` : pane === 'rsi' ? `RSI(14) ${ind.rsi[s]?.toFixed(0) ?? '–'}` : `MACD ${won(ind.m[s])}, 신호선 ${won(ind.s[s])}`;

  return (
    <div className="pc" ref={box}>
      <div className="bar1">
        <Tabs<Span | ''> label="차트 기간" value={free ? '' : preset} onChange={(v) => { setFree(null); setPreset(v); }} items={[{ id: '60', name: '3개월' }, { id: '120', name: '6개월' }, { id: '240', name: '1년' }, { id: '500', name: '2년' }]} />
        <div className="zoom"><Btn className="round" aria-label="차트 축소" onClick={() => zoom(1.45)}><Icon d="M5 12h14" /></Btn><Btn className="round" aria-label="차트 확대" onClick={() => zoom(0.69)}><Icon d="M12 5v14M5 12h14" /></Btn></div>
        <div className="chipset" role="group" aria-label="차트에 겹쳐 볼 것">
          {LAYERS.filter((l) => l.id !== 'past' || d.past).map((l) => <Btn key={l.id} className="chip" aria-pressed={on(l.id)} onClick={() => setLayers((o) => (o.includes(l.id) ? o.filter((x) => x !== l.id) : [...o, l.id]))}>{l.name}</Btn>)}
        </div>
      </div>
      <p className="readout">{say}</p>
      {w > 0 && <svg ref={svg} width={w} height={H} className={held === 'pan' ? 'held' : ''} role="application" aria-roledescription="주가 차트" tabIndex={0}
        aria-label={`최근 ${n}거래일 주가와 앞으로 ${AHEAD}거래일 예상 분포. 좌우 화살표로 날짜를 옮겨 값을 읽습니다.`}
        onPointerDown={(e) => { if (e.button) return; svg.current!.setPointerCapture(e.pointerId); fingers.current.set(e.pointerId, px(e)); grab(); }}
        onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setSel(null); }} onBlur={() => setSel(null)} onKeyDown={keys}
        onDoubleClick={() => { setFree(null); setPreset(small ? '60' : '120'); }}>
        <defs>
          <clipPath id={`${id}p`}><rect x={left} y="0" width={pw - left} height={H - axis} /></clipPath>
          <clipPath id={`${id}s`}><motion.rect key={scene ? scene.code + scene.date : ''} x={X(n - 1) + step / 2} y="0" height={H} initial={{ width: calm ? w : 0 }} animate={{ width: Math.max(1, fx(AHEAD) + step - X(n - 1)) }} transition={{ duration: calm ? 0 : 1.2, ease: [.3, .1, .3, 1] }} /></clipPath>
          <linearGradient id={`${id}f`} gradientUnits="userSpaceOnUse" x1={X(n - 1)} x2={fx(AHEAD)} y1="0" y2="0"><stop offset="0" className="f0" /><stop offset="1" className="f1" /></linearGradient>
        </defs>
        {ticks(lo, hi, small ? 5 : 7).filter((t) => Y(t) > top && Y(t) < top + ph).map((t) => <g key={t}><line x1={left} x2={pw} y1={Y(t)} y2={Y(t)} className="grid" />{free_(Y(t)) && <text x={pw + 8} y={Y(t) + 4} className="ax">{won(t)}</text>}</g>)}
        <g clipPath={`url(#${id}p)`}>
          {shelf && shelf.bins.map((v, k) => { const y = Y(shelf.from + shelf.size * (k + 1)), z = Y(shelf.from + shelf.size * k); return <rect key={k} x={left} y={y + .5} width={(v / shelf.max) * (pw - left) * .26} height={Math.max(1, z - y - 1)} className={v === shelf.max ? 'shelf top' : 'shelf'} />; })}
          {ahead && <g className="fan" opacity={scene ? .72 : 1}>
            {Array.from({ length: 10 }, (_, k) => <path key={k} d={ring(k)} fill={`url(#${id}f)`} />)}
            <path d={path(edge(2))} className="rim" /><path d={path(edge(18))} className="rim" />
            <path d={path(edge(10))} className="median" />
          </g>}
          {on('past') && d.past && n > AHEAD && (() => {
            const z = n - 1 - AHEAD, p0: [number, number] = [X(z), Y(d.c[z])], row = (k: number): [number, number][] => [p0, ...DAYS.map((x): [number, number] => [X(z + x), Y(d.c[z] * (1 + d.past![k][x - 1] / 1000))])];
            const area = (l: number, u: number) => `${path(row(u))}${path(row(l).reverse()).replace('M', 'L')}Z`;
            return <g className="old"><path d={area(0, 4)} />{[0, 4].map((k) => <path key={k} d={path(row(k))} className="edge" />)}<path d={path(row(2))} className="edge mid" />
              {!small && <text x={X(z + 34)} y={Math.max(top + 12, row(4)[22][1] - 7)} textAnchor="middle" className="halo tiny">60일 전에 낸 80% 범위</text>}</g>;
          })()}
          {on('bb') && <g className="bb"><path d={line(ind.bb.map((x) => x && x[1]), Y)} /><path d={line(ind.bb.map((x) => x && x[0]), Y)} /></g>}
          <Candles p={draw(past)} />
          {on('ma') && AVG.map((m, k) => <path key={m.n} className="ma" style={{ stroke: `var(--s-${m.c})` }} d={line(ind.avg[k], Y)} />)}
          {ahead && [{ k: 'sell', v: plan.sell }, { k: 'stop', v: plan.stop }, { k: 'buy', v: plan.buy }].map((l) => <g key={l.k} className={`pl ${l.k}`}><line x1={X(n - 1)} x2={fx(plan.hold)} y1={Y(l.v)} y2={Y(l.v)} /><line x1={fx(plan.hold)} x2={pw} y1={Y(l.v)} y2={Y(l.v)} className="far" /></g>)}
          {ahead && plan.hold < AHEAD && <g className="due"><line x1={fx(plan.hold)} x2={fx(plan.hold)} y1={top} y2={top + ph} /><text x={fx(plan.hold) - 5} y={top + ph - 6} textAnchor="end" className="halo">기한 {plan.hold}일</text></g>}
          {scene && <g clipPath={`url(#${id}s)`}><Candles soft p={draw(scene.c.map((c, k) => ({ x: fx(k + 1), o: at(scene.o[k]), h: at(scene.h[k]), l: at(scene.l[k]), c: at(c) })))} /></g>}
          {on('sig') && [...lit].filter(([i]) => i >= i0 && i <= i1).map(([i, g]) => { const x = X(i), y = g.tone < 0 ? Y(d.h[i] ?? d.c[i]) - 9 : Y(d.l[i] ?? d.c[i]) + 9; return g.tone ? <path key={i} className={`mk ${g.tone > 0 ? 'good' : 'bad'}`} d={g.tone > 0 ? `M${x - 5} ${y + 5}L${x} ${y - 4}L${x + 5} ${y + 5}Z` : `M${x - 5} ${y - 5}L${x} ${y + 4}L${x + 5} ${y - 5}Z`} /> : <circle key={i} className="mk" cx={x} cy={y} r="2.4" />; })}
          {on('ma') && !small && AVG.map((m, k) => { const v = ind.avg[k][i1]; return v !== null && ahead && Y(v) > top && Y(v) < top + ph ? <text key={m.n} x={X(i1) - 6} y={Y(v) - 6} textAnchor="end" className="halo tiny">{m.n}일</text> : null; })}
          {ahead && !small && <><text x={fx(56)} y={Y(at(fan[18][55])) - 6} textAnchor="end" className="halo tiny">80%</text><text x={fx(56)} y={Y(at(fan[15][55])) - 5} textAnchor="end" className="halo tiny">50%</text></>}
          {ahead && <line x1={X(n - 1) + step / 2} x2={X(n - 1) + step / 2} y1={top} y2={H - axis} className="today" />}
          <g className="pane">
            {pane === 'vol' && (() => { const y = (v: number) => inPane(v, 0, vmax), [u, z] = bars((i) => d.v[i] ?? 0, y, (i) => d.c[i] >= (d.o[i] ?? d.c[i])); return <><path d={u} className="ub" /><path d={z} className="db" /><path d={line(ind.v20, y)} className="ma" style={{ stroke: 'var(--mute)' }} /></>; })()}
            {pane === 'rsi' && (() => { const y = (v: number) => inPane(v, 0, 100); return <><rect x={left} width={Math.max(0, X(i1) - left)} y={y(70)} height={y(30) - y(70)} className="mid" />{[30, 70].map((v) => <line key={v} x1={left} x2={X(i1)} y1={y(v)} y2={y(v)} className="grid" />)}<path d={line(ind.rsi, y)} className="ma" style={{ stroke: 'var(--s-violet)' }} /></>; })()}
            {pane === 'macd' && (() => { const y = (v: number) => inPane(v, -mm, mm), [u, z] = bars((i) => ind.hist[i], y, (i) => ind.hist[i] >= 0); return <><line x1={left} x2={X(i1)} y1={y(0)} y2={y(0)} className="grid" /><path d={u} className="ub" /><path d={z} className="db" /><path d={line(ind.m, y)} className="ma" style={{ stroke: 'var(--s-violet)' }} /><path d={line(ind.s, y)} className="ma" style={{ stroke: 'var(--s-aqua)' }} /></>; })()}
          </g>
          {sel !== null && <line x1={X(sel)} x2={X(sel)} y1={top} y2={H - axis} className="cross" />}
          {sel !== null && <circle cx={X(sel)} cy={Y(j > 0 ? at(fan[10][j - 1]) : d.c[sel])} r="4.5" className="spot" />}
        </g>
        {pane === 'rsi' && [30, 70].map((v) => <text key={v} x={pw + 8} y={inPane(v, 0, 100) + 4} className="ax">{v}</text>)}
        <line x1={left} x2={pw} y1={H - axis} y2={H - axis} className="base" />
        {months.map((m) => <text key={m.t + m.x} x={m.x} y={H - 7} className="ax" textAnchor="middle">{m.t}</text>)}
        {X(n - 1) > left && X(n - 1) < pw && <text x={X(n - 1)} y={H - 7} className="ax strong" textAnchor="middle">{`${+date(n - 1).slice(5, 7)}/${+date(n - 1).slice(8)}`}</text>}
        {ahead && [20, 40, 60].map((x) => fx(x) < pw - 12 && fx(x) - X(n - 1) > 44 && <text key={x} x={fx(x)} y={H - 7} className="ax" textAnchor="middle">{x}일 뒤</text>)}
        {tags.map((t) => t.k !== 'probe' && <g key={t.k} className={`tag ${t.k}`}><path d={`M${pw} ${t.y}L${pw + 6} ${t.ty}`} /><rect x={pw + 6} y={t.ty - 10} width={right - 8} height="20" rx="5" /><text x={pw + 12} y={t.ty + 4}>{small ? '' : `${t.t} `}<tspan className="num">{won(t.v)}</tspan></text></g>)}
        {ahead && tags.filter((t) => t.k === 'probe').map((t) => (
          <g key="probe" className="probe" role="slider" tabIndex={0} aria-label="확률을 볼 가격" aria-valuenow={probe} aria-valuemin={Math.round(lo)} aria-valuemax={Math.round(hi)} aria-valuetext={`${won(probe)}원, 60거래일 안에 닿을 확률 ${share(chance)}`} onKeyDown={probeKeys}
            onPointerDown={(e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setSel(null); setHeld('probe'); probeAt(e); }}
            onPointerMove={(e) => { e.stopPropagation(); if (held === 'probe') probeAt(e); }} onPointerUp={(e) => { e.stopPropagation(); setHeld(''); }} onPointerCancel={() => setHeld('')} onDoubleClick={(e) => e.stopPropagation()}>
            <line x1={Math.max(left, X(n - 1))} x2={pw} y1={t.y} y2={t.y} />
            <text x={pw - 8} y={t.y - 7} textAnchor="end" className="halo strong">{small ? '' : '60일 안에 '}닿을 확률 {share(chance)}</text>
            <path d={`M${pw} ${t.y}L${pw + 6} ${t.ty}`} className="lead" />
            <rect x={pw - 14} y={t.ty - 22} width={right + 14} height="44" fill="transparent" />
            <rect x={pw + 6} y={t.ty - 11} width={right - 8} height="22" rx="6" className="hold" />
            <path d={`M${pw + (small ? 10 : 13)} ${t.ty - 3}l3 -3l3 3M${pw + (small ? 10 : 13)} ${t.ty + 3}l3 3l3 -3`} className="arrows" />
            <text x={w - (small ? 5 : 8)} y={t.ty + 4} textAnchor="end" className="num">{won(probe)}</text>
          </g>))}
      </svg>}
      <div className="bar2">
        <Tabs<Pane> className="mini" label="차트 아래 칸" value={pane} onChange={setPane} items={[{ id: 'vol', name: '거래량' }, { id: 'rsi', name: 'RSI' }, { id: 'macd', name: 'MACD' }]} />
        <p className="mute">{paneSay}</p>
      </div>
    </div>
  );
}
