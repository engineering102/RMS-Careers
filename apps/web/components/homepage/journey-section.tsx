import { journeyContent } from '@/lib/data/homepage-content';
import { Section } from './section';

/** Five stages on a vertical rail. The dark rail draws down as the list is read (CSS scroll timeline). */
export function JourneySection() {
  return (
    <Section id="program" title={journeyContent.headline} intro={journeyContent.description} bare>
      <ol className="relative mt-12">
        <span aria-hidden className="absolute bottom-3 left-[7px] top-3 w-px bg-border" />
        <span aria-hidden className="rail-draw absolute bottom-3 left-[7px] top-3 w-px bg-foreground" />
        {journeyContent.stages.map((stage) => (
          <li key={stage.id} className="relative grid grid-cols-[2.5rem_1fr] pb-8 last:pb-0 sm:pb-10">
            <span aria-hidden className="rail-dot relative z-10 mt-[7px] h-[15px] w-[15px] rounded-full border border-foreground bg-background" />
            <div>
              <p className="font-mono text-[12px] tabular-nums text-muted-foreground">Stage {stage.id}</p>
              <h3 className="mt-1.5 text-xl font-medium tracking-[-0.01em] text-foreground">{stage.title}</h3>
              <p className="mt-2 max-w-xl text-[16px] leading-relaxed text-muted-foreground">{stage.description}</p>
              <p className="mt-3 hidden text-[14px] text-foreground/70 sm:block">{stage.topics.join(' · ')}</p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}
