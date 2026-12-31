export type NavTab = 'library' | 'add' | 'search' | 'settings';

export type LibraryViewMode = 'cards' | 'list' | 'grid' | 'minimal';

export type LibrarySubTab = 'library' | 'favorites' | 'folders';

export type SearchMode = 'deep' | 'boolean' | 'tags';

export type ReadingStatus = 'unread' | 'in_progress' | 'completed';

export type EndingType = 'permanent' | 'free' | 'hea' | 'bad_end' | 'death' | 'open' | (string & {});

export type IntensityLevel = 'Mild' | 'Medium' | 'Intense' | (string & {});

export type AIProviderType = 'openai-compatible' | 'gemini' | 'anthropic' | 'ollama';

export interface Chapter {
  id: string;
  storyId: string;
  index: number;
  title: string;
  content: string;
  richContent?: string;
  wordCount: number;
  contentHash: string;
  updatedAt: number;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  color?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Story {
  id: string;
  title: string;
  author: string;
  excerpt: string;
  content: string; // Combined full plain-text mirror for fast search/intel/hash (chapters hold segmented truth)
  richContent?: string; // Optional sanitized rich HTML mirror with formatting & inline images
  coverImage?: string; // Optional custom avatar/cover image (compressed data URL or https URL)
  firstImage?: string; // Auto-cached first inline image from richContent for fast Library avatar rendering
  aiPreview?: string; // Optional AI-generated short complete spoiler-free preview shown in Library cards
  aiTaggedAt?: number; // Timestamp of last AI auto-tag run
  aiFingerprint?: StoryAIFingerprint; // Cached compact AI reading fingerprint for deep sequel discovery
  seriesId?: string; // Shared ID linking multi-part stories together (even without Part 1/2 in titles)
  seriesTitle?: string; // Display name for the linked series
  seriesOrder?: number; // 1-based reading order within the series
  seriesLabel?: string; // Optional short badge label (e.g. "Part 2")
  seriesReason?: string; // Short explanation of why these parts are linked
  seriesConfidence?: number; // 0-100 confidence score from detector/AI
  chapterCount: number;
  wordCount: number;
  tags: string[];
  genres: string[];
  tone: string;
  warnings: string[];
  endingType: EndingType | null;
  intensity: IntensityLevel | null;
  readingStatus: ReadingStatus;
  favorite: boolean;
  folderId: string | null;
  sourceUrls: string[];
  customMetadata: Record<string, string>;
  language: 'en' | 'ar' | 'zh' | 'mixed';
  contentHash: string;
  lastReadAt: number | null;
  lastChapterIndex: number;
  scrollProgress: number; // 0 to 1
  createdAt: number;
  updatedAt: number;
  indexedHash?: string;
  embeddedHash?: string;
}

export interface Bookmark {
  id: string;
  storyId: string;
  chapterIndex: number;
  label: string;
  snippet: string;
  scrollRatio: number;
  createdAt: number;
}

export interface StoryIntelTimelineEvent {
  order: number;
  title: string;
  description: string;
  chapterTitle?: string;
}

export interface StoryIntelCharacter {
  name: string;
  role: string;
  description: string;
  icon: 'crown' | 'villain' | 'person' | 'mentor' | 'rebel' | 'detective';
}

export interface StoryIntelRelationship {
  pair: string;
  dynamic: string;
  notes: string;
}

export interface StoryIntelStructured {
  vibeCheck: {
    endingType: EndingType;
    endingLabel: string;
    intensity: IntensityLevel;
    mood: string;
    spoiler: string;
  };
  summary: string;
  timeline: StoryIntelTimelineEvent[];
  characters: StoryIntelCharacter[];
  relationships: StoryIntelRelationship[];
  themes: string[];
  openThreads: string[];
}

export interface StoryIntelAnalysis {
  id: string;
  storyId: string;
  version: number;
  provider: string;
  model: string;
  promptVersion: string;
  sourceHash: string;
  chaptersProcessed: number;
  generatedAt: number;
  structured: StoryIntelStructured;
}

export interface HistoryEntry {
  id: string;
  storyId: string;
  storyTitle: string;
  chapterIndex: number;
  openedAt: number;
}

export interface BackupSnapshot {
  id: string;
  createdAt: number;
  reason: 'manual' | 'session' | 'daily';
  storyCount: number;
  sizeBytes: number;
  payloadJson: string;
}

export interface StoryAIFingerprint {
  characters: string[];
  setting: string;
  plotHook: string;
  endsOpen: boolean;
  startsAsContinuation: boolean;
  linkClues: string[];
  fingerprintedAt: number;
}

export interface TaggingProfile {
  canonicalTags: string[];
  canonicalGenres: string[];
  canonicalIntensities: string[];
  canonicalEndings: string[];
  endingDefinitions: Record<string, string>;
  intensityDefinitions: Record<string, string>;
  genreDefinitions: Record<string, string>;
  tagDefinitions: Record<string, string>;
  aliases: Record<string, string>;
  bannedTags: string[];
  strictMode: boolean;
  strictGenres: boolean;
  strictIntensity: boolean;
  strictEnding: boolean;
  minTags: number;
  maxTags: number;
  maxGenres: number;
  previewMaxChars: number;
  previewStylePrompt: string;
  customPrompt: string;
  temperature: number;
  includeMeta: boolean;
}

export interface AISettings {
  provider: AIProviderType;
  baseUrl: string;
  apiKey: string;
  activeModel: string;
  customModels: string[];
  autoBackupMode: 'session' | 'daily';
  keepBackups: number;
  lastBackupAt: number | null;
}

export interface ReadingSettings {
  fontFamily: 'sans' | 'serif' | 'mono';
  fontSize: number; // px
  lineHeight: number;
  maxWidth: 'narrow' | 'medium' | 'wide';
  theme: 'oled' | 'charcoal' | 'sepia';
}

export interface FilterState {
  query: string;
  sortBy: 'date_added' | 'title' | 'word_count' | 'last_read';
  sortDir: 'asc' | 'desc';
  readingStatus: ReadingStatus[];
  includeTags: string[];
  excludeTags: string[];
  genres: string[];
  tones: string[];
  includeWarnings: string[];
  excludeWarnings: string[];
  endingTypes: EndingType[];
  intensities?: IntensityLevel[];
  wordCountRange: 'any' | 'short' | 'medium' | 'long' | 'novel' | 'custom';
  customWordCountOp: 'exact' | 'lt' | 'gt' | 'between';
  customWordCountValue: number | null;
  customWordCountMax: number | null;
  folderId: string | null;
  favoritesOnly: boolean;
}

export interface SearchHit {
  story: Story;
  score: number;
  matchedIn: string[];
  excerpt: string;
  highlightTerms: string[];
  chapterIndex?: number;
  chapterTitle?: string;
  source?: 'chapter' | 'intel';
  engine?: 'neural' | 'lexical' | 'ai-verified';
  aiReason?: string;
  matchTier?: 'strong' | 'possible';
}

export interface IndexStats {
  totalStories: number;
  indexedStories: number;
  embeddedChunks: number;
  neuralChunks?: number;
  neuralStories?: number;
  invertedTokens: number;
  folderCount: number;
  bookmarkCount: number;
  analysisCount: number;
  backupCount: number;
  estimatedBytes: number;
}

export interface IntegrityReport {
  checkedAt: number;
  ok: boolean;
  storyCount: number;
  chapterCount: number;
  orphanChapters: number;
  missingChapterStories: number;
  staleIndexes: number;
  outdatedAnalyses: number;
  notes: string[];
}

export interface BenchmarkReport {
  ranAt: number;
  docCount: number;
  chunkCount: number;
  insertMs: number;
  ftsQueryLatencyMs: number;
  semanticQueryLatencyMs: number;
  startupQueryMs: number;
  memoryDeltaMb: number | null;
}

export const DEFAULT_AI_SETTINGS: AISettings = {
  provider: 'openai-compatible',
  baseUrl: 'https://nano-gpt.com/api/v1',
  apiKey: '',
  activeModel: 'gpt-4o-mini',
  customModels: [],
  autoBackupMode: 'session',
  keepBackups: 10,
  lastBackupAt: null,
};

export const DEFAULT_READING_SETTINGS: ReadingSettings = {
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.75,
  maxWidth: 'medium',
  theme: 'oled',
};

export const DEFAULT_FILTER_STATE: FilterState = {
  query: '',
  sortBy: 'date_added',
  sortDir: 'desc',
  readingStatus: [],
  includeTags: [],
  excludeTags: [],
  genres: [],
  tones: [],
  includeWarnings: [],
  excludeWarnings: [],
  endingTypes: [],
  intensities: [],
  wordCountRange: 'any',
  customWordCountOp: 'gt',
  customWordCountValue: null,
  customWordCountMax: null,
  folderId: null,
  favoritesOnly: false,
};

export const GENRE_PRESETS = [
  'Historical',
  'Mystery',
  'Sci-Fi',
  'Fantasy',
  'Thriller',
  'Drama',
  'Noir',
  'Folklore',
  'Literary',
  'Biography',
  'Philosophy',
  'Essay',
];

export const TONE_PRESETS = [
  'Atmospheric',
  'Suspenseful',
  'Reflective',
  'Satirical',
  'Melancholic',
];

export const WARNING_PRESETS = [
  'Violence',
  'Death',
  'Horror',
  'Grief',
  'Tragedy',
  'War',
  'Betrayal',
  'Medical',
];

export const ENDING_META: Record<EndingType, { label: string; color: string; bg: string }> = {
  permanent: { label: 'Permanent', color: 'text-amber-300', bg: 'bg-amber-500/15' },
  free: { label: 'Free', color: 'text-emerald-300', bg: 'bg-emerald-500/15' },
  hea: { label: 'HEA', color: 'text-rose-300', bg: 'bg-rose-500/15' },
  bad_end: { label: 'Bad End', color: 'text-slate-300', bg: 'bg-zinc-500/20' },
  death: { label: 'Death', color: 'text-red-300', bg: 'bg-red-500/15' },
  open: { label: 'Open', color: 'text-sky-300', bg: 'bg-sky-500/15' },
};
