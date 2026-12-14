'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const MAX_DEG = 3;
const EASE = 0.12; // share of the remaining distance covered each frame: settles in roughly 150 ms

/**
 * Tilts its child a few degrees toward the cursor while the pointer is over the hero section.
 * Only with a mouse or trackpad, never under reduced motion, and idle while the hero is off screen.
 * It writes the transform straight to the element, so React never re-renders per frame.
 */
export function HeroTilt({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    const hero = el?.closest('section');
    if (!el || !hero) return;
    const canTilt = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    if (!canTilt.matches) return;

    let target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };
    let frame = 0;
    let visible = true;

    const tick = () => {
      current.x += (target.x - current.x) * EASE;
      current.y += (target.y - current.y) * EASE;
      const settled = Math.abs(target.x - current.x) < 0.01 && Math.abs(target.y - current.y) < 0.01;
      if (settled) Object.assign(current, target);
      el.style.transform = `rotateX(${current.y.toFixed(3)}deg) rotateY(${current.x.toFixed(3)}deg)`;
      frame = settled ? 0 : requestAnimationFrame(tick);
    };
    const run = () => {
      if (!frame && visible) frame = requestAnimationFrame(tick);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const r = el.getBoundingClientRect();
      const nx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
      const ny = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 1.2)));
      target = { x: nx * MAX_DEG, y: -ny * MAX_DEG };
      run();
    };
    const onLeave = () => {
      target = { x: 0, y: 0 };
      run();
    };

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    });
    io.observe(hero);
    hero.addEventListener('pointermove', onMove);
    hero.addEventListener('pointerleave', onLeave);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
      hero.removeEventListener('pointermove', onMove);
      hero.removeEventListener('pointerleave', onLeave);
      el.style.transform = '';
    };
  }, []);

  return (
    <div ref={ref} className="[transform-style:preserve-3d] will-change-transform">
      {children}
    </div>
  );
}
