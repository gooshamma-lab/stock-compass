import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { day, pct, shortDay, won } from './lib';
import type { Detail, Plan } from './types';

function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, set] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => set(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}
export function ticks(lo: number, hi: number, n = 5): number[] {
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw)), k = raw / mag;
  const step = (k >= 5 ? 10 : k >= 2 ? 5 : k >= 1 ? 2 : 1) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(+v.toPrecision(12));
  return out;
}
const path = (p: [number, number][]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

/** 포인터와 방향키로 X 위치를 고르는 공통 동작 */
function useCursor(n: number, at: (x: number) => number) {
  const [i, set] = useState<number | null>(null);
  return {
    i: i !== null && i < n ? i : null,
    bind: {
      tabIndex: 0,
      onPointerMove: (e: PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); set(Math.max(0, Math.min(n - 1, at(e.clientX - r.left)))); },
      onPointerLeave: () => set(null), onBlur: () => set(null),
      onKeyDown: (e: KeyboardEvent) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { e.preventDefault(); e.stopPropagation(); set((v) => Math.max(0, Math.min(n - 1, (v ?? n - 1) + d))); }
      },
    },
  };
}
function Tip({ x, w, children }: { x: number; w: number; children: ReactNode }) {
  const left = x > w / 2;
  return <div className="tip" style={left ? { right: w - x + 12 } : { left: x + 12 }}>{children}</div>;
}
const sma = (c: number[], n: number) => {
  let s = 0;
  return c.map((v, i) => { s += v - (i >= n ? c[i - n] : 0); return i >= n - 1 ? s / n : null; });
};

/** 지난 주가(봉) + 매매 가격선 + 앞으로 60거래일 예상 범위 */
export function PriceChart({ d, plan, price, span, ahead }: { d: Detail; plan: Plan; price: number; span: number; ahead: number }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const H = w < 520 ? 330 : 420, vol = 54, top = 14, axis = 24, right = 74, left = 54;
  const from = Math.max(0, d.c.length - span);
  const n = d.c.length - from;
  const base = d.c[d.c.length - 1];
  const cone = useMemo(() => {
    const k = d.cone.d.filter((x) => x <= ahead).length;
    return { d: d.cone.d.slice(0, k), ...Object.fromEntries((['p10', 'p25', 'p50', 'p75', 'p90'] as const).map((q) => [q, d.cone[q].slice(0, k).map((v) => v * base)])) } as Detail['cone'];
  }, [d, ahead, base]);
  const m20 = useMemo(() => sma(d.c, 20).slice(from), [d, from]);
  const m60 = useMemo(() => sma(d.c, 60).slice(from), [d, from]);
  const pw = Math.max(60, w - right);
  const step = (pw - left) / (n + ahead + 1);
  const X = (i: number) => left + (i + 0.5) * step;
  const ph = H - top - vol - axis - 10;
  const rows = useMemo(() => d.c.slice(from).map((c, i) => ({ d: d.d[from + i], o: d.o[from + i] ?? c, h: d.h[from + i] ?? c, l: d.l[from + i] ?? c, c, v: d.v[from + i] ?? 0 })), [d, from]);
  const all = [...rows.flatMap((r) => [r.h, r.l]), ...cone.p10, ...cone.p90, plan.sell, plan.stop, price];
  const pad = (Math.max(...all) - Math.min(...all)) * 0.04;
  const lo = Math.max(0, Math.min(...all) - pad), hi = Math.max(...all) + pad;
  const Y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * ph;
  const vmax = Math.max(1, ...rows.map((r) => r.v));
  const cur = useCursor(n + cone.d.length, (x) => {
    const i = Math.max(0, Math.round((x - left) / step - 0.5));
    if (i < n) return i;
    let b = 0;
    cone.d.forEach((q, j) => { if (Math.abs(q - (i - n + 1)) < Math.abs(cone.d[b] - (i - n + 1))) b = j; });
    return n + b;
  });
  const cx = (j: number) => X(n - 1 + cone.d[j]);
  const band = (a: number[], b: number[]) => `${path([[X(n - 1), Y(base)], ...a.map((v, j): [number, number] => [cx(j), Y(v)])])}${path(b.map((v, j): [number, number] => [cx(j), Y(v)]).reverse()).replace('M', 'L')}Z`;
  const lines = [{ k: '매도', v: plan.sell }, { k: '매수', v: plan.buy }, { k: '손절', v: plan.stop }].map((l) => ({ ...l, y: Y(l.v), ty: Y(l.v) }));
  lines.sort((a, b) => a.y - b.y);
  for (let i = 1; i < lines.length; i++) lines[i].ty = Math.max(lines[i].ty, lines[i - 1].ty + 30);
  const over = lines[2].ty - (top + ph - 8);
  if (over > 0) for (let i = 2; i >= 0; i--) lines[i].ty = Math.min(lines[i].ty, top + ph - 8 - (2 - i) * 30);
  const bw = Math.max(1, Math.min(11, step * 0.66));
  const sel = cur.i;
  const months: { i: number; t: string }[] = [];
  rows.forEach((r, i) => { if (i && r.d.slice(0, 7) !== rows[i - 1].d.slice(0, 7) && X(i) - (months.length ? X(months[months.length - 1].i) : -60) > 58 && X(i) < X(n - 1) - 30) months.push({ i, t: `${+r.d.slice(5, 7)}월` }); });
  return (
    <div className="chart" ref={box}>
      <div className="legend">
        <span><i className="k stroke" style={{ background: 'var(--s-aqua)' }} />20일 평균</span>
        <span><i className="k stroke" style={{ background: 'var(--s-violet)' }} />60일 평균</span>
        <span><i className="k stroke" style={{ background: 'var(--ink)' }} />예상 중간값</span>
        <span><i className="k" style={{ background: 'var(--mark)' }} />절반이 들어온 범위</span>
        <span><i className="k soft" />80%가 들어온 범위</span>
      </div>
      {w > 0 && <svg width={w} height={H} role="img" aria-label={`최근 ${n}거래일 주가와 앞으로 ${ahead}거래일 예상 범위`} {...cur.bind}>
        {ticks(lo, hi, 5).filter((t) => Y(t) > top && Y(t) < top + ph).map((t) => <g key={t}><line x1={left} x2={pw} y1={Y(t)} y2={Y(t)} className="grid" /><text x={left - 7} y={Y(t) + 4} className="ax" textAnchor="end">{won(t)}</text></g>)}
        <path d={band(cone.p10, cone.p90)} className="cone80" /><path d={band(cone.p25, cone.p75)} className="cone50" />
        <path d={path([[X(n - 1), Y(base)], ...cone.p50.map((v, j): [number, number] => [cx(j), Y(v)])])} className="median" />
        {rows.map((r, i) => {
          const up = r.c >= r.o, a = Y(Math.max(r.o, r.c)), b = Y(Math.min(r.o, r.c));
          return <g key={r.d} className={up ? 'cu' : 'cd'}>
            <line x1={X(i)} x2={X(i)} y1={Y(r.h)} y2={Y(r.l)} /><rect x={X(i) - bw / 2} y={a} width={bw} height={Math.max(1, b - a)} />
            <rect className="vb" x={X(i) - bw / 2} y={H - axis - (r.v / vmax) * vol} width={bw} height={(r.v / vmax) * vol} /></g>;
        })}
        {([[m20, 'aqua'], [m60, 'violet']] as const).map(([m, c]) => <path key={c} className="ma" style={{ stroke: `var(--s-${c})` }} d={path(m.flatMap((v, i): [number, number][] => (v === null ? [] : [[X(i), Y(v)]])))} />)}
        {lines.map((l) => <g key={l.k}>
          <line x1={left} x2={pw} y1={l.y} y2={l.y} className="ref" /><line x1={pw} x2={pw + 8} y1={l.y} y2={l.ty} className="lead" />
          <text x={pw + 11} y={l.ty - 1} className="rk">{l.k}</text><text x={pw + 11} y={l.ty + 13} className="rv">{won(l.v)}</text></g>)}
        <line x1={X(n - 1) + step / 2} x2={X(n - 1) + step / 2} y1={top} y2={H - axis} className="now" />
        <text x={X(n - 1) + step / 2 + 6} y={H - axis - 6} className="ax">{ahead}거래일 예상</text>
        {months.map((m) => <text key={m.i} x={X(m.i)} y={H - 7} className="ax" textAnchor="middle">{m.t}</text>)}
        <text x={X(n - 1)} y={H - 7} className="ax strong" textAnchor="middle">{shortDay(d.d[d.d.length - 1]).replace('월 ', '/').replace('일', '')}</text>
        <line x1={left} x2={pw} y1={H - axis} y2={H - axis} className="base" />
        {sel !== null && <line x1={sel < n ? X(sel) : cx(sel - n)} x2={sel < n ? X(sel) : cx(sel - n)} y1={top} y2={H - axis} className="cross" />}
        <rect width={pw} height={H} fill="transparent" />
      </svg>}
      {sel !== null && (sel < n
        ? <Tip x={X(sel)} w={w}><b>{won(rows[sel].c)}원</b><small>{shortDay(rows[sel].d)} 종가</small>
          <dl><dt>시가</dt><dd>{won(rows[sel].o)}</dd><dt>고가</dt><dd>{won(rows[sel].h)}</dd><dt>저가</dt><dd>{won(rows[sel].l)}</dd><dt>거래량</dt><dd>{won(rows[sel].v)}</dd></dl></Tip>
        : <Tip x={cx(sel - n)} w={w}><b>{won(cone.p50[sel - n])}원</b><small>{cone.d[sel - n]}거래일 뒤 중간값</small>
          <dl><dt>절반 범위</dt><dd>{won(cone.p25[sel - n])}~{won(cone.p75[sel - n])}</dd><dt>80% 범위</dt><dd>{won(cone.p10[sel - n])}~{won(cone.p90[sel - n])}</dd></dl></Tip>)}
    </div>
  );
}

export interface Series { name: string; v: number[]; color: string; soft?: boolean }
/** 선 그래프 하나로 지수, 공포 탐욕, 수급 누적, 모의 운용 곡선을 모두 그린다. */
export function Lines({ d, series, h = 220, fmt, label, zero, area, bands }: {
  d: string[]; series: Series[]; h?: number; fmt: (n: number) => string; label: string; zero?: number; area?: boolean; bands?: [number, number];
}) {
  const [box, w] = useWidth<HTMLDivElement>();
  const vals = series.flatMap((s) => s.v);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (bands) [lo, hi] = bands;
  if (zero !== undefined) { lo = Math.min(lo, zero); hi = Math.max(hi, zero); }
  const pad = bands ? 0 : (hi - lo) * 0.06 || 1;
  lo -= pad; hi += pad;
  const top = 10, axis = 22, right = 8, left = 50, n = d.length;
  const X = (i: number) => left + (i / Math.max(1, n - 1)) * (w - right - left);
  const Y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * (h - top - axis);
  const cur = useCursor(n, (x) => Math.round(((x - left) / (w - right - left)) * (n - 1)));
  const many = d.length > 1 && Date.parse(d[n - 1]) - Date.parse(d[0]) > 250 * 86400_000;
  const name = (iso: string) => (many ? `${iso.slice(0, 4)}. ${+iso.slice(5, 7)}.` : shortDay(iso));
  const xt = w < 420 ? [0, n - 1] : [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1];
  return (
    <div className="chart" ref={box}>
      {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.name}><i className="k stroke" style={{ background: s.color }} />{s.name}</span>)}</div>}
      {w > 0 && <svg width={w} height={h} role="img" aria-label={label} {...cur.bind}>
        {ticks(lo, hi, 4).map((t) => <g key={t}><line x1={left} x2={w} y1={Y(t)} y2={Y(t)} className="grid" /><text x={left - 7} y={Y(t) + 4} className="ax" textAnchor="end">{fmt(t)}</text></g>)}
        {zero !== undefined && <line x1={left} x2={w} y1={Y(zero)} y2={Y(zero)} className="base" />}
        {area && <path d={`${path(series[0].v.map((v, i) => [X(i), Y(v)]))}L${X(n - 1)} ${h - axis}L${X(0)} ${h - axis}Z`} fill={series[0].color} opacity=".1" />}
        {series.map((s) => <path key={s.name} d={path(s.v.map((v, i) => [X(i), Y(v)]))} className="ln" style={{ stroke: s.color, strokeWidth: s.soft ? 1.5 : 2 }} />)}
        {series.map((s) => <circle key={s.name} cx={X(n - 1)} cy={Y(s.v[n - 1])} r="4" fill={s.color} className="ring" />)}
        {xt.map((i, k) => <text key={i} x={X(i)} y={h - 5} className="ax" textAnchor={k === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{name(d[i])}</text>)}
        {cur.i !== null && <><line x1={X(cur.i)} x2={X(cur.i)} y1={top} y2={h - axis} className="cross" />
          {series.map((s) => <circle key={s.name} cx={X(cur.i!)} cy={Y(s.v[cur.i!])} r="4" fill={s.color} className="ring" />)}</>}
        <rect width={w} height={h} fill="transparent" />
      </svg>}
      {cur.i !== null && <Tip x={X(cur.i)} w={w}><small>{many ? day(d[cur.i]) : shortDay(d[cur.i])}</small>
        {series.map((s) => <p key={s.name}><i className="k stroke" style={{ background: s.color }} /><b>{fmt(s.v[cur.i!])}</b> {series.length > 1 && s.name}</p>)}</Tip>}
    </div>
  );
}

export function Spark({ v, up }: { v: number[]; up: boolean }) {
  const lo = Math.min(...v), hi = Math.max(...v), W = 92, H = 30;
  return <svg className="spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><path fill="none" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" stroke={up ? 'var(--up)' : 'var(--down)'}
    d={path(v.map((x, i) => [2 + (i / (v.length - 1)) * (W - 4), 3 + (1 - (x - lo) / (hi - lo || 1)) * (H - 6)]))} /></svg>;
}

/** 0을 기준으로 위아래로 뻗는 막대. b를 주면 나란히 비교한다. */
export function Bars({ rows, h = 190, names, label }: { rows: { k: string; a: number; b?: number }[]; h?: number; names: [string, string?]; label: string }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const [on, set] = useState<number | null>(null);
  const vals = rows.flatMap((r) => [r.a, r.b ?? 0]);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), pad = (hi - lo) * 0.08;
  const Y = (v: number) => 8 + (1 - (v - lo + pad) / (hi - lo + 2 * pad)) * (h - 32);
  const left = 40, slot = (w - left) / rows.length, two = rows[0]?.b !== undefined;
  const bw = Math.min(20, slot * (two ? 0.34 : 0.62));
  const bar = (x: number, v: number, c: string) => {
    const y0 = Y(0), y1 = Y(v), r = Math.min(4, Math.abs(y1 - y0), bw / 2), s = v >= 0 ? 1 : -1;
    return <path d={`M${x} ${y0}V${y1 + s * r}Q${x} ${y1} ${x + r} ${y1}H${x + bw - r}Q${x + bw} ${y1} ${x + bw} ${y1 + s * r}V${y0}Z`} fill={c} />;
  };
  const every = Math.ceil(34 / slot);
  return (
    <div className="chart" ref={box}>
      {two && <div className="legend"><span><i className="k" style={{ background: 'var(--s-violet)' }} />{names[0]}</span><span><i className="k" style={{ background: 'var(--s-gray)' }} />{names[1]}</span></div>}
      {w > 0 && <svg width={w} height={h} role="img" aria-label={label}>
        {ticks(lo, hi, 4).map((t) => <g key={t}><line x1={left} x2={w} y1={Y(t)} y2={Y(t)} className={t === 0 ? 'base' : 'grid'} /><text x={left - 6} y={Y(t) + 4} className="ax" textAnchor="end">{pct(t, Math.abs(hi - lo) < 0.04 ? 1 : 0)}</text></g>)}
        {rows.map((r, i) => { const c = left + (i + 0.5) * slot; return (
          <g key={r.k} tabIndex={0} onPointerEnter={() => set(i)} onPointerLeave={() => set(null)} onFocus={() => set(i)} onBlur={() => set(null)} opacity={on === null || on === i ? 1 : 0.55}>
            <rect x={c - slot / 2} y="0" width={slot} height={h} fill="transparent" />
            {bar(two ? c - bw - 1 : c - bw / 2, r.a, 'var(--s-violet)')}{two && bar(c + 1, r.b!, 'var(--s-gray)')}
            {i % every === 0 && <text x={c} y={h - 5} className="ax" textAnchor="middle">{r.k}</text>}
          </g>); })}
      </svg>}
      {on !== null && <Tip x={left + (on + 0.5) * slot} w={w}><small>{rows[on].k}</small><p><b>{pct(rows[on].a, 2)}</b> {names[0]}</p>{two && <p><b>{pct(rows[on].b!, 2)}</b> {names[1]}</p>}</Tip>}
    </div>
  );
}

/** 공포 탐욕 계기판 */
export function Dial({ v, children }: { v: number; children: ReactNode }) {
  const R = 150, cx = 180, cy = 172;
  const P = (t: number, r: number): [number, number] => [cx - Math.cos((t / 100) * Math.PI) * r, cy - Math.sin((t / 100) * Math.PI) * r];
  const arc = (a: number, b: number) => { const [x1, y1] = P(a, R), [x2, y2] = P(b, R); return `M${x1} ${y1}A${R} ${R} 0 0 1 ${x2} ${y2}`; };
  return (
    <div className="dial">
      <svg viewBox="0 0 360 196" role="img" aria-label={`공포 탐욕 지수 100점 만점에 ${v}점`}>
        {[0, 20, 40, 60, 80].map((a) => <path key={a} d={arc(a + 0.7, a + 19.3)} className={v >= a && (v < a + 20 || a === 80) ? 'seg on' : 'seg'} />)}
        {([[10, '극단적 공포'], [30, '공포'], [50, '중립'], [70, '탐욕'], [90, '극단적 탐욕']] as const).map(([t, n]) => { const [x, y] = P(t, R); return <text key={n} x={x} y={y} transform={`rotate(${(t - 50) * 1.8} ${x} ${y})`} dy="5" textAnchor="middle" className={v >= t - 10 && v < t + 10 ? 'on' : ''}>{n}</text>; })}
        <motion.g style={{ originX: `${cx}px`, originY: `${cy}px`, transformBox: 'view-box' }} initial={false} animate={{ rotate: (v - 50) * 1.8 }} transition={{ type: 'spring', stiffness: 60, damping: 12 }}>
          <path d={`M${cx - 6} ${cy - 84}L${cx} ${cy - 126}L${cx + 6} ${cy - 84}Z`} className="needle" />
        </motion.g>
      </svg>
      <div className="read">{children}</div>
    </div>
  );
}

/** 닮은꼴: 지난 60일 모양과 그 뒤 60일 */
export function TwinChart({ v, now }: { v: number[]; now: number[] }) {
  const W = 260, H = 120, cut = 20, all = [...v, ...now];
  const lo = Math.min(...all), hi = Math.max(...all);
  const X = (i: number) => 4 + (i / (v.length - 1)) * (W - 8), Y = (x: number) => 6 + (1 - (x - lo) / (hi - lo || 1)) * (H - 12);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="twin" aria-hidden="true">
      <rect x={X(cut - 0.35)} width={W - X(cut - 0.35)} height={H} className="cone80" />
      <path d={path(now.map((x, i) => [X((i / (now.length - 1)) * (cut - 0.35)), Y(x)]))} className="ln" style={{ stroke: 'var(--s-gray)' }} />
      <path d={path(v.map((x, i) => [X(i), Y(x)]))} className="ln" style={{ stroke: 'var(--s-violet)' }} />
    </svg>
  );
}
