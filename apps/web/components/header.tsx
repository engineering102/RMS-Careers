'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { STUDENT_PORTAL_URL } from '@/lib/data/portals';

// Homepage anchors. Staff portals (tutor, admin) are linked from the footer only.
const navLinks = [
  { href: '/#about', label: 'About' },
  { href: '/#faq', label: 'FAQ' },
  { href: '/#partner', label: 'Contact' }
];

export function Header() {
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  }, []);

  // The mobile sheet closes on Escape and holds page scroll while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('rms-theme', next);
    document.documentElement.classList.toggle('dark', next === 'dark');
  };

  const ThemeIcon = theme === 'dark' ? Sun : Moon;
  const themeLabel = `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`;

  return (
    // No backdrop-filter here: it would become the containing block of the fixed mobile sheet.
    <header className="site-header sticky top-0 z-50 w-full" id="home">
      <div className="site-header-inner container mx-auto flex h-16 max-w-6xl items-center gap-8">
        <Link href="/#home" className="flex items-center gap-2.5 rounded-md" aria-label="RMS Careers home">
          <Image src="/images/homepage/branding/logo.svg" alt="" width={28} height={28} className="rounded-[6px]" priority />
          <span className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">RMS Careers</span>
        </Link>

        <nav className="hidden items-center gap-7 text-[14px] text-foreground/75 md:flex" aria-label="Main">
          {navLinks.map((link) => (
            <Link key={link.href} href={link.href} className="link-line transition-colors hover:text-foreground">
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto hidden items-center gap-5 md:flex">
          <button
            type="button"
            onClick={toggleTheme}
            className="grid h-9 w-9 place-items-center rounded-full text-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
            aria-label={themeLabel}
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
          <a href={STUDENT_PORTAL_URL} className="link-line text-[14px] text-foreground/75 transition-colors hover:text-foreground">
            Student login
          </a>
          <Link href="/#partner" className="btn-solid h-9 px-4 text-[14px]">
            Partner with us
          </Link>
        </div>

        <div className="ml-auto flex items-center gap-1 md:hidden">
          <button
            type="button"
            onClick={toggleTheme}
            className="grid h-10 w-10 place-items-center rounded-full text-foreground/80"
            aria-label={themeLabel}
          >
            <ThemeIcon className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="grid h-10 w-10 place-items-center rounded-full text-foreground"
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? 'Close menu' : 'Open menu'}
          >
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {open && (
        <div
          id="mobile-menu"
          className="fixed inset-x-0 bottom-0 top-16 z-40 flex h-[calc(100dvh-4rem)] flex-col bg-background px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-4 animate-in fade-in slide-in-from-top-2 duration-200 ease-out-quint md:hidden"
        >
          <nav className="flex flex-col" aria-label="Mobile">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="border-b border-border py-4 font-serif text-[2rem] leading-none text-foreground"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="mt-auto flex flex-col gap-2">
            <Link href="/#partner" onClick={() => setOpen(false)} className="btn-solid w-full">
              Partner with us
            </Link>
            <a href={STUDENT_PORTAL_URL} className="py-3 text-center text-[15px] font-medium text-foreground">
              Student login
            </a>
          </div>
        </div>
      )}
    </header>
  );
}
