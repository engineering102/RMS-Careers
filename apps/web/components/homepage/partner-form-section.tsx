'use client';

import { useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { partnerEnquiryContent } from '@/lib/data/homepage-content';
import { submitPartnerEnquiry } from '@/app/actions/partner-enquiry';

type FormState = {
  fullName: string;
  role: string;
  email: string;
  mobile: string;
  institutionName: string;
  city: string;
  state: string;
  website: string;
  studentStrength: string;
  branches: string;
  batches: string;
  objectives: string[];
  timeline: string;
  additionalNotes: string;
  consent: boolean;
};

function Field({ id, label, className, children }: { id: string; label: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {children}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="border-t border-border pt-6">
      <legend className="float-left mb-5 w-full text-[13px] font-medium text-muted-foreground">{title}</legend>
      <div className="clear-left grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function PartnerFormSection() {
  const { formConfig, submission } = partnerEnquiryContent;
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Honeypot: hidden from people and assistive tech; only bots fill it.
  const [honeypot, setHoneypot] = useState('');
  const [form, setForm] = useState<FormState>({
    fullName: '',
    role: '',
    email: '',
    mobile: '',
    institutionName: '',
    city: '',
    state: '',
    website: '',
    studentStrength: formConfig.studentStrengthOptions[0],
    branches: '',
    batches: '',
    objectives: [],
    timeline: formConfig.timelineOptions[0],
    additionalNotes: '',
    consent: false
  });

  const set = <K extends keyof FormState>(key: K) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const toggleObjective = (value: string) =>
    setForm((prev) => ({
      ...prev,
      objectives: prev.objectives.includes(value) ? prev.objectives.filter((o) => o !== value) : [...prev.objectives, value]
    }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.consent || loading) return;
    setLoading(true);
    setSubmitError(null);
    setFieldErrors({});
    try {
      // Success is shown only when the server confirms the enquiry was delivered.
      const result = await submitPartnerEnquiry({ ...form, company_website_hp: honeypot });
      if (result.success) {
        setSubmitted(true);
      } else {
        setSubmitError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
      }
    } catch {
      setSubmitError(submission.failureMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="scroll-mt-16" id="partner">
      <div className="container mx-auto max-w-6xl">
        <div className="grid grid-cols-1 gap-x-12 gap-y-10 border-t border-border py-20 sm:py-28 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <div className="lg:sticky lg:top-24">
              <h2 className="display text-[clamp(2.25rem,4.2vw,3.5rem)] text-foreground">{partnerEnquiryContent.headline}</h2>
              <p className="mt-5 max-w-md text-lg leading-relaxed text-muted-foreground text-pretty">{partnerEnquiryContent.description}</p>
              <p className="mt-8 text-[15px] text-muted-foreground">
                Prefer email?{' '}
                <a className="link-line text-foreground" href={`mailto:${submission.fallbackContactEmail}`}>
                  {submission.fallbackContactEmail}
                </a>
              </p>
            </div>
          </div>

          <div className="lg:col-span-7">
            {submitted ? (
              <div role="status" className="rounded-2xl border border-border bg-card p-8 sm:p-10">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-foreground text-background">
                  <Check className="h-5 w-5" aria-hidden />
                </span>
                <h3 className="mt-6 font-serif text-[2rem] leading-tight text-foreground">{submission.successTitle}</h3>
                <p className="mt-3 text-[16px] leading-relaxed text-muted-foreground">
                  Thank you, <span className="text-foreground">{form.fullName}</span>. We will look at what{' '}
                  <span className="text-foreground">{form.institutionName}</span> needs and write to{' '}
                  <span className="text-foreground">{form.email}</span> within one business day.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-10">
                <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
                  <label htmlFor="company_website_hp">Leave this field empty</label>
                  <input
                    id="company_website_hp"
                    name="company_website_hp"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </div>

                <Group title="You">
                  <Field id="fullName" label="Full name">
                    <input id="fullName" className="field" required autoComplete="name" value={form.fullName} onChange={set('fullName')} placeholder="Dr. Ramesh Kumar" />
                  </Field>
                  <Field id="role" label="Role">
                    <input id="role" className="field" required value={form.role} onChange={set('role')} placeholder="Head, Training and Placement" />
                  </Field>
                  <Field id="email" label="Official email">
                    <input id="email" type="email" className="field" required autoComplete="email" value={form.email} onChange={set('email')} placeholder="placement@college.edu.in" />
                  </Field>
                  <Field id="mobile" label="Mobile">
                    <input id="mobile" type="tel" className="field" required autoComplete="tel" value={form.mobile} onChange={set('mobile')} placeholder="+91 98765 43210" />
                  </Field>
                </Group>

                <Group title="Your college">
                  <Field id="institutionName" label="College name" className="sm:col-span-2">
                    <input id="institutionName" className="field" required autoComplete="organization" value={form.institutionName} onChange={set('institutionName')} />
                  </Field>
                  <Field id="city" label="City">
                    <input id="city" className="field" required autoComplete="address-level2" value={form.city} onChange={set('city')} />
                  </Field>
                  <Field id="state" label="State">
                    <input id="state" className="field" required autoComplete="address-level1" value={form.state} onChange={set('state')} />
                  </Field>
                  <Field id="website" label="Website (optional)" className="sm:col-span-2">
                    <input id="website" className="field" inputMode="url" value={form.website} onChange={set('website')} placeholder="college.edu.in" />
                  </Field>
                </Group>

                <Group title="Students">
                  <Field id="studentStrength" label="How many students">
                    <select id="studentStrength" className="field" value={form.studentStrength} onChange={set('studentStrength')}>
                      {formConfig.studentStrengthOptions.map((opt) => (
                        <option key={opt}>{opt}</option>
                      ))}
                    </select>
                  </Field>
                  <Field id="timeline" label="When would you like to start">
                    <select id="timeline" className="field" value={form.timeline} onChange={set('timeline')}>
                      {formConfig.timelineOptions.map((opt) => (
                        <option key={opt}>{opt}</option>
                      ))}
                    </select>
                  </Field>
                  <Field id="branches" label="Departments (optional)">
                    <input id="branches" className="field" value={form.branches} onChange={set('branches')} placeholder="Computer science, IT, all departments" />
                  </Field>
                  <Field id="batches" label="Years or batches (optional)">
                    <input id="batches" className="field" value={form.batches} onChange={set('batches')} placeholder="Third and final year" />
                  </Field>
                </Group>

                <fieldset className="border-t border-border pt-6">
                  <legend className="float-left mb-5 w-full text-[13px] font-medium text-muted-foreground">What you would like help with</legend>
                  <div className="clear-left grid grid-cols-2 gap-2">
                    {formConfig.partnershipObjectives.map((obj) => {
                      const on = form.objectives.includes(obj);
                      return (
                        <label
                          key={obj}
                          className={`flex min-h-[3.25rem] cursor-pointer select-none items-center gap-3 rounded-xl border px-3.5 py-2.5 text-[14px] leading-snug text-foreground transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring ${
                            on ? 'border-foreground bg-foreground/[0.04]' : 'border-input hover:border-foreground/50'
                          }`}
                        >
                          <input type="checkbox" className="sr-only" checked={on} onChange={() => toggleObjective(obj)} />
                          <span
                            aria-hidden
                            className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors ${
                              on ? 'border-foreground bg-foreground text-background' : 'border-input'
                            }`}
                          >
                            {on && <Check className="h-3 w-3" strokeWidth={3} />}
                          </span>
                          {obj}
                        </label>
                      );
                    })}
                  </div>
                  <div className="mt-6">
                    <Field id="additionalNotes" label="Anything else (optional)">
                      <textarea
                        id="additionalNotes"
                        rows={4}
                        className="field leading-relaxed"
                        value={form.additionalNotes}
                        onChange={set('additionalNotes')}
                        placeholder="Semester dates, online or on campus, specific goals for your students."
                      />
                    </Field>
                  </div>
                </fieldset>

                <div className="space-y-5 border-t border-border pt-6">
                  <label className="flex cursor-pointer items-start gap-3 text-[14px] leading-relaxed text-muted-foreground">
                    <input
                      type="checkbox"
                      required
                      checked={form.consent}
                      onChange={(e) => setForm((prev) => ({ ...prev, consent: e.target.checked }))}
                      className="mt-1 h-4 w-4 shrink-0 accent-foreground"
                    />
                    <span>I represent this college and agree to RMS Careers contacting me about working together.</span>
                  </label>

                  {submitError && (
                    <div role="alert" className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-[14px] text-foreground">
                      <p className="font-medium">{submission.failureTitle}</p>
                      <p>{submitError}</p>
                      {Object.keys(fieldErrors).length > 0 && (
                        <ul className="list-disc pl-5 text-muted-foreground">
                          {Object.entries(fieldErrors).map(([field, message]) => (
                            <li key={field}>{message}</li>
                          ))}
                        </ul>
                      )}
                      <p className="text-muted-foreground">
                        Or email{' '}
                        <a className="font-medium text-foreground underline" href={`mailto:${submission.fallbackContactEmail}`}>
                          {submission.fallbackContactEmail}
                        </a>
                        .
                      </p>
                    </div>
                  )}

                  <button type="submit" disabled={loading || !form.consent} className="btn-solid w-full disabled:pointer-events-none disabled:opacity-40 sm:w-auto">
                    {loading ? 'Sending…' : 'Send enquiry'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
