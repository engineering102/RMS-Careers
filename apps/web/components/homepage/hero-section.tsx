import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { heroContent } from '@/lib/data/homepage-content';
import { ScreenFrame } from './screen-frame';

export function HeroSection() {
  const { headline, description, primaryCta, secondaryCta, screen } = heroContent;
  return (
    <section className="relative">
      <div className="container mx-auto max-w-6xl pt-14 sm:pt-24">
        <h1 className="display max-w-[17ch] text-[clamp(2.75rem,6.6vw,5.75rem)] text-foreground">
          {headline.before}
          <em className="italic">{headline.emphasis}</em>
          {headline.after}
        </h1>

        <div className="mt-8 flex flex-col gap-8 sm:mt-10 md:flex-row md:items-end md:justify-between">
          <p className="max-w-xl text-lg leading-relaxed text-muted-foreground text-pretty sm:text-xl">{description}</p>
          <div className="flex shrink-0 flex-wrap items-center gap-x-7 gap-y-4">
            <Link href={primaryCta.href} className="btn-solid">
              {primaryCta.label}
            </Link>
            <a href={secondaryCta.href} className="link-arrow">
              {secondaryCta.label}
              <ArrowRight className="arrow h-4 w-4" aria-hidden />
            </a>
          </div>
        </div>
      </div>

      {/* The screenshot straddles the paper and the dark tour band that follows. */}
      <div className="relative mt-14 sm:mt-20">
        <div aria-hidden className="absolute inset-x-0 bottom-0 top-1/2 bg-[hsl(var(--ink))]" />
        <div className="container relative mx-auto max-w-6xl [perspective:1800px]">
          <ScreenFrame screen={screen} priority sizes="(min-width: 1200px) 1152px, 100vw" className="hero-settle" />
        </div>
      </div>
    </section>
  );
}
