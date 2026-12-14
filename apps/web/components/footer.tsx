import Link from 'next/link';
import Image from 'next/image';
import { legalPolicies } from '@/lib/data/legal-content';
import { ADMIN_PORTAL_URL, STUDENT_PORTAL_URL, TUTOR_PORTAL_URL, isPortalVisible } from '@/lib/data/portals';

const explore = [
  { href: '/#tour', label: 'The portal' },
  { href: '/#program', label: 'Program' },
  { href: '/#about', label: 'About' },
  { href: '/#faq', label: 'FAQ' },
  { href: '/#partner', label: 'Contact' }
];

const portals = [
  { href: STUDENT_PORTAL_URL, label: 'Student login', visible: true },
  { href: TUTOR_PORTAL_URL, label: 'Tutor login', visible: isPortalVisible('tutor') },
  { href: ADMIN_PORTAL_URL, label: 'Admin login', visible: true }
].filter((p) => p.visible);

function Column({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-[13px] font-medium text-foreground">{title}</h3>
      <ul className="mt-4 space-y-2.5 text-[14px] text-muted-foreground">{children}</ul>
    </div>
  );
}

export function Footer() {
  return (
    <footer className="mt-auto border-t border-border" id="contact">
      <div className="container mx-auto max-w-6xl py-16">
        <div className="grid grid-cols-2 gap-x-8 gap-y-12 md:grid-cols-12">
          <div className="col-span-2 md:col-span-5">
            <Link href="/#home" className="inline-flex items-center gap-2.5">
              <Image src="/images/homepage/branding/logo.svg" alt="" width={28} height={28} className="rounded-[6px]" />
              <span className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">RMS Careers</span>
            </Link>
            <p className="mt-4 max-w-xs font-serif text-[1.5rem] leading-[1.15] text-foreground">
              A career readiness program, run with your college.
            </p>
          </div>

          <div className="md:col-span-2">
            <Column title="Explore">
              {explore.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="link-line transition-colors hover:text-foreground">
                    {l.label}
                  </Link>
                </li>
              ))}
            </Column>
          </div>

          <div className="md:col-span-2">
            <Column title="Portals">
              {portals.map((p) => (
                <li key={p.href}>
                  <a href={p.href} className="link-line transition-colors hover:text-foreground">
                    {p.label}
                  </a>
                </li>
              ))}
            </Column>
          </div>

          <div className="col-span-2 md:col-span-3">
            <Column title="Legal">
              {legalPolicies.map((policy) => (
                <li key={policy.slug}>
                  <Link href={`/legal/${policy.slug}`} className="link-line transition-colors hover:text-foreground">
                    {policy.title}
                  </Link>
                </li>
              ))}
            </Column>
          </div>
        </div>

        <p className="mt-16 border-t border-border pt-6 text-[13px] text-muted-foreground">
          © {new Date().getFullYear()} RMS Careers · Rising Mind Solutions
        </p>
      </div>
    </footer>
  );
}
