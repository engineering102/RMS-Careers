import { HeroSection } from '@/components/homepage/hero-section';
import { TourSection } from '@/components/homepage/tour-section';
import { JourneySection } from '@/components/homepage/journey-section';
import { WeekSection } from '@/components/homepage/week-section';
import { OriginSection } from '@/components/homepage/origin-section';
import { FaqSection } from '@/components/homepage/faq-section';
import { PartnerFormSection } from '@/components/homepage/partner-form-section';

// In the order a college would ask: what is it, what it looks like, how it runs, what a week holds, who you are,
// questions, contact.
export default function HomePage() {
  return (
    <div className="flex w-full flex-col">
      <HeroSection />
      <TourSection />
      <JourneySection />
      <WeekSection />
      <OriginSection />
      <FaqSection />
      <PartnerFormSection />
    </div>
  );
}
