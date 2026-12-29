import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { dir, pct } from './lib';

export const glide = { type: 'spring', stiffness: 420, damping: 38 } as const;

/** 누르면 살짝 작아졌다가 튕기듯 돌아온다. */
export function Btn({ className = '', ...p }: HTMLMotionProps<'button'>) {
  return <motion.button type="button" className={`btn ${className}`} whileTap={{ scale: 0.93 }}
    transition={{ type: 'spring', stiffness: 520, damping: 13, mass: 0.7 }} {...p} />;
}

/** 자릿수마다 숫자 띠가 굴러 새 값에서 멈춘다. */
export function Roll({ value, format, className = '' }: { value: number; format: (n: number) => string; className?: string }) {
  const text = format(value);
  const still = useReducedMotion();
  const n = text.length;
  return (
    <span className={`roll ${className}`} role="text" aria-label={text}>
      {[...text].map((ch, i) => /\d/.test(ch)
        ? <Digit key={`d${n - i}`} to={+ch} delay={still ? 0 : (n - i - 1) * 0.035} still={!!still} />
        : <span key={`s${n - i}${ch}`} aria-hidden="true">{ch}</span>)}
    </span>
  );
}
function Digit({ to, delay, still }: { to: number; delay: number; still: boolean }) {
  return (
    <span className="digit" aria-hidden="true">
      <span className="ghost">{to}</span>
      <motion.span className="reel" initial={false} animate={{ y: `${-to * 10}%` }}
        transition={still ? { duration: 0 } : { type: 'spring', stiffness: 130, damping: 19, delay }}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => <span key={k}>{k}</span>)}
      </motion.span>
    </span>
  );
}
export function Change({ v, d = 2 }: { v: number; d?: number }) {
  return <span className={`chg ${dir(v)}`}><i aria-hidden="true">{v > 0 ? '▲' : v < 0 ? '▼' : '–'}</i><Roll value={v} format={(x) => `${Math.abs(x * 100).toFixed(d)}%`} /><span className="sr">{v > 0 ? '상승' : v < 0 ? '하락' : '보합'}</span></span>;
}

/** 고른 칸으로 배경이 미끄러지며 따라간다. */
export function Tabs<T extends string>({ items, value, onChange, label, className = '' }: {
  items: { id: T; name: string; note?: string }[]; value: T; onChange: (v: T) => void; label: string; className?: string;
}) {
  const id = useId();
  return (
    <div className={`tabs ${className}`} role="group" aria-label={label}>
      {items.map((t) => (
        <Btn key={t.id} aria-pressed={t.id === value} onClick={() => onChange(t.id)}>
          {t.id === value && <motion.span layoutId={id} className="pill" transition={glide} />}
          <span className="txt">{t.name}{t.note && <small> {t.note}</small>}</span>
        </Btn>
      ))}
    </div>
  );
}

/** 카드 묶음. 손가락이나 마우스를 그대로 따라오다가, 놓으면 미끄러져 가까운 카드에 멈춘다. */
export function Carousel({ children, label }: { children: ReactNode[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const [size, setSize] = useState({ min: 0, step: 1 });
  const [at, setAt] = useState(0);
  const moved = useRef(false);
  useLayoutEffect(() => {
    const measure = () => {
      const r = rail.current, b = box.current;
      if (!r || !b) return;
      const kids = r.children as HTMLCollectionOf<HTMLElement>;
      const step = kids.length > 1 ? kids[1].offsetLeft - kids[0].offsetLeft : b.clientWidth;
      const min = Math.min(0, b.clientWidth - r.scrollWidth);
      setSize({ min, step });
      if (x.get() < min) x.set(min);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, [children.length, x]);
  useEffect(() => x.on('change', (v) => setAt(v <= size.min + 2 ? Math.ceil(-size.min / size.step) : Math.round(-v / size.step))), [x, size]);
  const snap = (v: number) => (v <= size.min ? size.min : Math.max(size.min, Math.min(0, Math.round(v / size.step) * size.step)));
  const go = (d: number) => animate(x, snap(-(at + d) * size.step), { type: 'spring', stiffness: 210, damping: 27 });
  const last = Math.ceil(-size.min / size.step);
  return (
    <div className="carousel" role="group" aria-label={label} onKeyDown={(e) => { if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); }}>
      <div className="window" ref={box}
        onFocusCapture={(e) => {
          const b = box.current!; b.scrollLeft = 0;
          const i = [...rail.current!.children].findIndex((c) => c.contains(e.target));
          if (i >= 0 && !moved.current && e.target.matches(':focus-visible')) animate(x, snap(-i * size.step), glide);
        }}>
        <motion.div className="rail" ref={rail} style={{ x }} drag="x" dragConstraints={{ left: size.min, right: 0 }} dragElastic={0.12}
          dragTransition={{ power: 0.28, timeConstant: 190, modifyTarget: snap, bounceStiffness: 260, bounceDamping: 30 }}
          onDragStart={() => { moved.current = true; }} onDragEnd={() => setTimeout(() => { moved.current = false; }, 0)}
          onClickCapture={(e) => { if (moved.current) { e.preventDefault(); e.stopPropagation(); } }}>
          {children}
        </motion.div>
      </div>
      {last > 0 && <div className="arrows">
        <Btn className="round" aria-label="이전 카드" disabled={at <= 0} onClick={() => go(-1)}><Icon d="M14 6l-6 6 6 6" /></Btn>
        <Btn className="round" aria-label="다음 카드" disabled={at >= last} onClick={() => go(1)}><Icon d="M10 6l6 6-6 6" /></Btn>
      </div>}
    </div>
  );
}

export const Icon = ({ d }: { d: string }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

/** 줄 세 개가 X로. 애니메이션 도중에 다시 눌러도 그 자리에서 바로 되돌아간다. */
export function Burger({ open, onClick, controls }: { open: boolean; onClick: () => void; controls: string }) {
  const t = { type: 'spring', stiffness: 480, damping: 30 } as const;
  return (
    <Btn className="round burger" aria-expanded={open} aria-controls={controls} aria-label={open ? '메뉴 닫기' : '메뉴 열기'} onClick={onClick}>
      <svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
        <motion.line x1="4" x2="20" y1="12" y2="12" initial={false} animate={{ y: open ? 0 : -6, rotate: open ? 45 : 0 }} transition={t} />
        <motion.line x1="4" x2="20" y1="12" y2="12" initial={false} animate={{ opacity: open ? 0 : 1, scaleX: open ? 0.2 : 1 }} transition={{ duration: 0.12 }} />
        <motion.line x1="4" x2="20" y1="12" y2="12" initial={false} animate={{ y: open ? 0 : 6, rotate: open ? -45 : 0 }} transition={t} />
      </svg>
    </Btn>
  );
}

/** 평소에는 +만, 갖다 대거나 키보드로 고르면 글자가 펼쳐진다. 터치에서는 누른 직후 잠깐 결과를 알려 준다. */
export function Plus({ on, onToggle, name }: { on: boolean; onToggle: () => void; name: string }) {
  const [hover, setHover] = useState(false);
  const [flash, setFlash] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = hover || flash;
  const text = flash ? (on ? '담았어요' : '뺐어요') : on ? '관심종목에서 빼기' : '관심종목에 담기';
  return (
    <Btn className={`plus ${on ? 'on' : ''}`} aria-label={`${name} ${on ? '관심종목에서 빼기' : '관심종목에 담기'}`} aria-pressed={on}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)} onPointerLeave={() => setHover(false)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && setHover(true)} onBlur={() => setHover(false)}
      onClick={(e) => { e.stopPropagation(); onToggle(); setFlash(true); clearTimeout(timer.current); timer.current = setTimeout(() => setFlash(false), 1100); }}>
      <motion.span className="cross" animate={{ rotate: on ? 45 : 0 }} transition={{ type: 'spring', stiffness: 420, damping: 20 }}><Icon d="M12 5v14M5 12h14" /></motion.span>
      <AnimatePresence initial={false}>
        {show && <motion.span className="label" key="l" initial={{ width: 0, opacity: 0 }} animate={{ width: 'auto', opacity: 1 }} exit={{ width: 0, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 36 }}><span>{text}</span></motion.span>}
      </AnimatePresence>
    </Btn>
  );
}

/** 누르면 펼쳐지는 설명 */
export function Fold({ q, open = false, children }: { q: string; open?: boolean; children: ReactNode }) {
  const [on, set] = useState(open);
  const id = useId();
  return (
    <div className={`fold${on ? ' on' : ''}`}>
      <Btn aria-expanded={on} aria-controls={id} onClick={() => set((o) => !o)}><span>{q}</span><motion.span className="chev" initial={false} animate={{ rotate: on ? 180 : 0 }}><Icon d="M6 9.5l6 6 6-6" /></motion.span></Btn>
      <div id={id}><AnimatePresence initial={false}>{on && <motion.div key="x" className="veil" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 360, damping: 38 }}>
        <div className="inside">{children}</div></motion.div>}</AnimatePresence></div>
    </div>
  );
}
export const Say = ({ of }: { of: (string | null)[] }) => <ul className="notes">{of.filter((x): x is string => !!x).map((x) => <li key={x}>{x}</li>)}</ul>;

/** 손잡이와 채움이 스프링으로 따라오는 슬라이더 */
export function Slider({ id, label, min, max, step, value, onChange, show }: {
  id: string; label: string; min: number; max: number; step: number; value: number; onChange: (n: number) => void; show: ReactNode;
}) {
  const k = ((value - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <label htmlFor={id}>{label}<output htmlFor={id}>{show}</output></label>
      <div className="track">
        <motion.span className="fill" initial={false} animate={{ width: `${k}%` }} transition={{ type: 'spring', stiffness: 380, damping: 34 }} />
        <motion.span className="knob" initial={false} animate={{ left: `${k}%` }} transition={{ type: 'spring', stiffness: 380, damping: 34 }} />
        <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      </div>
    </div>
  );
}

export function Meter({ name, v, note, tip }: { name: string; v: number | null; note?: string; tip?: string }) {
  return (
    <div className="meter" title={tip}>
      <span>{name}{note && <small> {note}</small>}</span>
      <div className="bar">{v !== null && <motion.i initial={false} animate={{ width: `${Math.max(2, v)}%` }} transition={glide} />}</div>
      <b>{v === null ? '자료 없음' : <Roll value={v} format={(x) => `${Math.round(x)}`} />}</b>
    </div>
  );
}

/** 마우스가 있는 자리만 은은하게 밝힌다. .glow 요소마다 좌표를 CSS 변수로 넘긴다. */
export function useGlow() {
  useEffect(() => {
    if (!matchMedia('(hover: hover)').matches) return;
    const f = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('.glow');
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
    };
    addEventListener('pointermove', f, { passive: true });
    return () => removeEventListener('pointermove', f);
  }, []);
}
export const Pct = ({ v, d = 1 }: { v: number | null | undefined; d?: number }) => v == null ? <>–</> : <span className={dir(+(v * 100).toFixed(d))}>{pct(v, d)}</span>;

const slide = {
  enter: ({ dir }: Move) => ({ x: `${dir * 100}%`, y: 0 }),
  here: { x: 0, y: 0 },
  exit: ({ dir, shift }: Move) => ({ x: `${-dir * 100}%`, y: shift, transition: { y: { duration: 0 } } }),
};
export interface Move { dir: number; shift: number }

/** 다음 화면은 오른쪽에서, 이전 화면은 왼쪽에서 들어온다. */
export function Slides({ id, move, children }: { id: string; move: Move; children: ReactNode }) {
  return (
    <div className="slides">
      <AnimatePresence initial={false} custom={move} mode="popLayout">
        <motion.div key={id} className="screen" custom={move} variants={slide} initial="enter" animate="here" exit="exit" transition={{ type: 'spring', stiffness: 300, damping: 36 }}>
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
export const Back = ({ onClick }: { onClick: () => void }) => <Btn className="back" onClick={onClick}><Icon d="M14 6l-6 6 6 6" />뒤로</Btn>;
