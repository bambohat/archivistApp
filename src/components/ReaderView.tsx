import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  MoreVertical,
  List,
  Sparkles,
  Brain,
  Link2,
  Pencil,
  Settings,
  Bookmark as BookmarkIcon,
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  Search,
  Trash2,
  Download,
  Undo2,
  Check,
  Plus,
} from 'lucide-react';
import {
  ENDING_META,
  GENRE_PRESETS,
  TONE_PRESETS,
  WARNING_PRESETS,
  type AISettings,
  type Bookmark,
  type Chapter,
  type EndingType,
  type Folder,
  type IntensityLevel,
  type ReadingSettings,
  type ReadingStatus,
  type Story,
  type StoryIntelAnalysis,
} from '../types/archive';
import { cleanStoryText, countWords, formatWordCount, isMostlyRTL } from '../utils/textTools';
import { exportSingleStoryMarkdown } from '../utils/exporter';
import { StoryIntelModal, type StoryIntelProgress } from './StoryIntelModal';
import { ConfirmDialog } from './ConfirmDialog';

interface StoryEditPatch {
  title: string;
  author: string;
  content: string;
  sourceUrls: string[];
  tags: string[];
  genres?: string[];
  tone?: string;
  warnings?: string[];
  endingType?: EndingType | null;
  intensity?: IntensityLevel | null;
  readingStatus?: ReadingStatus;
  folderId?: string | null;
  favorite?: boolean;
  customMetadata?: Record<string, string>;
}

interface ReaderViewProps {
  story: Story;
  folders: Folder[];
  chapters: Chapter[];
  bookmarks: Bookmark[];
  analyses: StoryIntelAnalysis[];
  aiSettings: AISettings;
  readingSettings: ReadingSettings;
  initialChapterIndex?: number;
  onReadingSettingsChange: (next: ReadingSettings) => void;
  onClose: () => void;
  onUpdateStoryContent: (storyId: string, patch: StoryEditPatch) => Promise<void>;
  onAddBookmark: (chapterIndex: number, label: string, snippet: string) => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onGenerateIntel: () => Promise<void>;
  onCancelIntel?: () => void;
  onDismissIntelError?: () => void;
  generatingIntel: boolean;
  intelProgress?: StoryIntelProgress | null;
  intelError?: string | null;
  onOpenSettings: () => void;
  onDeleteStory: (storyId: string) => Promise<void>;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

type ActivePanel = null | 'menu' | 'chapters' | 'clean' | 'sources' | 'edit' | 'settings';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderTextWithSearchHighlights(
  text: string,
  query: string,
  activeLocalIndex: number | null
): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const rx = new RegExp(`(${escapeRegex(q)})`, 'gi');
  const testRx = new RegExp(`^${escapeRegex(q)}$`, 'i');
  const parts = text.split(rx);
  let matchCursor = 0;

  return parts.map((part, i) => {
    if (testRx.test(part)) {
      const idx = matchCursor++;
      const isActive = activeLocalIndex === idx;
      return (
        <mark
          key={i}
          data-reader-match={idx}
          className={`rounded px-0.5 transition-colors ${
            isActive
              ? 'bg-[#f5b800] text-black font-semibold ring-2 ring-[#facc15]/70'
              : 'bg-yellow-400/35 text-yellow-100'
          }`}
        >
          {part}
        </mark>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  story,
  folders,
  chapters,
  bookmarks,
  analyses,
  aiSettings,
  readingSettings,
  initialChapterIndex,
  onReadingSettingsChange,
  onClose,
  onUpdateStoryContent,
  onAddBookmark,
  onDeleteBookmark,
  onGenerateIntel,
  onCancelIntel,
  onDismissIntelError,
  generatingIntel,
  intelProgress,
  intelError,
  onOpenSettings,
  onDeleteStory,
  onNotify,
}) => {
  const [chapterIdx, setChapterIdx] = useState(
    Math.min(
      initialChapterIndex !== undefined ? initialChapterIndex : (story.lastChapterIndex || 0),
      Math.max(0, chapters.length - 1)
    )
  );
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [showIntel, setShowIntel] = useState(false);

  // In-Reader Word Search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchPtr, setActiveMatchPtr] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Safe Delete confirmation states
  const [confirmDeleteStory, setConfirmDeleteStory] = useState(false);
  const [pendingDeleteBookmark, setPendingDeleteBookmark] = useState<Bookmark | null>(null);

  // Rich Edit Story state
  const [editTab, setEditTab] = useState<'details' | 'content'>('details');
  const [editTitle, setEditTitle] = useState(story.title);
  const [editAuthor, setEditAuthor] = useState(story.author);
  const [editContent, setEditContent] = useState(story.content);
  const [editTags, setEditTags] = useState<string[]>(story.tags);
  const [tagDraft, setTagDraft] = useState('');
  const [editGenres, setEditGenres] = useState<string[]>(story.genres);
  const [customGenreDraft, setCustomGenreDraft] = useState('');
  const [editWarnings, setEditWarnings] = useState<string[]>(story.warnings);
  const [customWarningDraft, setCustomWarningDraft] = useState('');
  const [editTone, setEditTone] = useState(story.tone);
  const [editEnding, setEditEnding] = useState<EndingType | null>(story.endingType);
  const [editIntensity, setEditIntensity] = useState<IntensityLevel | null>(story.intensity);
  const [editStatus, setEditStatus] = useState<ReadingStatus>(story.readingStatus);
  const [editFolderId, setEditFolderId] = useState<string | null>(story.folderId);
  const [editFavorite, setEditFavorite] = useState<boolean>(story.favorite);
  const [editUrls, setEditUrls] = useState<string[]>(story.sourceUrls);
  const [newUrl, setNewUrl] = useState('');
  const [editMetaRows, setEditMetaRows] = useState<Array<{ key: string; value: string }>>(() =>
    Object.entries(story.customMetadata || {}).map(([key, value]) => ({ key, value }))
  );
  const [previousCleanUndo, setPreviousCleanUndo] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEditTitle(story.title);
    setEditAuthor(story.author);
    setEditContent(story.content);
    setEditTags(story.tags);
    setEditGenres(story.genres);
    setEditWarnings(story.warnings);
    setEditTone(story.tone);
    setEditEnding(story.endingType);
    setEditIntensity(story.intensity);
    setEditStatus(story.readingStatus);
    setEditFolderId(story.folderId);
    setEditFavorite(story.favorite);
    setEditUrls(story.sourceUrls);
    setEditMetaRows(
      Object.entries(story.customMetadata || {}).map(([key, value]) => ({ key, value }))
    );
  }, [story]);

  // Ctrl+F / Cmd+F opens in-reader search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && activePanel !== 'edit') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePanel]);

  const currentChapter = chapters[chapterIdx] || chapters[0] || {
    id: 'fallback',
    storyId: story.id,
    index: 0,
    title: story.title,
    content: story.content,
    wordCount: story.wordCount,
    contentHash: story.contentHash,
    updatedAt: story.updatedAt,
  };

  // Compute all matches across ALL chapters of this story
  const allMatches = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return [] as Array<{ chapterIndex: number; localIndex: number }>;
    const rx = new RegExp(escapeRegex(q), 'gi');
    const results: Array<{ chapterIndex: number; localIndex: number }> = [];
    const list = chapters.length > 0 ? chapters : [currentChapter];
    for (let cIdx = 0; cIdx < list.length; cIdx++) {
      const content = list[cIdx].content || '';
      let m: RegExpExecArray | null;
      let local = 0;
      rx.lastIndex = 0;
      while ((m = rx.exec(content)) !== null) {
        results.push({ chapterIndex: cIdx, localIndex: local++ });
        if (m[0].length === 0) rx.lastIndex++;
        if (results.length >= 2000) break;
      }
      if (results.length >= 2000) break;
    }
    return results;
  }, [chapters, currentChapter, searchQuery]);

  // Reset match pointer when query changes
  useEffect(() => {
    if (allMatches.length > 0) {
      // Jump to first match in current chapter if one exists, otherwise very first match
      const inCurrent = allMatches.findIndex((m) => m.chapterIndex === chapterIdx);
      setActiveMatchPtr(inCurrent >= 0 ? inCurrent : 0);
    } else {
      setActiveMatchPtr(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const activeMatch = allMatches[activeMatchPtr] || null;

  // Scroll focused yellow highlight into view smoothly (switching chapter if needed)
  useEffect(() => {
    if (!searchOpen || !searchQuery.trim() || !activeMatch) return;
    if (activeMatch.chapterIndex !== chapterIdx) {
      setChapterIdx(activeMatch.chapterIndex);
      return;
    }
    const timer = setTimeout(() => {
      const el = scrollRef.current?.querySelector(
        `[data-reader-match="${activeMatch.localIndex}"]`
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
    return () => clearTimeout(timer);
  }, [activeMatch, activeMatchPtr, chapterIdx, searchOpen, searchQuery]);

  useEffect(() => {
    if (!searchOpen) {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [chapterIdx, searchOpen]);

  const jumpMatch = (delta: number) => {
    if (allMatches.length === 0) return;
    setActiveMatchPtr((prev) => (prev + delta + allMatches.length) % allMatches.length);
  };

  const rtl = useMemo(
    () => isMostlyRTL(`${currentChapter.title} ${currentChapter.content}`),
    [currentChapter.title, currentChapter.content]
  );

  const cleanPreview = useMemo(() => cleanStoryText(story.content), [story.content]);
  const editWordCount = useMemo(() => countWords(editContent), [editContent]);

  const bgTheme =
    readingSettings.theme === 'sepia'
      ? 'bg-[#1f1a12] text-[#ede0c8]'
      : readingSettings.theme === 'charcoal'
      ? 'bg-[#141416] text-[#e8e8ec]'
      : 'bg-black text-[#e4e4e7]';

  const fontClass =
    readingSettings.fontFamily === 'serif'
      ? 'font-serif'
      : readingSettings.fontFamily === 'mono'
      ? 'font-mono'
      : 'font-sans';

  const maxWidthClass =
    readingSettings.maxWidth === 'narrow'
      ? 'max-w-xl'
      : readingSettings.maxWidth === 'wide'
      ? 'max-w-4xl'
      : 'max-w-2xl';

  const toggleArr = (arr: string[], val: string) =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const handleAddTag = () => {
    const t = tagDraft.trim();
    if (!t) return;
    if (!editTags.includes(t)) setEditTags((p) => [...p, t]);
    setTagDraft('');
  };

  const handleAddCustomGenre = () => {
    const g = customGenreDraft.trim();
    if (!g) return;
    if (!editGenres.includes(g)) setEditGenres((p) => [...p, g]);
    setCustomGenreDraft('');
  };

  const handleAddCustomWarning = () => {
    const w = customWarningDraft.trim();
    if (!w) return;
    if (!editWarnings.includes(w)) setEditWarnings((p) => [...p, w]);
    setCustomWarningDraft('');
  };

  const handleSaveEdit = async () => {
    const customMetadata: Record<string, string> = {};
    for (const row of editMetaRows) {
      const k = row.key.trim();
      if (k) customMetadata[k] = row.value.trim();
    }
    await onUpdateStoryContent(story.id, {
      title: editTitle.trim() || story.title,
      author: editAuthor.trim(),
      content: editContent,
      sourceUrls: editUrls,
      tags: editTags,
      genres: editGenres,
      tone: editTone.trim(),
      warnings: editWarnings,
      endingType: editEnding,
      intensity: editIntensity,
      readingStatus: editStatus,
      folderId: editFolderId,
      favorite: editFavorite,
      customMetadata,
    });
    setActivePanel(null);
    onNotify('Story and metadata updated.', 'success');
  };

  const handleApplyCleanText = async () => {
    setPreviousCleanUndo(story.content);
    await onUpdateStoryContent(story.id, {
      title: story.title,
      author: story.author,
      content: cleanPreview.cleaned,
      sourceUrls: story.sourceUrls,
      tags: story.tags,
    });
    onNotify(`Applied text cleanup (removed ${cleanPreview.removedChars} chars).`, 'success');
    setActivePanel(null);
  };

  const handleUndoClean = async () => {
    if (!previousCleanUndo) return;
    await onUpdateStoryContent(story.id, {
      title: story.title,
      author: story.author,
      content: previousCleanUndo,
      sourceUrls: story.sourceUrls,
      tags: story.tags,
    });
    setPreviousCleanUndo(null);
    onNotify('Reverted text cleanup.', 'info');
  };

  const handleAddUrl = async () => {
    const trimmed = newUrl.trim();
    if (!trimmed) return;
    const next = [...editUrls, trimmed];
    setEditUrls(next);
    setNewUrl('');
    await onUpdateStoryContent(story.id, {
      title: story.title,
      author: story.author,
      content: story.content,
      sourceUrls: next,
      tags: story.tags,
    });
    onNotify('Source URL added.', 'success');
  };

  const handleRemoveUrl = async (urlToRemove: string) => {
    const next = editUrls.filter((u) => u !== urlToRemove);
    setEditUrls(next);
    await onUpdateStoryContent(story.id, {
      title: story.title,
      author: story.author,
      content: story.content,
      sourceUrls: next,
      tags: story.tags,
    });
  };

  const activeLocalForCurrentChapter =
    activeMatch && activeMatch.chapterIndex === chapterIdx ? activeMatch.localIndex : null;

  const allGenreOptions = Array.from(new Set([...GENRE_PRESETS, ...editGenres]));
  const allWarningOptions = Array.from(new Set([...WARNING_PRESETS, ...editWarnings]));

  return (
    <div className={`fixed inset-0 z-50 flex flex-col ${bgTheme}`}>
      {/* Reader Header */}
      <header className="flex items-center justify-between gap-1.5 px-2.5 sm:px-5 py-2.5 border-b border-white/10 shrink-0 pt-safe">
        <button
          onClick={onClose}
          aria-label="Close reader"
          className="w-10 h-10 rounded-xl flex items-center justify-center opacity-80 hover:opacity-100 hover:bg-white/10 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex-1 min-w-0 px-1.5">
          <h1
            dir={rtl ? 'rtl' : 'ltr'}
            className="text-sm sm:text-base font-bold truncate leading-tight"
          >
            {story.title}
          </h1>
          <div className="text-[11px] opacity-60 truncate tabular-nums">
            {chapters.length > 1
              ? `Chapter ${chapterIdx + 1}/${chapters.length} · ${formatWordCount(currentChapter.wordCount)} w`
              : `Story · ${formatWordCount(story.wordCount)} words`}
          </div>
        </div>

        {/* In-Reader Word Search Button */}
        <button
          onClick={() => {
            setSearchOpen((v) => {
              const next = !v;
              if (next) setTimeout(() => searchInputRef.current?.focus(), 20);
              return next;
            });
          }}
          aria-label="Search inside story"
          className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
            searchOpen
              ? 'bg-[#221902] text-[#f5b800] border border-[#f5b800]/50'
              : 'opacity-80 hover:opacity-100 hover:text-[#f5b800] hover:bg-white/10'
          }`}
        >
          <Search className="w-5 h-5" />
        </button>

        <button
          onClick={async () => {
            await onAddBookmark(
              chapterIdx,
              `${currentChapter.title}`,
              currentChapter.content.slice(0, 90)
            );
            onNotify('Bookmark saved.', 'success');
          }}
          aria-label="Add bookmark"
          className="w-10 h-10 rounded-xl flex items-center justify-center opacity-80 hover:opacity-100 hover:text-[#f5b800] hover:bg-white/10 shrink-0"
        >
          <BookmarkPlus className="w-5 h-5" />
        </button>

        <button
          onClick={() => setActivePanel('menu')}
          aria-label="Open reader menu"
          className="w-10 h-10 rounded-xl flex items-center justify-center opacity-85 hover:opacity-100 hover:bg-white/10 shrink-0"
        >
          <MoreVertical className="w-5 h-5" />
        </button>
      </header>

      {/* Collapsible In-Reader Search Bar with Yellow Highlights & Up/Down Arrows */}
      {searchOpen && (
        <div className="bg-[#121214] border-b border-[#2b2b31] px-3 sm:px-5 py-2.5 shrink-0 animate-fade-in">
          <div className="max-w-3xl mx-auto flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpMatch(e.shiftKey ? -1 : 1);
                  } else if (e.key === 'Escape') {
                    setSearchOpen(false);
                  }
                }}
                placeholder="Find word or phrase in story..."
                className="w-full h-10 bg-[#1c1c20] border border-[#2f2f36] rounded-xl pl-9 pr-8 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear find query"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <span className="text-xs font-semibold tabular-nums text-zinc-300 min-w-[54px] text-center whitespace-nowrap">
              {searchQuery.trim()
                ? allMatches.length > 0
                  ? `${activeMatchPtr + 1} / ${allMatches.length}`
                  : '0 / 0'
                : '—'}
            </span>

            <button
              onClick={() => jumpMatch(-1)}
              disabled={allMatches.length === 0}
              aria-label="Previous match"
              className="w-9 h-9 rounded-lg bg-[#1d1d22] border border-[#2f2f36] text-zinc-100 hover:border-[#f5b800] hover:text-[#f5b800] disabled:opacity-35 flex items-center justify-center shrink-0"
            >
              <ChevronUp className="w-4 h-4" />
            </button>

            <button
              onClick={() => jumpMatch(1)}
              disabled={allMatches.length === 0}
              aria-label="Next match"
              className="w-9 h-9 rounded-lg bg-[#1d1d22] border border-[#2f2f36] text-zinc-100 hover:border-[#f5b800] hover:text-[#f5b800] disabled:opacity-35 flex items-center justify-center shrink-0"
            >
              <ChevronDown className="w-4 h-4" />
            </button>

            <button
              onClick={() => setSearchOpen(false)}
              aria-label="Close search bar"
              className="p-1.5 text-zinc-400 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Reading Canvas */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 sm:px-8 py-8 pb-24">
        <article
          dir={rtl ? 'rtl' : 'ltr'}
          className={`mx-auto ${maxWidthClass} ${fontClass}`}
          style={{
            fontSize: `${readingSettings.fontSize}px`,
            lineHeight: readingSettings.lineHeight,
          }}
        >
          {chapters.length > 1 && (
            <h2 className="text-xl sm:text-2xl font-bold mb-6 text-[#f5b800] tracking-tight">
              {currentChapter.title}
            </h2>
          )}
          <div className="whitespace-pre-wrap break-words opacity-95">
            {searchOpen && searchQuery.trim()
              ? renderTextWithSearchHighlights(
                  currentChapter.content,
                  searchQuery,
                  activeLocalForCurrentChapter
                )
              : currentChapter.content}
          </div>

          {/* Chapter Navigation Footer */}
          {chapters.length > 1 && (
            <div className="flex items-center justify-between gap-3 mt-14 pt-6 border-t border-white/10 font-sans text-sm">
              <button
                disabled={chapterIdx <= 0}
                onClick={() => setChapterIdx((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 disabled:opacity-30 hover:border-[#f5b800]/60"
              >
                <ChevronLeft className="w-4 h-4" /> Previous
              </button>
              <span className="text-xs opacity-60 tabular-nums">
                {chapterIdx + 1} / {chapters.length}
              </span>
              <button
                disabled={chapterIdx >= chapters.length - 1}
                onClick={() => setChapterIdx((i) => Math.min(chapters.length - 1, i + 1))}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 disabled:opacity-30 hover:border-[#f5b800]/60"
              >
                Next <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </article>
      </div>

      {/* MENU Bottom Sheet */}
      {activePanel === 'menu' && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-[2px] animate-fade-in"
          onClick={() => setActivePanel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#18181b] border-t sm:border border-[#2b2b31] rounded-t-3xl sm:rounded-2xl sm:mb-8 overflow-hidden animate-slide-up pb-safe"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#27272d]">
              <h3 className="text-lg font-bold text-white">Menu</h3>
              <button
                onClick={() => setActivePanel(null)}
                aria-label="Close menu"
                className="p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-2">
              {[
                { label: 'Chapters', icon: List, onClick: () => setActivePanel('chapters') },
                { label: 'Clean Text', icon: Sparkles, onClick: () => setActivePanel('clean') },
                {
                  label: 'Story Intel',
                  icon: Brain,
                  onClick: () => {
                    setActivePanel(null);
                    setShowIntel(true);
                  },
                },
                { label: 'Source URLs', icon: Link2, onClick: () => setActivePanel('sources') },
                {
                  label: 'Edit Story',
                  icon: Pencil,
                  highlight: true,
                  onClick: () => {
                    setEditTab('details');
                    setActivePanel('edit');
                  },
                },
                {
                  label: 'Reading Settings',
                  icon: Settings,
                  onClick: () => setActivePanel('settings'),
                },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    onClick={item.onClick}
                    className={`w-full flex items-center gap-4 px-6 py-4 text-left text-[15px] font-medium hover:bg-white/5 transition-colors min-h-[54px] ${
                      item.highlight ? 'text-[#f5b800]' : 'text-zinc-100'
                    }`}
                  >
                    <Icon className="w-5 h-5 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              <div className="border-t border-[#27272d] mt-1 pt-2 px-4 pb-2 flex gap-2">
                <button
                  onClick={() => {
                    exportSingleStoryMarkdown(story, analyses[0]);
                    onNotify('Exported Markdown file.', 'success');
                  }}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#111114] text-xs font-medium text-zinc-300 hover:text-white"
                >
                  <Download className="w-3.5 h-3.5" /> Export MD
                </button>
                <button
                  onClick={() => setConfirmDeleteStory(true)}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-red-950/35 border border-red-500/20 text-xs font-medium text-red-300 hover:bg-red-950/70"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Story
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chapters & Bookmarks Panel */}
      {activePanel === 'chapters' && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 animate-fade-in"
          onClick={() => setActivePanel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#141416] border border-[#27272a] rounded-t-3xl sm:rounded-2xl max-h-[82vh] flex flex-col overflow-hidden animate-slide-up"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#242428]">
              <h3 className="text-base font-bold text-white">Chapters & Bookmarks</h3>
              <button onClick={() => setActivePanel(null)} className="p-1.5 text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              <div className="space-y-1.5">
                <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800] mb-2">
                  Chapters ({chapters.length})
                </div>
                {chapters.map((ch, idx) => (
                  <button
                    key={ch.id}
                    onClick={() => {
                      setChapterIdx(idx);
                      setActivePanel(null);
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl text-left border ${
                      idx === chapterIdx
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1a1a1d] border-[#29292e] text-zinc-200 hover:border-zinc-500'
                    }`}
                  >
                    <span className="text-sm font-semibold truncate">{ch.title}</span>
                    <span className="text-xs opacity-70 tabular-nums shrink-0">
                      {formatWordCount(ch.wordCount)} w
                    </span>
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                  Bookmarks ({bookmarks.length})
                </div>
                {bookmarks.length === 0 ? (
                  <p className="text-xs text-zinc-500 py-2">
                    Tap the bookmark icon in the reader header to save your spot.
                  </p>
                ) : (
                  bookmarks.map((bm) => (
                    <div
                      key={bm.id}
                      className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#1a1a1d] border border-[#29292e]"
                    >
                      <button
                        onClick={() => {
                          setChapterIdx(bm.chapterIndex);
                          setActivePanel(null);
                        }}
                        className="flex-1 text-left min-w-0"
                      >
                        <div className="text-sm font-medium text-white flex items-center gap-1.5">
                          <BookmarkIcon className="w-3.5 h-3.5 text-[#f5b800] shrink-0" />
                          <span className="truncate">{bm.label}</span>
                        </div>
                        <div className="text-xs text-zinc-500 truncate mt-0.5">{bm.snippet}</div>
                      </button>
                      <button
                        onClick={() => setPendingDeleteBookmark(bm)}
                        aria-label="Delete bookmark"
                        className="p-2 text-zinc-500 hover:text-red-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Clean Text Panel */}
      {activePanel === 'clean' && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 animate-fade-in"
          onClick={() => setActivePanel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#141416] border border-[#27272a] rounded-t-3xl sm:rounded-2xl p-5 space-y-4 animate-slide-up"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#f5b800]" /> Clean Text
              </h3>
              <button onClick={() => setActivePanel(null)} className="p-1 text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Automatically removes web ad banners, tracking parameters, stray invisible characters,
              repeated boilerplate headers, and broken mid-sentence line wraps.
            </p>
            <div className="p-4 rounded-xl bg-[#1b1b1e] border border-[#29292e] space-y-2 text-sm">
              <div className="flex justify-between tabular-nums">
                <span className="text-zinc-400">Characters removable</span>
                <span className="font-bold text-[#f5b800]">{cleanPreview.removedChars}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-zinc-400">Lines removable</span>
                <span className="font-bold text-zinc-100">{cleanPreview.removedLines}</span>
              </div>
              {cleanPreview.fixesApplied.length > 0 && (
                <ul className="pt-2 border-t border-[#2a2a30] text-xs text-zinc-300 space-y-1 list-disc list-inside">
                  {cleanPreview.fixesApplied.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex gap-2.5">
              {previousCleanUndo && (
                <button
                  onClick={handleUndoClean}
                  className="px-4 py-3 rounded-xl bg-[#1d1d22] border border-[#2c2c31] text-sm font-semibold text-zinc-200 flex items-center gap-1.5"
                >
                  <Undo2 className="w-4 h-4" /> Undo
                </button>
              )}
              <button
                onClick={handleApplyCleanText}
                disabled={cleanPreview.removedChars === 0 && cleanPreview.fixesApplied.length === 0}
                className="flex-1 py-3 rounded-xl bg-[#f5b800] text-black text-sm font-bold disabled:opacity-40"
              >
                Apply Cleanup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Source URLs Panel */}
      {activePanel === 'sources' && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 animate-fade-in"
          onClick={() => setActivePanel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[#141416] border border-[#27272a] rounded-t-3xl sm:rounded-2xl p-5 space-y-4 animate-slide-up"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#f5b800]" /> Source URLs
              </h3>
              <button onClick={() => setActivePanel(null)} className="p-1 text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {editUrls.length === 0 ? (
                <p className="text-sm text-zinc-500">No source URLs attached.</p>
              ) : (
                editUrls.map((u) => (
                  <div
                    key={u}
                    className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#1b1b1e] border border-[#29292e]"
                  >
                    <span className="text-xs text-sky-300 truncate flex-1 font-mono">{u}</span>
                    <button
                      onClick={() => handleRemoveUrl(u)}
                      className="p-1.5 text-zinc-500 hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="url"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="https://..."
                className="flex-1 bg-[#1b1b1e] border border-[#2c2c31] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#f5b800]"
              />
              <button
                onClick={handleAddUrl}
                className="px-4 py-2.5 rounded-xl bg-[#f5b800] text-black text-sm font-bold flex items-center gap-1"
              >
                <Plus className="w-4 h-4" /> Add
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RICH EDIT STORY SCREEN (Details & Tags | Content) */}
      {activePanel === 'edit' && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black animate-fade-in">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#242428] shrink-0 pt-safe">
            <h3 className="text-base font-bold text-[#f5b800]">Edit Story</h3>
            <div className="flex items-center gap-2">
              <button
                onClick={handleSaveEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15]"
              >
                <Check className="w-4 h-4" /> Save
              </button>
              <button
                onClick={() => setActivePanel(null)}
                aria-label="Cancel edit"
                className="p-2 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Sub-Tabs */}
          <div className="grid grid-cols-2 border-b border-[#222226] bg-[#0a0a0c] shrink-0">
            <button
              onClick={() => setEditTab('details')}
              className={`py-3 text-sm font-semibold relative ${
                editTab === 'details' ? 'text-[#f5b800]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Details & Tags
              {editTab === 'details' && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#f5b800]" />
              )}
            </button>
            <button
              onClick={() => setEditTab('content')}
              className={`py-3 text-sm font-semibold relative tabular-nums ${
                editTab === 'content' ? 'text-[#f5b800]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Content ({formatWordCount(editWordCount)} w)
              {editTab === 'content' && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#f5b800]" />
              )}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 pb-20">
            {editTab === 'details' ? (
              <div className="max-w-2xl mx-auto space-y-6">
                {/* Title & Author */}
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                      Title
                    </label>
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Story title..."
                      className="w-full h-12 bg-[#18181b] border border-[#2c2c31] rounded-xl px-4 text-sm font-semibold text-white focus:outline-none focus:border-[#f5b800]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                        Author
                      </label>
                      <input
                        type="text"
                        value={editAuthor}
                        onChange={(e) => setEditAuthor(e.target.value)}
                        placeholder="Author name..."
                        className="w-full h-11 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white focus:outline-none focus:border-[#f5b800]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                        Folder
                      </label>
                      <select
                        value={editFolderId || ''}
                        onChange={(e) => setEditFolderId(e.target.value || null)}
                        className="w-full h-11 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white focus:outline-none focus:border-[#f5b800]"
                      >
                        <option value="">Root (No Folder)</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Reading Status & Favorite */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                      Reading Status
                    </label>
                    <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editFavorite}
                        onChange={(e) => setEditFavorite(e.target.checked)}
                        className="w-4 h-4 accent-[#f5b800]"
                      />
                      Favorite
                    </label>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'unread' as ReadingStatus, label: 'Unread' },
                      { id: 'in_progress' as ReadingStatus, label: 'In Progress' },
                      { id: 'completed' as ReadingStatus, label: 'Completed' },
                    ].map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setEditStatus(st.id)}
                        className={`py-2.5 rounded-xl border text-xs font-semibold transition-colors ${
                          editStatus === st.id
                            ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                            : 'bg-[#17171a] border-[#2c2c31] text-zinc-300'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Interactive Tags Manager */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                    Tags ({editTags.length})
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddTag();
                        }
                      }}
                      placeholder="Add a tag and press Enter..."
                      className="flex-1 h-11 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
                    />
                    <button
                      type="button"
                      onClick={handleAddTag}
                      className="px-4 h-11 rounded-xl bg-[#f5b800] text-black text-xs font-bold flex items-center gap-1"
                    >
                      <Plus className="w-4 h-4" /> Add
                    </button>
                  </div>
                  {editTags.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {editTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setEditTags((p) => p.filter((x) => x !== tag))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#221902] border border-[#f5b800]/60 text-[#f5b800] text-xs font-medium"
                        >
                          {tag} <X className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Ending Type & Intensity */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                      Ending Type
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.keys(ENDING_META) as EndingType[]).map((key) => {
                        const active = editEnding === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setEditEnding(active ? null : key)}
                            className={`px-3 py-1.5 rounded-full border text-xs font-medium ${
                              active
                                ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                                : 'bg-[#17171a] border-[#2e2e33] text-zinc-300'
                            }`}
                          >
                            {ENDING_META[key].label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                      Intensity
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {(['Mild', 'Medium', 'Intense'] as IntensityLevel[]).map((lvl) => {
                        const active = editIntensity === lvl;
                        return (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => setEditIntensity(active ? null : lvl)}
                            className={`px-3.5 py-1.5 rounded-full border text-xs font-medium ${
                              active
                                ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                                : 'bg-[#17171a] border-[#2e2e33] text-zinc-300'
                            }`}
                          >
                            {lvl}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Tone / Mood */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                    Tone / Mood
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {TONE_PRESETS.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setEditTone(editTone === t ? '' : t)}
                        className={`px-3 py-1.5 rounded-full border text-xs font-medium ${
                          editTone === t
                            ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                            : 'bg-[#17171a] border-[#2e2e33] text-zinc-300'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={editTone}
                    onChange={(e) => setEditTone(e.target.value)}
                    placeholder="Or type a custom tone..."
                    className="w-full h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
                  />
                </div>

                {/* Genres */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                    Genres & Themes
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {allGenreOptions.map((g) => {
                      const active = editGenres.includes(g);
                      return (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setEditGenres((p) => toggleArr(p, g))}
                          className={`px-3 py-1.5 rounded-full border text-xs font-medium ${
                            active
                              ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                              : 'bg-[#17171a] border-[#2e2e33] text-zinc-300'
                          }`}
                        >
                          {g}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={customGenreDraft}
                      onChange={(e) => setCustomGenreDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomGenre();
                        }
                      }}
                      placeholder="Add custom genre..."
                      className="flex-1 h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomGenre}
                      className="px-3.5 h-10 rounded-xl bg-[#1a1a1e] border border-[#2c2c31] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]"
                    >
                      + Add
                    </button>
                  </div>
                </div>

                {/* Warnings */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                    Content Warnings
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {allWarningOptions.map((w) => {
                      const active = editWarnings.includes(w);
                      return (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setEditWarnings((p) => toggleArr(p, w))}
                          className={`px-3 py-1.5 rounded-full border text-xs font-medium ${
                            active
                              ? 'bg-red-950/60 border-red-500/70 text-red-200'
                              : 'bg-[#17171a] border-[#2e2e33] text-zinc-300'
                          }`}
                        >
                          {w}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={customWarningDraft}
                      onChange={(e) => setCustomWarningDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomWarning();
                        }
                      }}
                      placeholder="Add custom warning..."
                      className="flex-1 h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomWarning}
                      className="px-3.5 h-10 rounded-xl bg-[#1a1a1e] border border-[#2c2c31] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]"
                    >
                      + Add
                    </button>
                  </div>
                </div>

                {/* Custom Metadata Key/Value Pairs */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                      Custom Metadata
                    </label>
                    <button
                      type="button"
                      onClick={() => setEditMetaRows((r) => [...r, { key: '', value: '' }])}
                      className="text-xs font-semibold text-[#f5b800] hover:underline"
                    >
                      + Add field
                    </button>
                  </div>
                  {editMetaRows.length === 0 ? (
                    <p className="text-xs text-zinc-500">
                      Add custom key/value fields like Series, Translator, Year, or Rating.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {editMetaRows.map((row, idx) => (
                        <div key={idx} className="flex gap-2">
                          <input
                            type="text"
                            value={row.key}
                            onChange={(e) =>
                              setEditMetaRows((rows) =>
                                rows.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                              )
                            }
                            placeholder="Field name"
                            className="w-1/3 h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                          />
                          <input
                            type="text"
                            value={row.value}
                            onChange={(e) =>
                              setEditMetaRows((rows) =>
                                rows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                              )
                            }
                            placeholder="Value"
                            className="flex-1 h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setEditMetaRows((rows) => rows.filter((_, i) => i !== idx))
                            }
                            className="p-2 text-zinc-500 hover:text-red-400"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Danger Zone inside Edit */}
                <div className="pt-4 border-t border-[#242428]">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteStory(true)}
                    className="w-full h-11 rounded-xl bg-red-950/35 border border-red-500/30 text-xs font-semibold text-red-300 hover:bg-red-950/65 flex items-center justify-center gap-2"
                  >
                    <Trash2 className="w-4 h-4" /> Delete This Story
                  </button>
                </div>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-3 h-full flex flex-col">
                <div className="flex items-center justify-between text-xs text-zinc-400 tabular-nums">
                  <span>{editWordCount.toLocaleString()} words</span>
                  <button
                    type="button"
                    onClick={() => {
                      const res = cleanStoryText(editContent);
                      setEditContent(res.cleaned);
                      onNotify(`Cleaned draft (removed ${res.removedChars} chars).`, 'info');
                    }}
                    className="inline-flex items-center gap-1 text-[#f5b800] hover:underline font-medium"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Clean Text
                  </button>
                </div>
                <textarea
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  className="flex-1 min-h-[60vh] w-full bg-[#18181b] border border-[#2c2c31] rounded-2xl p-4 text-sm text-white leading-relaxed focus:outline-none focus:border-[#f5b800] font-serif resize-y"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Reading Settings Panel */}
      {activePanel === 'settings' && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 animate-fade-in"
          onClick={() => setActivePanel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#141416] border border-[#27272a] rounded-t-3xl sm:rounded-2xl p-5 space-y-5 animate-slide-up pb-safe"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Reading Settings</h3>
              <button onClick={() => setActivePanel(null)} className="p-1 text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800] mb-2">
                Theme
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['oled', 'charcoal', 'sepia'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => onReadingSettingsChange({ ...readingSettings, theme: t })}
                    className={`py-2.5 rounded-xl border text-xs font-semibold capitalize ${
                      readingSettings.theme === t
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1b1b1e] border-[#2c2c31] text-zinc-300'
                    }`}
                  >
                    {t === 'oled' ? 'OLED Black' : t}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800] mb-2">
                Typeface
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['serif', 'sans', 'mono'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => onReadingSettingsChange({ ...readingSettings, fontFamily: f })}
                    className={`py-2.5 rounded-xl border text-xs font-semibold capitalize ${
                      readingSettings.fontFamily === f
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1b1b1e] border-[#2c2c31] text-zinc-300'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs font-bold uppercase tracking-wider text-[#f5b800] mb-2">
                <span>Font Size</span>
                <span className="tabular-nums text-zinc-300">{readingSettings.fontSize}px</span>
              </div>
              <input
                type="range"
                min={14}
                max={28}
                step={1}
                value={readingSettings.fontSize}
                onChange={(e) =>
                  onReadingSettingsChange({ ...readingSettings, fontSize: Number(e.target.value) })
                }
                className="w-full accent-[#f5b800]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-bold uppercase tracking-wider text-[#f5b800] mb-2">
                <span>Line Spacing</span>
                <span className="tabular-nums text-zinc-300">
                  {readingSettings.lineHeight.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={1.4}
                max={2.2}
                step={0.05}
                value={readingSettings.lineHeight}
                onChange={(e) =>
                  onReadingSettingsChange({
                    ...readingSettings,
                    lineHeight: Number(e.target.value),
                  })
                }
                className="w-full accent-[#f5b800]"
              />
            </div>

            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800] mb-2">
                Column Width
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['narrow', 'medium', 'wide'] as const).map((w) => (
                  <button
                    key={w}
                    onClick={() => onReadingSettingsChange({ ...readingSettings, maxWidth: w })}
                    className={`py-2.5 rounded-xl border text-xs font-semibold capitalize ${
                      readingSettings.maxWidth === w
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1b1b1e] border-[#2c2c31] text-zinc-300'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Story Intel Modal */}
      <StoryIntelModal
        open={showIntel}
        story={story}
        chapters={chapters}
        analyses={analyses}
        aiSettings={aiSettings}
        generating={generatingIntel}
        progress={intelProgress}
        error={intelError}
        onGenerate={onGenerateIntel}
        onCancel={onCancelIntel}
        onDismissError={onDismissIntelError}
        onClose={() => setShowIntel(false)}
        onOpenSettings={() => {
          setShowIntel(false);
          onClose();
          onOpenSettings();
        }}
      />

      {/* Safe Confirmations for Story & Bookmark Deletion */}
      <ConfirmDialog
        open={confirmDeleteStory}
        title="Delete this story?"
        message={`Are you sure you want to permanently delete "${story.title}" including all chapters, bookmarks, and saved Story Intel analyses?`}
        confirmLabel="Delete Story"
        requireAcknowledge
        onConfirm={async () => {
          setConfirmDeleteStory(false);
          await onDeleteStory(story.id);
          onClose();
        }}
        onCancel={() => setConfirmDeleteStory(false)}
      />

      <ConfirmDialog
        open={pendingDeleteBookmark !== null}
        title="Delete bookmark?"
        message={`Are you sure you want to remove the bookmark "${pendingDeleteBookmark?.label ?? ''}"?`}
        confirmLabel="Delete Bookmark"
        onConfirm={async () => {
          if (pendingDeleteBookmark) await onDeleteBookmark(pendingDeleteBookmark.id);
          setPendingDeleteBookmark(null);
        }}
        onCancel={() => setPendingDeleteBookmark(null)}
      />
    </div>
  );
};
