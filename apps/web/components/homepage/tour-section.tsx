'use client';

import { useEffect, useRef, useState } from 'react';
import { tourContent } from '@/lib/data/homepage-content';
import { cn } from '@/lib/utils';
import { ScreenFrame } from './screen-frame';

const total = String(tourContent.steps.length).padStart(2, '0');

/**
 * Product tour on the dark band. From md up the screen column stays pinned while the steps scroll past;
 * the step crossing the middle of the viewport decides which screen is shown. Below md each step simply
 * carries its own screenshot, with no pinning.
 */
export function TourSection() {
  const [active, setActive] = useState(0);
  const stepRefs = useRef<Array<HTMLLIElement | null>>([]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.index));
        }
      },
      { rootMargin: '-50% 0px -50% 0px' }
    );
    stepRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <section id="tour" className="scroll-mt-16 bg-[hsl(var(--ink))] text-[hsl(var(--ink-foreground))]">
      <div className="container mx-auto max-w-6xl pb-12 pt-20 sm:pt-28 md:pb-0">
        <div className="grid grid-cols-1 gap-x-12 gap-y-6 lg:grid-cols-12">
          <h2 className="display text-[clamp(2.25rem,4.2vw,3.5rem)] lg:col-span-5">{tourContent.headline}</h2>
          <p className="max-w-2xl text-lg leading-relaxed text-[hsl(var(--ink-muted))] text-pretty lg:col-span-7">
            {tourContent.intro}
          </p>
        </div>

        <div className="mt-14 grid grid-cols-1 gap-x-8 md:mt-4 md:grid-cols-12 lg:gap-x-12">
          <ol className="md:col-span-5 lg:col-span-4">
            {tourContent.steps.map((step, i) => (
              <li
                key={step.id}
                ref={(el) => {
                  stepRefs.current[i] = el;
                }}
                data-index={i}
                className={cn(
                  'tour-step border-t border-[hsl(var(--ink-border))] py-10 md:flex md:min-h-[64vh] md:flex-col md:justify-center md:border-t-0 md:py-0',
                  'md:opacity-[0.32] md:data-[active=true]:opacity-100'
                )}
                data-active={active === i}
              >
                <p className="font-mono text-[12px] tabular-nums text-[hsl(var(--ink-muted))]">
                  {String(i + 1).padStart(2, '0')} / {total}
                </p>
                <h3 className="mt-3 font-serif text-[clamp(1.75rem,2.6vw,2.25rem)] leading-[1.08]">{step.title}</h3>
                <p className="mt-4 max-w-md text-[17px] leading-relaxed text-[hsl(var(--ink-muted))] text-pretty">{step.body}</p>
                <div className="mt-8 md:hidden">
                  <ScreenFrame screen={step.screen} sizes="100vw" />
                </div>
              </li>
            ))}
          </ol>

          <div className="hidden md:col-span-7 md:block lg:col-span-8">
            <div className="sticky top-[calc(50vh-min(21vw,250px))] py-6">
              <div className="relative aspect-[16/10.6]">
                {tourContent.steps.map((step, i) => (
                  <div key={step.id} className="tour-shot absolute inset-0" data-active={active === i} aria-hidden={active !== i}>
                    <ScreenFrame screen={step.screen} sizes="(min-width: 1200px) 760px, 64vw" />
                  </div>
                ))}
              </div>
              <p className="mt-5 text-[13px] text-[hsl(var(--ink-muted))]">{tourContent.note}</p>
            </div>
          </div>
        </div>
        <p className="pb-4 text-[13px] text-[hsl(var(--ink-muted))] md:hidden">{tourContent.note}</p>
      </div>
    </section>
  );
}
