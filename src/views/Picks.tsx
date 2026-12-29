import { AnimatePresence, motion } from 'motion/react';
import { memo, useMemo, useState } from 'react';
import { RangeBar } from '../charts';
import { Badge, LEVELS, Strip } from '../gauge';
import { HORIZON, RISK, find, profile, share, sizing, watch, won } from '../lib';
import type { Horizon, Stock, Summary } from '../types';
import { Btn, Change, Pct, Plus, Roll, Tabs } from '../ui';
import { toggleWatch } from './Watch';

const SORTS = {
  score: { name: '종합점수', f: (s: Stock, h: Horizon) => s[h].score * 1000 + (s[h].parts.model ?? 0) + s[h].lv * 1e6 },
  ev: { name: '기대수익', f: (s: Stock, h: Horizon) => s[h].ev },
  win: { name: '목표 도달', f: (s: Stock, h: Horizon) => s[h].win - s[h].lose },
  up: { name: '오를 확률', f: (s: Stock, h: Horizon) => s[h].up },
  calm: { name: '범위 좁은 순', f: (s: Stock, h: Horizon) => s[h].lo - s[h].hi },
  chg: { name: '오늘 등락률', f: (s: Stock) => s.chg },
  cap: { name: '시가총액', f: (s: Stock) => s.cap ?? 0 },
} as const;
type Sort = keyof typeof SORTS;
const WIDE = { swing: .3, mid: .6 };

const Row = memo(function Row({ s, h, rank, on, shares }: { s: Stock; h: Horizon; rank: number; on: boolean; shares: number }) {
  const v = s[h], p = v.plan;
  return (
    <motion.li layout="position" className="row glow" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ layout: { type: 'spring', stiffness: 260, damping: 32 }, opacity: { duration: 0.2 } }}>
      <span className="rank"><Roll value={rank} format={(n) => `${n}`} /></span>
      <div className="who"><a href={`#s-${s.code}`}>{s.name}</a><small>{s.about}</small></div>
      <div className="px"><b><Roll value={s.price} format={won} /></b><Change v={s.chg} /></div>
      <div className="lvl"><Badge s={v.lv} /><small><b><Roll value={v.score} format={(n) => `${n}`} />점</b></small></div>
      <RangeBar v={v} price={s.price} wide={WIDE[h]} />
      <dl><div><dt>매수</dt><dd>{won(p.buy)}</dd></div><div><dt>목표</dt><dd className="up">{won(p.sell)}</dd></div><div><dt>손절</dt><dd className="down">{won(p.stop)}</dd></div>
        <div><dt>기대</dt><dd><Pct v={v.ev} /></dd></div><div><dt>목표 먼저</dt><dd>{share(v.win)}</dd></div><div><dt>손절 먼저</dt><dd>{share(v.lose)}</dd></div></dl>
      <div className="tail"><Strip g={s.g} /><small>{shares ? `내 수량 ${won(shares)}주` : '투자금 부족'}</small></div>
      <Plus name={s.name} on={on} onToggle={() => toggleWatch(s.code, s.name)} />
    </motion.li>
  );
});

export function Picks({ s }: { s: Summary }) {
  const me = profile.use(), list = watch.use(), h = me.horizon;
  const [all, setAll] = useState<'pick' | 'all'>('pick');
  const [sort, setSort] = useState<Sort>('score');
  const [q, setQ] = useState('');
  const [lv, setLv] = useState('');
  const [sec, setSec] = useState('');
  const [n, setN] = useState(30);
  const sectors = useMemo(() => { const m = new Map<number, number>(); for (const x of s.stocks) if (x.sector) m.set(x.sector, (m.get(x.sector) ?? 0) + 1); return s.sectors.filter((x) => m.has(x.id)).map((x) => ({ id: `${x.id}`, name: x.name, n: m.get(x.id)! })).sort((a, b) => b.n - a.n); }, [s]);
  const { rows, hidden } = useMemo(() => {
    const base = all === 'pick' ? s.stocks.filter((x) => s.picks[h].includes(x.code)) : (q.trim() ? find(s.stocks, q) : s.stocks).filter((x) => (!lv || x[h].lv === +lv) && (!sec || x.sector === +sec));
    const fit = me.risk === 'safe' && !q.trim() ? base.filter((x) => x[h].plan.vol !== 'high') : base;
    return { rows: [...fit].sort((a, b) => SORTS[sort].f(b, h) - SORTS[sort].f(a, h)), hidden: base.length - fit.length };
  }, [s, h, all, sort, q, lv, sec, me.risk]);
  const p = s.evals[h].picks, bad = p.years.filter((y) => y.avg < 0 && y.n >= 50).map((y) => `${y.y}년`);
  const count = useMemo(() => LEVELS.map((x) => s.stocks.filter((y) => y[h].lv === x.s).length), [s, h]);
  return (
    <div className="wrap page">
      <h1>{all === 'pick' ? `${HORIZON[h].name} 추천 종목 ${rows.length}개` : `전체 분석 종목 ${rows.length}개`}</h1>
      <div className="lede"><p>종합 판정이 '적극 매수'인 종목 가운데 점수가 높은 순서입니다. {p.n > 0 && p.avg !== undefined && <>{p.from.slice(0, 4)}년 말부터 5거래일마다 이렇게 골라 {won(p.n)}번 사고팔았다면 비용을 빼고 한 번에 평균 <b><Pct v={p.avg} d={2} /></b>, 이익으로 끝난 비율은 {share(p.win!)}였습니다.{bad.length > 0 && ` ${bad.join(', ')}에는 평균 손해였습니다.`}</>} <a href="#record">성적표 보기</a></p></div>
      <div className="filters">
        <Tabs label="보유 기간" value={h} onChange={(v) => profile.set((o) => ({ ...o, horizon: v }))} items={(['swing', 'mid'] as const).map((id) => ({ id, name: HORIZON[id].name, note: HORIZON[id].span }))} />
        <Tabs label="범위" value={all} onChange={(v) => { setAll(v); setN(30); }} items={[{ id: 'pick', name: '추천만' }, { id: 'all', name: `전체 ${s.stocks.length}` }]} />
        {all === 'all' && <input id="q" type="search" placeholder="이름, 코드, 초성" aria-label="종목 검색" value={q} onChange={(e) => { setQ(e.target.value); setN(30); }} />}
      </div>
      {all === 'all' && <div className="filters sub">
        <Tabs label="판정" value={lv} onChange={(v) => { setLv(v); setN(30); }} items={[{ id: '', name: '모든 판정' }, ...[...LEVELS].reverse().map((x) => ({ id: `${x.s}`, name: x.name, note: `${count[x.s + 2]}` }))]} />
        <select aria-label="업종" value={sec} onChange={(e) => { setSec(e.target.value); setN(30); }}><option value="">모든 업종</option>{sectors.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.n})</option>)}</select></div>}
      <Tabs className="sorts" label="정렬" value={sort} onChange={setSort} items={(Object.keys(SORTS) as Sort[]).map((id) => ({ id, name: SORTS[id].name }))} />
      {hidden > 0 && <p className="mute">투자 조건이 '안정'이라 변동이 큰 {hidden}종목을 숨겼습니다. <a href="#setup">조건 바꾸기</a></p>}
      <ol className="rows"><AnimatePresence initial={false} mode="popLayout">
        {rows.slice(0, n).map((x, i) => <Row key={x.code} s={x} h={h} rank={i + 1} on={list.includes(x.code)} shares={sizing(me.capital, RISK[me.risk].loss, x[h].plan.buy, x[h].plan.stop).shares} />)}
      </AnimatePresence></ol>
      {!rows.length && <p className="none">{all === 'all' ? '조건에 맞는 종목이 없습니다. 거래대금 상위 종목만 분석합니다.' : "오늘은 '적극 매수'가 없습니다. 무리해서 살 필요 없는 날입니다."}</p>}
      {rows.length > n && <Btn className="line wide" onClick={() => setN(n + 30)}>30개 더 보기</Btn>}
      {rows.length > 0 && <ul className="key"><li><span className="rb demo"><i className="rng" /><i className="mid" /><i className="tk stop" /><i className="tk sell" /></span>{s.evals[h].h}거래일 뒤 열에 여덟이 들어온 범위. 푸른 선은 손절가, 붉은 선은 목표가</li>
        <li><Strip g={[60, 20, 0, -20, -60, 20, 60]} />왼쪽부터 이동평균, 기술 지표, 추세, 수급, 실적, 증권사, 모델의 판정</li></ul>}
    </div>
  );
}
