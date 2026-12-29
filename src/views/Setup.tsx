import { useState } from 'react';
import { go, HORIZON, RISK, big, profile, share, sizing, won } from '../lib';
import { Back, Btn, Roll, Slider, Slides } from '../ui';

const STEPS = ['얼마나 들고 갈까요?', '얼마까지 잃어도 괜찮나요?', '얼마로 시작할까요?', '이렇게 추천할게요'];
const MONEY = [1, 2, 3, 5, 7, 10, 15, 20, 30, 50, 70, 100, 150, 200, 300].map((x) => x * 1_000_000);

export function Setup({ back }: { back: () => void }) {
  const me = profile.use();
  const [{ step, dir }, set] = useState({ step: 0, dir: 1 });
  const to = (n: number) => set({ step: n, dir: n > step ? 1 : -1 });
  const at = Math.max(0, MONEY.findIndex((m) => m >= me.capital));
  const ex = sizing(me.capital, RISK[me.risk].loss, 50_000, 46_500);
  const Choice = <T extends string>({ items, value, pick }: { items: { id: T; name: string; desc: string }[]; value: T; pick: (v: T) => void }) => (
    <div className="choices">{items.map((c) => <Btn key={c.id} className="choice glow" aria-pressed={c.id === value} onClick={() => pick(c.id)}><b>{c.name}</b><span>{c.desc}</span></Btn>)}</div>
  );
  return (
    <div className="wrap page setup">
      <Back onClick={() => (step ? to(step - 1) : back())} />
      <div className="steps" role="img" aria-label={`4단계 중 ${step + 1}단계`}>{STEPS.map((t, i) => <i key={t} className={i <= step ? 'on' : ''} />)}</div>
      <Slides id={`step${step}`} move={{ dir, shift: 0 }}>
        <div className="step">
          <h1>{STEPS[step]}</h1>
          {step === 0 && <Choice value={me.horizon} pick={(horizon) => profile.set((o) => ({ ...o, horizon }))} items={[
            { id: 'swing', name: `단기 ${HORIZON.swing.span}`, desc: '2주 안에 정리합니다. 자주 사고파는 만큼 비용이 더 들고, 과거 성적도 중기보다 들쭉날쭉했습니다.' },
            { id: 'mid', name: `중기 ${HORIZON.mid.span}`, desc: '석 달까지 들고 갑니다. 재무도 함께 봅니다. 손절 폭이 넓어 흔들림을 더 견뎌야 합니다.' }]} />}
          {step === 1 && <Choice value={me.risk} pick={(risk) => profile.set((o) => ({ ...o, risk }))} items={(['safe', 'normal', 'bold'] as const).map((id) => ({ id, name: `${RISK[id].name}, 한 번에 ${share(RISK[id].loss, 1)}`, desc: RISK[id].desc }))} />}
          {step === 2 && <><p className="huge"><Roll value={me.capital / 10_000} format={won} />만원</p>
            <Slider id="capital" label="주식에 쓸 돈" min={0} max={MONEY.length - 1} step={1} value={at} onChange={(i) => profile.set((o) => ({ ...o, capital: MONEY[i] }))} show={`${big(me.capital)}원`} /></>}
          {step === 3 && <ul className="sum">
            <li><b>{HORIZON[me.horizon].name}</b> {HORIZON[me.horizon].span} 안에 정리할 종목을 먼저 보여 줍니다.</li>
            <li>손절하더라도 한 번에 <b>{won(me.capital * RISK[me.risk].loss)}원</b>을 넘게 잃지 않도록 수량을 계산합니다.</li>
            <li>예를 들어 50,000원에 사서 46,500원에 손절하는 종목이라면 <b>{won(ex.shares)}주</b>({won(ex.cost)}원)까지 삽니다.{ex.capped && ' 한 종목에는 투자금의 25%까지만 넣습니다.'}</li>
          </ul>}
        </div>
      </Slides>
      <div className="acts">{step > 0 && <Btn className="line" onClick={() => to(step - 1)}>이전</Btn>}
        {step < 3 ? <Btn className="solid" onClick={() => to(step + 1)}>다음</Btn> : <Btn className="solid" onClick={() => go('picks')}>추천 종목 보기</Btn>}</div>
    </div>
  );
}
