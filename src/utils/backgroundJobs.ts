// Shared types, storage helpers, and chunked uploader for server-side background jobs

export type BgJobKind = 'autotag' | 'targeted';
export type BgJobStatus = 'uploading' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error';

export interface BgJobSummary {
  id: string;
  kind: BgJobKind;
  label: string;
  status: BgJobStatus;
  concurrency: number;
  totalExpected: number;
  enqueuedCount: number;
  remainingCount: number;
  uploadComplete: boolean;
  doneCount: number;
  okCount: number;
  errorCount: number;
  currentTitles: string[];
  lastError: string | null;
  autoPausedReason: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  resultCount: number;
  meta: Record<string, unknown>;
}

export interface BgJobResultItem {
  seq: number;
  storyId: string;
  title: string;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
  finishedAt: number;
}

export interface BgChangeEntry {
  storyId: string;
  title: string;
  tags?: string[];
  genres?: string[];
  intensity?: string | null;
  endingType?: string | null;
  preview?: string;
  addedTags?: string[];
  removedTags?: string[];
  addedGenres?: string[];
  removedGenres?: string[];
  intensityChange?: string;
  endingChange?: string;
  at: number;
}

export interface BgFailedEntry {
  storyId: string;
  title: string;
  error: string;
}

export interface BgAutotagApplyConfig {
  wantTags: boolean;
  wantPreview: boolean;
  wantGenres: boolean;
  wantIntensity: boolean;
  wantEnding: boolean;
  replaceExisting: boolean;
}

export interface BgTargetedStoryWork {
  missingTags: string[];
  missingGenres: string[];
  needIntensities: string[];
  needEndings: string[];
  verifyRemTags: string[];
  verifyRemGenres: string[];
  verifyRemIntensities: string[];
  verifyRemEndings: string[];
}

export interface PersistedBgJobState {
  jobId: string;
  kind: BgJobKind;
  label: string;
  cursor: number;
  appliedIds: string[];
  startedAt: number;
  updatedCount: number;
  addedTotal: number;
  removedTotal: number;
  errorCount: number;
  lastError: string | null;
  autoPausedReason: string | null;
  summary: BgJobSummary | null;
  itemCounts: Record<string, number>; // e.g. "+Feminization": 23, "-Soft Femdom": 4
  recentChanges: BgChangeEntry[];
  failedStories: BgFailedEntry[];
  autotagConfig?: BgAutotagApplyConfig;
  targetedWorkByStory?: Record<string, BgTargetedStoryWork>;
  targetedSummary?: {
    addTags: string[];
    addGenres: string[];
    addIntensities: string[];
    addEndings: string[];
    remTags: string[];
    remGenres: string[];
    remIntensities: string[];
    remEndings: string[];
  };
  dismissedBanner?: boolean;
  notifiedDone?: boolean;
}

export interface TargetedDraftState {
  addTags: string[];
  addGenres: string[];
  addIntensities: string[];
  addEndings: string[];
  remTags: string[];
  remGenres: string[];
  remIntensities: string[];
  remEndings: string[];
  customDefs: Record<'tags' | 'genres' | 'intensities' | 'endings', Record<string, string>>;
  removeMode: 'instant' | 'ai';
  syncToApproved: boolean;
  addRemovedToBanned: boolean;
  overwriteSingleFields: boolean;
  onlyNeeded: boolean;
  batchLimit: number;
  concurrency: number;
  extraInstructions: string;
}

const JOB_STORAGE_KEY = 'archivist_bg_job_v1';
const DRAFT_STORAGE_KEY = 'archivist_targeted_draft_v1';
const MAX_STORED_APPLIED = 5000;
const MAX_STORED_CHANGES = 60;
const MAX_STORED_FAILED = 200;

export const MAX_BG_STORY_CHARS = 450000;

export function prepareBgStoryText(content: string): {
  fullText?: string;
  opening: string;
  middle: string;
  later: string;
  ending: string;
} {
  const clean = (content || '').trim();
  if (clean.length <= MAX_BG_STORY_CHARS) {
    return { fullText: clean, opening: '', middle: '', later: '', ending: '' };
  }
  const opening = clean.slice(0, 140000);
  const midStart = Math.max(140000, Math.floor(clean.length * 0.38));
  const middle = clean.slice(midStart, midStart + 110000);
  const lateStart = Math.max(midStart + 110000, Math.floor(clean.length * 0.66));
  const later = clean.slice(lateStart, lateStart + 90000);
  const ending = clean.slice(-110000);
  return { opening, middle, later, ending };
}

export function loadPersistedBgJob(): PersistedBgJobState | null {
  try {
    const raw = localStorage.getItem(JOB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedBgJobState;
    if (!parsed || !parsed.jobId || !parsed.kind) return null;
    return {
      ...parsed,
      appliedIds: Array.isArray(parsed.appliedIds) ? parsed.appliedIds : [],
      itemCounts: parsed.itemCounts && typeof parsed.itemCounts === 'object' ? parsed.itemCounts : {},
      recentChanges: Array.isArray(parsed.recentChanges) ? parsed.recentChanges : [],
      failedStories: Array.isArray(parsed.failedStories) ? parsed.failedStories : [],
    };
  } catch {
    return null;
  }
}

export function savePersistedBgJob(state: PersistedBgJobState | null): void {
  try {
    if (!state) {
      localStorage.removeItem(JOB_STORAGE_KEY);
      return;
    }
    // Keep localStorage payload compact and well inside quota
    const compact: PersistedBgJobState = {
      ...state,
      appliedIds: state.appliedIds.slice(-MAX_STORED_APPLIED),
      recentChanges: state.recentChanges.slice(0, MAX_STORED_CHANGES),
      failedStories: state.failedStories.slice(0, MAX_STORED_FAILED),
    };
    localStorage.setItem(JOB_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Fallback without targetedWorkByStory map if storage is very tight
    if (!state) return;
    try {
      const lighter: PersistedBgJobState = {
        ...state,
        targetedWorkByStory: undefined,
        appliedIds: state.appliedIds.slice(-1500),
        recentChanges: state.recentChanges.slice(0, 25),
        failedStories: state.failedStories.slice(0, 60),
      };
      localStorage.setItem(JOB_STORAGE_KEY, JSON.stringify(lighter));
    } catch {
      // ignore quota failures gracefully
    }
  }
}

export function loadTargetedDraft(): Partial<TargetedDraftState> | null {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TargetedDraftState>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveTargetedDraft(draft: TargetedDraftState): void {
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage quota errors
  }
}

export interface BgUploadItem {
  storyId: string;
  title: string;
  author: string;
  payload: Record<string, unknown>;
}

/**
 * Splits items into size-safe chunks (<= ~3.5MB JSON or 16 stories) so
 * mobile uploads are fast, reliable, and never blow past body limits.
 */
export function chunkBgUploadItems(items: BgUploadItem[], maxChunkItems = 16, maxChunkBytes = 3_500_000): BgUploadItem[][] {
  const chunks: BgUploadItem[][] = [];
  let bucket: BgUploadItem[] = [];
  let bucketBytes = 0;
  for (const item of items) {
    const estBytes =
      200 +
      (item.title?.length || 0) +
      (item.author?.length || 0) +
      JSON.stringify(item.payload || {}).length;
    if (bucket.length > 0 && (bucket.length >= maxChunkItems || bucketBytes + estBytes > maxChunkBytes)) {
      chunks.push(bucket);
      bucket = [];
      bucketBytes = 0;
    }
    bucket.push(item);
    bucketBytes += estBytes;
  }
  if (bucket.length > 0) chunks.push(bucket);
  return chunks;
}

export function isJobActiveStatus(status: BgJobStatus | undefined | null): boolean {
  return status === 'uploading' || status === 'running';
}

export async function postJobJson<T = Record<string, unknown>>(
  url: string,
  body?: Record<string, unknown>
): Promise<T> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await resp.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = txt ? (JSON.parse(txt) as Record<string, unknown>) : {};
  } catch {
    throw new Error(
      resp.ok
        ? 'Unexpected non-JSON server response.'
        : `HTTP ${resp.status}: ${txt.slice(0, 140) || 'Request failed.'}`
    );
  }
  if (!resp.ok) {
    throw new Error(String(parsed.error || `Request failed (HTTP ${resp.status}).`));
  }
  return parsed as T;
}
