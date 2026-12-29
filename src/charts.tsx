import { motion } from 'motion/react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { big, day, pct, share, shortDay } from './lib';
import type { N, Sector, View } from './types';

export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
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
export const path = (p: [number, number][]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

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
export const sma = (c: number[], n: number) => {
  let s = 0;
  return c.map((v, i) => { s += v - (i >= n ? c[i - n] : 0); return i >= n - 1 ? s / n : null; });
};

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

/** 사각형 지도. 값이 큰 순서로 넣으면 정사각형에 가깝게 나눈다. */
function squarify(v: number[], W: number, H: number) {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  let [x, y, w, h, left, i] = [0, 0, W, H, v.reduce((a, b) => a + b, 0), 0];
  while (i < v.length) {
    const side = Math.min(w, h), k = (w * h) / left;
    const worst = (n: number, sum: number) => { const t = (sum * k) / side; return Math.max(...v.slice(i, i + n).map((a) => { const len = (a * k) / t; return Math.max(t / len, len / t); })); };
    let n = 1, sum = v[i], best = worst(1, sum);
    while (i + n < v.length) { const q = worst(n + 1, sum + v[i + n]); if (q > best) break; best = q; sum += v[i + n]; n++; }
    const thick = (sum * k) / side;
    let at = 0;
    for (const a of v.slice(i, i + n)) { const len = (a * k) / thick; out.push(w >= h ? { x, y: y + at, w: thick, h: len } : { x: x + at, y, w: len, h: thick }); at += len; }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    left -= sum; i += n;
  }
  return out;
}
/** 업종 지도. 넓이는 시가총액의 제곱근, 색은 등락률. */
export function Treemap({ rows, k, on, pick }: { rows: Sector[]; k: 0 | 1 | 2; on: number; pick: (id: number) => void }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const h = w < 620 ? 560 : 400, top = [.03, .08, .16][k];
  /** 칸에 맞춰 이름을 한 줄에서 세 줄로 나눈다. 가운뎃점이나 띄어쓰기가 있으면 거기서 끊는다. */
  const label = (name: string, w: number, h: number) => {
    for (const n of name.length < 4 ? [1] : [1, 2, 3]) {
      const gap = name.search(/[· ]/) + 1, cut = Math.ceil(name.length / n);
      const lines = n === 2 && gap ? [name.slice(0, gap), name.slice(gap)] : Array.from({ length: n }, (_, i) => name.slice(i * cut, (i + 1) * cut)).filter(Boolean);
      const size = Math.min(n > 1 ? 12 : Math.min(19, Math.max(11, Math.sqrt(w * h) / 6.5)), (w - 8) / (Math.max(...lines.map((t) => t.length)) * .94));
      if (size >= 10 && h > size * n * 1.3 + 4) return { size, lines };
    }
    return { size: 10, lines: [] as string[] };
  };
  const cells = w ? squarify(rows.map((r) => Math.sqrt(r.cap)), w, h) : [];
  return (
    <div className="map" ref={box} style={{ height: h }}>
      {cells.map((c, i) => {
        const r = rows[i], x = r.chg[k], a = Math.min(1, Math.abs(x) / top), { size, lines } = label(r.name, c.w, c.h);
        return <button type="button" key={r.id} className={`cell${on === r.id ? ' on' : ''}`} aria-pressed={on === r.id} aria-label={`${r.name} ${pct(x)}`} title={`${r.name} ${pct(x)}`} onClick={() => pick(r.id)}
          style={{ left: c.x, top: c.y, width: c.w - 2, height: c.h - 2, fontSize: size, background: `color-mix(in oklab,var(--t-0),var(--t-${x < 0 ? 'down' : 'up'}) ${Math.round(a * 100)}%)` }}>
          {lines.map((t) => <b key={t}>{t}</b>)}{c.h > size * (lines.length * 1.3 + 1.5) && c.w > size * 3.2 && lines.length > 0 && <span>{pct(x)}</span>}</button>;
      })}
    </div>
  );
}

/** 목표가와 손절가 가운데 어느 쪽에 먼저 닿는지, 날이 지날수록 */
export function Race({ win, lose, h = 240 }: { win: number[]; lose: number[]; h?: number }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const n = win.length, top = 8, axis = 24, right = 104, pw = Math.max(40, w - right);
  const X = (i: number) => (i / n) * pw, Y = (v: number) => top + (1 - v / 1000) * (h - top - axis);
  const cur = useCursor(n + 1, (x) => Math.round((x / pw) * n));
  const at = (v: number[], i: number) => (i ? v[i - 1] : 0);
  const up = path([0, ...win].map((v, i) => [X(i), Y(1000 - v)])), dn = path([0, ...lose].map((v, i) => [X(i), Y(v)]));
  const a = win[n - 1], b = lose[n - 1], i = cur.i ?? n;
  const mids = [Y(1000 - a / 2), Y((1000 - a + b) / 2), Y(b / 2)];
  mids[0] = Math.max(mids[0], 22); mids[2] = Math.min(mids[2], h - axis - 12);
  return (
    <div className="chart" ref={box}>
      {w > 0 && <svg width={w} height={h} role="img" aria-label={`${n}거래일 안에 목표가에 먼저 닿을 확률 ${(a / 10).toFixed(0)}%, 손절가에 먼저 닿을 확률 ${(b / 10).toFixed(0)}%`} {...cur.bind}>
        <rect x="0" y={top} width={pw} height={h - top - axis} className="wait" />
        <path d={`${up}L${pw} ${top}L0 ${top}Z`} className="won" /><path d={`${dn}L${pw} ${h - axis}L0 ${h - axis}Z`} className="lost" />
        {([['목표 먼저', at(win, i), 'up'], ['둘 다 아님', 1000 - at(win, i) - at(lose, i), ''], ['손절 먼저', at(lose, i), 'down']] as const).map(([t, v, c], j) => <g key={t} transform={`translate(${pw + 12} ${mids[j]})`}><text dy="-3">{t}</text><text dy="16" className={`fat ${c}`}>{(v / 10).toFixed(0)}%</text></g>)}
        <line x1="0" x2={pw} y1={h - axis} y2={h - axis} className="base" />
        {[0, .5, 1].map((t) => <text key={t} x={pw * t} y={h - 6} textAnchor={t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}>{t ? `${Math.round(n * t)}일` : '오늘'}</text>)}
        {cur.i !== null && <><line x1={X(i)} x2={X(i)} y1={top} y2={h - axis} className="cross" /><text x={X(i)} y={top + 14} dx={i > n / 2 ? -6 : 6} textAnchor={i > n / 2 ? 'end' : 'start'} className="strong">{i ? `${i}거래일 안에` : '오늘'}</text></>}
        <rect width={pw} height={h} fill="transparent" />
      </svg>}
    </div>
  );
}

/** 기간 끝의 80% 범위와 목표, 손절. 목록의 모든 행이 같은 눈금을 쓴다. */
export function RangeBar({ v, price, wide }: { v: View; price: number; wide: number }) {
  const X = (r: number) => 50 + Math.max(-49, Math.min(49, (r / wide) * 50)), p = v.plan;
  const lo = X(v.lo / 1000), hi = X(v.hi / 1000), sell = X(p.sell / price - 1), stop = X(p.stop / price - 1);
  return (
    <span className="rb" role="img" aria-label={`80% 범위 ${pct(v.lo / 1000, 0)}에서 ${pct(v.hi / 1000, 0)}, 목표 ${pct(p.sell / price - 1, 0)}, 손절 ${pct(p.stop / price - 1, 0)}`}>
      <motion.i className="rng" initial={false} animate={{ left: `${lo}%`, width: `${hi - lo}%` }} transition={{ type: 'spring', stiffness: 260, damping: 32 }} />
      <i className="mid" /><motion.i className="tk stop" initial={false} animate={{ left: `${stop}%` }} /><motion.i className="tk sell" initial={false} animate={{ left: `${sell}%` }} />
      <small style={{ left: `${lo}%` }}>{pct(v.lo / 1000, 0)}</small><small style={{ left: `${hi}%` }}>{pct(v.hi / 1000, 0)}</small>
    </span>
  );
}

/** 예상한 확률과 실제로 닿은 비율. 점이 대각선에 가까울수록 정확하다. */
export function Calib({ bins }: { bins: { p: number; y: number; n: number }[] }) {
  const S = 300, a = 42, b = 34, m = Math.min(1, Math.ceil(Math.max(...bins.flatMap((x) => [x.p, x.y])) * 10 + .5) / 10);
  const X = (v: number) => a + (v / m) * (S - a - 12), Y = (v: number) => S - b - (v / m) * (S - b - 12);
  const t = ticks(0, m, 5);
  return (
    <svg viewBox={`0 0 ${S} ${S}`} className="calib" role="img" aria-label={`예상한 확률과 실제 비율: ${bins.map((x) => `${share(x.p)} 예상에 ${share(x.y)}`).join(', ')}`}>
      {t.map((v) => <g key={v}><line x1={a} x2={S - 12} y1={Y(v)} y2={Y(v)} className="grid" /><text x={a - 6} y={Y(v) + 4} textAnchor="end">{share(v)}</text><text x={X(v)} y={S - b + 16} textAnchor="middle">{share(v)}</text></g>)}
      <line x1={X(0)} y1={Y(0)} x2={X(m)} y2={Y(m)} className="ref" />
      <path d={path(bins.map((x) => [X(x.p), Y(x.y)]))} className="ln" style={{ stroke: 'var(--ink)' }} />
      {bins.map((x) => <circle key={x.p} cx={X(x.p)} cy={Y(x.y)} r="5" className="dot"><title>{`${share(x.p)}로 예상한 ${x.n.toLocaleString('ko-KR')}건 가운데 실제 ${share(x.y)}`}</title></circle>)}
      <text x={(S + a) / 2} y={S - 3} textAnchor="middle">예상한 확률</text><text transform={`translate(11 ${(S - b) / 2}) rotate(-90)`} textAnchor="middle">실제로 닿은 비율</text>
    </svg>
  );
}

/** 해마다의 실적 막대. 추정치는 옅게. */
export function Years({ name, years, est, v }: { name: string; years: string[]; est: boolean[]; v: N[] }) {
  const ok = v.filter((x): x is number => x !== null), W = 300, H = 170, top = 26, axis = 24;
  if (!ok.length) return null;
  const hi = Math.max(0, ...ok), lo = Math.min(0, ...ok), Y = (x: number) => top + (1 - (x - lo) / (hi - lo || 1)) * (H - top - axis - (lo < 0 ? 14 : 0));
  const slot = W / v.length, bw = Math.min(46, slot * .62);
  return (
    <figure className="years"><figcaption>{name}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name} ${years.map((y, i) => `${y.slice(0, 4)}년 ${v[i] === null ? '자료 없음' : big(v[i]! * 1e8)}${est[i] ? ' 추정' : ''}`).join(', ')}`}>
        <line x1="0" x2={W} y1={Y(0)} y2={Y(0)} className="base" />
        {v.map((x, i) => { const c = (i + .5) * slot, y = x === null ? 0 : Y(x); return <g key={years[i]}>
          {x !== null && <><rect x={c - bw / 2} y={Math.min(y, Y(0))} width={bw} height={Math.max(1.5, Math.abs(y - Y(0)))} rx="3" className={`${x < 0 ? 'neg' : 'pos'}${est[i] ? ' est' : ''}`} />
            <text x={c} y={x < 0 ? y + 14 : y - 7} textAnchor="middle" className="strong">{big(x * 1e8)}</text></>}
          <text x={c} y={H - 5} textAnchor="middle">{years[i].slice(0, 4)}{est[i] ? ' 추정' : ''}</text></g>; })}
      </svg></figure>
  );
}
