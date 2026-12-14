import { deliveryContent } from '@/lib/data/homepage-content';
import { Section } from './section';

export function WeekSection() {
  return (
    <Section id="delivery" title={deliveryContent.headline}>
      <dl className="border-t border-border">
        {deliveryContent.items.map((item) => (
          <div key={item.title} className="grid grid-cols-1 gap-1 border-b border-border py-5 sm:grid-cols-[12rem_1fr] sm:gap-8">
            <dt className="text-[16px] font-medium text-foreground">{item.title}</dt>
            <dd className="text-[16px] leading-relaxed text-muted-foreground">{item.detail}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-10 grid grid-cols-1 gap-6 text-[16px] leading-relaxed text-muted-foreground sm:grid-cols-2">
        <p>{deliveryContent.format}</p>
        <p>{deliveryContent.portal}</p>
      </div>
    </Section>
  );
}
