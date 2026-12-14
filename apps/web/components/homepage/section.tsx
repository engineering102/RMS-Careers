import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface SectionProps {
  id?: string;
  title: string;
  intro?: string;
  children?: ReactNode;
  className?: string;
  /** Drop the top rule, e.g. right after the dark tour band. */
  bare?: boolean;
}

/**
 * Editorial section: a hairline rule, a serif heading in the left column, content on the right.
 * Every paper-coloured homepage section uses it, so spacing and type stay identical down the page.
 */
export function Section({ id, title, intro, children, className, bare }: SectionProps) {
  return (
    <section id={id} className={cn('scroll-mt-16', className)}>
      <div className="container mx-auto max-w-6xl">
        <div className={cn('grid grid-cols-1 gap-x-12 gap-y-8 py-20 sm:py-28 lg:grid-cols-12', !bare && 'border-t border-border')}>
          <h2 className="display text-[clamp(2.25rem,4.2vw,3.5rem)] text-foreground lg:sticky lg:top-28 lg:col-span-5 lg:self-start lg:pr-6">{title}</h2>
          <div className="lg:col-span-7">
            {intro && <p className="max-w-2xl text-lg leading-relaxed text-muted-foreground text-pretty">{intro}</p>}
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
