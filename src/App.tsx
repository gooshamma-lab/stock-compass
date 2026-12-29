import { MotionConfig, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as Key, type ReactNode } from 'react';
import { Badge } from './gauge';
import { applyLive, day, find, go, profile, session, shortDay, useData, useLive, won } from './lib';
import type { Stock, Summary } from './types';
import { Btn, Burger, Change, Icon, Slides, Tabs, useGlow, type Move } from './ui';
import { How } from './views/How';
import { Market } from './views/Market';
import { Picks } from './views/Picks';
import { Record_ } from './views/Record';
import { Setup } from './views/Setup';
import { StockView } from './views/Stock';
import { Watch, UndoBar } from './views/Watch';

const TABS = [{ id: 'market', name: '시황' }, { id: 'picks', name: '추천' }, { id: 'watch', name: '관심종목' }, { id: 'record', name: '성적표' }] as const;
type Tab = (typeof TABS)[number]['id'];
const depth = (r: string) => (r.startsWith('s-') ? 10 : r === 'setup' || r === 'how' ? 11 : Math.max(0, TABS.findIndex((t) => t.id === r)));
const valid = (r: string) => /^s-\w{6}$/.test(r) || r === 'setup' || r === 'how' || TABS.some((t) => t.id === r);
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

/** 머리글 아래로 펼쳐지는 판. 펼치는 도중에 닫아도 그 자리에서 바로 되돌아간다. */
function Sheet({ open, id, label, children }: { open: boolean; id: string; label: string; children: ReactNode }) {
  return <motion.nav id={id} className="sheet" aria-label={label} inert={!open} initial={false}
    animate={open ? { clipPath: 'inset(0% 0% 0% 0% round 0px 0px 18px 18px)', y: 0 } : { clipPath: 'inset(0% 0% 100% 0% round 0px 0px 18px 18px)', y: -8 }}
    transition={{ type: 'spring', stiffness: 170, damping: 24 }}>{children}</motion.nav>;
}
/** 이름, 코드, 초성으로 종목 찾기 */
function Search({ stocks, open, done }: { stocks: Stock[]; open: boolean; done: () => void }) {
  const [q, setQ] = useState(''), [at, setAt] = useState(0), box = useRef<HTMLInputElement>(null), h = profile.use().horizon;
  const rows = useMemo(() => (q.trim() ? find(stocks, q) : [...stocks].sort((a, b) => b.liq - a.liq)).slice(0, 8), [stocks, q]);
  useEffect(() => { if (open) box.current?.focus(); else { setQ(''); setAt(0); } }, [open]);
  const pick = (c: string) => { go(`s-${c}`); done(); };
  const keys = (e: Key) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
    if (e.key === 'Enter' && rows[at]) pick(rows[at].code);
  };
  return (
    <div role="search" className="find">
      <input ref={box} type="search" role="combobox" aria-expanded={open} aria-controls="found" aria-activedescendant={rows[at] ? `f-${rows[at].code}` : undefined} aria-label="종목 검색" placeholder="종목 이름, 코드, 초성(ㅅㅅㅈㅈ)" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={keys} />
      <p className="mute">{q.trim() ? `찾은 종목 ${rows.length}개` : '거래대금이 많은 종목'}</p>
      <ul id="found" role="listbox">{rows.map((x, i) => <li key={x.code} id={`f-${x.code}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={() => pick(x.code)}><b>{x.name}</b><small>{x.about}</small><span>{won(x.price)} <Change v={x.chg} /></span><Badge s={x[h].lv} /></li>)}</ul>
      {!rows.length && <p>찾는 종목이 없습니다. 거래대금 상위 {stocks.length}개 종목만 분석합니다.</p>}
    </div>
  );
}

export function App() {
  const { data, error } = useData<Summary>('summary.json');
  const live = useLive();
  const s = useMemo(() => data && applyLive(data, live), [data, live]);
  const { route, move, back } = useRoute();
  const [open, setOpen] = useState<'' | 'menu' | 'find'>('');
  const flip = (k: 'menu' | 'find') => setOpen((o) => (o === k ? '' : k));
  const head = useRef<HTMLElement>(null);
  useGlow();
  useEffect(() => { setOpen(''); }, [route]);
  useEffect(() => {
    if (!open) return;
    const out = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !head.current?.contains(e.target as Node)) setOpen(''); };
    addEventListener('pointerdown', out); addEventListener('keydown', out);
    return () => { removeEventListener('pointerdown', out); removeEventListener('keydown', out); };
  }, [open]);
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
          <Btn className="round" aria-expanded={open === 'find'} aria-controls="find" aria-label={open === 'find' ? '검색 닫기' : '종목 검색'} disabled={!s} onClick={() => flip('find')}><Icon d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20" /></Btn>
          <Burger open={open === 'menu'} onClick={() => flip('menu')} controls="menu" />
        </div>
        <Sheet open={open === 'menu'} id="menu" label="전체 메뉴">
          {TABS.map((t) => <a key={t.id} href={`#${t.id}`} aria-current={route === t.id ? 'page' : undefined}><b>{t.name}</b><small>{{ market: '지수, 업종 지도, 수급, 공포 탐욕', picks: '적극 매수 종목과 매수가, 목표가, 손절가', watch: '담아 둔 종목과 내 손익', record: '판정과 예상이 과거에 맞았는지' }[t.id]}</small></a>)}
          <a href="#how" aria-current={route === 'how' ? 'page' : undefined}><b>누가 판단하나</b><small>어떤 AI가 무엇을 정하는지</small></a>
          <a href="#setup" aria-current={route === 'setup' ? 'page' : undefined}><b>내 투자 조건</b><small>기간, 손실 한도, 투자금</small></a>
        </Sheet>
        <Sheet open={open === 'find'} id="find" label="종목 검색">{s && <Search stocks={s.stocks} open={open === 'find'} done={() => setOpen('')} />}</Sheet>
      </header>
      <main>
        {s ? (
          <Slides id={route} move={move}>
            {route === 'market' ? <Market s={s} /> : route === 'picks' ? <Picks s={s} /> : route === 'watch' ? <Watch s={s} /> : route === 'record' ? <Record_ s={s} />
              : route === 'setup' ? <Setup back={back} /> : route === 'how' ? <How s={s} back={back} /> : <StockView s={s} code={route.slice(2)} back={back} />}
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
        {s && <p>분석 기준일 {day(s.asOf)} · 시세, 재무, 뉴스, 공시: 네이버 금융 · 해외 지표: 야후 파이낸스 · 점수: 직접 학습시킨 LightGBM 모델{s.ai && ' · 뉴스 판단: 제미나이'}</p>}
      </div></footer>
    </MotionConfig>
  );
}
