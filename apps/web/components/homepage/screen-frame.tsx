import Image from 'next/image';
import type { Screen } from '@/lib/data/homepage-content';
import { cn } from '@/lib/utils';

interface ScreenFrameProps {
  screen: Screen;
  sizes: string;
  priority?: boolean;
  className?: string;
}

/** A real portal screenshot in a thin, neutral browser frame. Screens are 16:10 captures at 2x. */
export function ScreenFrame({ screen, sizes, priority, className }: ScreenFrameProps) {
  return (
    <div className={cn('frame', className)}>
      <div className="frame-bar" aria-hidden>
        <i />
        <i />
        <i />
        <span>{screen.address}</span>
      </div>
      <div className="relative aspect-[16/10]">
        <Image src={screen.src} alt={screen.alt} fill sizes={sizes} priority={priority} className="object-cover object-top" />
      </div>
    </div>
  );
}
