import { useMemo } from 'react';
import { Dial, Lines } from '../charts';
import { go, HORIZON, pct, profile, share, watch, won, josa } from '../lib';
import type { Stock, Summary } from '../types';
import { Btn, Carousel, Change, Meter, Pct, Plus, Roll } from '../ui';
import { toggleWatch } from './Watch';

export function PickCard({ s, h }: { s: Stock; h: 'swing' | 'mid' }) {
  const list = watch.use(), p = s[h].plan;
  return (
    <article className="card glow pick">
      <div className="top"><div><h3><a href={`#s-${s.code}`} draggable={false}>{s.name}</a></h3><p><Roll value={s.price} format={won} />원 <Change v={s.chg} /></p></div>
        <Plus name={s.name} on={list.includes(s.code)} onToggle={() => toggleWatch(s.code, s.name)} /></div>
      <dl><div><dt>매수</dt><dd>{won(p.buy)}</dd></div><div><dt>매도</dt><dd className="up">{won(p.sell)}</dd></div><div><dt>손절</dt><dd className="down">{won(p.stop)}</dd></div></dl>
      <p className="foot"><b>{s[h].score}점</b><span>최대 {p.hold}거래일 보유</span></p>
    </article>
  );
}

export function Market({ s }: { s: Summary }) {
  const { horizon } = profile.use();
  const { fg, regime } = s;
  const picks = useMemo(() => s.picks[horizon].map((c) => s.stocks.find((x) => x.code === c)).filter((x): x is Stock => !!x), [s, horizon]);
  const now = fg.after.find((a) => a.level === fg.label);
  const total = regime.up + regime.down + regime.flat;
  const hot = [...fg.parts].filter((p) => p.v !== null).sort((a, b) => Math.abs(b.v! - 50) - Math.abs(a.v! - 50))[0];
  return (
    <>
      <section className="hero"><div className="wrap">
        <div className="say">
          <h1>{fg.label === '중립' ? '심리는 중립' : `시장은 ${fg.label}`}, 추세는 {regime.label}입니다</h1>
          <p>마지막 거래일에 오른 종목은 {won(regime.up)}개, 내린 종목은 {won(regime.down)}개였습니다. {hot && <>여섯 지표 중에서는 {josa(hot.name, '이', '가')} {hot.v}점으로 가장 치우쳐 있습니다.</>}</p>
          {now && <p>과거 심리가 같은 구간이었을 때, KOSPI는 이후 20거래일 동안 평균 <b><Pct v={now.avg} /></b> 움직였고 오른 경우는 {share(now.up)}였습니다.</p>}
          <div className="acts"><Btn className="solid" onClick={() => go('picks')}>오늘의 추천 보기</Btn><Btn className="line" onClick={() => go('setup')}>내 투자 조건</Btn></div>
        </div>
        <div className="slab">
          <Dial v={fg.value}><Roll value={fg.value} format={(n) => `${n}`} className="huge" /><span>공포 탐욕 지수, {fg.label}</span></Dial>
          <dl>{([['전날', fg.prev], ['1주 전', fg.week], ['1달 전', fg.month], ['1년 전', fg.year]] as const).map(([k, v]) => v !== null && <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
      </div></section>

      <section className="wrap two">
        {s.index.map((x) => <div key={x.name}><div className="fig"><h2>{x.name}</h2><p><Roll value={x.close} format={(n) => n.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} /> <Change v={x.chg} /></p></div>
          <Lines d={x.series.d} series={[{ name: x.name, v: x.series.v, color: 'var(--ink)' }]} area fmt={(n) => Math.round(n).toLocaleString('ko-KR')} label={`${x.name} 최근 1년 흐름`} h={210} /></div>)}
      </section>

      <section className="band"><div className="wrap">
        <div className="fig"><h2>오늘 눈여겨볼 종목</h2><p>{HORIZON[horizon].name} {HORIZON[horizon].span}</p></div>
        {picks.length ? <Carousel label="추천 종목">{picks.map((p) => <PickCard key={p.code} s={p} h={horizon} />)}</Carousel>
          : <p>오늘은 기준을 넘은 종목이 없습니다. 쉬어 가는 것도 방법입니다.</p>}
      </div></section>

      <section className="wrap two">
        <div><h2>심리를 만든 여섯 지표</h2><p className="mute">0은 최근 2년 중 가장 공포, 100은 가장 탐욕이었던 때입니다.</p>
          <div className="meters">{fg.parts.map((p) => <div key={p.name}><Meter name={p.name} v={p.v} /><p>{p.desc}</p></div>)}</div></div>
        <div><h2>지난 1년의 심리</h2>
          <Lines d={fg.series.d} series={[{ name: '공포 탐욕 지수', v: fg.series.v, color: 'var(--ink)' }]} bands={[0, 100]} fmt={(n) => `${Math.round(n)}`} label="공포 탐욕 지수 최근 1년" h={230} />
          <h3>심리 구간별로 KOSPI가 이후 20거래일 동안 움직인 정도</h3>
          <table><thead><tr><th>구간</th><th>평균</th><th>오른 비율</th><th>해당 일수</th></tr></thead><tbody>
            {fg.after.map((a) => <tr key={a.level} className={a.level === fg.label ? 'on' : ''}><td>{a.level}</td><td><Pct v={a.avg} /></td><td>{share(a.up)}</td><td>{won(a.n)}일</td></tr>)}</tbody></table></div>
      </section>

      <section className="wrap two">
        <div><h2>추세 신호 네 개 중 {regime.points}개가 켜졌습니다</h2>
          <ul className="checks">{regime.checks.map((c) => <li key={c.t} className={c.ok ? 'ok' : ''}><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d={c.ok ? 'M4 10.5l4 4 8-9' : 'M5 5l10 10M15 5L5 15'} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>{c.t}<span className="sr">{c.ok ? ' 예' : ' 아니요'}</span></li>)}</ul>
          <p>과거 {regime.label}이던 {won(regime.pastN)}일을 보면, KOSPI는 이후 20거래일 동안 평균 <Pct v={regime.past20} />였고 {share(regime.pastUp)}가 올랐습니다.</p></div>
        <div><h2>오른 종목과 내린 종목</h2>
          <div className="split" role="img" aria-label={`상승 ${regime.up}, 보합 ${regime.flat}, 하락 ${regime.down}`}><i style={{ flexGrow: regime.up, background: 'var(--up)' }} /><i style={{ flexGrow: regime.flat, background: 'var(--s-gray)' }} /><i style={{ flexGrow: regime.down, background: 'var(--down)' }} /></div>
          <p>상승 {won(regime.up)}개({share(regime.up / total)}), 보합 {won(regime.flat)}개, 하락 {won(regime.down)}개. 120일 평균 위에 있는 종목은 전체의 {share(regime.breadth)}입니다.</p>
          {!!s.macro?.length && <><h3>함께 볼 해외 지표</h3><dl className="tiles">{s.macro.map((m) => <div key={m.name} className="glow"><dt>{m.name}</dt><dd>{m.close.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}</dd><dd className="mute">{pct(m.chg, 2)}</dd></div>)}</dl></>}</div>
      </section>
    </>
  );
}
