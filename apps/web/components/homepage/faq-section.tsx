import { faqContent } from '@/lib/data/homepage-content';
import { Section } from './section';

export function FaqSection() {
  return (
    <Section id="faq" title={faqContent.headline}>
      <div className="border-t border-border">
        {faqContent.faqs.map((item) => (
          <details key={item.question} className="group border-b border-border">
            <summary className="flex cursor-pointer list-none items-baseline justify-between gap-6 py-5 text-[17px] font-medium text-foreground transition-colors hover:text-foreground/75 [&::-webkit-details-marker]:hidden">
              {item.question}
              <span
                aria-hidden
                className="text-xl leading-none text-muted-foreground transition-transform duration-200 ease-out-quint group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="max-w-2xl pb-6 text-[16px] leading-relaxed text-muted-foreground">{item.answer}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}
