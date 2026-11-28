export type RegistrationProgramCategoryId =
  | 'technology'
  | 'music'
  | 'digital-arts'
  | 'academic';

export interface RegistrationProgramCategory {
  id: RegistrationProgramCategoryId;
  label: string;
  tagline: string;
  tracks: string[];
  goalPlaceholder: string;
  suggestedGoals: string[];
}

export const REGISTRATION_PROGRAM_CATEGORIES: RegistrationProgramCategory[] = [
  {
    id: 'technology',
    label: 'Technology',
    tagline: 'Coding, web engineering, AI, data science, robotics & cybersecurity',
    tracks: [
      'Coding & Scratch (Kids & Beginners)',
      'Python & Data Science',
      'Full-Stack Web Development (React & Node)',
      'Mobile App Development (Flutter & React Native)',
      'Robotics & Embedded IoT',
      'Artificial Intelligence & Machine Learning',
      'Cybersecurity & Ethical Hacking',
    ],
    goalPlaceholder:
      'e.g. Build web or mobile applications, master Python and AI, or launch a software engineering career...',
    suggestedGoals: [
      'Build real-world web or mobile applications',
      'Master Python, data science & AI',
      'Explore robotics, hardware & cybersecurity',
      'Launch or advance a career in tech',
    ],
  },
  {
    id: 'music',
    label: 'Music',
    tagline: 'Piano, guitar, drums, vocal training, music theory & audio production',
    tracks: [
      'Piano & Keyboard Mastery',
      'Guitar, Violin & Drums',
      'Music Theory & Sight-Reading',
      'Vocal Coaching & Performance',
      'Songwriting & Digital Audio Production',
    ],
    goalPlaceholder:
      'e.g. Master piano or guitar, strengthen sight-reading and theory, prepare for ABRSM/MUSON exams, or produce songs...',
    suggestedGoals: [
      'Master an instrument (piano, guitar, violin, drums)',
      'Strengthen music theory & sight-reading',
      'Develop vocal performance & stage confidence',
      'Compose & produce original music tracks',
    ],
  },
  {
    id: 'digital-arts',
    label: 'Digital Arts',
    tagline: 'Graphic design, UI/UX, brand identity, 3D modeling & motion graphics',
    tracks: [
      'Graphic Design & Brand Identity',
      'UI/UX & Product Design',
      '3D Modeling & Motion Graphics',
      'Digital Illustration & Concept Art',
      'Video Editing & Creative Media Production',
    ],
    goalPlaceholder:
      'e.g. Build a design portfolio, learn UI/UX product design, create brand visuals, or animate in 3D...',
    suggestedGoals: [
      'Build a professional graphic & brand design portfolio',
      'Design intuitive digital products (UI/UX)',
      'Create motion graphics, 3D visuals & video edits',
      'Develop digital illustration & storytelling skills',
    ],
  },
  {
    id: 'academic',
    label: 'Academic',
    tagline: 'Mathematics, sciences, English mastery, research & exam preparation',
    tracks: [
      'Mathematics & Quantitative Logic',
      'English & Academic Writing',
      'Sciences (Physics, Chemistry & Biology)',
      'WAEC / NECO / IGCSE Preparation',
      'JAMB / UTME & University Readiness',
    ],
    goalPlaceholder:
      'e.g. Strengthen foundations in Mathematics and sciences, improve writing, or excel in certification exams...',
    suggestedGoals: [
      'Strengthen core academic foundations & grades',
      'Prepare thoroughly for national or international exams',
      'Improve analytical writing, research & reasoning',
      'Bridge knowledge gaps with structured mentorship',
    ],
  },
];

export const ALL_REGISTRATION_TRACKS: string[] = REGISTRATION_PROGRAM_CATEGORIES.flatMap(
  (c) => c.tracks
);

export function resolveProgramCategoryLabel(id: RegistrationProgramCategoryId): string {
  return REGISTRATION_PROGRAM_CATEGORIES.find((c) => c.id === id)?.label || 'General';
}

/**
 * Returns programme-neutral placeholder text and suggested goal chips tailored
 * to whichever programme categories the registrant selected across
 * Technology, Music, Digital Arts, and Academic.
 */
export function buildGoalGuidanceForPrograms(
  selectedCategories: RegistrationProgramCategoryId[]
): {
  placeholder: string;
  suggestedGoals: string[];
} {
  const unique = Array.from(new Set(selectedCategories));
  if (unique.length === 1) {
    const match = REGISTRATION_PROGRAM_CATEGORIES.find((c) => c.id === unique[0]);
    if (match) {
      return {
        placeholder: match.goalPlaceholder,
        suggestedGoals: match.suggestedGoals,
      };
    }
  }

  return {
    placeholder:
      'e.g. Develop practical skills, build a personal portfolio, prepare for exams, or advance your career...',
    suggestedGoals: [
      'Build practical mastery & a creative or technical portfolio',
      'Prepare for certifications, grades, or entrance exams',
      'Learn structured skills for personal growth & expression',
      'Advance academic or professional career readiness',
    ],
  };
}
