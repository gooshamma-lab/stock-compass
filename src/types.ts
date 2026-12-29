export type Horizon = 'swing' | 'mid';
export type Part = 'model' | 'fund' | 'news';
export type Vol = 'low' | 'mid' | 'high';
export type N = number | null;
/** 적극 매도, 매도, 중립, 매수, 적극 매수 */
export type Level = -2 | -1 | 0 | 1 | 2;
export type Bar = 'd' | 'w' | 'm';
export type Group = 'ma' | 'osc' | 'trend' | 'flow' | 'fund' | 'street' | 'ai';
/** 조건은 [값, 판정], 묶음은 -100~100점. 판정에는 과매도(-3)와 과매수(3)도 있다. */
export type Pack = Record<string, [N, number] | N>;
/** 하루, 1주, 1개월 등락률 */
export type Spans = [number, number, number];

export interface Plan { vol: Vol; buy: number; buyMax: number; sell: number; stop: number; hold: number; rr: number }
/** up: 기간 끝에 오늘보다 높을 확률. lo, hi: 기간 끝의 80% 범위(천분율). win, lose: 목표가와 손절가에 먼저 닿을 확률. ev: 비용을 뺀 평균 결과 */
export interface View { score: number; parts: Partial<Record<Part, N>>; up: number; lo: number; hi: number; win: number; lose: number; ev: number; lv: Level; plan: Plan }
export interface Stock {
  code: string; name: string; market: 'KOSPI' | 'KOSDAQ'; sector: number | null; price: number; chg: number; cap: N; liq: number; atrp: number;
  spark: number[]; fund: N; swing: View; mid: View; fair: N; target: N; rec: N; per: N; pbr: N; roe: N; dy: N; own: N;
  news: { s: number; r: string } | null;
  /** 일봉 이동평균, 기술 지표, 추세, 수급, 실적, 증권사, 모델 묶음의 점수 */
  g: N[]; about: string | null;
}

export interface TradeStats { n: number; win?: number; avg?: number; gain?: number; loss?: number; pf?: N; days?: number; stopRate?: N; targetRate?: N; fill?: N }
export interface Curve { cagr: number; mdd: number }
export interface Eval {
  h: number; from: string; to: string; n: number; ic: number; icT: number; icPos: number; decile: number[];
  calm: { ic: number; avg: number }; hit: number; win: number; avg: number; avgUni: number; port: Curve; uni: Curve; kospi: Curve;
  byYear: { y: number; port: number; uni: number }[];
  curve: { d: string[]; port: number[]; uni: number[]; kospi: number[] };
  plan: { split: string; maxLoss: number; buckets: Record<Vol, { stop: number; target: number; hold: number; dip: number; test: TradeStats; train: TradeStats }> };
  picks: TradeStats & { from: string; years: { y: number; avg: number; n: number }[] };
}
export interface Index { name: string; close: number; chg: number; v: number[] }
export interface FearGreed {
  value: number; label: string; prev: N; week: N; month: N; year: N;
  parts: { name: string; v: N; desc: string }[];
  after: { level: string; avg: number; up: number; n: number }[];
  series: { d: string[]; v: number[] };
}
export interface Regime {
  label: string; points: number; checks: { t: string; ok: boolean; now: number; line: number }[]; breadth: number;
  past20: number; pastUp: number; pastN: number; up: number; down: number; flat: number;
}
export interface Mover { code: string; name: string; cap: number; chg: Spans; value?: number }
export interface Sector { id: number; name: string; cap: number; n: number; up: number; chg: Spans; top: Mover[] }
export interface Theme { name: string; n: number; chg: Spans; top: Mover[] }
export interface Effect { n: number; ex: number; win: number; base: number; t: number; recent: N }
export interface Signal { t: string; side: 1 | -1; say: string; 10: Effect | null; 60: Effect | null }
export interface TrackSum { done: number; open: number; win: N; avg: N }
export interface Valid {
  from: number; to: number; n: number; days: number[]; in80: number[]; in50: number[];
  folds: { from: number; to: number; in80: number }[]; bins: { p: number; y: number; n: number }[]; ev: Record<Horizon, { p: number; y: number }[]>;
  levels: Record<Horizon, LevelRecord[]>;
}
/** 종합 판정별 과거 성적. ex: 같은 날 다른 종목과의 차이, rule: 매매 규칙대로 했을 때의 평균 */
export interface LevelRecord { s: Level; n: number; avg?: number; up?: number; ex?: number; t?: number; rule?: number; win?: number }
/** 지수의 차트 계기판. after: 종합 판정이 같았던 날들의 20거래일 뒤 지수 등락 (적극 매도부터 차례로) */
export type IndexDial = Pack & { after: ({ avg: number; up: number; n: number } | null)[] };
/** gauge.json: 조건 설명과, 판정마다 그 뒤에 어땠는지 [10일 초과수익, 60일 초과수익, 60일의 t값, 사례 수] (과매도부터 과매수까지) */
export interface Guide {
  groups: Record<Group, string>; spans: Record<Bar, string>; info: Record<string, { g: Group; t: string; u: string; s: string }>;
  record: Record<Bar | 'flow', Record<string, ([number, number, number, number] | null)[]>>;
}
export interface Summary {
  asOf: string; generatedAt: string; dates: string[]; ai: boolean; weights: Record<Horizon, Partial<Record<Part, number>>>;
  story: { head: string; parts: { t: string; x: string }[] }; index: Index[]; dials: Record<'KOSPI' | 'KOSDAQ', Record<Bar, IndexDial>>; fg: FearGreed; regime: Regime;
  investors: Record<'KOSPI' | 'KOSDAQ', { d: string; p: number; f: number; i: number }[]>;
  macro: { name: string; close: number; chg: number; series: number[] }[];
  sectors: Sector[]; themes: Theme[]; movers: Record<'up' | 'down' | 'value' | 'high', Mover[]>;
  evals: Record<Horizon, Eval>; importance: Record<Horizon, { t: string; v: number }[]>; signals: Record<string, Signal>;
  valid: Partial<Valid>; rewind: { at?: string; n?: number; in80?: number; in50?: number; above?: number };
  samples: number; since: string; allCodes: number; picks: Record<Horizon, string[]>; stocks: Stock[]; track: Record<Horizon, TrackSum>;
}

export interface Fin {
  years: string[]; est: boolean[]; revenue?: N[]; op?: N[]; net?: N[]; opm?: N[]; roe?: N[]; debt?: N[]; eps?: N[]; bps?: N[]; dps?: N[];
  ttm?: ({ at: string } & Record<'revenue' | 'op' | 'net' | 'opm' | 'roe' | 'debt' | 'eps' | 'bps', N>) | null;
}
/** 앞으로 60거래일. 가격은 모두 마지막 종가 대비 천분율이다. */
export interface Scene { k: 'up' | 'dipup' | 'flat' | 'updown' | 'down'; p: number; end: number; top: number; low: number; code: string; name: string; date: string; o: number[]; h: number[]; l: number[]; c: number[] }
export interface Reach { up: number[]; down: number[] }
export interface Forecast {
  n: number; stocks: number; fan: number[][]; reach: Record<string, Reach>; up: Record<string, number>;
  plan: Record<Horizon, { win: number[]; lose: number[]; fill: number; ev: number; good: number; rest: N }>; scenes: Scene[];
}
export interface Why { sum: Record<string, number>; top: { k: string; t: string; w: number; v: N; r: number }[] }
export interface Point { k: 'why' | 'plan' | 'fin' | 'worth' | 'news' | 'chart' | 'sig'; t: string }
export interface Detail {
  o: N[]; h: N[]; l: N[]; c: number[]; v: N[]; fc: Forecast; past: number[][] | null; sig: { k: string; d: string }[]; sigFrom: string;
  tech: Record<string, N>; why: Record<Horizon, Why>; points: { good: Point[]; bad: Point[] };
  twins: { n: number; up20: number; up60: number; med20: number; med60: number;
    cases: { code: string; name: string; date: string; sim: number; r20: number; r60: number; path: number[] }[] } | null;
  fin: Fin | null; fund: { score: number; profit?: number; growth?: number; value?: number; safety?: number } | null; cper: N;
  flows: { f: N[]; i: N[]; p: N[] };
  news: { t: string; s: string; d: string; u: string | null }[] | null;
  reports: { t: string; s: string; d: string; id: number | null; move: -1 | 0 | 1 }[] | null;
  disc: { t: string; d: string; k: number; id: number | null }[] | null;
  /** 점수, 매매 가격, 예상 범위, 적정가가 나온 까닭 */
  say: Record<Horizon, { score: string[]; price: string[] }> & { range: string[]; fair: string | null };
  g: Record<Bar | 'flow' | 'co', Pack>;
}
export interface Rec {
  date: string; h: Horizon; code: string; name: string; close: number; score: number; buy: number; stop: number; sell: number; hold: number;
  status: 'wait' | 'open' | 'stop' | 'target' | 'time' | 'missed'; ret?: N; held?: number;
}
export type Quotes = Record<string, [price: number, change: number]>;
export interface Profile { horizon: Horizon; risk: 'safe' | 'normal' | 'bold'; capital: number }
