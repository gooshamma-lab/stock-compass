import { motion } from 'motion/react';
import { useMemo, useState } from 'react';
import { Bars, Calib, Lines } from '../charts';
import { Badge, LEVELS } from '../gauge';
import { HORIZON, VOL, day, gap, names, pct, profile, share, useData, won } from '../lib';
import type { Bar, Group, Guide, Horizon, Rec, Summary, Vol } from '../types';
import { Btn, Pct, Tabs } from '../ui';

const STATUS: Record<Rec['status'], string> = { wait: '매수 대기', open: '보유 중', stop: '손절', target: '목표 도달', time: '기한 종료', missed: '체결 안 됨' };

/** 다섯 단계 판정이 맞았는지 */
function Levels({ s, h }: { s: Summary; h: Horizon }) {
  const rows = s.valid.levels?.[h];
  if (!rows) return null;
  const top = Math.max(...rows.map((r) => Math.abs(r.ex ?? 0)), .01), best = rows.find((r) => r.s === 2), worst = rows.find((r) => r.s === -2);
  return (
    <section><h2>적극 매수부터 적극 매도까지, 판정대로 됐을까</h2>
      <p>모델이 배우지 않은 {s.valid.from}년부터 {s.valid.to}년까지 {won(rows.reduce((a, r) => a + r.n, 0))}건입니다. {s.evals[h].h}거래일 뒤 같은 날 다른 종목과 얼마나 차이가 났는지 쟀습니다.{best?.ex !== undefined && worst?.ex !== undefined && <> 판정이 좋을수록 결과도 좋았고, 양 끝의 차이는 {((best.ex - worst.ex) * 100).toFixed(1)}%p였습니다.</>}</p>
      <div className="scroll"><table className="lvrec"><thead><tr><th className="name">판정</th><th>다른 종목과의 차이</th><th></th><th>실제 등락률</th><th>오른 비율</th><th>매매 규칙 결과</th><th>이익 비율</th><th>사례</th></tr></thead><tbody>
        {[...rows].reverse().map((r) => <tr key={r.s}><td className="name"><Badge s={r.s} /></td>{r.ex === undefined ? <td colSpan={6} className="mute">사례가 적어 재지 않았습니다</td> : <>
          <td><b>{gap(r.ex)}</b></td><td className="diff"><i><b className={r.ex >= 0 ? 'l4' : 'l0'} style={{ width: `${(Math.abs(r.ex) / top) * 50}%`, [r.ex >= 0 ? 'left' : 'right']: '50%' }} /></i></td><td><Pct v={r.avg} /></td><td>{share(r.up!)}</td><td><Pct v={r.rule} /></td><td>{share(r.win!)}</td></>}<td>{won(r.n)}</td></tr>)}</tbody></table></div>
      <p className="mute">모델 점수와 비슷한 사례의 결과로 매긴 판정입니다. 재무와 뉴스는 과거 시점의 자료가 없어 넣지 못했습니다. '매매 규칙 결과'는 목표가, 손절가, 기한을 지켰을 때 비용을 뺀 평균입니다.</p></section>
  );
}

const COLS = { t: '신호', d10: '10일 뒤', d60: '60일 뒤', recent: '최근 5년 60일', n: '나온 횟수' } as const;
/** 차트 신호 33개의 성적. 머리글을 누르면 그 순서로 줄이 옮겨 간다. */
function SignalTable({ s }: { s: Summary }) {
  const [sort, setSort] = useState<{ k: keyof typeof COLS; up: boolean }>({ k: 'd60', up: false });
  const rows = useMemo(() => {
    const v = (x: Summary['signals'][string]) => (sort.k === 't' ? x.t : sort.k === 'n' ? x[60]?.n ?? 0 : sort.k === 'recent' ? x[60]?.recent ?? -9 : x[sort.k === 'd10' ? 10 : 60]?.ex ?? -9);
    return Object.entries(s.signals).sort(([, a], [, b]) => { const x = v(a), y = v(b); return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * (sort.up ? 1 : -1); });
  }, [s, sort]);
  const strong = Object.values(s.signals).filter((x) => x[60] && Math.abs(x[60].t) >= 3), good = strong.filter((x) => x[60]!.ex > 0).length;
  return (
    <section><h2>차트 신호 {rows.length}개의 성적</h2>
      <p>신호가 나온 다음 날 사서 들고 있었을 때, 같은 날 다른 종목보다 얼마나 더 올랐는지 모든 종목으로 쟀습니다. 우연으로 보기 어려운 것은 {strong.length}개이고, 그중 다른 종목보다 나았던 신호는 {good ? `${good}개뿐입니다` : '하나도 없습니다'}. 신호만 보고 사는 것은 권하지 않습니다.</p>
      <div className="scroll"><table className="sigtab"><thead><tr>{(Object.keys(COLS) as (keyof typeof COLS)[]).map((k) => <th key={k} className={k === 't' ? 'name' : ''} aria-sort={sort.k === k ? (sort.up ? 'ascending' : 'descending') : 'none'}><Btn onClick={() => setSort((o) => ({ k, up: o.k === k ? !o.up : k === 't' }))}>{COLS[k]}{sort.k === k ? (sort.up ? ' ↑' : ' ↓') : ''}</Btn></th>)}</tr></thead>
        <tbody>{rows.map(([k, x]) => <motion.tr key={k} layout="position" transition={{ type: 'spring', stiffness: 280, damping: 32 }}><td className="name"><b>{x.t}</b> <small>{x.side > 0 ? '오른다는 신호' : '내린다는 신호'}</small></td>
          {([x[10], x[60]] as const).map((e, i) => <td key={i} className={e && Math.abs(e.t) >= 3 ? (e.ex > 0 ? 'up' : 'down') : 'mute'}>{e ? gap(e.ex) : '–'}</td>)}<td className="mute">{x[60]?.recent != null ? gap(x[60].recent) : '–'}</td><td>{won(x[60]?.n ?? 0)}</td></motion.tr>)}</tbody></table></div>
      <p className="mute">흐린 숫자는 우연과 구별되지 않습니다.</p></section>
  );
}

function GaugeRecord() {
  const { data: g } = useData<Guide>('gauge.json');
  const [span, setSpan] = useState<Bar>('d');
  if (!g) return null;
  const rows: [string, 'flow' | Bar, string][] = [...(['all', 'ma', 'osc', 'trend'] as const).map((k): [string, Bar, string] => [k === 'all' ? '차트 종합' : g.groups[k as Group], span, k]), [g.groups.flow, 'flow', 'flow']];
  return (
    <section><div className="fig"><div><h2>차트 계기판의 성적</h2><p className="mute">판정이 나온 뒤 60거래일 동안 시장 평균과의 차이입니다.</p></div><Tabs<Bar> label="봉 단위" value={span} onChange={setSpan} items={(['d', 'w', 'm'] as const).map((id) => ({ id, name: g.spans[id] }))} /></div>
      <div className="scroll"><table><thead><tr><th className="name">계기판</th>{LEVELS.map((l) => <th key={l.s}><Badge s={l.s} /></th>)}</tr></thead><tbody>
        {rows.map(([t, b, k]) => <tr key={k}><td className="name">{t}</td>{LEVELS.map((l) => { const x = g.record[b][k]?.[l.s + 3]; return <td key={l.s} className={!x || Math.abs(x[2]) < 2 ? 'mute' : x[1] > 0 ? 'up' : 'down'}>{x ? gap(x[1]) : '–'}</td>; })}</tr>)}</tbody></table></div>
      <p>교과서대로 '적극 매수'인 차트가 더 오르지는 않았습니다. 기관이 많이 산 종목보다 많이 판 종목이 오히려 나았던 기간도 깁니다. 계기판은 지금 상태를 읽는 데 쓰고, 고르는 일은 종합 판정에 맡기는 편이 과거에는 나았습니다.</p></section>
  );
}

export function Record_({ s }: { s: Summary }) {
  const { horizon: h } = profile.use();
  const e = s.evals[h], t = s.track[h], v = s.valid, p = e.picks;
  const { data: hist } = useData<Rec[]>('history.json');
  const rows = (hist ?? []).filter((r) => r.h === h).slice(-40).reverse();
  const solid = e.icT >= 2, yr = (x: number) => pct(x).replace('+', '');
  return (
    <div className="wrap page">
      <h1>{p.avg !== undefined ? <>{names[h]} 추천은 한 번에 평균 <Pct v={p.avg} d={2} />였습니다</> : '성적표'}</h1>
      <div className="lede"><p>{p.from && day(p.from)}부터 5거래일마다 '적극 매수' 가운데 점수가 높은 10종목을 골라 {won(p.n)}번 사고팔았다고 가정하고, 비용 0.5%를 뺐습니다. 이익으로 끝난 비율은 {share(p.win ?? 0)}입니다. 이길 때 평균 {pct(p.gain ?? 0)}, 질 때 평균 {pct(-(p.loss ?? 0))}였습니다. <a href="#how">누가 판단하는지 보기</a></p></div>
      <Tabs label="보유 기간" value={h} onChange={(x: Horizon) => profile.set((o) => ({ ...o, horizon: x }))} items={(['swing', 'mid'] as const).map((id) => ({ id, name: HORIZON[id].name, note: HORIZON[id].span }))} />
      <section className="two">
        <div><h2>해마다의 추천 성적</h2><Bars label="연도별 추천 한 번의 평균 결과" names={['추천 한 번의 평균']} rows={p.years.filter((y) => y.n >= 50).map((y) => ({ k: `${y.y}`, a: y.avg }))} /><p className="mute">{h === 'swing' ? '단기는 해마다 들쭉날쭉합니다. 한두 해의 결과로 믿기에는 이릅니다.' : '중기는 손해였던 해도 있지만 대체로 이익이었습니다.'}</p></div>
        <div><h2>실제로 남긴 추천</h2><p>{t.done ? <>끝난 추천 {t.done}건 중 {share(t.win ?? 0)}가 이익이었고 평균 <Pct v={t.avg} d={2} />였습니다. 진행 중 {t.open}건.</> : <>아직 끝난 추천이 없습니다. 진행 중인 추천은 {t.open}건이며, 결과가 나올 때마다 이기든 지든 그대로 쌓입니다.</>}</p>
          {rows.length > 0 && <div className="scroll tall"><table><thead><tr><th className="name">종목</th><th>추천일</th><th>매수</th><th>목표</th><th>손절</th><th>상태</th><th>수익률</th></tr></thead><tbody>{rows.map((r) => <tr key={r.date + r.code}><td className="name"><a href={`#s-${r.code}`}>{r.name}</a></td><td>{+r.date.slice(5, 7)}. {+r.date.slice(8)}.</td><td>{won(r.buy)}</td><td>{won(r.sell)}</td><td>{won(r.stop)}</td><td>{STATUS[r.status]}</td><td>{r.status === 'wait' || r.status === 'missed' ? '–' : <Pct v={r.ret} />}</td></tr>)}</tbody></table></div>}</div>
      </section>
      <Levels s={s} h={h} />

      {v.bins && <section className="two">
        <div><h2>예상한 확률만큼 실제로 닿았을까</h2><p>목표가나 손절가에 닿을 확률을 예상한 {won(v.bins.reduce((a, x) => a + x.n, 0))}건입니다. 점이 점선에 붙을수록 정확합니다. 60%를 넘게 예상한 경우는 실제보다 조금 높게 봤습니다.</p><Calib bins={v.bins} /></div>
        <div><h2>예상 범위에 실제로 들어왔을까</h2><table><thead><tr><th>기한</th><th>열에 여덟 범위</th><th>절반 범위</th></tr></thead><tbody>{v.days!.map((d, i) => <tr key={d}><td>{d}거래일 뒤</td><td>{share(v.in80![i], 1)}</td><td>{share(v.in50![i], 1)}</td></tr>)}</tbody></table>
          <h3>기간마다 60거래일 범위에 들어온 비율</h3><div className="meters">{v.folds!.map((x) => <div className="meter" key={x.from}><span>{x.from}~{x.to}년</span><div className="bar"><i style={{ width: share(x.in80, 1) }} /></div><b>{share(x.in80)}</b></div>)}</div>
          {s.rewind.at && <p>{day(s.rewind.at)}에 냈을 예상으로 되돌려 보면, {won(s.rewind.n!)}개 종목 가운데 {share(s.rewind.in80!)}가 지금 그 범위 안에 있습니다.</p>}</div>
      </section>}
      <GaugeRecord />
      <SignalTable s={s} />

      <section><h2>모델 상위 20종목을 계속 들고 있었다면</h2>
        <p>{day(e.from)}부터 {day(e.to)}까지, 해마다 그 이전 자료로만 학습한 모델이 고른 상위 20종목을 {e.h}거래일씩 바꿔 들었다고 가정했습니다. 연평균 {yr(e.port.cagr)}로 코스피의 {yr(e.kospi.cagr)}보다 높았지만, 도중에 {share(-e.port.mdd)}까지 잃은 적도 있습니다.</p>
        <Lines d={e.curve.d} h={320} label="모의 운용 누적 배수" fmt={(n) => `${n.toFixed(n < 10 ? 1 : 0)}배`} zero={1}
          series={[{ name: '모델 상위 20종목', v: e.curve.port, color: 'var(--s-violet)' }, { name: '분석 종목 전체 평균', v: e.curve.uni, color: 'var(--s-gray)', soft: true }, { name: 'KOSPI', v: e.curve.kospi, color: 'var(--s-aqua)', soft: true }]} />
        <div className="scroll"><table><thead><tr><th className="name"></th><th>연평균 수익률</th><th>가장 크게 잃었던 폭</th></tr></thead><tbody>
          <tr className="on"><td className="name">모델 상위 20종목</td><td><Pct v={e.port.cagr} /></td><td><Pct v={e.port.mdd} /></td></tr><tr><td className="name">분석 종목 전체 평균</td><td><Pct v={e.uni.cagr} /></td><td><Pct v={e.uni.mdd} /></td></tr><tr><td className="name">KOSPI</td><td><Pct v={e.kospi.cagr} /></td><td><Pct v={e.kospi.mdd} /></td></tr></tbody></table></div></section>

      <section className="two">
        <div><h2>점수가 높을수록 실제로 더 올랐을까</h2><Bars label="점수 구간별 평균 수익률" names={['평균 수익률']} rows={e.decile.map((x, i) => ({ k: i === 9 ? '상위' : i === 0 ? '하위' : `${i + 1}`, a: x }))} />
          <p>전체 종목을 점수 순으로 10등분해 {e.h}거래일 뒤 평균 수익률을 쟀습니다(비용 전). 점수와 수익률 순위의 상관은 {e.ic.toFixed(3)}이고, {solid ? '우연으로 보기 어려운 수준입니다' : '우연일 가능성을 배제할 수 없는 수준입니다'}(t값 {e.icT.toFixed(1)}).</p></div>
        <div><h2>모델이 많이 참고한 지표</h2><div className="meters">{s.importance[h].slice(0, 9).map((x) => <div className="meter" key={x.t}><span>{x.t}</span><div className="bar"><i style={{ width: `${(x.v / s.importance[h][0].v) * 100}%` }} /></div><b>{share(x.v, 1)}</b></div>)}</div></div>
      </section>

      <section><h2>목표가, 손절가, 보유 기간을 정한 방법</h2>
        <p>{day(e.plan.split)} 이전 매매에서 손절폭, 목표폭, 기한의 조합을 모두 시험해 위험에 비해 수익이 가장 좋았던 값을 골랐습니다. '확인 기간'은 그 뒤, 고를 때 쓰지 않은 기간입니다. 하루 평균 변동폭을 1배로 세고, 손절폭은 매수가의 {share(e.plan.maxLoss)}를 넘기지 않습니다.</p>
        <div className="scroll"><table><thead><tr><th className="name">종목 성격</th><th>손절</th><th>목표</th><th>기한</th><th>매매 수</th><th>이긴 비율</th><th>고른 기간 평균</th><th>확인 기간 평균</th><th>이길 때</th><th>질 때</th></tr></thead><tbody>
          {(['low', 'mid', 'high'] as Vol[]).map((k) => { const b = e.plan.buckets[k], x = b.test; return <tr key={k}><td className="name">{VOL[k]}</td><td>{b.stop}배</td><td>{b.target}배</td><td>{b.hold}일</td><td>{won(x.n)}</td><td>{x.win == null ? '–' : share(x.win)}</td><td><Pct v={b.train.avg} d={2} /></td><td><b><Pct v={x.avg} d={2} /></b></td><td><Pct v={x.gain} /></td><td><Pct v={x.loss == null ? null : -x.loss} /></td></tr>; })}</tbody></table></div></section>

      <section><h2>이 숫자를 볼 때 주의할 점</h2><ul className="notes">
        <li>점수 효과의 상당 부분은 '덜 흔들리는 종목이 낫다'는 이미 알려진 현상입니다. 변동이 작은 순서로만 줄을 세워도 상관은 {e.calm.ic.toFixed(3)}입니다(모델은 {e.ic.toFixed(3)}). 상위 20종목의 한 번 평균은 모델 {pct(e.avg, 2)}, 단순한 방법 {pct(e.calm.avg, 2)}였습니다.</li>
        <li>{s.since.slice(0, 4)}년부터 지금까지 상장된 {won(s.allCodes)}개 종목, 표본 {won(s.samples)}개로 학습했습니다. 상장폐지된 종목이 빠져 있어 과거 수익률은 실제보다 좋게 나옵니다. 모델과 전체 평균의 차이를 보는 편이 정확합니다.</li>
        <li>기관과 외국인의 일별 매매는 2018년 10월부터 배웠습니다. 뉴스와 재무를 더한 점수의 성적은 과거로 되돌려 확인하지 못했고, 위의 '실제로 남긴 추천'에서만 확인할 수 있습니다.</li>
        <li>2026년 9월 14일에 애프터마켓이 열린 뒤로는 저녁 8시 마지막 가격을 그날의 종가로 씁니다. 등락률은 거래소 기준(전날 정규장 종가 대비)입니다.</li>
        <li>거래가 적은 종목은 원하는 가격에 사고팔지 못할 수 있습니다. 과거에 통했던 규칙이 앞으로도 통한다는 보장은 없습니다.</li></ul></section>
    </div>
  );
}
