import { AnimatePresence, motion } from 'motion/react';
import { memo, useMemo, useState } from 'react';
import { Spark } from '../charts';
import { HORIZON, RISK, VOL, big, profile, share, sizing, verdict, watch, won } from '../lib';
import type { Horizon, Stock, Summary } from '../types';
import { Btn, Change, Pct, Plus, Roll, Tabs } from '../ui';
import { toggleWatch } from './Watch';

const SORTS = {
  score: { name: '종합점수', f: (s: Stock, h: Horizon) => s[h].score * 1000 + (s[h].parts.chart ?? 0) },
  up: { name: '상승 확률', f: (s: Stock, h: Horizon) => s[h].up * 1e4 + s[h].score },
  gain: { name: '목표 수익', f: (s: Stock, h: Horizon) => s[h].plan.sell / s[h].plan.buy },
  calm: { name: '손절 폭 작은 순', f: (s: Stock, h: Horizon) => s[h].plan.stop / s[h].plan.buy },
  chg: { name: '오늘 등락률', f: (s: Stock) => s.chg },
  cap: { name: '시가총액', f: (s: Stock) => s.cap ?? 0 },
} as const;
type Sort = keyof typeof SORTS;

const Row = memo(function Row({ s, h, rank, on, shares }: { s: Stock; h: Horizon; rank: number; on: boolean; shares: number }) {
  const v = s[h], p = v.plan;
  return (
    <motion.li layout="position" className="row glow" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ layout: { type: 'spring', stiffness: 260, damping: 32 }, opacity: { duration: 0.2 } }}>
      <span className="rank"><Roll value={rank} format={(n) => `${n}`} /></span>
      <div className="who"><a href={`#s-${s.code}`}>{s.name}</a><small>{s.market}{s.cap ? ` · ${big(s.cap)}` : ''} · {VOL[p.vol]}</small></div>
      <Spark v={s.spark} up={s.spark[s.spark.length - 1] >= s.spark[0]} />
      <div className="px"><b><Roll value={s.price} format={won} /></b><Change v={s.chg} /></div>
      <dl><div><dt>매수</dt><dd>{won(p.buy)}</dd></div><div><dt>매도</dt><dd>{won(p.sell)} <Pct v={p.sell / p.buy - 1} d={0} /></dd></div><div><dt>손절</dt><dd>{won(p.stop)} <Pct v={p.stop / p.buy - 1} d={0} /></dd></div>
        <div><dt>보유</dt><dd>{p.hold}거래일</dd></div><div><dt>상승 확률</dt><dd>{share(v.up)}</dd></div><div><dt>내 수량</dt><dd>{shares ? `${won(shares)}주` : '투자금 부족'}</dd></div></dl>
      <div className="sc"><b><Roll value={v.score} format={(n) => `${n}`} /></b><small>{verdict(v.score)}</small></div>
      <Plus name={s.name} on={on} onToggle={() => toggleWatch(s.code, s.name)} />
    </motion.li>
  );
});

export function Picks({ s }: { s: Summary }) {
  const me = profile.use(), list = watch.use(), h = me.horizon;
  const [all, setAll] = useState<'pick' | 'all'>('pick');
  const [sort, setSort] = useState<Sort>('score');
  const [q, setQ] = useState('');
  const [n, setN] = useState(30);
  const { rows, hidden } = useMemo(() => {
    const k = q.trim().toLowerCase();
    const base = all === 'pick' ? s.stocks.filter((x) => s.picks[h].includes(x.code)) : s.stocks.filter((x) => !k || x.name.toLowerCase().includes(k) || x.code.includes(k));
    const fit = me.risk === 'safe' && !k ? base.filter((x) => x[h].plan.vol !== 'high') : base;
    return { rows: [...fit].sort((a, b) => SORTS[sort].f(b, h) - SORTS[sort].f(a, h)), hidden: base.length - fit.length };
  }, [s, h, all, sort, q, me.risk]);
  const ev = s.evals[h];
  return (
    <div className="wrap page">
      <h1>{all === 'pick' ? `${HORIZON[h].name} 추천 종목 ${rows.length}개` : '전체 분석 종목'}</h1>
      <p className="lede">{ev.port.cagr > ev.uni.cagr
        ? <>차트 점수만으로 {ev.from.slice(0, 4)}년부터 골랐다면 상위 20종목은 비용을 빼고 연평균 <Pct v={ev.port.cagr} />, 비교 대상 전체 평균은 <Pct v={ev.uni.cagr} />였습니다.</>
        : <>주의: 차트 점수만으로 {ev.from.slice(0, 4)}년부터 골랐을 때 상위 20종목(<Pct v={ev.port.cagr} />)은 비용을 빼면 전체 평균(<Pct v={ev.uni.cagr} />)을 이기지 못했습니다.</>} <a href="#record">성적표에서 자세히 보기</a></p>
      <div className="filters">
        <Tabs label="보유 기간" value={h} onChange={(v) => profile.set((o) => ({ ...o, horizon: v }))} items={(['swing', 'mid'] as const).map((id) => ({ id, name: HORIZON[id].name, note: HORIZON[id].span }))} />
        <Tabs label="범위" value={all} onChange={(v) => { setAll(v); setN(30); }} items={[{ id: 'pick', name: '추천만' }, { id: 'all', name: `전체 ${s.stocks.length}` }]} />
        {all === 'all' && <input id="q" type="search" placeholder="종목 이름이나 코드" aria-label="종목 검색" value={q} onChange={(e) => { setQ(e.target.value); setN(30); }} />}
      </div>
      <Tabs className="sorts" label="정렬" value={sort} onChange={setSort} items={(Object.keys(SORTS) as Sort[]).map((id) => ({ id, name: SORTS[id].name }))} />
      {hidden > 0 && <p className="mute">투자 조건이 '안정'이라 변동이 큰 {hidden}종목을 숨겼습니다. <a href="#setup">조건 바꾸기</a></p>}
      <ol className="rows"><AnimatePresence initial={false} mode="popLayout">
        {rows.slice(0, n).map((x, i) => <Row key={x.code} s={x} h={h} rank={i + 1} on={list.includes(x.code)} shares={sizing(me.capital, RISK[me.risk].loss, x[h].plan.buy, x[h].plan.stop).shares} />)}
      </AnimatePresence></ol>
      {!rows.length && <p className="none">{q ? '찾는 종목이 없습니다. 거래대금 상위 종목만 분석합니다.' : '오늘은 기준을 넘은 종목이 없습니다. 무리해서 살 필요 없는 날입니다.'}</p>}
      {rows.length > n && <Btn className="line wide" onClick={() => setN(n + 30)}>30개 더 보기</Btn>}
    </div>
  );
}
