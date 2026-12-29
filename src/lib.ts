import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Detail, Horizon, Profile, Quotes, Reach, Stock, Summary, Vol } from './types';

export const won = (n: number) => Math.round(n).toLocaleString('ko-KR').replace('-', '−');
export const pct = (x: number, d = 1) => { const r = +(x * 100).toFixed(d); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(d)}%`; };
/** 두 수익률의 차이 */
export const gap = (x: number, d = 1) => `${pct(x, d)}p`;
export const share = (x: number, d = 0) => `${(x * 100).toFixed(d).replace('-', '−')}%`;
export const dir = (x: number) => (x > 0 ? 'up' : x < 0 ? 'down' : 'flat');
export const day = (iso: string) => { const [y, m, d] = iso.split('-'); return `${y}. ${+m}. ${+d}.`; };
export const shortDay = (iso: string) => { const [, m, d] = iso.split('-'); return `${+m}월 ${+d}일`; };
/** 원 단위 금액을 조, 억으로 */
export const big = (n: number) => {
  const a = Math.abs(n), sign = n < 0 ? '−' : '';
  if (a >= 1e12) return `${sign}${(a / 1e12).toLocaleString('ko-KR', { maximumFractionDigits: a >= 1e13 ? 0 : 1 })}조`;
  if (a >= 1e8) return `${sign}${won(a / 1e8)}억`;
  return `${sign}${won(a / 1e4)}만`;
};
export const VOL: Record<Vol, string> = { low: '변동 작음', mid: '변동 보통', high: '변동 큼' };
export const HORIZON = { swing: { name: '단기', span: '1~2주' }, mid: { name: '중기', span: '1~3개월' } } as const;

/* ---------- 데이터 ---------- */
const cache = new Map<string, Promise<unknown>>();
export function load<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    const p = fetch(`${import.meta.env.BASE_URL}data/${path}`).then((r) => {
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error(`${path} ${r.status}`);
      return r.json();
    });
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return cache.get(path) as Promise<T>;
}
export function useData<T>(path: string): { data?: T; error?: boolean } {
  const [s, set] = useState<{ path: string; data?: T; error?: boolean }>({ path });
  useEffect(() => {
    let on = true;
    load<T>(path).then((data) => on && set({ path, data }), () => on && set({ path, error: true }));
    return () => { on = false; };
  }, [path]);
  return s.path === path ? s : {};
}
const SHARD = 5; // pipeline/run.py의 SHARD와 같아야 한다
/** at: summary.stocks 안에서의 순서 */
export function useDetail(code: string, at: number): { data?: Detail; error?: boolean } {
  const { data, error } = useData<Record<string, Detail>>(`stocks/${Math.floor(at / SHARD)}.json`);
  return { data: data?.[code], error: error || (!!data && !data[code]) };
}

/* ---------- 장중 시세 ---------- */
export function kstNow(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600_000);
  return { dow: k.getUTCDay(), min: k.getUTCHours() * 60 + k.getUTCMinutes(), iso: k.toISOString().slice(0, 10) };
}
export const marketOpen = (now = new Date()) => { const k = kstNow(now); return k.dow > 0 && k.dow < 6 && k.min >= 540 && k.min <= 1202; };
/** 정규장은 15:30까지, 애프터마켓은 저녁 8시까지 */
export const session = (now = new Date()) => (!marketOpen(now) ? null : kstNow(now).min <= 930 ? '장중' : '애프터마켓');
export interface Live { quotes: Quotes; index: Record<string, [number, number]>; at: string | null; traded: string | null }
const NO_LIVE: Live = { quotes: {}, index: {}, at: null, traded: null };

/** 거래 시간에는 1분마다, 그 밖에는 처음 한 번만 받는다. 실패하면 마감 시세를 그대로 보여 준다. */
export function useLive(): Live {
  const [live, set] = useState(NO_LIVE);
  useEffect(() => {
    let on = true;
    const pull = async () => {
      try {
        const r = await fetch(`${import.meta.env.BASE_URL}api/quotes`);
        if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return;
        const j = (await r.json()) as Live;
        if (on && j?.quotes) set(j);
      } catch { /* 마감 데이터 유지 */ }
    };
    pull();
    const id = setInterval(() => { if (marketOpen() && document.visibilityState === 'visible') pull(); }, 60_000);
    return () => { on = false; clearInterval(id); };
  }, []);
  return live;
}

/** 시세가 살아 있으면 그 값으로, 아니면 마감 데이터로 종목 표를 만든다. */
export function applyLive(s: Summary, live: Live): Summary {
  if (!live.traded || live.traded < s.asOf || !Object.keys(live.quotes).length) return s;
  return {
    ...s,
    stocks: s.stocks.map((x) => { const q = live.quotes[x.code]; return q ? { ...x, price: q[0], chg: q[1] } : x; }),
    index: s.index.map((x) => { const q = live.index[x.name]; return q ? { ...x, close: q[0], chg: q[1] } : x; }),
  };
}

/* ---------- 브라우저에만 저장되는 개인 설정 ---------- */
function stored<T>(key: string, init: T) {
  let value = init;
  try { const raw = localStorage.getItem(key); if (raw) value = JSON.parse(raw) as T; } catch { /* 저장소를 못 쓰면 이번 방문에만 유지 */ }
  const subs = new Set<() => void>();
  const set = (v: T | ((old: T) => T)) => {
    value = typeof v === 'function' ? (v as (old: T) => T)(value) : v;
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 위와 같음 */ }
    subs.forEach((f) => f());
  };
  const use = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => value);
  return { use, set, get: () => value };
}
export const profile = stored<Profile>('compass.profile', { horizon: 'swing', risk: 'normal', capital: 10_000_000 });
export const watch = stored<string[]>('compass.watch', []);
/** 실제로 산 가격과 수량. 관심종목에서 적는다. */
export const mine = stored<Record<string, { p: number; q: number }>>('compass.mine', {});
export const RISK = {
  safe: { name: '안정', loss: 0.005, desc: '크게 흔들리는 종목은 빼고, 한 번 틀려도 투자금의 0.5%만 잃도록 삽니다.' },
  normal: { name: '보통', loss: 0.01, desc: '한 번 틀리면 투자금의 1%를 잃는 크기로 삽니다.' },
  bold: { name: '공격', loss: 0.02, desc: '한 번 틀리면 투자금의 2%까지 잃을 수 있습니다.' },
} as const;

/** 손절했을 때 잃는 돈이 한도를 넘지 않는 주식 수. 한 종목에 투자금의 25%를 넘기지 않는다. */
export function sizing(capital: number, lossRate: number, buy: number, stop: number) {
  const byRisk = (capital * lossRate) / Math.max(1, buy - stop);
  const byWeight = (capital * 0.25) / buy;
  const shares = Math.max(0, Math.floor(Math.min(byRisk, byWeight)));
  return { shares, cost: shares * buy, loss: shares * (buy - stop), capped: byWeight < byRisk };
}

/** 한글 이름 뒤 조사 */
export function josa(word: string, a: string, b: string) {
  const c = word.charCodeAt(word.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return word + ((c - 0xac00) % 28 ? a : b);
  return word + (/[013678LMNR]$/i.test(word) ? a : b);
}

/** 종목 찾기. 이름, 코드, 초성(ㅅㅅㅈㅈ)으로 찾는다. */
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const initials = (t: string) => [...t].map((c) => { const k = c.charCodeAt(0) - 0xac00; return k >= 0 && k < 11172 ? CHO[Math.floor(k / 588)] : c; }).join('');
export function find(stocks: Stock[], q: string): Stock[] {
  const k = q.trim().toLowerCase().replace(/\s/g, '');
  if (!k) return [];
  const at = (s: Stock) => { const n = s.name.toLowerCase().replace(/\s/g, ''); return /^[ㄱ-ㅎ]+$/.test(k) ? initials(n).indexOf(k) : s.code.startsWith(k) ? 0 : n.indexOf(k); };
  return stocks.map((s) => ({ s, i: at(s) })).filter((x) => x.i >= 0).sort((a, b) => Math.sign(a.i) - Math.sign(b.i) || (b.s.cap ?? 0) - (a.s.cap ?? 0)).map((x) => x.s);
}

/* ---------- 앞으로의 가격 ---------- */
/** 예상 범위를 이루는 분위수. pipeline/forecast.py의 FAN과 같아야 한다. */
export const FAN = [.025, .05, .1, .15, .2, .25, .3, .35, .4, .45, .5, .55, .6, .65, .7, .75, .8, .85, .9, .95, .975];
/** 오름차순 값 v와 그 분위수 p에서 x 이하일 확률 */
export function below(v: number[], p: (i: number) => number, x: number) {
  const n = v.length;
  if (x < v[0]) return p(0) > 0.001 ? p(0) / 2 : 0;
  if (x >= v[n - 1]) return p(n - 1) < 0.999 ? (1 + p(n - 1)) / 2 : 1;
  let i = 0;
  while (v[i + 1] <= x) i++;
  return p(i) + ((x - v[i]) / (v[i + 1] - v[i] || 1)) * (p(i + 1) - p(i));
}
/** 기한 안에 오늘 종가 대비 m(천분율)인 가격에 한 번이라도 닿을 확률 */
export const touch = (r: Reach, m: number) => (m >= 0 ? 1 - below(r.up, (i) => i / (r.up.length - 1), m) : below(r.down, (i) => i / (r.down.length - 1), m));
/** j거래일 뒤에 오늘보다 높을 확률 */
export const rise = (fan: number[][], j: number) => 1 - below(fan.map((q) => q[j - 1]), (i) => FAN[i], 0);
/** 호가 단위로 맞춘 가격 */
export const tick = (p: number) => (p < 2e3 ? 1 : p < 5e3 ? 5 : p < 2e4 ? 10 : p < 5e4 ? 50 : p < 2e5 ? 100 : p < 5e5 ? 500 : 1e3);
export const snap = (p: number) => Math.round(p / tick(p)) * tick(p);
/** 매매 규칙대로 했을 때 비용을 빼고 남는 비율 */
export const COST = 0.005;
export const names: Record<Horizon, string> = { swing: '단기', mid: '중기' };

export const go = (r: string) => { location.hash = r; };
