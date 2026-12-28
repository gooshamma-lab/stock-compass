import { MotionConfig, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { applyLive, day, go, session, shortDay, useData, useLive } from './lib';
import type { Summary } from './types';
import { Btn, Burger, Slides, Tabs, useGlow, type Move } from './ui';
import { Market } from './views/Market';
import { Picks } from './views/Picks';
import { Record_ } from './views/Record';
import { Setup } from './views/Setup';
import { StockView } from './views/Stock';
import { Watch, UndoBar } from './views/Watch';

const TABS = [{ id: 'market', name: '시황' }, { id: 'picks', name: '추천' }, { id: 'watch', name: '관심종목' }, { id: 'record', name: '성적표' }] as const;
type Tab = (typeof TABS)[number]['id'];
const depth = (r: string) => (r.startsWith('s-') ? 10 : r === 'setup' ? 11 : Math.max(0, TABS.findIndex((t) => t.id === r)));
const valid = (r: string) => /^s-\w{6}$/.test(r) || r === 'setup' || TABS.some((t) => t.id === r);
const read = () => { const r = location.hash.slice(1); return valid(r) ? r : 'market'; };

function useRoute() {
  const [s, set] = useState<{ route: string; move: Move; scroll: number }>(() => ({ route: read(), move: { dir: 1, shift: 0 }, scroll: 0 }));
  const saved = useRef(new Map<string, number>());
  const from = useRef('market');
  useEffect(() => {
    history.scrollRestoration = 'manual';
    const f = () => set((old) => {
      const route = read();
      if (route === old.route) return old;
      const y = window.scrollY, dir = depth(route) >= depth(old.route) ? 1 : -1;
      saved.current.set(old.route, y);
      if (depth(old.route) < 10) from.current = old.route;
      const scroll = dir < 0 && depth(old.route) >= 10 ? saved.current.get(route) ?? 0 : 0;
      return { route, scroll, move: { dir, shift: scroll - y } };
    });
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  useLayoutEffect(() => { window.scrollTo(0, s.scroll); }, [s]);
  return { ...s, back: useCallback(() => go(from.current), []) };
}

export function App() {
  const { data, error } = useData<Summary>('summary.json');
  const live = useLive(useMemo(() => data?.stocks.map((x) => x.code), [data]));
  const s = useMemo(() => data && applyLive(data, live), [data, live]);
  const { route, move, back } = useRoute();
  const [menu, setMenu] = useState(false);
  const head = useRef<HTMLElement>(null);
  useGlow();
  useEffect(() => { setMenu(false); }, [route]);
  useEffect(() => {
    if (!menu) return;
    const out = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !head.current?.contains(e.target as Node)) setMenu(false); };
    addEventListener('pointerdown', out); addEventListener('keydown', out);
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', out); };
  }, [menu]);
  const tab = (TABS.some((t) => t.id === route) ? route : 'none') as Tab;
  const fresh = s && live.traded && live.traded >= s.asOf;
  const time = live.at ? new Date(live.at).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const stamp = !s ? '' : fresh && session() ? `${session()} ${time} 기준` : `${shortDay(fresh ? live.traded! : s.asOf)} 마감 기준`;

  return (
    <MotionConfig reducedMotion="user">
      <header ref={head}>
        <div className="in">
          <a className="brand" href="#market"><svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="var(--mark)" /><path d="M21 7l-3 11-7 7 3-11z" fill="#101418" /></svg>종목 나침반</a>
          <Tabs className="nav" label="화면" items={[...TABS]} value={tab} onChange={go} />
          <span className="stamp">{stamp}</span>
          <Burger open={menu} onClick={() => setMenu((m) => !m)} controls="menu" />
        </div>
        <motion.nav id="menu" aria-label="전체 메뉴" inert={!menu} initial={false}
          animate={menu ? { clipPath: 'inset(0% 0% 0% 0% round 0px 0px 18px 18px)', y: 0 } : { clipPath: 'inset(0% 0% 100% 0% round 0px 0px 18px 18px)', y: -8 }}
          transition={{ type: 'spring', stiffness: 170, damping: 24 }}>
          {TABS.map((t) => <a key={t.id} href={`#${t.id}`} aria-current={route === t.id ? 'page' : undefined}><b>{t.name}</b><small>{{ market: '공포 탐욕 지수와 지수 흐름', picks: '매수가, 매도가, 손절가까지', watch: '담아 둔 종목 순서 바꾸기', record: '이 예측이 과거에 얼마나 맞았는지' }[t.id]}</small></a>)}
          <a href="#setup"><b>내 투자 조건</b><small>기간, 손실 한도, 투자금</small></a>
        </motion.nav>
      </header>
      <main>
        {s ? (
          <Slides id={route} move={move}>
            {route === 'market' ? <Market s={s} /> : route === 'picks' ? <Picks s={s} /> : route === 'watch' ? <Watch s={s} /> : route === 'record' ? <Record_ s={s} />
              : route === 'setup' ? <Setup back={back} /> : <StockView s={s} code={route.slice(2)} back={back} />}
          </Slides>
        ) : (
          <div className="screen wrap empty">
            {error ? <><h1>아직 분석 데이터가 없습니다</h1><p>장 마감 후 분석이 한 번 끝나면 여기에 결과가 나타납니다. 직접 만들려면 <code>python -m pipeline.run</code>을 실행하세요.</p><Btn className="solid" onClick={() => location.reload()}>다시 불러오기</Btn></>
              : <p role="status">분석 결과를 불러오는 중입니다</p>}
          </div>
        )}
      </main>
      {s && <UndoBar />}
      <footer><div className="wrap">
        <p>예측은 과거 데이터의 통계입니다. 앞으로의 수익을 보장하지 않으며, 원금을 잃을 수 있습니다. 개인 참고용 도구이고 투자 판단과 책임은 본인에게 있습니다.</p>
        {s && <p>분석 기준일 {day(s.asOf)} · 시세, 재무, 뉴스: 네이버 금융 · 해외 지표: 야후 파이낸스{s.ai && ' · 뉴스 판단: 제미나이'}</p>}
      </div></footer>
    </MotionConfig>
  );
}
