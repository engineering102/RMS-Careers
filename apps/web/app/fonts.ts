import { Geist, Geist_Mono, Instrument_Serif } from 'next/font/google';

// Self-hosted at build time by next/font (no runtime request to Google; CSP font-src 'self').
// Exposed as CSS variables consumed by fontFamily.sans / serif / mono in tailwind.config.ts.
// Instrument Serif is for display headings only; Geist carries body text and interface.
export const fontSans = Geist({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap'
});

export const fontSerif = Instrument_Serif({
  subsets: ['latin'],
  weight: '400',
  style: ['normal', 'italic'],
  variable: '--font-serif',
  display: 'swap'
});

export const fontMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap'
});

export const fontVariables = `${fontSans.variable} ${fontSerif.variable} ${fontMono.variable}`;
