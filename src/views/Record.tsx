import { Bars, Lines } from '../charts';
import { HORIZON, VOL, day, pct, profile, share, useData, won } from '../lib';
import type { Horizon, Rec, Summary, Vol } from '../types';
import { Pct, Tabs } from '../ui';

const STATUS: Record<Rec['status'], string> = { wait: '매수 대기', open: '보유 중', stop: '손절', target: '목표 도달', time: '기한 종료', missed: '체결 안 됨' };

export function Record_({ s }: { s: Summary }) {
  const { horizon: h } = profile.use();
  const e = s.evals[h], t = s.track[h];
  const { data: hist } = useData<Rec[]>('history.json');
  const rows = (hist ?? []).filter((r) => r.h === h).slice(-40).reverse();
  const solid = e.icT >= 2, yr = (x: number) => pct(x).replace('+', '');
  return (
    <div className="wrap page">
      <h1>모델 상위 20종목은 연 {yr(e.port.cagr)}, KOSPI는 연 {yr(e.kospi.cagr)}였습니다</h1>
      <p className="lede">{day(e.from)}부터 {day(e.to)}까지, 해마다 그 이전 자료로만 학습한 모델이 고른 상위 20종목을 {e.h}거래일씩 들고 있었다고 가정한 결과입니다. 왕복 비용 0.5%를 뺐습니다. 도중에 {share(-e.port.mdd)}까지 잃은 적도 있습니다.</p>
      <Tabs label="보유 기간" value={h} onChange={(v: Horizon) => profile.set((o) => ({ ...o, horizon: v }))} items={(['swing', 'mid'] as const).map((id) => ({ id, name: HORIZON[id].name, note: HORIZON[id].span }))} />
      <section><Lines d={e.curve.d} h={320} label="모의 운용 누적 배수" fmt={(n) => `${n.toFixed(n < 10 ? 1 : 0)}배`} zero={1}
        series={[{ name: '모델 상위 20종목', v: e.curve.port, color: 'var(--s-violet)' }, { name: '분석 종목 전체 평균', v: e.curve.uni, color: 'var(--s-gray)', soft: true }, { name: 'KOSPI', v: e.curve.kospi, color: 'var(--s-aqua)', soft: true }]} />
        <div className="scroll"><table><thead><tr><th className="name"></th><th>연평균 수익률</th><th>가장 크게 잃었던 폭</th></tr></thead><tbody>
          <tr className="on"><td className="name">모델 상위 20종목</td><td><Pct v={e.port.cagr} /></td><td><Pct v={e.port.mdd} /></td></tr><tr><td className="name">분석 종목 전체 평균</td><td><Pct v={e.uni.cagr} /></td><td><Pct v={e.uni.mdd} /></td></tr><tr><td className="name">KOSPI</td><td><Pct v={e.kospi.cagr} /></td><td><Pct v={e.kospi.mdd} /></td></tr></tbody></table></div></section>

      <section className="two">
        <div><h2>점수가 높을수록 실제로 더 올랐을까</h2><Bars label="점수 구간별 평균 수익률" names={['평균 수익률']} rows={e.decile.map((v, i) => ({ k: i === 9 ? '상위' : i === 0 ? '하위' : `${i + 1}`, a: v }))} />
          <p>전체 종목을 점수 순으로 10등분해 {e.h}거래일 뒤 평균 수익률을 쟀습니다(비용 전). 점수와 수익률 순위의 상관은 {e.ic.toFixed(3)}이고, {solid ? '우연으로 보기 어려운 수준입니다' : '우연일 가능성을 배제할 수 없는 수준입니다'}(t값 {e.icT.toFixed(1)}).</p></div>
        <div><h2>해마다 어땠을까</h2><Bars label="연도별 한 번 매매당 평균 수익률" names={['모델 상위 20종목', '전체 평균']} rows={e.byYear.map((y) => ({ k: `${y.y}`.slice(2) + '년', a: y.port, b: y.uni }))} />
          <p>{e.h}거래일 보유 한 번의 평균 수익률입니다. 전체 평균보다 나았던 비율은 {share(e.hit)}입니다.</p></div>
      </section>

      <section><h2>손절, 목표, 보유 기간을 정한 방법</h2>
        <p>{day(e.plan.split)} 이전 매매에서 손절폭, 목표폭, 기한의 조합을 모두 시험해 위험 대비 수익이 가장 좋았던 값을 골랐습니다. 아래 성적은 그 뒤, 고를 때 쓰지 않은 기간에서 나온 것입니다. 하루 평균 변동폭을 1배로 세고, 손절폭은 매수가의 {share(e.plan.maxLoss)}를 넘기지 않습니다. 한 번 평균이 마이너스인 성격의 종목은 추천하지 않습니다.</p>
        <div className="scroll"><table><thead><tr><th className="name">종목 성격</th><th>손절</th><th>목표</th><th>기한</th><th>매매 수</th><th>이긴 비율</th><th>고른 기간 평균</th><th>확인 기간 평균</th><th>이길 때</th><th>질 때</th></tr></thead><tbody>
          {(['low', 'mid', 'high'] as Vol[]).map((k) => { const b = e.plan.buckets[k], x = b.test; return <tr key={k}><td className="name">{VOL[k]}</td><td>{b.stop}배</td><td>{b.target}배</td><td>{b.hold}일</td><td>{won(x.n)}</td><td>{x.win == null ? '–' : share(x.win)}</td><td><Pct v={b.train.avg} d={2} /></td><td><b><Pct v={x.avg} d={2} /></b></td><td><Pct v={x.gain} /></td><td><Pct v={x.loss == null ? null : -x.loss} /></td></tr>; })}</tbody></table></div></section>

      <section><h2>실제 추천 기록</h2>
        <p>{t.done ? <>끝난 추천 {t.done}건 중 {share(t.win ?? 0)}가 이익이었고 평균 <Pct v={t.avg} d={2} />였습니다. 진행 중 {t.open}건.</> : <>아직 끝난 추천이 없습니다. 진행 중인 추천은 {t.open}건이며, 결과가 나올 때마다 이기든 지든 그대로 쌓입니다.</>}</p>
        {rows.length > 0 && <div className="scroll"><table><thead><tr><th className="name">종목</th><th>추천일</th><th>매수</th><th>매도</th><th>손절</th><th>상태</th><th>수익률</th></tr></thead><tbody>{rows.map((r) => <tr key={r.date + r.code}><td className="name"><a href={`#s-${r.code}`}>{r.name}</a></td><td>{+r.date.slice(5, 7)}. {+r.date.slice(8)}.</td><td>{won(r.buy)}</td><td>{won(r.sell)}</td><td>{won(r.stop)}</td><td>{STATUS[r.status]}</td><td>{r.status === 'wait' || r.status === 'missed' ? '–' : <Pct v={r.ret} />}</td></tr>)}</tbody></table></div>}</section>

      <section className="two">
        <div><h2>모델이 많이 참고한 지표</h2><div className="meters">{s.importance[h].slice(0, 8).map((x) => <div className="meter" key={x.t}><span>{x.t}</span><div className="bar"><i style={{ width: `${(x.v / s.importance[h][0].v) * 100}%` }} /></div><b>{share(x.v, 1)}</b></div>)}</div></div>
        <div><h2>이 숫자를 볼 때 주의할 점</h2><ul className="notes">
          <li>점수 효과의 상당 부분은 '덜 흔들리는 종목이 낫다'는 이미 알려진 현상입니다. 변동이 작은 순서로만 줄을 세워도 상관은 {e.calm.ic.toFixed(3)}입니다(모델은 {e.ic.toFixed(3)}). 상위 20종목의 한 번 평균은 모델 <Pct v={e.avg} d={2} />, 단순한 방법 <Pct v={e.calm.avg} d={2} />였습니다.</li>
          <li>{s.since.slice(0, 4)}년부터 지금까지 상장된 {won(s.allCodes)}개 종목, 표본 {won(s.samples)}개로 학습했습니다. 상장폐지된 종목이 빠져 있어 과거 수익률은 모델, 전체 평균 모두 실제보다 좋게 나옵니다. 둘의 차이를 보는 편이 정확합니다.</li>
          <li>검증한 것은 차트, 거래량, 외국인 지분율로 만든 점수입니다. 기관 수급, 뉴스, 재무를 더한 종합점수의 성적은 위의 실제 추천 기록에서만 확인할 수 있습니다.</li>
          <li>2026년 9월 14일에 애프터마켓이 열린 뒤로는 저녁 8시 마지막 가격을 그날의 종가로 씁니다. 등락률은 거래소 기준(전날 정규장 종가 대비)입니다.</li>
          <li>거래가 적은 종목은 원하는 가격에 사고팔지 못할 수 있습니다.</li><li>과거에 통했던 규칙이 앞으로도 통한다는 보장은 없습니다.</li></ul></div>
      </section>
    </div>
  );
}
