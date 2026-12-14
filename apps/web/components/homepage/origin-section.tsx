import Image from 'next/image';
import { classroomContent } from '@/lib/data/homepage-content';
import { Section } from './section';

export function OriginSection() {
  const [lead, ...rest] = classroomContent.photos;
  return (
    <Section id="about" title={classroomContent.headline}>
      <div className="max-w-2xl space-y-5 text-lg leading-relaxed text-muted-foreground text-pretty">
        {classroomContent.narrative.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </div>

      <figure className="mt-14">
        <div className="relative aspect-[16/9] overflow-hidden rounded-xl bg-muted">
          <Image src={lead.src} alt={lead.alt} fill className="object-cover" sizes="(min-width: 1024px) 660px, 100vw" />
        </div>
        <figcaption className="mt-3 text-[14px] text-muted-foreground">{lead.caption}</figcaption>
      </figure>

      {/* Phones: one sideways row instead of three tall stacked photos. */}
      <div className="no-scrollbar -mx-6 mt-6 flex snap-x snap-mandatory scroll-px-6 gap-4 overflow-x-auto px-6 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-6 sm:overflow-visible sm:px-0">
        {rest.map((photo) => (
          <figure key={photo.src} className="w-[64%] shrink-0 snap-start sm:w-auto">
            <div className="relative aspect-[4/5] overflow-hidden rounded-xl bg-muted">
              <Image src={photo.src} alt={photo.alt} fill className="object-cover" sizes="(min-width: 1024px) 210px, (min-width: 640px) 33vw, 100vw" />
            </div>
            <figcaption className="mt-3 text-[14px] leading-snug text-muted-foreground">{photo.caption}</figcaption>
          </figure>
        ))}
      </div>
    </Section>
  );
}
