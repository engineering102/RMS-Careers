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

      <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-3">
        {rest.map((photo) => (
          <figure key={photo.src}>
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
