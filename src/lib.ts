import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Detail, Profile, Quotes, Summary, Vol } from './types';

export const won = (n: number) => Math.round(n).toLocaleString('ko-KR');
export const pct = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(d)}%`;
export const share = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
export const dir = (x: number) => (x > 0 ? 'up' : x < 0 ? 'down' : 'flat');
export const day = (iso: string) => { const [y, m, d] = iso.split('-'); return `${y}. ${+m}. ${+d}.`; };
export const shortDay = (iso: string) => { const [, m, d] = iso.split('-'); return `${+m}월 ${+d}일`; };
/** 원 단위 금액을 조, 억으로 */
export const big = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e12) return `${(n / 1e12).toLocaleString('ko-KR', { maximumFractionDigits: a >= 1e13 ? 0 : 1 })}조`;
  if (a >= 1e8) return `${Math.round(n / 1e8).toLocaleString('ko-KR')}억`;
  return `${Math.round(n / 1e4).toLocaleString('ko-KR')}만`;
};
export const VOL: Record<Vol, string> = { low: '변동 작음', mid: '변동 보통', high: '변동 큼' };
export const HORIZON = { swing: { name: '단기', span: '1~2주' }, mid: { name: '중기', span: '1~3개월' } } as const;
export const verdict = (score: number) => (score >= 75 ? '강한 관심' : score >= 60 ? '관심' : score >= 40 ? '관망' : '피하기');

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
const SHARD = 20; // pipeline/run.py의 SHARD와 같아야 한다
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

/** 거래 시간에는 1분마다, 그 밖에는 처음 한 번만 받는다. 실패하면 마감 시세를 그대로 보여 준다.
 *  시가총액 목록에 없는 작은 종목은 코드로 한 번 더 묻는다. */
export function useLive(codes: string[] | undefined): Live {
  const [live, set] = useState(NO_LIVE);
  useEffect(() => {
    if (!codes) return;
    let on = true;
    const ask = async (q = '') => {
      const r = await fetch(`${import.meta.env.BASE_URL}api/quotes${q}`);
      return r.ok && (r.headers.get('content-type') ?? '').includes('json') ? ((await r.json()) as Live) : null;
    };
    const pull = async () => {
      try {
        const j = await ask();
        if (!j?.quotes) return;
        const left = codes.filter((c) => !j.quotes[c]).sort().slice(0, 40);
        const more = left.length ? await ask(`?codes=${left.join()}`).catch(() => null) : null;
        if (on) set({ ...j, quotes: { ...j.quotes, ...more?.quotes } });
      } catch { /* 마감 데이터 유지 */ }
    };
    pull();
    const id = setInterval(() => { if (marketOpen() && document.visibilityState === 'visible') pull(); }, 60_000);
    return () => { on = false; clearInterval(id); };
  }, [codes]);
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

export const go = (r: string) => { location.hash = r; };
