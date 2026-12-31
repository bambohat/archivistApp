// High-Precision Smart Multi-Part Series Detection Engine
// Links separate stories that belong to the same multi-part story (e.g., Literotica Pt 1 / Pt 2,
// URL slug sequences, or sequel parts WITHOUT "Part 1 / Part 2" in titles via character-name &
// opening/ending continuity). Strict guards prevent false links between unrelated stories.

import type { Story } from '../types/archive';
import { generateUUID } from './textTools';

export interface DetectedSeriesGroup {
  id: string;
  seriesTitle: string;
  reason: 'title' | 'url' | 'content' | 'mixed' | 'ai';
  confidence: 'high' | 'medium';
  confidenceScore?: number;
  aiReason?: string;
  members: Array<{
    story: Story;
    order: number;
    label: string;
    confidenceScore: number;
  }>;
}

export interface AmbiguousSeriesPair {
  storyA: Story;
  storyB: Story;
  sharedNames: string[];
  reason: string;
}

const ROMAN_MAP: Record<string, number> = {
  i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10,
  xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20,
};

const WORD_NUM_MAP: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12,
};

// Common capitalized words that are NOT character names
const COMMON_CAPS = new Set([
  'the', 'and', 'but', 'for', 'with', 'from', 'that', 'this', 'what', 'when', 'where', 'which',
  'while', 'after', 'before', 'about', 'into', 'over', 'under', 'then', 'than', 'they', 'them',
  'their', 'there', 'here', 'just', 'like', 'some', 'more', 'most', 'very', 'only', 'even', 'back',
  'down', 'still', 'also', 'well', 'much', 'many', 'both', 'each', 'such', 'have', 'been', 'were',
  'would', 'could', 'should', 'will', 'must', 'might', 'shall', 'does', 'done', 'made', 'said',
  'asked', 'told', 'went', 'came', 'took', 'gave', 'kept', 'felt', 'knew', 'thought', 'looked',
  'turned', 'started', 'began', 'eyes', 'head', 'hand', 'hands', 'face', 'voice', 'body', 'feet',
  'foot', 'legs', 'arms', 'back', 'door', 'room', 'floor', 'bed', 'wall', 'house', 'home', 'work',
  'night', 'morning', 'afternoon', 'evening', 'today', 'tomorrow', 'yesterday', 'week', 'month',
  'year', 'time', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'god', 'jesus', 'lord', 'hell', 'fuck', 'shit', 'damn', 'okay', 'yeah',
  'yes', 'please', 'thank', 'thanks', 'sorry', 'hello', 'hey', 'miss', 'mrs', 'master', 'mistress',
  'sir', 'madam', 'lady', 'goddess', 'queen', 'king', 'doctor', 'professor', 'aunt', 'uncle',
  'mom', 'dad', 'mother', 'father', 'sister', 'brother', 'chapter', 'part', 'book', 'story',
  'english', 'french', 'american', 'chinese', 'japanese', 'spanish', 'german', 'literotica',
  'deviantart', 'author', 'copyright', 'email', 'note', 'warning', 'trigger', 'summary', 'first',
  'second', 'third', 'last', 'next', 'once', 'twice', 'maybe', 'never', 'always', 'every',
  'someone', 'something', 'anything', 'nothing', 'everyone', 'everything', 'because', 'though',
  'although', 'until', 'since', 'really', 'suddenly', 'slowly', 'quickly', 'softly', 'quietly',
  'finally', 'almost', 'already', 'again', 'enough', 'without', 'within', 'through', 'between',
]);

const CONTINUATION_CUES_RE =
  /\b(previously|last time|continued from|continuation of|part two|part ii|picking up where|earlier in|in the previous|recap|sequel to|follows part|as we left)\b/i;

function cleanSiteSuffix(rawTitle: string): string {
  return rawTitle
    .replace(/\s*[-|–—]\s*(literotica(?:\.com)?|fetish|non-?consent|bds[mt]|loving wives|erotic couplings|deviantart|writing\.com|archive of our own|ao3|cnqueens|reddit).*$/i, '')
    .replace(/\s*\(\s*(?:commission|story|erotica|femdom|ff|f\/f|m\/f|m\/m|f\/m)\s*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeBase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, '')
    .replace(/[^a-z0-9\u0600-\u06FF\u4E00-\u9FFF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ParsedTitlePart {
  baseTitle: string;
  baseKey: string;
  partNumber: number | null;
  partLabel: string | null;
}

/** Extracts normalized base title & explicit part number (handles Pt/Ch/Book/Ep/Roman/numbers). */
export function parseTitlePartInfo(rawTitle: string): ParsedTitlePart {
  const cleaned = cleanSiteSuffix(rawTitle);

  const patterns: Array<{ re: RegExp; numFromMatch: (m: RegExpMatchArray) => number | null }> = [
    // "Title - Part 2", "Title: Ch. 03", "Title Pt 1", "Title Chapter Two"
    {
      re: /^(.*?)[\s:,\-–—(]*(?:part|pt\.?|chapter|ch\.?|chap\.?|book|bk\.?|episode|ep\.?|vol\.?|volume)\s*#?\s*(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|xx|xix|xviii|xvii|xvi|xv|xiv|xiii|xii|xi|ix|viii|vii|vi|iv|iii|ii|i|v)\s*\)?\s*$/i,
      numFromMatch: (m) => {
        const tok = m[2].toLowerCase();
        if (/^\d+$/.test(tok)) return parseInt(tok, 10);
        return WORD_NUM_MAP[tok] ?? ROMAN_MAP[tok] ?? null;
      },
    },
    // "Title (2)" or "Title [03]" or "Title #2"
    {
      re: /^(.*?)\s*(?:\((\d{1,3})\)|\[(\d{1,3})\]|#(\d{1,3}))\s*$/,
      numFromMatch: (m) => parseInt(m[2] || m[3] || m[4], 10),
    },
    // "Title - 02" or "Title 02" (only 2-digit or separated by dash to avoid years/ages)
    {
      re: /^(.*?)\s*(?:[-–—:]\s*0?(\d{1,2})|\s+(0[1-9]|[1-9]\d))\s*$/,
      numFromMatch: (m) => {
        const n = parseInt(m[2] || m[3], 10);
        return n >= 1 && n <= 60 ? n : null;
      },
    },
    // Trailing Roman numeral II, III, IV, V... (skip lone "I" unless explicit Part to avoid false matches)
    {
      re: /^(.*?)\s+[-–—:]?\s*(ii|iii|iv|vi|vii|viii|ix|x|xi|xii)\s*$/i,
      numFromMatch: (m) => ROMAN_MAP[m[2].toLowerCase()] ?? null,
    },
  ];

  for (const { re, numFromMatch } of patterns) {
    const m = cleaned.match(re);
    if (!m) continue;
    const base = m[1].replace(/[\s:,\-–—]+$/g, '').trim();
    const num = numFromMatch(m);
    const baseKey = normalizeBase(base);
    if (baseKey.length >= 4 && num !== null && num >= 1 && num <= 99) {
      return {
        baseTitle: base,
        baseKey,
        partNumber: num,
        partLabel: `Part ${num}`,
      };
    }
  }

  return {
    baseTitle: cleaned,
    baseKey: normalizeBase(cleaned),
    partNumber: null,
    partLabel: null,
  };
}

/** Extracts Literotica / web story base slug & numeric chapter suffix from source URLs. */
function parseUrlSlugSeries(urls: string[]): { slugBase: string; partNum: number } | null {
  for (const raw of urls) {
    try {
      const u = new URL(raw);
      const segments = u.pathname.split('/').filter(Boolean);
      const last = segments[segments.length - 1] || '';
      if (!last) continue;
      // Matches: my-story-ch-02, my-story-part-2, my-story-pt-3, my-story-02
      const m = last.toLowerCase().match(/^([a-z0-9-]{6,}?)(?:-(?:ch|chap|chapter|part|pt|ep|bk|book))?-0?(\d{1,3})$/);
      if (m) {
        const base = m[1].replace(/-+$/g, '');
        const num = parseInt(m[2], 10);
        if (base.length >= 6 && num >= 1 && num <= 99) {
          return { slugBase: `${u.hostname.replace(/^www\./, '')}:${base}`, partNum: num };
        }
      }
      // Also catch Literotica base story (part 1 often has no "-ch-01" suffix!)
      if (u.hostname.includes('literotica.com') && u.pathname.startsWith('/s/')) {
        const cleanSlug = last.toLowerCase().replace(/[^a-z0-9-]+/g, '');
        if (cleanSlug.length >= 6) {
          return { slugBase: `${u.hostname.replace(/^www\./, '')}:${cleanSlug}`, partNum: 1 };
        }
      }
    } catch {
      // ignore invalid url
    }
  }
  return null;
}

/** Extracts recurring capitalized character names (ignoring common words & sentence starts). */
function extractRecurringCharacterNames(text: string): Set<string> {
  const counts = new Map<string, number>();
  // Focus on first 18,000 chars for speed on huge archives
  const sample = (text || '').slice(0, 18000);
  // Match capitalized words that do NOT immediately follow sentence-ending punctuation
  const rx = /(?<![.!?:"'\n]\s)([A-Z][a-z]{2,15})\b/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(sample)) !== null) {
    const word = m[1];
    const low = word.toLowerCase();
    if (COMMON_CAPS.has(low)) continue;
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  const recurring = new Set<string>();
  counts.forEach((cnt, name) => {
    if (cnt >= 3) recurring.add(name);
  });
  return recurring;
}

function authorsConflict(a: Story, b: Story): boolean {
  const aa = normalizeBase(a.author || '');
  const bb = normalizeBase(b.author || '');
  if (!aa || !bb) return false;
  return aa !== bb && !aa.includes(bb) && !bb.includes(aa);
}

class UnionFind {
  parent: Map<string, string> = new Map();
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    const p = this.parent.get(x)!;
    if (p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export function detectSeriesGroups(
  stories: Story[],
  options?: { includeContentMatching?: boolean }
): { groups: DetectedSeriesGroup[]; ambiguousPairs: AmbiguousSeriesPair[] } {
  const includeContent = options?.includeContentMatching ?? true;
  const uf = new UnionFind();
  const reasonByEdge = new Map<string, Set<'title' | 'url' | 'content'>>();
  const partNumHint = new Map<string, number>();
  const baseTitleHint = new Map<string, string>();

  const addLink = (a: Story, b: Story, reason: 'title' | 'url' | 'content') => {
    uf.union(a.id, b.id);
    const key = [a.id, b.id].sort().join('::');
    const set = reasonByEdge.get(key) || new Set();
    set.add(reason);
    reasonByEdge.set(key, set);
  };

  // Pre-parse title & URL info
  const parsedById = new Map<string, ParsedTitlePart>();
  const urlById = new Map<string, { slugBase: string; partNum: number } | null>();

  for (const s of stories) {
    const p = parseTitlePartInfo(s.title);
    parsedById.set(s.id, p);
    if (p.partNumber !== null) {
      partNumHint.set(s.id, p.partNumber);
      baseTitleHint.set(s.id, p.baseTitle);
    }
    const u = parseUrlSlugSeries(s.sourceUrls || []);
    urlById.set(s.id, u);
    if (u && !partNumHint.has(s.id)) {
      partNumHint.set(s.id, u.partNum);
    }
  }

  // TIER 1A: Exact base-title matches with explicit Part/Ch/Number markers (or Part 1 bare title + Part 2)
  const byBaseKey = new Map<string, Story[]>();
  for (const s of stories) {
    const p = parsedById.get(s.id)!;
    const key = p.baseKey;
    // Strict guard: never link vague 1-word short titles like "Love", "Feet", "Home"
    const words = key.split(' ').filter(Boolean);
    if (key.length < 5 || (words.length < 2 && key.length < 9)) continue;
    const list = byBaseKey.get(key) || [];
    list.push(s);
    byBaseKey.set(key, list);
  }

  byBaseKey.forEach((bucket) => {
    if (bucket.length < 2) return;
    // Only link a title bucket if at least one story has an explicit part marker
    const hasExplicitPart = bucket.some((s) => parsedById.get(s.id)!.partNumber !== null);
    if (!hasExplicitPart) return;

    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        if (authorsConflict(bucket[i], bucket[j])) continue;
        // If bare title matched, ensure it's treated as Part 1 when no part number exists
        if (parsedById.get(bucket[i].id)!.partNumber === null && !partNumHint.has(bucket[i].id)) {
          partNumHint.set(bucket[i].id, 1);
        }
        if (parsedById.get(bucket[j].id)!.partNumber === null && !partNumHint.has(bucket[j].id)) {
          partNumHint.set(bucket[j].id, 1);
        }
        addLink(bucket[i], bucket[j], 'title');
      }
    }
  });

  // TIER 1B: Source URL Slug Sequence (catches Literotica parts EVEN when titles are completely different!)
  const bySlugBase = new Map<string, Story[]>();
  for (const s of stories) {
    const u = urlById.get(s.id);
    if (!u) continue;
    const list = bySlugBase.get(u.slugBase) || [];
    list.push(s);
    bySlugBase.set(u.slugBase, list);
  }

  bySlugBase.forEach((bucket) => {
    if (bucket.length < 2) return;
    // Require at least two distinct part numbers so duplicate imports of the same URL don't fake a series
    const distinctNums = new Set(bucket.map((s) => urlById.get(s.id)!.partNum));
    if (distinctNums.size < 2) return;

    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        if (authorsConflict(bucket[i], bucket[j])) continue;
        addLink(bucket[i], bucket[j], 'url');
      }
    }
  });

  // TIER 2: Content & Character Continuity (catches sequels with NO "Part 1 / Part 2"!)
  const ambiguousPairs: AmbiguousSeriesPair[] = [];
  if (includeContent && stories.length >= 2) {
    // Only compare stories sharing the SAME non-empty author OR inside the SAME folder (keeps accuracy high & O(N) fast!)
    const candidateBuckets = new Map<string, Story[]>();
    for (const s of stories) {
      const authorKey = normalizeBase(s.author || '');
      if (authorKey && authorKey !== 'unknown') {
        const k = `author:${authorKey}`;
        const list = candidateBuckets.get(k) || [];
        list.push(s);
        candidateBuckets.set(k, list);
      }
    }

    const nameCache = new Map<string, Set<string>>();
    const getNames = (s: Story) => {
      if (!nameCache.has(s.id)) nameCache.set(s.id, extractRecurringCharacterNames(s.content));
      return nameCache.get(s.id)!;
    };

    const checkedPairs = new Set<string>();
    candidateBuckets.forEach((bucket) => {
      if (bucket.length < 2 || bucket.length > 60) return;
      for (let i = 0; i < bucket.length; i++) {
        for (let j = i + 1; j < bucket.length; j++) {
          const a = bucket[i];
          const b = bucket[j];
          if (uf.find(a.id) === uf.find(b.id)) continue;
          const pk = [a.id, b.id].sort().join('::');
          if (checkedPairs.has(pk)) continue;
          checkedPairs.add(pk);

          const namesA = getNames(a);
          const namesB = getNames(b);
          if (namesA.size < 2 || namesB.size < 2) continue;

          const shared: string[] = [];
          namesA.forEach((n) => {
            if (namesB.has(n)) shared.push(n);
          });
          if (shared.length < 2) continue;

          const unionSize = namesA.size + namesB.size - shared.length;
          const jaccard = unionSize > 0 ? shared.length / unionSize : 0;
          const aStartsCue = CONTINUATION_CUES_RE.test(a.content.slice(0, 600));
          const bStartsCue = CONTINUATION_CUES_RE.test(b.content.slice(0, 600));

          // Auto-link ONLY at very high confidence: >= 3 shared rare names & high overlap,
          // OR >= 2 shared rare names + explicit continuation opening cue!
          if ((shared.length >= 3 && jaccard >= 0.42) || (shared.length >= 2 && (aStartsCue || bStartsCue))) {
            addLink(a, b, 'content');
            if (bStartsCue && !aStartsCue) {
              if (!partNumHint.has(a.id)) partNumHint.set(a.id, 1);
              if (!partNumHint.has(b.id)) partNumHint.set(b.id, 2);
            } else if (aStartsCue && !bStartsCue) {
              if (!partNumHint.has(b.id)) partNumHint.set(b.id, 1);
              if (!partNumHint.has(a.id)) partNumHint.set(a.id, 2);
            }
          } else if (shared.length >= 2 && jaccard >= 0.25 && ambiguousPairs.length < 25) {
            ambiguousPairs.push({
              storyA: a,
              storyB: b,
              sharedNames: shared.slice(0, 5),
              reason: `Same author & shared characters: ${shared.slice(0, 4).join(', ')}`,
            });
          }
        }
      }
    });
  }

  // Materialize connected components with >= 2 stories
  const components = new Map<string, Story[]>();
  for (const s of stories) {
    const root = uf.find(s.id);
    const list = components.get(root) || [];
    list.push(s);
    components.set(root, list);
  }

  const groups: DetectedSeriesGroup[] = [];
  components.forEach((members) => {
    if (members.length < 2) return;

    // Sort members by explicit part number -> createdAt -> title
    members.sort((a, b) => {
      const na = partNumHint.get(a.id) ?? 9999;
      const nb = partNumHint.get(b.id) ?? 9999;
      if (na !== nb) return na - nb;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.title.localeCompare(b.title);
    });

    const reasons = new Set<'title' | 'url' | 'content'>();
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const key = [members[i].id, members[j].id].sort().join('::');
        const set = reasonByEdge.get(key);
        if (set) set.forEach((r) => reasons.add(r));
      }
    }

    const reason: DetectedSeriesGroup['reason'] =
      reasons.size > 1 ? 'mixed' : reasons.has('url') ? 'url' : reasons.has('title') ? 'title' : 'content';
    const confidence: DetectedSeriesGroup['confidence'] =
      reason === 'content' ? 'medium' : 'high';

    const chosenSeriesTitle =
      members.map((m) => baseTitleHint.get(m.id)).find(Boolean) ||
      cleanSiteSuffix(members[0].title);

    groups.push({
      id: generateUUID(),
      seriesTitle: chosenSeriesTitle.slice(0, 120),
      reason,
      confidence,
      members: members.map((story, idx) => ({
        story,
        order: idx + 1,
        label: `Part ${partNumHint.get(story.id) ?? idx + 1}`,
        confidenceScore: reason === 'content' ? 80 : 96,
      })),
    });
  });

  groups.sort((a, b) => b.members.length - a.members.length || a.seriesTitle.localeCompare(b.seriesTitle));
  return { groups, ambiguousPairs };
}

const HOOK_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'her', 'his', 'she', 'him',
  'they', 'them', 'their', 'about', 'after', 'before', 'while', 'when', 'where', 'over',
  'under', 'who', 'gets', 'get', 'has', 'have', 'had', 'been', 'being', 'will', 'would',
  'young', 'woman', 'man', 'girl', 'boy', 'story', 'finds', 'starts', 'begins', 'becomes',
  'turns', 'makes', 'takes', 'wants', 'secret', 'secretly', 'relationship', 'life', 'home',
  'new', 'first', 'night', 'day', 'time', 'one', 'two', 'other', 'both', 'more', 'very',
]);

function extractRareTokens(text: string): Set<string> {
  const out = new Set<string>();
  const words = normalizeBase(text).split(' ');
  for (const w of words) {
    if (w.length >= 4 && !HOOK_STOPWORDS.has(w)) out.add(w);
  }
  return out;
}

/**
 * Builds high-recall, compact batches (max 18 stories each) across the ENTIRE library
 * for AI deep sequel discovery — works EVEN with missing authors and zero "Part 1" titles!
 * Uses inverse-document-frequency weighting so generic names like "Sarah" don't cause false clusters.
 */
export function buildAICandidateBatches(
  stories: Story[],
  maxBatchSize = 16
): Story[][] {
  if (stories.length < 2) return [];

  // 1. Extract lightweight inverted index of characters, link clues, rare local names, author & title tokens
  const docFreq = new Map<string, number>();
  const storyFeatures = new Map<string, { keys: Set<string>; weights: Map<string, number>; authorKey: string }>();

  for (const s of stories) {
    const keys = new Set<string>();
    const weights = new Map<string, number>();
    const addKey = (k: string, w: number) => {
      if (!k || k.length < 3) return;
      keys.add(k);
      if ((weights.get(k) || 0) < w) weights.set(k, w);
    };

    const fp = s.aiFingerprint;
    if (fp) {
      for (const ch of fp.characters || []) {
        const nk = normalizeBase(ch);
        if (nk.length >= 3) {
          addKey(`char:${nk}`, 4.5);
          // Also index individual first/last name tokens
          for (const part of nk.split(' ')) {
            if (part.length >= 3 && !COMMON_CAPS.has(part)) addKey(`cname:${part}`, 3.0);
          }
        }
      }
      for (const clue of fp.linkClues || []) {
        const nk = normalizeBase(clue);
        if (nk.length >= 4) addKey(`clue:${nk}`, 6.0);
        for (const tok of extractRareTokens(clue)) addKey(`ctok:${tok}`, 2.4);
      }
      for (const tok of extractRareTokens(fp.setting || '')) {
        addKey(`set:${tok}`, 1.2);
      }
      for (const tok of extractRareTokens(fp.plotHook || '')) {
        addKey(`hook:${tok}`, 1.5);
      }
    }

    // Fallback/supplemental local character names from prose
    for (const nm of extractRecurringCharacterNames(s.content)) {
      const low = nm.toLowerCase();
      if (!COMMON_CAPS.has(low)) addKey(`cname:${low}`, 2.6);
    }

    // Base title tokens (ignores site suffixes)
    const cleanT = parseTitlePartInfo(s.title).baseKey;
    for (const tok of extractRareTokens(cleanT)) {
      addKey(`title:${tok}`, 2.2);
    }

    const authorKey = normalizeBase(s.author || '');
    if (authorKey && authorKey !== 'unknown' && authorKey.length >= 3) {
      addKey(`auth:${authorKey}`, 3.2);
    }

    keys.forEach((k) => docFreq.set(k, (docFreq.get(k) || 0) + 1));
    storyFeatures.set(s.id, { keys, weights, authorKey });
  }

  // Filter out overly common tokens (appearing in > 8% of library or > 25 stories)
  const maxAllowedFreq = Math.max(4, Math.min(25, Math.ceil(stories.length * 0.08)));
  const postings = new Map<string, Story[]>();
  for (const s of stories) {
    const feat = storyFeatures.get(s.id)!;
    feat.keys.forEach((k) => {
      const df = docFreq.get(k) || 0;
      // Always allow author buckets up to 35 stories
      const cap = k.startsWith('auth:') ? 35 : maxAllowedFreq;
      if (df >= 2 && df <= cap) {
        const list = postings.get(k) || [];
        list.push(s);
        postings.set(k, list);
      }
    });
  }

  // 2. Accumulate pairwise affinity scores across candidate postings
  const neighborScores = new Map<string, Map<string, number>>();
  const addEdge = (aId: string, bId: string, score: number) => {
    if (aId === bId) return;
    let mA = neighborScores.get(aId);
    if (!mA) {
      mA = new Map();
      neighborScores.set(aId, mA);
    }
    mA.set(bId, (mA.get(bId) || 0) + score);
    let mB = neighborScores.get(bId);
    if (!mB) {
      mB = new Map();
      neighborScores.set(bId, mB);
    }
    mB.set(aId, (mB.get(aId) || 0) + score);
  };

  postings.forEach((bucket, key) => {
    for (let i = 0; i < bucket.length; i++) {
      const a = bucket[i];
      const wA = storyFeatures.get(a.id)!.weights.get(key) || 1;
      for (let j = i + 1; j < bucket.length; j++) {
        const b = bucket[j];
        // Skip pairs already linked into the exact same series
        if (a.seriesId && a.seriesId === b.seriesId) continue;
        // Skip clearly conflicting non-empty authors unless strong link clue matches
        if (authorsConflict(a, b) && !key.startsWith('clue:')) continue;
        const df = bucket.length;
        const rarityBoost = 1 + 1.5 / Math.log2(df + 1);
        addEdge(a.id, b.id, wA * rarityBoost);
      }
    }
  });

  // Continuation bonus when A ends open and B opens mid-arc
  const storyById = new Map(stories.map((s) => [s.id, s]));
  neighborScores.forEach((m, aId) => {
    const sA = storyById.get(aId);
    if (!sA) return;
    m.forEach((sc, bId) => {
      const sB = storyById.get(bId);
      if (!sB) return;
      if (sA.aiFingerprint?.endsOpen && sB.aiFingerprint?.startsAsContinuation) {
        m.set(bId, sc + 2.0);
      } else if (sB.aiFingerprint?.endsOpen && sA.aiFingerprint?.startsAsContinuation) {
        m.set(bId, sc + 2.0);
      }
    });
  });

  // 3. Build compact high-signal overlapping clusters so no chain gets split across batches
  const MIN_AFFINITY = 4.2;
  const batches: Story[][] = [];
  const coveredPairs = new Set<string>();

  // Rank stories by their strongest candidate connection first
  const rankedSeeds = stories
    .map((s) => {
      const m = neighborScores.get(s.id);
      let topScore = 0;
      m?.forEach((v) => {
        if (v > topScore) topScore = v;
      });
      return { story: s, topScore };
    })
    .filter((x) => x.topScore >= MIN_AFFINITY)
    .sort((a, b) => b.topScore - a.topScore);

  for (const { story: seed } of rankedSeeds) {
    const m = neighborScores.get(seed.id);
    if (!m) continue;
    const candidates = Array.from(m.entries())
      .filter(([otherId, score]) => score >= MIN_AFFINITY && !coveredPairs.has([seed.id, otherId].sort().join('::')))
      .sort((a, b) => b[1] - a[1])
      .slice(0, maxBatchSize - 1);

    if (candidates.length === 0) continue;

    const batchIds = new Set<string>([seed.id]);
    const batchStories: Story[] = [seed];
    for (const [otherId] of candidates) {
      const st = storyById.get(otherId);
      if (st && !batchIds.has(st.id)) {
        batchIds.add(st.id);
        batchStories.push(st);
      }
    }
    if (batchStories.length < 2) continue;

    // Mark every pair inside this batch as covered so we don't send duplicate LLM calls
    for (let i = 0; i < batchStories.length; i++) {
      for (let j = i + 1; j < batchStories.length; j++) {
        coveredPairs.add([batchStories[i].id, batchStories[j].id].sort().join('::'));
      }
    }
    batches.push(batchStories);
  }

  return batches;
}

