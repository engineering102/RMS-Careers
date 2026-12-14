import Image from 'next/image';
import { cn } from '@/lib/utils';

interface PhoneFrameProps {
  src: string;
  alt: string;
  sizes: string;
  className?: string;
}

/** A portal screen captured at phone width (390 x 844), in a slim neutral phone bezel. */
export function PhoneFrame({ src, alt, sizes, className }: PhoneFrameProps) {
  return (
    <div className={cn('phone', className)}>
      <div className="relative aspect-[390/844] overflow-hidden rounded-[1.6rem] bg-[hsl(30_6%_12%)]">
        <Image src={src} alt={alt} fill sizes={sizes} className="object-cover object-top" />
      </div>
    </div>
  );
}
