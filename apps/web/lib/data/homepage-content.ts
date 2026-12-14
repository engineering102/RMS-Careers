/**
 * RMS Careers homepage copy. Components only lay it out.
 *
 * Writing rules for this file: plain, specific sentences a college principal would say out loud.
 * No slogans, no label chips, no invented numbers, no pricing (CLAUDE.md guardrails 4 and 5).
 */

import { TUTOR_PORTAL_LIVE, TUTOR_PORTAL_URL } from './portals';

export interface CtaButton {
  label: string;
  href: string;
}

export interface Photo {
  src: string;
  alt: string;
  caption: string;
}

export interface Screen {
  src: string;
  alt: string;
  /** Path shown in the browser frame above the screenshot. */
  address: string;
  /** The same screen captured at phone width (390px), shown in a phone frame below 768px. */
  phoneSrc: string;
}

// Hero. The headline is split so "offer letter" can be set in italic.
export const heroContent = {
  headline: { before: 'From classroom to ', emphasis: 'offer letter', after: ': a career readiness program your college runs.' },
  description:
    "Curriculum, DSA practice, live classes and interview prep, with every student's progress visible to your faculty.",
  primaryCta: { label: 'Bring RMS to your college', href: '#partner' } satisfies CtaButton,
  secondaryCta: { label: 'Student login', href: 'https://student.rms-careers.com' } satisfies CtaButton,
  screen: {
    src: '/images/homepage/tour/01-overview.webp',
    alt: 'The RMS student portal home screen: the next quiz, XP, streak, problems solved and what is due this week',
    address: 'student.rms-careers.com/overview',
    phoneSrc: '/images/homepage/tour/phone-01-overview.webp'
  } satisfies Screen
};

// Product tour: one step per portal screen, in the order a college would follow a student's week.
export const tourContent = {
  headline: 'What students and faculty see every day',
  intro:
    'The syllabus covers theory and exams. Placement interviews ask for live problem solving, a project you can explain and a resume that gets shortlisted. This is where students practise that, and where your college watches it happen.',
  note: 'Screens from the RMS portal, shown with demo data.',
  steps: [
    {
      id: 'overview',
      short: 'Home',
      title: 'A home screen that says what is next',
      body: 'Each student opens the portal to the next lecture, quiz or project, their streak and XP, and everything due this week.',
      screen: heroContent.screen
    },
    {
      id: 'curriculum',
      short: 'Curriculum',
      title: 'The curriculum, week by week',
      body: 'Lectures, notes, quizzes and projects are laid out by week, with the deadlines your college agrees to. Students see exactly where they are.',
      screen: {
        src: '/images/homepage/tour/02-curriculum.webp',
        alt: 'A batch curriculum timeline with the current week, its lectures and completion progress',
        address: 'student.rms-careers.com/batches',
        phoneSrc: '/images/homepage/tour/phone-02-curriculum.webp'
      }
    },
    {
      id: 'dsa',
      short: 'DSA',
      title: 'DSA practice, one pattern at a time',
      body: 'The Pattern Path runs for 26 weeks. Each week opens with the signal, the core move and the usual trap, then climbs from a warm-up to interview-level problems.',
      screen: {
        src: '/images/homepage/tour/03-pattern-path.webp',
        alt: 'The Pattern Path DSA sheet: week one pattern card and its problems with difficulty and progress',
        address: 'student.rms-careers.com/dsa/pattern-path',
        phoneSrc: '/images/homepage/tour/phone-03-pattern-path.webp'
      }
    },
    {
      id: 'live',
      short: 'Live classes',
      title: 'Live classes, with attendance taken for you',
      body: 'Classes run on Zoom. Attendance comes back on its own: who joined, for how long, and who missed, class by class.',
      screen: {
        src: '/images/homepage/tour/04-attendance.webp',
        alt: 'Attendance for a recurring live class: classes held, average attendance and present and absent counts per class',
        address: 'admin.rms-careers.com/live-lectures',
        phoneSrc: '/images/homepage/tour/phone-04-attendance.webp'
      }
    },
    {
      id: 'report',
      short: 'Report',
      title: 'A report your college can act on',
      body: 'Faculty and placement officers see engagement, lectures, DSA and quiz scores by batch, and which students need attention this week.',
      screen: {
        src: '/images/homepage/tour/05-college-report.webp',
        alt: 'College analytics: students, engagement, lectures completed, DSA solved, quiz attempts and students needing attention',
        address: 'admin.rms-careers.com/colleges',
        phoneSrc: '/images/homepage/tour/phone-05-college-report.webp'
      }
    }
  ] satisfies Array<{ id: string; short: string; title: string; body: string; screen: Screen }>
};

// The program, stage by stage
export const journeyContent = {
  headline: 'How the six months run',
  description:
    'The program moves through five stages. They overlap, so in most weeks a student is learning something new, practising problems and working on a project at the same time.',
  stages: [
    {
      id: '01',
      title: 'Career foundations',
      description: 'Where each student is starting from, what roles exist, and a plan for the six months.',
      topics: ['Career awareness', 'Programming fundamentals', 'Learning roadmaps']
    },
    {
      id: '02',
      title: 'Technical development',
      description: 'Problem solving by pattern, with complexity analysis, in Python or Java.',
      topics: ['DSA', 'Core CS subjects', 'Development basics', 'Git and GitHub']
    },
    {
      id: '03',
      title: 'Projects and portfolio',
      description: 'Students build working applications in teams, using Git, and present them.',
      topics: ['Team projects', 'GitHub portfolio', 'Project presentation']
    },
    {
      id: '04',
      title: 'Interview preparation',
      description: 'Resume and LinkedIn reviews, aptitude practice and one-on-one mock interviews.',
      topics: ['Resume', 'LinkedIn', 'Aptitude', 'Communication', 'Mock interviews']
    },
    {
      id: '05',
      title: 'Placement season',
      description: 'Company-specific preparation and help with applications during placement drives.',
      topics: ['Company preparation', 'Applications', 'Interview support']
    }
  ]
};

// What a week looks like
export const deliveryContent = {
  headline: 'What happens each week',
  items: [
    { title: 'Live classes', detail: 'Taught by working software engineers. Students ask questions as they go.' },
    { title: 'Assignments', detail: 'Coding problems set after each class, checked and reviewed.' },
    { title: 'Project work', detail: 'Ongoing team projects kept in GitHub repositories.' },
    { title: 'Mentorship', detail: 'Doubt-clearing sessions and code reviews with a tutor.' },
    { title: 'Career preparation', detail: 'Resume reviews, aptitude practice and mock interviews.' }
  ],
  format:
    'Classes run online by default. Colleges that prefer it can have sessions on campus, or a mix of both.',
  portal:
    'Students follow their work in the RMS Student Portal: assignments, solved problems, streaks and their batch leaderboard. Tutors and the college see the same progress from their own logins.'
};

// Origin and photos
export const classroomContent = {
  headline: 'Where RMS started',
  narrative: [
    'RMS Careers started with teaching in college classrooms. Semester after semester, we saw capable students reach placement season unsure how to approach a coding interview.',
    'The program is what we built in response. It runs for six months, fits around the academic calendar, and keeps the same tutors with a batch from start to finish.'
  ],
  photos: [
    {
      src: '/images/homepage/classroom/classroom04.jpeg',
      alt: 'Students working on laptops in a classroom during an RMS session',
      caption: 'A live session at a partner college.'
    },
    {
      src: '/images/homepage/rms-in-action/rms-in-action01.jpeg',
      alt: 'A full classroom of students with laptops listening to an RMS tutor',
      caption: 'Every student works on their own laptop during sessions.'
    },
    {
      src: '/images/homepage/classroom/classroom02.jpeg',
      alt: 'An RMS tutor explaining a concept at the front of a classroom',
      caption: 'Breaking a problem down before anyone writes code.'
    },
    {
      src: '/images/homepage/workshops/workshop01.jpeg',
      alt: 'Students at a placement preparation workshop',
      caption: 'A placement preparation workshop.'
    }
  ] satisfies Photo[]
};

// FAQ
export const faqContent = {
  headline: 'Questions colleges ask',
  faqs: [
    {
      question: 'Which students is this for?',
      answer:
        'Students in any year who are aiming for a career in tech. The college decides which departments and batches take part.'
    },
    {
      question: 'How does a partnership start?',
      answer:
        'We meet the college leadership and the training and placement team, agree the batches and calendar, and sign an MoU. We then run the program for those batches: classes, projects, mentorship and progress reports.'
    },
    {
      question: 'Can a student join on their own?',
      answer: 'No. We only work through colleges, with whole batches. There are no individual courses for sale.'
    },
    {
      question: 'Are classes online or on campus?',
      answer:
        'Online by default, with on-campus or hybrid sessions if the college prefers. Tutors run coding labs and small-group code reviews either way.'
    },
    {
      question: 'How does the college see progress?',
      answer: TUTOR_PORTAL_LIVE
        ? `Each role has its own portal. Tutors review submissions at ${new URL(TUTOR_PORTAL_URL).host}, and the college manages batches and reports at admin.rms-careers.com.`
        : 'Each role has its own portal. Tutors review submissions in a tutor workspace, and the college manages batches and reports at admin.rms-careers.com.'
    },
    {
      question: 'What happens after we send an enquiry?',
      answer:
        'We look at your college, the number of students and your timeline, then contact you to arrange a call.'
    }
  ]
};

// Partnership enquiry
export const partnerEnquiryContent = {
  headline: 'Tell us about your college',
  description:
    "Share a few details and we will get in touch to understand what your students need and how the program could fit your calendar.",
  formConfig: {
    studentStrengthOptions: [
      'Under 200 Students',
      '200 – 500 Students',
      '500 – 1,000 Students',
      '1,000+ Students'
    ],
    partnershipObjectives: [
      'Technical Development',
      'Project Development',
      'Career Preparation',
      'Job Preparation',
      'Mentorship / Live Sessions',
      'Other'
    ],
    timelineOptions: [
      'Immediately',
      'Within 1 month',
      'Within 3 months',
      'Within 6 months',
      'Next academic year',
      'Just exploring'
    ]
  },
  // Shown only after the enquiry was actually delivered / when delivery failed (no simulated success).
  submission: {
    successTitle: 'Partnership Inquiry Received',
    failureTitle: 'We could not submit your enquiry',
    failureMessage:
      'Your enquiry was not delivered. Please try again in a few minutes, or email us directly and we will respond.',
    // Partnerships inbox, shown only when delivery fails.
    fallbackContactEmail: 'partnerships@rms-careers.com',
    rateLimitedMessage: 'Too many enquiries from this connection. Please wait a minute and try again.'
  }
};
