// Deterministic, Unified Tagging Taxonomy & Prompt Profile for The Archivist
// Controls canonical erotica archive vocabulary, alias mapping, banned tags,
// custom LLM instructions, and one-click library-wide tag normalization.

import type { Story, TaggingProfile } from '../types/archive';

export interface CanonicalTagCategory {
  id: string;
  label: string;
  tags: string[];
}

export const CANONICAL_TAG_CATEGORIES: CanonicalTagCategory[] = [
  {
    id: 'pairing',
    label: 'Pairing & POV',
    tags: [
      'F/M',
      'F/F',
      'M/M',
      'FFM',
      'MMF',
      'Group',
      'Solo',
      'First Person',
    ],
  },
  {
    id: 'power',
    label: 'Power Dynamic',
    tags: [
      'Femdom',
      'Maledom',
      'Gentle Dom',
      'Soft Femdom',
      'Switch',
      'Submissive Male',
      'Submissive Female',
      'Dominant Woman',
      'BDSM',
      'Master/Slave',
      'Mistress',
      'Pet Play',
      'Humiliation',
      'Degradation',
      'Praise Kink',
      'Teasing',
      'Denial',
      'Control',
      'Blackmail',
      'Hypnosis',
      'Mind Control',
      'Sissification',
      'Forced Fem',
    ],
  },
  {
    id: 'fetish',
    label: 'Kinks & Fetishes',
    tags: [
      'Foot Fetish',
      'Foot Worship',
      'Trampling',
      'Sock Fetish',
      'Shoe Worship',
      'Heels',
      'Stockings',
      'Pantyhose',
      'Boot Worship',
      'Body Worship',
      'Ass Worship',
      'Facesitting',
      'Smothering',
      'Spanking',
      'Bondage',
      'Whip/Impact',
      'Chastity',
      'Pegging',
      'Crossdressing',
      'Lingerie',
      'Latex/Leather',
      'Uniform',
      'Size Difference',
      'Giantess',
      'Age Play',
      'ABDL',
      'Diaper',
      'Regression',
      'Lactation',
      'Pregnancy',
      'Tickling',
      'Sweat/Scent',
      'Armpit',
      'Transformation',
      'Gender Bender',
      'Body Swap',
      'Exhibitionism',
      'Voyeurism',
      'Public',
      'Cuckold',
      'Netorare',
      'Sharing',
      'Cheating',
    ],
  },
  {
    id: 'acts',
    label: 'Acts & Focus',
    tags: [
      'Oral',
      'Anal',
      'Handjob',
      'Footjob',
      'Creampie',
      'Edging',
      'Orgasm Control',
      'Squirting',
      'Rough',
      'Sensual',
      'Slow Burn',
      'Romantic',
      'First Time',
      'Virgin',
      'Massage',
      'Roleplay',
      'Story-Driven',
    ],
  },
  {
    id: 'tropes',
    label: 'Roles & Tropes',
    tags: [
      'Boss/Employee',
      'Teacher/Student',
      'Coworker',
      'Roommates',
      'Neighbors',
      'Friends to Lovers',
      'Enemies to Lovers',
      'Strangers',
      'Age Gap',
      'MILF',
      'Older Woman',
      'College',
      'Office',
      'Married',
      'Bully',
      'Nerd',
      'Shy Male',
      'Alpha Female',
      'Mean Girl',
      'Captive',
      'Bet/Dare',
      'Secret',
      'Bad Ending',
      'Permanent',
      'HEA',
    ],
  },
  {
    id: 'setting',
    label: 'Setting & Genre',
    tags: [
      'Contemporary',
      'Workplace',
      'School',
      'Home',
      'Hotel',
      'Fantasy',
      'Sci-Fi',
      'Magic',
      'Supernatural',
      'Historical',
      'Urban',
      'Slice of Life',
      'Dark',
      'Comedy',
      'Interactive',
    ],
  },
];

export const DEFAULT_CANONICAL_TAGS: string[] = Array.from(
  new Set(CANONICAL_TAG_CATEGORIES.flatMap((c) => c.tags))
);

// Maps messy / synonymous / shorthand labels to one canonical tag
export const DEFAULT_TAG_ALIASES: Record<string, string> = {
  feet: 'Foot Fetish',
  'foot play': 'Foot Fetish',
  'foot love': 'Foot Fetish',
  'footworship': 'Foot Worship',
  'worship feet': 'Foot Worship',
  'worshiping feet': 'Foot Worship',
  'female domination': 'Femdom',
  'female dominance': 'Femdom',
  'fdom': 'Femdom',
  'male domination': 'Maledom',
  'mdom': 'Maledom',
  'gentle femdom': 'Soft Femdom',
  'soft dom': 'Gentle Dom',
  'sub male': 'Submissive Male',
  'male sub': 'Submissive Male',
  'submissive man': 'Submissive Male',
  'sub female': 'Submissive Female',
  'female sub': 'Submissive Female',
  'domme': 'Dominant Woman',
  'femme domme': 'Dominant Woman',
  'domina': 'Mistress',
  'public humiliation': 'Humiliation',
  'verbal humiliation': 'Humiliation',
  'trample': 'Trampling',
  'face sitting': 'Facesitting',
  'smother': 'Smothering',
  'diaper changing': 'Diaper',
  'diapers': 'Diaper',
  'diapering': 'Diaper',
  'baby play': 'Age Play',
  'ageplay': 'Age Play',
  'adult baby': 'ABDL',
  'mommy dom': 'Age Play',
  'crossdress': 'Crossdressing',
  'cross-dressing': 'Crossdressing',
  'sissy': 'Sissification',
  'forced feminization': 'Forced Fem',
  'forced fem': 'Forced Fem',
  'feminization': 'Forced Fem',
  'body swap': 'Body Swap',
  'bodyswap': 'Body Swap',
  'gender swap': 'Gender Bender',
  'genderswap': 'Gender Bender',
  'tg': 'Gender Bender',
  'tftg': 'Transformation',
  'tf': 'Transformation',
  'magic transformation': 'Transformation',
  'nylon': 'Pantyhose',
  'nylons': 'Pantyhose',
  'high heels': 'Heels',
  'socks': 'Sock Fetish',
  'dirty socks': 'Sock Fetish',
  'boots': 'Boot Worship',
  'orgasm denial': 'Denial',
  'chastity cage': 'Chastity',
  'locked': 'Chastity',
  'ntr': 'Netorare',
  'cuck': 'Cuckold',
  'cuckolding': 'Cuckold',
  'age-gap': 'Age Gap',
  'older woman/younger man': 'Age Gap',
  'teacher student': 'Teacher/Student',
  'student teacher': 'Teacher/Student',
  'boss employee': 'Boss/Employee',
  'office romance': 'Office',
  'bad end': 'Bad Ending',
  'happy ending': 'HEA',
  'happily ever after': 'HEA',
  'noncon': 'Dark',
  'blowjob': 'Oral',
  'cunnilingus': 'Oral',
  'facefuck': 'Oral',
  'f/m': 'F/M',
  'm/f': 'F/M',
  'mf': 'F/M',
  'fm': 'F/M',
  'f/f': 'F/F',
  'ff': 'F/F',
  'lesbian': 'F/F',
  'm/m': 'M/M',
  'mm': 'M/M',
  'gay': 'M/M',
  'f/f/m': 'FFM',
  'm/m/f': 'MMF',
  'threesome': 'Group',
  'orgy': 'Group',
};

export const DEFAULT_BANNED_TAGS: string[] = [
  'erotica',
  'story',
  'stories',
  'adult',
  'fiction',
  'nsfw',
  'mature',
  'good',
  'interesting',
  'short',
  'long',
  'chapter',
  'part',
  'text',
  'book',
  'novel',
  'tale',
  'explicit',
  'sex',
  'sexy',
  'hot',
  'spicy',
  'love',
  'drama',
  'general',
  'other',
  'misc',
];

export const DEFAULT_PREVIEW_STYLE_PROMPT =
  'Write ONE short, complete, punchy spoiler-free sentence telling the entire premise: who the leads are, the setting/situation, and the main kink or dynamic. Never end with "..." or "—and...". No filler words.';

export const DEFAULT_CUSTOM_TAG_PROMPT =
  'Focus ONLY on the primary, unmistakable kinks, power dynamics, roles, and tropes central to the story. Do NOT tag passing one-line mentions. Always use the exact canonical tag names from the approved list so the whole library stays unified.';

export const DEFAULT_CANONICAL_GENRES: string[] = [
  'Contemporary',
  'Workplace',
  'College',
  'Fantasy',
  'Sci-Fi',
  'Supernatural',
  'Magic',
  'Historical',
  'Urban',
  'Slice of Life',
  'Drama',
  'Comedy',
  'Mystery',
  'Thriller',
  'Dark',
  'Interactive',
];

export const DEFAULT_CANONICAL_INTENSITIES: string[] = [
  'Mild',
  'Medium',
  'Intense',
];

export const DEFAULT_CANONICAL_ENDINGS: string[] = [
  'Permanent',
  'Free',
  'HEA',
  'Bad End',
  'Death',
  'Open',
];

const ENDING_LABEL_BY_ID: Record<string, string> = {
  permanent: 'Permanent',
  free: 'Free',
  hea: 'HEA',
  bad_end: 'Bad End',
  death: 'Death',
  open: 'Open',
};

const ENDING_ID_BY_LABEL: Record<string, string> = {
  permanent: 'permanent',
  free: 'free',
  hea: 'hea',
  'bad end': 'bad_end',
  bad_end: 'bad_end',
  'bad ending': 'bad_end',
  death: 'death',
  open: 'open',
  'open ending': 'open',
};

export function endingDisplayLabel(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  const mapped = ENDING_LABEL_BY_ID[trimmed.toLowerCase()];
  return mapped || trimmed;
}

export function endingValueToId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return ENDING_ID_BY_LABEL[trimmed.toLowerCase()] || trimmed;
}

export const DEFAULT_ENDING_DEFINITIONS: Record<string, string> = {
  Permanent: 'Main character stays permanently transformed, captive, locked, owned, shrunk, or stuck in the new state with no reversal or escape.',
  Free: 'Main character escapes, is released, breaks free, regains autonomy, or returns to normal life by the end.',
  HEA: 'Happily Ever After — warm, positive, consensual romantic or mutually satisfying ending where the leads end up genuinely happy together.',
  'Bad End': 'Unhappy, tragic, defeated, betrayed, ruined, or bleak outcome for the protagonist (without death).',
  Death: 'A main character dies or is killed in the ending.',
  Open: 'Truly ambiguous, unresolved, or cliffhanger ending where the final outcome is undecided. Do NOT pick Open just because the ending is quiet or short.',
};

export const DEFAULT_INTENSITY_DEFINITIONS: Record<string, string> = {
  Mild: 'Light teasing, romantic tension, subtle fetish cues, fade-to-black, or minimal explicit detail.',
  Medium: 'Clearly sexual or kinky with moderate explicit detail, teasing, or power play, without extreme acts or heavy darkness.',
  Intense: 'Highly explicit, hardcore, deeply consuming fetish/kink focus, heavy bondage/humiliation/roughness, or strong emotional/dark weight.',
};

export const DEFAULT_GENRE_DEFINITIONS: Record<string, string> = {
  Contemporary: 'Modern everyday realistic setting with no magic or sci-fi elements.',
  Workplace: 'Set mainly at a job, office, company, shop, or professional environment.',
  College: 'Set on a university/college campus, dorms, or featuring college students.',
  Fantasy: 'Secondary world, medieval/mythic setting, elves, monsters, or fantasy adventure.',
  'Sci-Fi': 'Futuristic technology, space, AI, robots, cybernetics, or speculative science.',
  Supernatural: 'Ghosts, vampires, demons, spirits, curses, or paranormal beings in any era.',
  Magic: 'Spells, potions, witches, artifacts, or magical transformation driving the plot.',
  Historical: 'Set in a distinct past era before modern times.',
  Urban: 'City life, nightlife, apartments, clubs, or street-level modern atmosphere.',
  'Slice of Life': 'Low-stakes, everyday routine, character-focused moments without high drama.',
  Drama: 'Emotionally heavy conflicts, relationships, tension, or moral stakes.',
  Comedy: 'Humorous, playful, absurd, or lighthearted tone meant to amuse.',
  Mystery: 'Secrets, investigation, uncovering truth, or puzzling events.',
  Thriller: 'Suspense, danger, chase, blackmail, or high-tension stakes.',
  Dark: 'Bleak, sinister, morally grey, cruel, or psychologically heavy themes.',
  Interactive: 'Branching choose-your-own-adventure, second-person paths, or game-style story.',
};

export const DEFAULT_TAG_DEFINITIONS: Record<string, string> = {
  HEA: 'Happily Ever After — warm, positive, mutually happy ending between leads.',
  'Bad Ending': 'Bleak, tragic, defeated, or permanent-loss ending for the protagonist.',
  Permanent: 'A transformation, captivity, shrinkage, or status change that is permanent with no reversal.',
  Femdom: 'Woman holds clear sexual or psychological dominance and control over a submissive partner.',
  'Soft Femdom': 'Gentle, affectionate, playful, or caring female dominance rather than harsh cruelty.',
  'Gentle Dom': 'Supportive, warm, reassuring dominant partner using praise or tender control.',
  Maledom: 'Man holds clear sexual or psychological dominance and control over a submissive partner.',
  'Foot Fetish': 'Feet are a central erotic focus of the story, not a passing mention.',
  'Foot Worship': 'Active kissing, licking, massaging, smelling, or serving someone’s feet as devotion.',
  Trampling: 'Standing, stepping, or walking on a submissive partner’s body.',
  Facesitting: 'Sitting on a partner’s face for worship, control, or smothering.',
  Smothering: 'Restricted breathing or deliberate pressure over a partner’s face/nose/mouth.',
  Netorare: 'NTR — a partner cheats, is seduced, or is stolen away while causing betrayal or anguish.',
  Cuckold: 'A partner knowingly watches, hears, or knows their spouse/partner is with someone else.',
  Sharing: 'Consensual sharing of a partner with others without betrayal.',
  Cheating: 'Infidelity behind a partner’s back (not consensual sharing).',
  ABDL: 'Adult Baby / Diaper Lover themes explicitly central to the story.',
  'Age Play': 'Consensual adult roleplay involving younger/caretaker dynamics.',
  Regression: 'Mentally or physically becoming younger, helpless, or childlike in a fictional trope.',
  'Forced Fem': 'Involuntary or pressured feminization, lingerie, or crossdressing.',
  Sissification: 'Feminization paired with humiliation, teasing, or submissive training.',
  Crossdressing: 'Voluntary wearing of clothes associated with another gender.',
  'Body Swap': 'Two characters exchange bodies.',
  'Gender Bender': 'A character’s physical sex or gender changes (TG/TFTG).',
  Transformation: 'Major physical change (size, species, age, body, or inanimate).',
  Giantess: 'A woman grows huge or a man shrinks tiny; extreme size difference.',
  Denial: 'Deliberately withholding orgasm or preventing climax.',
  Edging: 'Repeatedly bringing someone to the brink of orgasm without letting them finish.',
  'Orgasm Control': 'One partner dictates when, how, or if the other may climax.',
  Chastity: 'Physical chastity device/cage or strict locked abstinence.',
  Humiliation: 'Deliberate embarrassment, mocking, or teasing designed to lower pride.',
  Degradation: 'Harsh verbal belittling, objectification, or treating a partner as beneath them.',
  'Praise Kink': 'Strong erotic focus on compliments, approval, and being called a good boy/girl.',
  Blackmail: 'Coercion using secrets, leverage, or threats to force compliance.',
  Hypnosis: 'Trance, suggestion, or hypnotic conditioning used to control behavior.',
  'Mind Control': 'Supernatural, sci-fi, or magical overriding of a character’s free will.',
  'Slow Burn': 'Gradual buildup of tension and desire over a long stretch before explicit payoff.',
  Public: 'Sexual or fetish acts done in public or semi-public places with risk of being seen.',
  Exhibitionism: 'Arousal from deliberately exposing oneself or being watched.',
  Voyeurism: 'Arousal from secretly watching others without being noticed.',
  'Age Gap': 'Significant adult age difference central to the dynamic.',
  Dark: 'Cruel, bleak, oppressive, or psychologically intense themes.',
};

export function sanitizeDefinitionMap(
  raw: unknown,
  maxEntries = 200,
  maxLen = 280
): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= maxEntries) break;
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const ck = String(k || '').trim().slice(0, 80);
    const cv = String(v || '').trim().slice(0, maxLen);
    if (ck && cv) {
      out[ck] = cv;
      count++;
    }
  }
  return out;
}

export const DEFAULT_TAGGING_PROFILE: TaggingProfile = {
  canonicalTags: DEFAULT_CANONICAL_TAGS,
  canonicalGenres: DEFAULT_CANONICAL_GENRES,
  canonicalIntensities: DEFAULT_CANONICAL_INTENSITIES,
  canonicalEndings: DEFAULT_CANONICAL_ENDINGS,
  endingDefinitions: DEFAULT_ENDING_DEFINITIONS,
  intensityDefinitions: DEFAULT_INTENSITY_DEFINITIONS,
  genreDefinitions: DEFAULT_GENRE_DEFINITIONS,
  tagDefinitions: DEFAULT_TAG_DEFINITIONS,
  aliases: DEFAULT_TAG_ALIASES,
  bannedTags: DEFAULT_BANNED_TAGS,
  strictMode: true,
  strictGenres: true,
  strictIntensity: true,
  strictEnding: true,
  minTags: 4,
  maxTags: 7,
  maxGenres: 2,
  previewMaxChars: 145,
  previewStylePrompt: DEFAULT_PREVIEW_STYLE_PROMPT,
  customPrompt: DEFAULT_CUSTOM_TAG_PROMPT,
  temperature: 0,
  includeMeta: true,
};

export function toCleanTagCase(raw: string): string {
  const cleaned = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ');
  if (!cleaned) return '';
  // Preserve known uppercase acronyms/pairings
  const upperCheck = cleaned.toUpperCase();
  if (
    ['F/M', 'F/F', 'M/M', 'FFM', 'MMF', 'BDSM', 'ABDL', 'MILF', 'HEA', 'POV', 'Sci-Fi'].includes(
      upperCheck
    ) ||
    upperCheck === 'SCI-FI'
  ) {
    return upperCheck === 'SCI-FI' ? 'Sci-Fi' : upperCheck;
  }
  // Keep user-supplied canonical casing when already mixed case (e.g. "iPhone")
  if (cleaned !== cleaned.toLowerCase() && cleaned !== cleaned.toUpperCase()) {
    return cleaned;
  }
  return cleaned
    .toLowerCase()
    .replace(/\b([a-z])/g, (ch) => ch.toUpperCase());
}

/** Resolves a single raw tag deterministically against aliases, canonical list, and banned list. */
export function resolveCanonicalTag(
  rawTag: string,
  profile: TaggingProfile
): string | null {
  const cleaned = String(rawTag || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ');
  if (cleaned.length < 2 || cleaned.length > 40) return null;

  const bannedSet = new Set(profile.bannedTags.map((t) => t.trim().toLowerCase()));
  const low = cleaned.toLowerCase();
  if (bannedSet.has(low)) return null;

  // Build lowercase alias lookup safely (avoid prototype keys)
  const aliasKeys = Object.keys(profile.aliases || {});
  for (const k of aliasKeys) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (k.trim().toLowerCase() === low) {
      const mapped = String(profile.aliases[k] || '').trim();
      if (!mapped) return null;
      if (bannedSet.has(mapped.toLowerCase())) return null;
      return matchCanonicalCase(mapped, profile.canonicalTags) || toCleanTagCase(mapped);
    }
  }

  const exactCanonical = matchCanonicalCase(cleaned, profile.canonicalTags);
  if (exactCanonical) return exactCanonical;

  if (profile.strictMode) {
    // Allow subtle plural/hyphen normalization before rejecting
    const stripped = low.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
    for (const canon of profile.canonicalTags) {
      const cl = canon.trim().toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
      if (cl === stripped || cl === `${stripped}s` || `${cl}s` === stripped) {
        return canon;
      }
    }
    return null;
  }

  return toCleanTagCase(cleaned);
}

function matchCanonicalCase(candidate: string, canonicalTags: string[]): string | null {
  const low = candidate.trim().toLowerCase();
  for (const c of canonicalTags) {
    if (c.trim().toLowerCase() === low) return c.trim();
  }
  return null;
}

/** Deterministically normalizes, deduplicates, filters, and caps a list of tags using the profile. */
export function normalizeTagsWithProfile(
  rawTags: string[],
  profile: TaggingProfile,
  options?: { allowNonCanonical?: boolean; maxOverride?: number }
): string[] {
  const effectiveProfile = options?.allowNonCanonical
    ? { ...profile, strictMode: false }
    : profile;
  const max = options?.maxOverride ?? profile.maxTags;
  const seen = new Set<string>();
  const out: string[] = [];

  for (const t of rawTags) {
    const resolved = resolveCanonicalTag(t, effectiveProfile);
    if (!resolved) continue;
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
    if (out.length >= max) break;
  }
  return out;
}

/** Ensures a preview is a crisp, complete sentence without mid-word ellipsis truncation. */
export function cleanCompletePreview(raw: string, maxChars = 160): string {
  let s = String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^["']|["']$/g, '')
    .trim();
  if (!s) return '';

  // Remove trailing broken connectors like "—and...", ", and...", "..."
  s = s.replace(/\s*(?:[—–\-]+\s*and|,\s*and|\band|\bbut|\bwhile|\bwith|\bto|\bof|\bthe|\ba)?\s*(?:\.\.\.|…)+\s*$/i, '').trim();

  if (s.length <= maxChars) {
    if (!/[.!?؟。！]$/.test(s)) s += '.';
    return s;
  }

  // Prefer the last complete sentence boundary within maxChars
  const slice = s.slice(0, maxChars);
  const lastSentenceEnd = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
    slice.lastIndexOf('。'),
    slice.lastIndexOf('؟ ')
  );
  if (lastSentenceEnd >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, lastSentenceEnd + 1).trim();
  }

  // Otherwise drop cleanly to last clause/word boundary and close sentence properly (no "...")
  const lastPause = Math.max(slice.lastIndexOf('; '), slice.lastIndexOf(', '), slice.lastIndexOf(' '));
  let trimmed = (lastPause > 40 ? slice.slice(0, lastPause) : slice).replace(/[\s,;:—–\-]+$/, '').trim();
  if (!/[.!?؟。！]$/.test(trimmed)) trimmed += '.';
  return trimmed;
}

/** Matches a single value against an approved canonical list (case-insensitive, safe). */
export function resolveCanonicalFromList(
  rawValue: string | null | undefined,
  approvedList: string[],
  strict = true
): string | null {
  const cleaned = String(rawValue || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const low = cleaned.toLowerCase();
  const norm = low.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
  for (const item of approvedList) {
    const il = item.trim().toLowerCase();
    const inorm = il.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
    if (il === low || inorm === norm) return item.trim();
  }
  return strict ? null : toCleanTagCase(cleaned);
}

/** Normalizes a list of genres against the profile's canonicalGenres. */
export function normalizeGenresWithProfile(
  rawGenres: string[],
  profile: TaggingProfile,
  options?: { allowNonCanonical?: boolean; maxOverride?: number }
): string[] {
  const strict = options?.allowNonCanonical ? false : profile.strictGenres;
  const max = options?.maxOverride ?? profile.maxGenres ?? 3;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of rawGenres) {
    const resolved = resolveCanonicalFromList(g, profile.canonicalGenres, strict);
    if (!resolved) continue;
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
    if (out.length >= max) break;
  }
  return out;
}

export interface UnifyChange {
  storyId: string;
  title: string;
  before: string[];
  after: string[];
  genresBefore?: string[];
  genresAfter?: string[];
  intensityBefore?: string | null;
  intensityAfter?: string | null;
  endingBefore?: string | null;
  endingAfter?: string | null;
}

/** Computes offline deterministic unification changes across all stories (zero API calls). */
export function computeLibraryTagUnification(
  stories: Story[],
  profile: TaggingProfile,
  dropUnknownInStrict = false
): UnifyChange[] {
  const changes: UnifyChange[] = [];
  for (const s of stories) {
    const hasTags = s.tags && s.tags.length > 0;
    const hasGenres = s.genres && s.genres.length > 0;
    if (!hasTags && !hasGenres && !s.intensity && !s.endingType) continue;

    const normalizedTags = hasTags
      ? normalizeTagsWithProfile(s.tags, profile, {
          allowNonCanonical: !dropUnknownInStrict,
          maxOverride: Math.max(profile.maxTags, 12),
        })
      : [];
    const tagsChanged =
      hasTags &&
      (normalizedTags.length !== s.tags.length ||
        normalizedTags.some((t, idx) => t !== s.tags[idx]));

    const normalizedGenres = hasGenres
      ? normalizeGenresWithProfile(s.genres, profile, {
          allowNonCanonical: !dropUnknownInStrict,
          maxOverride: Math.max(profile.maxGenres, 6),
        })
      : [];
    const genresChanged =
      hasGenres &&
      (normalizedGenres.length !== s.genres.length ||
        normalizedGenres.some((g, idx) => g !== s.genres[idx]));

    let intensityAfter = s.intensity;
    let intensityChanged = false;
    if (s.intensity) {
      const matched = resolveCanonicalFromList(
        s.intensity,
        profile.canonicalIntensities,
        dropUnknownInStrict
      );
      if (matched !== s.intensity) {
        intensityAfter = matched;
        intensityChanged = true;
      }
    }

    let endingAfter = s.endingType;
    let endingChanged = false;
    if (s.endingType) {
      const display = endingDisplayLabel(s.endingType);
      const matched = resolveCanonicalFromList(
        display,
        profile.canonicalEndings,
        dropUnknownInStrict
      );
      const nextId = matched ? endingValueToId(matched) : null;
      if (nextId !== s.endingType) {
        endingAfter = nextId;
        endingChanged = true;
      }
    }

    if (tagsChanged || genresChanged || intensityChanged || endingChanged) {
      changes.push({
        storyId: s.id,
        title: s.title,
        before: s.tags || [],
        after: tagsChanged ? normalizedTags : s.tags || [],
        genresBefore: genresChanged ? s.genres : undefined,
        genresAfter: genresChanged ? normalizedGenres : undefined,
        intensityBefore: intensityChanged ? s.intensity : undefined,
        intensityAfter: intensityChanged ? intensityAfter : undefined,
        endingBefore: endingChanged ? s.endingType : undefined,
        endingAfter: endingChanged ? endingAfter : undefined,
      });
    }
  }
  return changes;
}
