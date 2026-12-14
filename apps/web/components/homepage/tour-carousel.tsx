'use client';

import { useEffect, useRef, useState } from 'react';
import { tourContent } from '@/lib/data/homepage-content';
import { PhoneFrame } from './phone-frame';

const total = String(tourContent.steps.length).padStart(2, '0');

/**
 * The tour below md: one swipeable card per step (native scroll-snap), with a row of step names to jump
 * between them. Nothing moves on its own. The card most in view sets the highlighted name.
 */
export function TourCarousel() {
  const [active, setActive] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const slides = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    const root = track.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.index));
        }
      },
      { root, threshold: 0.6 }
    );
    slides.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  // Keep the highlighted name in view inside its own row, without moving the page.
  useEffect(() => {
    const row = chips.current;
    const chip = row?.children[active] as HTMLElement | undefined;
    if (!row || !chip) return;
    const left = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
    row.scrollTo({ left, behavior: 'smooth' });
  }, [active]);

  const go = (i: number) => {
    const root = track.current;
    const slide = slides.current[i];
    if (!root || !slide) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.scrollTo({ left: slide.offsetLeft - 24, behavior: smooth ? 'smooth' : 'auto' });
    setActive(i);
  };

  return (
    <div className="md:hidden">
      <div ref={chips} role="group" className="no-scrollbar -mx-6 flex gap-2 overflow-x-auto px-6" aria-label="Product tour steps">
        {tourContent.steps.map((step, i) => (
          <button
            key={step.id}
            type="button"
            aria-current={active === i ? 'step' : undefined}
            aria-controls={`tour-slide-${step.id}`}
            onClick={() => go(i)}
            className="shrink-0 rounded-full border border-[hsl(var(--ink-border))] px-3.5 py-1.5 text-[13px] text-[hsl(var(--ink-muted))] transition-colors duration-200 aria-[current=step]:border-[hsl(var(--ink-foreground))] aria-[current=step]:bg-[hsl(var(--ink-foreground))] aria-[current=step]:text-[hsl(var(--ink))]"
          >
            {step.short}
          </button>
        ))}
      </div>

      <div
        ref={track}
        className="no-scrollbar relative -mx-6 mt-6 flex snap-x snap-mandatory scroll-px-6 gap-4 overflow-x-auto overscroll-x-contain px-6 pb-2"
      >
        {tourContent.steps.map((step, i) => (
          <div
            key={step.id}
            id={`tour-slide-${step.id}`}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${tourContent.steps.length}: ${step.title}`}
            ref={(el) => {
              slides.current[i] = el;
            }}
            data-index={i}
            className="flex w-[86%] max-w-[360px] shrink-0 snap-start"
          >
            <div className="flex-1 rounded-[1.75rem] bg-[hsl(var(--ink-foreground)/0.04)] px-5 pb-6 pt-7 ring-1 ring-[hsl(var(--ink-border))]">
              <PhoneFrame src={step.screen.phoneSrc} alt={step.screen.alt} sizes="220px" className="mx-auto w-[min(56vw,220px)]" />
              <p className="mt-6 font-mono text-[12px] tabular-nums text-[hsl(var(--ink-muted))]">
                {String(i + 1).padStart(2, '0')} / {total}
              </p>
              <h3 className="mt-2 font-serif text-[1.65rem] leading-[1.1]">{step.title}</h3>
              <p className="mt-3 text-[15px] leading-relaxed text-[hsl(var(--ink-muted))] text-pretty">{step.body}</p>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-5 text-[13px] text-[hsl(var(--ink-muted))]">{tourContent.note}</p>
    </div>
  );
}
