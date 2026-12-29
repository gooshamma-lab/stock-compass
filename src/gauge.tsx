import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useState, type ReactNode } from 'react';
import { gap, josa, pct, won } from './lib';
import type { Bar, Group, Guide, Level, N, Pack } from './types';
import { Btn, Icon, Roll } from './ui';

export const LEVELS: { s: Level; name: string }[] = [{ s: -2, name: '적극 매도' }, { s: -1, name: '매도' }, { s: 0, name: '중립' }, { s: 1, name: '매수' }, { s: 2, name: '적극 매수' }];
export const nameOf = (s: number) => (s === 3 ? '과매수' : s === -3 ? '과매도' : LEVELS[s + 2].name);
/** 묶음 점수(-100~100)를 다섯 단계로. 경계는 pipeline/gauge.py의 rate()와 같다. */
export const levelOf = (v: number): Level => (v >= 50 ? 2 : v >= 10 ? 1 : v >= -10 ? 0 : v >= -50 ? -1 : -2);
/** 묶음 점수를 바늘 자리(0~5칸)로 */
const place = (v: number) => {
  const e = [-100, -50, -10, 10, 50, 100], i = Math.min(4, Math.max(0, e.findIndex((x) => v < x) - 1));
  return v >= 100 ? 5 : i + (v - e[i]) / (e[i + 1] - e[i]);
};
const tone = (s: number) => `l${Math.max(-2, Math.min(2, s)) + 2}`;

export const Badge = ({ s, big }: { s: number; big?: boolean }) => <span className={`lv ${Math.abs(s) === 3 ? 'over' : tone(s)}${big ? ' big' : ''}`}>{nameOf(s)}</span>;

/** 반원 계기판. at은 바늘 자리(0~5), lv는 켜질 칸 */
function Arc({ at, lv, r, w, labels }: { at: number; lv: Level | null; r: number; w: number; labels?: boolean }) {
  const mx = labels ? 58 : 3, top = labels ? 26 : 3, cx = r + w / 2 + mx, cy = r + w / 2 + top;
  const P = (t: number, q: number) => { const a = Math.PI * (1 - t / 5); return [cx + Math.cos(a) * q, cy - Math.sin(a) * q]; };
  const slit = 2.56 / r;
  return (
    <svg viewBox={`0 0 ${cx * 2} ${cy + (labels ? 12 : 7)}`} aria-hidden="true">
      {LEVELS.map((l, i) => { const [x1, y1] = P(i + slit, r), [x2, y2] = P(i + 1 - slit, r); return <path key={l.s} d={`M${x1} ${y1}A${r} ${r} 0 0 1 ${x2} ${y2}`} strokeWidth={w} className={`arc ${tone(l.s)}${lv === l.s ? ' on' : ''}`} />; })}
      {labels && LEVELS.map((l, i) => { const [x, y] = P(i + .5, r + w / 2 + 14); return <text key={l.s} x={x} y={y + 4} textAnchor={i < 2 ? 'end' : i > 2 ? 'start' : 'middle'} dx={i < 2 ? 5 : i > 2 ? -5 : 0} className={lv === l.s ? 'on' : ''}>{l.name}</text>; })}
      {lv !== null && <motion.g style={{ originX: `${cx}px`, originY: `${cy}px`, transformBox: 'view-box' }} initial={{ rotate: -90 }} animate={{ rotate: at * 36 - 90 }} transition={{ type: 'spring', stiffness: 70, damping: 13 }}>
        <path d={`M${cx - w * .16} ${cy}L${cx} ${cy - r + w * .1}L${cx + w * .16} ${cy}Z`} className="hand" />
      </motion.g>}
      <circle cx={cx} cy={cy} r={w * .3} className="hub" />
    </svg>
  );
}

/** 종합 판정. 바늘은 판정된 칸 안에서 점수에 가까운 쪽을 가리킨다. */
export function Verdict({ score, lv, title, children }: { score: number; lv: Level; title: string; children?: ReactNode }) {
  const at = Math.max(lv + 2.12, Math.min(lv + 2.88, score / 20));
  return (
    <div className="verdict" role="img" aria-label={`${title} 종합 판정 ${nameOf(lv)}, ${score}점`}>
      <Arc at={at} lv={lv} r={104} w={24} labels />
      <p className={`word ${tone(lv)}`}>{nameOf(lv)}</p>
      <p className="mute">{title} <b><Roll value={score} format={(n) => `${n}`} />점</b></p>
      {children}
    </div>
  );
}

const counts = (p: Pack, keys: string[]) => {
  const v = keys.flatMap((k) => { const x = p[k]; return Array.isArray(x) ? [x[1]] : []; });
  return [v.filter((s) => s === -1 || s === -2).length, v.filter((s) => s === 0 || Math.abs(s) === 3).length, v.filter((s) => s === 1 || s === 2).length];
};
/** 묶음 하나의 작은 계기판. 누르면 조건 목록이 열린다. */
export function Dial5({ name, v, p, keys, on, onClick, main }: { name: string; v: N; p: Pack; keys: string[]; on?: boolean; onClick?: () => void; main?: boolean }) {
  const lv = v === null ? null : levelOf(v), n = counts(p, keys);
  const inner = <>
    <Arc at={v === null ? 2.5 : place(v)} lv={lv} r={46} w={12} />
    <b className="nm">{name}</b>
    <span className={lv === null ? 'mute' : `word ${tone(lv)}`}>{lv === null ? '자료 부족' : nameOf(lv)}</span>
    {lv !== null && <small className="cnt"><i className="l0">매도 {n[0]}</i><i>중립 {n[1]}</i><i className="l4">매수 {n[2]}</i></small>}
  </>;
  return onClick ? <Btn className={`dial5 glow${main ? ' main' : ''}`} aria-pressed={on} onClick={onClick}>{inner}</Btn> : <div className="dial5">{inner}</div>;
}

/** 일곱 묶음을 한 줄로 줄인 칸 */
const SHORT = ['이동평균', '기술 지표', '추세', '수급', '실적', '증권사', '모델'];
export const Strip = ({ g }: { g: N[] }) => (
  <span className="strip" role="img" aria-label={g.map((v, i) => `${SHORT[i]} ${v === null ? '자료 없음' : nameOf(levelOf(v))}`).join(', ')}>
    {g.map((v, i) => <i key={i} className={v === null ? 'no' : tone(levelOf(v))} title={`${SHORT[i]}: ${v === null ? '자료 없음' : nameOf(levelOf(v))}`} />)}
  </span>
);

const minus = (x: string) => (/^-0(\.0+)?$/.test(x) ? x.slice(1) : x.replace('-', '−'));
const plus = (v: number, unit: string) => `${v > 0 ? '+' : ''}${minus(`${v}`)}${unit}`;
/** 세는 값은 무엇을 세었는지 함께 적는다. */
const COUNT: Record<string, (v: number) => string> = {
  order: (v) => `3쌍 중 ${v}쌍`, three: (v) => `3개 중 ${v}개 상승`, both: (v) => plus(v, '일'), moves: (v) => plus(v, '건'), disc: (v) => plus(v, '건'),
  swing: (v) => ({ 2: '둘 다 높음', 1: '하나 높음', 0: '엇갈림', [-1]: '하나 낮음', [-2]: '둘 다 낮음' })[v] ?? `${v}`,
};
const show = (k: string, v: N, u: string) => {
  if (v === null) return '적자';
  if (COUNT[k]) return COUNT[k](v);
  switch (u) {
    case 'pct': return pct(v);
    case 'rate': return `${(v * 100).toFixed(0)}%`;
    case 'x': return `${v.toFixed(k === 'pbr' ? 2 : 1)}배`;
    case 'atr': return minus(v.toFixed(2));
    case 'pt': return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%p`;
    case 'rank': return `상위 ${Math.max(1, Math.round(100 - v))}%`;
    case 'won': return `${won(v)}원`;
    default: return k === 'rec' ? v.toFixed(1) : ['roe', 'opm', 'debt', 'dy'].includes(k) ? `${minus(v.toFixed(1))}%` : minus(v.toFixed(0));
  }
};

/** 조건 목록: 값, 판정, 그 판정 뒤 60거래일. 누르면 기준과 자세한 성적이 펼쳐진다. */
export function Conditions({ g, span, p, keys, guide, all }: { g: Group; span: Bar; p: Pack; keys: string[]; guide: Guide; all?: Record<Bar, Pack> }) {
  const [open, setOpen] = useState('');
  const rec = CHARTS.includes(g) ? guide.record[span] : g === 'flow' ? guide.record.flow : null;
  const rows = keys.filter((k) => Array.isArray(p[k]));
  const ma = g === 'ma';
  return (
    <div className="conds">
      {ma && <p className="mute">{guide.info[keys[0]].s}</p>}
      <ul>{rows.map((k) => {
        const [v, s] = p[k] as [N, number], x = rec?.[k]?.[s + 3], on = open === k, i = guide.info[k];
        return (
          <Fragment key={k}><li className={on ? 'on' : ''}>
            <Btn aria-expanded={on} onClick={() => setOpen(on ? '' : k)}>
              <span className="nm">{ma ? i.t.replace(/^(\d+) (.+)$/, `$1${span === 'd' ? '일' : span === 'w' ? '주' : '개월'} $2`) : i.t}</span>
              <span className="val">{show(k, v, i.u)}</span>
              <Badge s={s} />
              <span className={`aft${x && Math.abs(x[2]) >= 2 ? '' : ' weak'}`}>{x ? gap(x[1]) : rec ? '–' : ''}</span>
              <motion.span className="chev" animate={{ rotate: on ? 180 : 0 }}><Icon d="M6 9.5l6 6 6-6" /></motion.span>
            </Btn></li>
            <AnimatePresence initial={false}>{on && <motion.li key="x" className="more" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}><div>
              {!ma && <p>{i.s}.</p>}
              {all && <p className="spans">{(['d', 'w', 'm'] as const).map((q) => { const y = all[q][k]; return <span key={q}>{guide.spans[q]} {Array.isArray(y) ? <Badge s={y[1]} /> : '–'}</span>; })}</p>}
              {x ? <p>과거에 '{nameOf(s)}'였던 {won(x[3])}건은 그날 분석한 종목의 평균보다 10거래일 뒤 {gap(x[0])}, 60거래일 뒤 {gap(x[1])} 차이가 났습니다. {Math.abs(x[2]) >= 2 ? '우연으로 보기 어려운 차이입니다.' : '우연과 구별되지 않는 차이입니다.'}</p>
                : <p>{rec ? '이 판정은 사례가 적어 과거 성적을 재지 않았습니다.' : g === 'ai' ? '모델과 비슷한 사례의 과거 성적은 성적표에 따로 있습니다.' : '과거 시점의 자료가 없어 이 조건의 성적은 재지 못했습니다.'}</p>}
            </div></motion.li>}</AnimatePresence></Fragment>
        );
      })}</ul>
      {!rows.length && <p className="mute">{josa(guide.groups[g], '을', '를')} 판정할 자료가 없습니다.</p>}
      {rec && rows.length > 0 && <p className="mute">오른쪽 숫자는 과거에 같은 판정이 나온 종목이 60거래일 뒤 시장 평균보다 더 오르거나 덜 오른 정도입니다. 흐린 숫자는 우연과 구별되지 않습니다.</p>}
    </div>
  );
}
export const CHARTS: Group[] = ['ma', 'osc', 'trend'];
