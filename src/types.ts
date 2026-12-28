export type Horizon = 'swing' | 'mid';
export type Part = 'chart' | 'flow' | 'news' | 'fund';
export type Vol = 'low' | 'mid' | 'high';

export interface Plan {
  vol: Vol; buy: number; buyMax: number; sell: number; stop: number; hold: number;
  days: number | null; rr: number; win: number | null; avg: number | null; n: number | null;
}
export interface View { score: number; parts: Record<Part, number | null>; up: number; exp: number; med: number; plan: Plan }
export interface Stock {
  code: string; name: string; market: 'KOSPI' | 'KOSDAQ'; price: number; chg: number; cap: number | null; liq: number;
  spark: number[]; swing: View; mid: View; fair: number | null; per: number | null; pbr: number | null; roe: number | null;
  news: { s: number; r: string } | null;
}
export interface TradeStats {
  n: number; win?: number; avg?: number; gain?: number; loss?: number; pf?: number | null; days?: number;
  stopRate?: number | null; targetRate?: number | null; fill?: number | null;
}
export interface Curve { cagr: number; mdd: number }
export interface Eval {
  h: number; from: string; to: string; n: number; ic: number; icT: number; icPos: number; decile: number[];
  calm: { ic: number; avg: number }; hit: number; win: number; avg: number; avgUni: number; port: Curve; uni: Curve; kospi: Curve; cover: number;
  byYear: { y: number; port: number; uni: number }[];
  curve: { d: string[]; port: number[]; uni: number[]; kospi: number[] };
  plan: { split: string; maxLoss: number; buckets: Record<Vol, { stop: number; target: number; hold: number; dip: number; test: TradeStats; train: TradeStats }> };
}
export interface Index { name: string; close: number; chg: number; series: { d: string[]; v: number[] } }
export interface FearGreed {
  value: number; label: string; prev: number | null; week: number | null; month: number | null; year: number | null;
  parts: { name: string; v: number | null; desc: string }[];
  after: { level: string; avg: number; up: number; n: number }[];
  series: { d: string[]; v: number[] };
}
export interface Regime {
  label: string; points: number; checks: { t: string; ok: boolean }[]; breadth: number;
  past20: number; pastUp: number; pastN: number; up: number; down: number; flat: number;
}
export interface TrackSum { done: number; open: number; win: number | null; avg: number | null }
export interface Summary {
  asOf: string; generatedAt: string; ai: boolean; weights: Record<Horizon, Record<Part, number>>; index: Index[]; fg: FearGreed; regime: Regime;
  evals: Record<Horizon, Eval>; importance: Record<Horizon, { t: string; v: number }[]>; samples: number; since: string; allCodes: number;
  picks: Record<Horizon, string[]>; stocks: Stock[]; track: Record<Horizon, TrackSum>;
  macro?: { name: string; close: number; chg: number; series: number[] }[];
}
export interface Fin {
  years: string[]; est: boolean[]; revenue?: (number | null)[]; op?: (number | null)[]; net?: (number | null)[]; opm?: (number | null)[];
  roe?: (number | null)[]; debt?: (number | null)[]; eps?: (number | null)[]; bps?: (number | null)[]; dps?: (number | null)[];
  ttm?: ({ at: string } & Record<'revenue' | 'op' | 'net' | 'opm' | 'roe' | 'debt' | 'eps' | 'bps', number | null>) | null;
}
export interface Detail {
  d: string[]; o: (number | null)[]; h: (number | null)[]; l: (number | null)[]; c: number[]; v: (number | null)[];
  cone: { d: number[]; p10: number[]; p25: number[]; p50: number[]; p75: number[]; p90: number[] };
  tech: Record<string, number | null>;
  why: Record<Horizon, { k: string; t: string; w: number; v: number | null }[]>;
  twins: { n: number; up20: number; up60: number; med20: number; med60: number;
    cases: { code: string; name: string; date: string; sim: number; r20: number; r60: number; path: number[] }[] } | null;
  fin: Fin | null; fund: { score: number; profit?: number; growth?: number; value?: number; safety?: number } | null;
  flows: { d: string; f: number | null; i: number | null; p: number | null }[] | null;
  news: { t: string; s: string; d: string; u: string | null }[] | null;
}
export interface Rec {
  date: string; h: Horizon; code: string; name: string; close: number; score: number; buy: number; stop: number; sell: number; hold: number;
  status: 'wait' | 'open' | 'stop' | 'target' | 'time' | 'missed'; ret?: number | null; held?: number;
}
export type Quotes = Record<string, [price: number, change: number]>;
export interface Profile { horizon: Horizon; risk: 'safe' | 'normal' | 'bold'; capital: number }
