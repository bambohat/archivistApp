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
  Image as ImageIcon,
  Upload,
  Layers,
  Tag,
  BookOpen,
  Languages,
  Copy,
} from 'lucide-react';
import {
  type AISettings,
  type Bookmark,
  type Chapter,
  type EndingType,
  type Folder,
  type ImageAISettings,
  type IntensityLevel,
  type ReadingSettings,
  type ReadingStatus,
  type Story,
  type StoryCodex,
  type StoryIntelAnalysis,
  type TaggingProfile,
} from '../types/archive';
import {
  DEFAULT_CANONICAL_ENDINGS,
  DEFAULT_CANONICAL_GENRES,
  DEFAULT_CANONICAL_INTENSITIES,
  endingDisplayLabel,
  endingValueToId,
} from '../utils/tagTaxonomy';
import { cleanStoryText, countWords, formatWordCount, isMostlyRTL } from '../utils/textTools';
import {
  compressImageFile,
  extractInlineImages,
  getStoryDisplayImage,
  isSafeImageSrc,
  plainTextToRichHtml,
  richHtmlToPlainText,
  sanitizeRichHtml,
} from '../utils/richText';
import { getEntryPrimaryImage } from '../utils/imageModels';
import { exportSingleStoryMarkdown } from '../utils/exporter';
import { StoryIntelModal, type StoryIntelProgress } from './StoryIntelModal';
import { StoryCodexModal } from './StoryCodexModal';
import { ConfirmDialog } from './ConfirmDialog';
import { RichStoryEditor } from './RichStoryEditor';

interface StoryEditPatch {
  title: string;
  author: string;
  content: string;
  richContent?: string;
  coverImage?: string | null;
  chapters?: Array<{ id?: string; title: string; content: string; richContent?: string }>;
  sourceUrls: string[];
  originalContent?: string | null;
  originalLanguage?: string;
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
  codex: StoryCodex | null;
  aiSettings: AISettings;
  imageAISettings: ImageAISettings;
  readingSettings: ReadingSettings;
  taggingProfile?: TaggingProfile;
  initialChapterIndex?: number;
  seriesStories?: Story[];
  onOpenSeriesStory?: (story: Story) => void;
  onEditTags?: (story: Story) => void;
  onSaveCodex: (next: StoryCodex) => Promise<void>;
  onSaveImageAISettings?: (next: ImageAISettings) => void;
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
  codex,
  aiSettings,
  imageAISettings,
  readingSettings,
  taggingProfile,
  initialChapterIndex,
  seriesStories = [],
  onOpenSeriesStory,
  onEditTags,
  onSaveCodex,
  onSaveImageAISettings,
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
  const [showSeriesList, setShowSeriesList] = useState(false);

  const seriesPos = seriesStories.length > 1 ? seriesStories.findIndex((s) => s.id === story.id) : -1;
  const prevSeriesStory = seriesPos > 0 ? seriesStories[seriesPos - 1] : null;
  const nextSeriesStory =
    seriesPos >= 0 && seriesPos < seriesStories.length - 1 ? seriesStories[seriesPos + 1] : null;
  const [showIntel, setShowIntel] = useState(false);
  const [showCodex, setShowCodex] = useState(false);

  const codexPlacement = imageAISettings.codexButtonPlacement || 'header';
  const codexPreviewEntries = useMemo(() => {
    const all = codex?.entries || [];
    const safe =
      (codex?.spoilerSafe ?? imageAISettings.codexSpoilerHideDefault) && chapters.length > 1
        ? all.filter((e) => (e.firstChapterIndex || 0) <= chapterIdx)
        : all;
    return safe;
  }, [codex, imageAISettings.codexSpoilerHideDefault, chapters.length, chapterIdx]);
  const codexThumbs = useMemo(
    () =>
      codexPreviewEntries
        .map((e) => ({ id: e.id, name: e.name, src: getEntryPrimaryImage(e) }))
        .filter((x): x is { id: string; name: string; src: string } => Boolean(x.src))
        .slice(0, 3),
    [codexPreviewEntries]
  );

  // In-Reader Word Search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchPtr, setActiveMatchPtr] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Safe Delete confirmation states
  const [confirmDeleteStory, setConfirmDeleteStory] = useState(false);
  const [pendingDeleteBookmark, setPendingDeleteBookmark] = useState<Bookmark | null>(null);

  // Original / Raw Text (e.g., Chinese translation source) view state
  const [textViewMode, setTextViewMode] = useState<'translation' | 'original' | 'split'>('translation');
  const hasOriginal = Boolean(story.originalContent && story.originalContent.trim());
  const originalLabel = useMemo(() => {
    if (story.originalLanguage?.trim()) return story.originalLanguage.trim();
    if (!story.originalContent) return 'Original';
    if (/[\u4e00-\u9fff]/.test(story.originalContent)) return '中文';
    if (/[\u3040-\u30ff]/.test(story.originalContent)) return '日本語';
    if (/[\uac00-\ud7af]/.test(story.originalContent)) return '한국어';
    if (/[\u0600-\u06ff]/.test(story.originalContent)) return 'العربية';
    return 'Original';
  }, [story.originalContent, story.originalLanguage]);
  const originalRtl = useMemo(
    () => (story.originalContent ? isMostlyRTL(story.originalContent) : false),
    [story.originalContent]
  );

  // Rich Edit Story state
  const [editTab, setEditTab] = useState<'details' | 'content' | 'original'>('details');
  const [editTitle, setEditTitle] = useState(story.title);
  const [editAuthor, setEditAuthor] = useState(story.author);
  const [editContent, setEditContent] = useState(story.content);
  const [editOriginalContent, setEditOriginalContent] = useState(story.originalContent || '');
  const [editOriginalLanguage, setEditOriginalLanguage] = useState(story.originalLanguage || '');
  const editOriginalFileRef = useRef<HTMLInputElement>(null);
  const [editTags, setEditTags] = useState<string[]>(story.tags);
  const [tagDraft, setTagDraft] = useState('');
  const [editGenres, setEditGenres] = useState<string[]>(story.genres);
  const [customGenreDraft, setCustomGenreDraft] = useState('');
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
  const [editCoverImage, setEditCoverImage] = useState<string>(story.coverImage || '');
  const [coverUrlDraft, setCoverUrlDraft] = useState('');
  const [coverUploading, setCoverUploading] = useState(false);
  const coverFileInputRef = useRef<HTMLInputElement>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'warning';
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  // Per-chapter rich HTML drafts so multi-chapter stories preserve every chapter's formatting & images
  const [editChapterIdx, setEditChapterIdx] = useState(0);
  const [editChapterDrafts, setEditChapterDrafts] = useState<
    Array<{ id?: string; title: string; content: string; richContent: string }>
  >(() =>
    chapters.length > 0
      ? chapters.map((ch) => ({
          id: ch.id,
          title: ch.title,
          content: ch.content,
          richContent: ch.richContent || plainTextToRichHtml(ch.content),
        }))
      : [
          {
            title: story.title || 'Full Text',
            content: story.content,
            richContent: story.richContent || plainTextToRichHtml(story.content),
          },
        ]
  );
  const [previousCleanUndo, setPreviousCleanUndo] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const richProseRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEditTitle(story.title);
    setEditAuthor(story.author);
    setEditContent(story.content);
    setEditOriginalContent(story.originalContent || '');
    setEditOriginalLanguage(story.originalLanguage || '');
    if (!story.originalContent?.trim() && textViewMode !== 'translation') {
      setTextViewMode('translation');
    }
    setEditTags(story.tags);
    setEditGenres(story.genres);
    setEditEnding(story.endingType);
    setEditIntensity(story.intensity);
    setEditStatus(story.readingStatus);
    setEditFolderId(story.folderId);
    setEditFavorite(story.favorite);
    setEditUrls(story.sourceUrls);
    setEditCoverImage(story.coverImage || '');
    setEditMetaRows(
      Object.entries(story.customMetadata || {}).map(([key, value]) => ({ key, value }))
    );
    setEditChapterDrafts(
      chapters.length > 0
        ? chapters.map((ch) => ({
            id: ch.id,
            title: ch.title,
            content: ch.content,
            richContent: ch.richContent || plainTextToRichHtml(ch.content),
          }))
        : [
            {
              title: story.title || 'Full Text',
              content: story.content,
              richContent: story.richContent || plainTextToRichHtml(story.content),
            },
          ]
    );
  }, [story, chapters]);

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

  const activeChapterRichHtml = useMemo(() => {
    const raw =
      chapters.length > 1
        ? currentChapter.richContent || ''
        : currentChapter.richContent || story.richContent || '';
    return raw ? sanitizeRichHtml(raw) : '';
  }, [chapters.length, currentChapter.richContent, story.richContent]);

  const safeExternalUrl = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed)) {
      return `https://${trimmed}`;
    }
    return null;
  };

  const missingSourceUrls = useMemo(() => {
    const seen = new Set<string>();
    const haystackRaw = `${activeChapterRichHtml}\n${currentChapter.content || ''}`;
    const haystack = haystackRaw.toLowerCase();
    const out: Array<{ label: string; href: string }> = [];

    for (const raw of story.sourceUrls || []) {
      const label = (raw || '').trim();
      const href = safeExternalUrl(label);
      if (!label || !href) continue;
      const norm = label.toLowerCase().replace(/\/+$/, '');
      const hrefNorm = href.toLowerCase().replace(/\/+$/, '');
      if (seen.has(norm) || seen.has(hrefNorm)) continue;
      seen.add(norm);
      seen.add(hrefNorm);
      // Skip if this exact URL is already visibly rendered inside the chapter text/HTML
      if (haystack.includes(norm) || haystack.includes(hrefNorm)) continue;
      out.push({ label, href });
    }
    return out;
  }, [story.sourceUrls, activeChapterRichHtml, currentChapter.content]);

  const richBodyStartsWithH1 = useMemo(
    () => /^\s*<h1[\s>]/i.test(activeChapterRichHtml || ''),
    [activeChapterRichHtml]
  );

  // Safe DOM text-node highlighter for rich HTML chapters when in-reader search is active
  useEffect(() => {
    const container = richProseRef.current;
    if (!container || !activeChapterRichHtml) return;

    // Reset DOM cleanly before applying highlights
    container.innerHTML = activeChapterRichHtml;

    // Match imported Literotica style: place any added source URLs directly under the leading <h1>
    if (richBodyStartsWithH1 && missingSourceUrls.length > 0 && textViewMode !== 'original') {
      const firstH1 = container.querySelector('h1');
      if (firstH1) {
        const urlWrap = document.createElement('div');
        urlWrap.className = 'archivist-source-urls space-y-1.5 mb-6';
        for (const item of missingSourceUrls) {
          const p = document.createElement('p');
          p.style.margin = '0';
          const a = document.createElement('a');
          a.href = item.href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = item.label;
          a.className = 'break-all';
          p.appendChild(a);
          urlWrap.appendChild(p);
        }
        firstH1.insertAdjacentElement('afterend', urlWrap);
      }
    }

    const q = searchOpen ? searchQuery.trim() : '';
    if (!q) return;

    const rx = new RegExp(escapeRegex(q), 'gi');
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (current.nodeValue && rx.test(current.nodeValue)) {
        textNodes.push(current as Text);
      }
      rx.lastIndex = 0;
      current = walker.nextNode();
    }

    let localIdx = 0;
    const activeLocal =
      activeMatch && activeMatch.chapterIndex === chapterIdx ? activeMatch.localIndex : null;

    for (const node of textNodes) {
      const text = node.nodeValue || '';
      const frag = document.createDocumentFragment();
      let lastIndex = 0;
      rx.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rx.exec(text)) !== null) {
        if (m.index > lastIndex) {
          frag.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
        }
        const mark = document.createElement('mark');
        const idx = localIdx++;
        mark.setAttribute('data-reader-match', String(idx));
        mark.className =
          idx === activeLocal
            ? 'archivist-reader-match archivist-reader-match-active'
            : 'archivist-reader-match';
        mark.textContent = m[0];
        frag.appendChild(mark);
        lastIndex = m.index + m[0].length;
        if (m[0].length === 0) rx.lastIndex++;
      }
      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex)));
      }
      node.parentNode?.replaceChild(frag, node);
    }

    if (activeLocal !== null) {
      const el = container.querySelector(`[data-reader-match="${activeLocal}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeChapterRichHtml, activeMatch, chapterIdx, searchOpen, searchQuery, missingSourceUrls, richBodyStartsWithH1, textViewMode]);

  // Scroll focused yellow highlight into view smoothly (switching chapter if needed)
  useEffect(() => {
    if (!searchOpen || !searchQuery.trim() || !activeMatch) return;
    if (activeMatch.chapterIndex !== chapterIdx) {
      setChapterIdx(activeMatch.chapterIndex);
      return;
    }
    if (activeChapterRichHtml) return; // Handled directly by rich DOM effect above
    const timer = setTimeout(() => {
      const el = scrollRef.current?.querySelector(
        `[data-reader-match="${activeMatch.localIndex}"]`
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 40);
    return () => clearTimeout(timer);
  }, [activeChapterRichHtml, activeMatch, activeMatchPtr, chapterIdx, searchOpen, searchQuery]);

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
  const editWordCount = useMemo(
    () =>
      editChapterDrafts.reduce((sum, ch) => sum + countWords(ch.content || ''), 0) ||
      countWords(editContent),
    [editChapterDrafts, editContent]
  );

  const inlineImagesInStory = useMemo(() => {
    const joined = editChapterDrafts.map((c) => c.richContent).join('\n');
    return extractInlineImages(joined);
  }, [editChapterDrafts]);

  const effectiveCoverPreview = useMemo(
    () =>
      getStoryDisplayImage({
        coverImage: editCoverImage || undefined,
        firstImage: inlineImagesInStory[0],
        content: editContent,
      }),
    [editCoverImage, inlineImagesInStory, editContent]
  );

  const isFixedReaderTheme =
    readingSettings.theme === 'oled' ||
    readingSettings.theme === 'charcoal' ||
    readingSettings.theme === 'sepia';

  const bgTheme =
    readingSettings.theme === 'app'
      ? 'th-app-reader-canvas'
      : readingSettings.theme === 'sepia'
      ? 'reader-fixed-surface bg-[#1f1a12] text-[#ede0c8]'
      : readingSettings.theme === 'charcoal'
      ? 'reader-fixed-surface bg-[#141416] text-[#e8e8ec]'
      : 'reader-fixed-surface bg-black text-[#e4e4e7]';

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

  const handleUploadCoverFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setCoverUploading(true);
    try {
      const compressed = await compressImageFile(file, 520, 0.85);
      setEditCoverImage(compressed);
      onNotify('Cover avatar updated (tap Save to keep).', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load cover image.', 'error');
    } finally {
      setCoverUploading(false);
      if (coverFileInputRef.current) coverFileInputRef.current.value = '';
    }
  };

  const handleApplyCoverUrl = () => {
    const url = coverUrlDraft.trim();
    if (!isSafeImageSrc(url)) {
      onNotify('Please enter a valid https:// or http:// image URL.', 'error');
      return;
    }
    setEditCoverImage(url);
    setCoverUrlDraft('');
    onNotify('Cover URL set (tap Save to keep).', 'success');
  };

  const handleRichChapterChange = (idx: number, sanitizedHtml: string) => {
    const plain = richHtmlToPlainText(sanitizedHtml);
    setEditChapterDrafts((prev) =>
      prev.map((ch, i) => (i === idx ? { ...ch, content: plain, richContent: sanitizedHtml } : ch))
    );
  };

  const handleSaveEdit = async () => {
    const customMetadata: Record<string, string> = {};
    for (const row of editMetaRows) {
      const k = row.key.trim();
      if (k) customMetadata[k] = row.value.trim();
    }

    const sanitizedDrafts = editChapterDrafts.map((ch) => ({
      id: ch.id,
      title: ch.title,
      richContent: sanitizeRichHtml(ch.richContent),
      content: richHtmlToPlainText(ch.richContent) || ch.content,
    }));

    const isMulti = sanitizedDrafts.length > 1;
    const combinedPlain = isMulti
      ? sanitizedDrafts.map((c) => `${c.title}\n\n${c.content}`).join('\n\n')
      : sanitizedDrafts[0]?.content ?? editContent;

    const singleRich = !isMulti ? sanitizedDrafts[0]?.richContent : undefined;

    const mergedUrls = Array.from(
      new Set([
        ...editUrls.map((u) => u.trim()).filter(Boolean),
        ...(newUrl.trim() ? [newUrl.trim()] : []),
      ])
    );

    await onUpdateStoryContent(story.id, {
      title: editTitle.trim() || story.title,
      author: editAuthor.trim(),
      content: combinedPlain,
      richContent: singleRich,
      coverImage: editCoverImage.trim() || null,
      chapters: isMulti ? sanitizedDrafts : undefined,
      sourceUrls: mergedUrls,
      originalContent: editOriginalContent.trim() || null,
      originalLanguage: editOriginalLanguage.trim() || undefined,
      tags: editTags,
      genres: editGenres,
      tone: story.tone,
      warnings: story.warnings,
      endingType: editEnding,
      intensity: editIntensity,
      readingStatus: editStatus,
      folderId: editFolderId,
      favorite: editFavorite,
      customMetadata,
    });
    setNewUrl('');
    setActivePanel(null);
    onNotify('Story, original text, formatting, and cover saved.', 'success');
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

  const baseGenres =
    taggingProfile?.canonicalGenres && taggingProfile.canonicalGenres.length > 0
      ? taggingProfile.canonicalGenres
      : DEFAULT_CANONICAL_GENRES;
  const allGenreOptions = Array.from(new Set([...baseGenres, ...editGenres]));

  const baseIntensities =
    taggingProfile?.canonicalIntensities && taggingProfile.canonicalIntensities.length > 0
      ? taggingProfile.canonicalIntensities
      : DEFAULT_CANONICAL_INTENSITIES;
  const allIntensityOptions = Array.from(
    new Set([...baseIntensities, ...(editIntensity ? [editIntensity] : [])])
  );

  const baseEndings =
    taggingProfile?.canonicalEndings && taggingProfile.canonicalEndings.length > 0
      ? taggingProfile.canonicalEndings
      : DEFAULT_CANONICAL_ENDINGS;
  const allEndingOptions = (() => {
    const seen = new Set<string>();
    const list: Array<{ id: EndingType; label: string }> = [];
    const pushEnding = (raw: string) => {
      const id = (endingValueToId(raw) || raw) as EndingType;
      const key = id.toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      list.push({ id, label: endingDisplayLabel(raw) });
    };
    baseEndings.forEach(pushEnding);
    if (editEnding) pushEnding(editEnding);
    return list;
  })();

  return (
    <div
      data-reader-theme={isFixedReaderTheme ? readingSettings.theme : undefined}
      className={`fixed inset-0 z-50 flex flex-col ${bgTheme}`}
    >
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

        {/* Original / Raw Text Quick Toggle Button (Chinese / Japanese / Arabic / etc.) */}
        {hasOriginal && (
          <button
            onClick={() =>
              setTextViewMode((m) => (m === 'translation' ? 'original' : 'translation'))
            }
            aria-label={`View original text (${originalLabel})`}
            title={
              textViewMode === 'translation'
                ? `Show Original (${originalLabel})`
                : 'Back to Translation'
            }
            className={`h-9 px-2.5 rounded-xl flex items-center gap-1 text-[11px] font-bold transition-colors shrink-0 border ${
              textViewMode !== 'translation'
                ? 'bg-[#221902] text-[#f5b800] border-[#f5b800]/60'
                : 'border-transparent opacity-85 hover:opacity-100 hover:text-[#f5b800] hover:bg-white/10'
            }`}
          >
            <Languages className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">{originalLabel}</span>
          </button>
        )}

        {/* Optional Header Story Codex Button */}
        {codexPlacement === 'header' && (
          <button
            onClick={() => setShowCodex(true)}
            aria-label="Open Story Codex"
            title="Story Codex"
            className="relative w-10 h-10 rounded-xl flex items-center justify-center opacity-85 hover:opacity-100 hover:text-[#f5b800] hover:bg-white/10 shrink-0"
          >
            <BookOpen className="w-5 h-5" />
            {codexPreviewEntries.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#f5b800]" />
            )}
          </button>
        )}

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

      {/* Original / Translation Mode Switcher Bar (shown whenever viewing Original or Split) */}
      {hasOriginal && textViewMode !== 'translation' && (
        <div className="bg-[#121214] border-b border-[#2b2b31] px-3 sm:px-5 py-2 shrink-0">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex rounded-xl bg-black/60 border border-[#2c2c34] p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTextViewMode('translation')}
                className="px-3 py-1.5 rounded-lg text-zinc-300 hover:text-white transition-colors"
              >
                Translation
              </button>
              <button
                type="button"
                onClick={() => setTextViewMode('split')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  textViewMode === 'split'
                    ? 'bg-[#f5b800] text-black font-bold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                Split
              </button>
              <button
                type="button"
                onClick={() => setTextViewMode('original')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  textViewMode === 'original'
                    ? 'bg-[#f5b800] text-black font-bold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                Original ({originalLabel})
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(story.originalContent || '').then(
                    () => onNotify('Original text copied to clipboard.', 'success'),
                    () => onNotify('Could not copy automatically.', 'error')
                  );
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#1c1c22] border border-[#2f2f38] text-zinc-200 hover:border-[#f5b800]/60 inline-flex items-center gap-1 font-medium"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditTab('original');
                  setActivePanel('edit');
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#221902] border border-[#c99600]/60 text-[#f5b800] hover:border-[#f5b800] inline-flex items-center gap-1 font-semibold"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit
              </button>
            </div>
          </div>
        </div>
      )}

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
          {/* Optional Top-Left / Top-Right Story Codex Thumbnail Strip */}
          {(codexPlacement === 'top-left-thumb' || codexPlacement === 'top-right-thumb') && (
            <div
              className={`mb-6 flex font-sans not-prose ${
                codexPlacement === 'top-right-thumb' ? 'justify-end' : 'justify-start'
              }`}
            >
              <button
                type="button"
                onClick={() => setShowCodex(true)}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#161511] border border-[#c99600]/45 hover:border-[#f5b800] transition-colors shadow-sm"
              >
                {codexThumbs.length > 0 ? (
                  <div className="flex -space-x-2">
                    {codexThumbs.map((t) => (
                      <img
                        key={t.id}
                        src={t.src}
                        alt={t.name}
                        className="w-7 h-7 rounded-full object-cover border-2 border-[#161511]"
                      />
                    ))}
                  </div>
                ) : (
                  <BookOpen className="w-4 h-4 text-[#f5b800]" />
                )}
                <span className="text-xs font-bold text-[#facc15]">
                  Codex{codexPreviewEntries.length > 0 ? ` (${codexPreviewEntries.length})` : ''}
                </span>
              </button>
            </div>
          )}

          {/* Seamless Multi-Part Series Strip (Top) */}
          {seriesStories.length > 1 && onOpenSeriesStory && (
            <div className="mb-7 rounded-2xl bg-[#161510] border border-[#c99600]/40 p-3 font-sans not-prose">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowSeriesList((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#facc15] hover:underline min-w-0"
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {story.seriesTitle || 'Series'} · {story.seriesLabel || `Part ${seriesPos + 1}`} of {seriesStories.length}
                  </span>
                  {showSeriesList ? (
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!prevSeriesStory}
                    onClick={() => prevSeriesStory && onOpenSeriesStory(prevSeriesStory)}
                    className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] font-semibold text-zinc-200 disabled:opacity-30 hover:border-[#f5b800]/60 inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="w-3 h-3" /> Prev Part
                  </button>
                  <button
                    type="button"
                    disabled={!nextSeriesStory}
                    onClick={() => nextSeriesStory && onOpenSeriesStory(nextSeriesStory)}
                    className="px-2.5 py-1 rounded-lg bg-[#f5b800] text-black text-[11px] font-bold disabled:opacity-30 hover:bg-[#facc15] inline-flex items-center gap-1"
                  >
                    Next Part <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
              {showSeriesList && (
                <div className="mt-2.5 pt-2.5 border-t border-white/10 space-y-1 max-h-56 overflow-y-auto">
                  {seriesStories.map((part, idx) => {
                    const isCurr = part.id === story.id;
                    return (
                      <button
                        key={part.id}
                        type="button"
                        onClick={() => {
                          if (!isCurr) onOpenSeriesStory(part);
                          setShowSeriesList(false);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl flex items-center gap-2 text-xs transition-colors ${
                          isCurr
                            ? 'bg-[#221902] border border-[#f5b800]/60 text-[#facc15] font-bold'
                            : 'bg-white/[0.03] hover:bg-white/[0.08] text-zinc-200'
                        }`}
                      >
                        <span className="shrink-0 tabular-nums text-[11px] opacity-80">
                          {part.seriesLabel || `Part ${idx + 1}`}
                        </span>
                        <span className="truncate flex-1">{part.title}</span>
                        <span className="shrink-0 text-[10px] opacity-60 tabular-nums">
                          {formatWordCount(part.wordCount)} w
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {textViewMode === 'original' && hasOriginal ? (
            <div dir={originalRtl ? 'rtl' : 'ltr'} className="space-y-4">
              {missingSourceUrls.length > 0 && (
                <div className="archivist-prose space-y-2 mb-4">
                  <h1 className="!mt-0 !mb-2">{story.title}</h1>
                  {missingSourceUrls.map((u) => (
                    <p key={u.href} className="!mb-1">
                      <a
                        href={u.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all"
                      >
                        {u.label}
                      </a>
                    </p>
                  ))}
                </div>
              )}
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#221902] border border-[#c99600]/60 text-[11px] font-bold text-[#f5b800] font-sans">
                <Languages className="w-3.5 h-3.5" />
                Original Text ({originalLabel}) · {(story.originalContent || '').trim().length.toLocaleString()} chars
              </div>
              <div className="whitespace-pre-wrap break-words opacity-95">
                {story.originalContent}
              </div>
            </div>
          ) : textViewMode === 'split' && hasOriginal ? (
            <>
              {!richBodyStartsWithH1 && missingSourceUrls.length > 0 && (
                <div className="archivist-prose mb-6">
                  <h1 className="!mt-0 !mb-2">{story.title}</h1>
                  {missingSourceUrls.map((u) => (
                    <p key={u.href} className="!mb-1.5">
                      <a
                        href={u.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all"
                      >
                        {u.label}
                      </a>
                    </p>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
                <div dir={rtl ? 'rtl' : 'ltr'} className="min-w-0 space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#f5b800] font-sans border-b border-white/10 pb-1.5">
                    Translation{chapters.length > 1 ? ` · ${currentChapter.title}` : ''}
                  </div>
                  {activeChapterRichHtml ? (
                    <div
                      ref={richProseRef}
                      onClick={(e) => {
                        const img = (e.target as HTMLElement).closest('img') as HTMLImageElement | null;
                        if (img && img.getAttribute('src') && isSafeImageSrc(img.getAttribute('src') || '')) {
                          setLightboxSrc(img.getAttribute('src'));
                        }
                      }}
                      className="archivist-prose break-words opacity-95 [&_img]:cursor-zoom-in"
                    />
                  ) : (
                    <div className="whitespace-pre-wrap break-words opacity-95">
                      {searchOpen && searchQuery.trim()
                        ? renderTextWithSearchHighlights(
                            currentChapter.content,
                            searchQuery,
                            activeLocalForCurrentChapter
                          )
                        : currentChapter.content}
                    </div>
                  )}
                </div>
                <div
                  dir={originalRtl ? 'rtl' : 'ltr'}
                  className="min-w-0 space-y-3 md:border-l md:border-white/10 md:pl-6 pt-6 md:pt-0 border-t border-white/10 md:border-t-0"
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300 font-sans border-b border-white/10 pb-1.5 flex items-center justify-between gap-2">
                    <span>Original ({originalLabel})</span>
                    <span className="tabular-nums opacity-70">
                      {(story.originalContent || '').trim().length.toLocaleString()} chars
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap break-words opacity-95">
                    {story.originalContent}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {!richBodyStartsWithH1 && missingSourceUrls.length > 0 && (
                <div className="archivist-prose mb-6">
                  <h1 className="!mt-0 !mb-2">{story.title}</h1>
                  {missingSourceUrls.map((u) => (
                    <p key={u.href} className="!mb-1.5">
                      <a
                        href={u.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="break-all"
                      >
                        {u.label}
                      </a>
                    </p>
                  ))}
                </div>
              )}
              {chapters.length > 1 && (
                <h2 className="text-xl sm:text-2xl font-bold mb-6 text-[#f5b800] tracking-tight">
                  {currentChapter.title}
                </h2>
              )}
              {activeChapterRichHtml ? (
                <div
                  ref={richProseRef}
                  onClick={(e) => {
                    const img = (e.target as HTMLElement).closest('img') as HTMLImageElement | null;
                    if (img && img.getAttribute('src') && isSafeImageSrc(img.getAttribute('src') || '')) {
                      setLightboxSrc(img.getAttribute('src'));
                    }
                  }}
                  className="archivist-prose break-words opacity-95 [&_img]:cursor-zoom-in"
                />
              ) : (
                <div className="whitespace-pre-wrap break-words opacity-95">
                  {searchOpen && searchQuery.trim()
                    ? renderTextWithSearchHighlights(
                        currentChapter.content,
                        searchQuery,
                        activeLocalForCurrentChapter
                      )
                    : currentChapter.content}
                </div>
              )}
            </>
          )}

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
          {/* Seamless Multi-Part Series Footer */}
          {seriesStories.length > 1 && onOpenSeriesStory && (
            <div className="mt-12 pt-6 border-t border-white/10 font-sans space-y-3">
              <div className="flex items-center justify-between text-xs text-[#facc15] font-bold">
                <span className="inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  Continue Series: {story.seriesTitle || 'Linked Parts'}
                </span>
                <span className="tabular-nums opacity-80">
                  {seriesPos + 1} / {seriesStories.length}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {prevSeriesStory ? (
                  <button
                    type="button"
                    onClick={() => onOpenSeriesStory(prevSeriesStory)}
                    className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 hover:border-[#f5b800]/60 text-left transition-colors"
                  >
                    <div className="text-[10px] uppercase tracking-wider text-zinc-400 flex items-center gap-1">
                      <ChevronLeft className="w-3 h-3" /> Previous Part
                    </div>
                    <div className="text-sm font-bold text-white truncate mt-0.5">
                      {prevSeriesStory.title}
                    </div>
                  </button>
                ) : (
                  <div />
                )}
                {nextSeriesStory && (
                  <button
                    type="button"
                    onClick={() => onOpenSeriesStory(nextSeriesStory)}
                    className="p-3.5 rounded-xl bg-[#221902] border border-[#f5b800]/60 hover:bg-[#2d2103] text-left transition-colors"
                  >
                    <div className="text-[10px] uppercase tracking-wider text-[#facc15] flex items-center gap-1">
                      Next Part <ChevronRight className="w-3 h-3" />
                    </div>
                    <div className="text-sm font-bold text-white truncate mt-0.5">
                      {nextSeriesStory.title}
                    </div>
                  </button>
                )}
              </div>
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
                {
                  label: `Story Codex${codexPreviewEntries.length > 0 ? ` (${codexPreviewEntries.length})` : ''}`,
                  icon: BookOpen,
                  highlight: true,
                  onClick: () => {
                    setActivePanel(null);
                    setShowCodex(true);
                  },
                },
                {
                  label: hasOriginal ? `Original Text (${originalLabel})` : 'Add Original Text (Raw)',
                  icon: Languages,
                  onClick: () => {
                    if (hasOriginal) {
                      setActivePanel(null);
                      setTextViewMode((m) => (m === 'translation' ? 'original' : 'translation'));
                    } else {
                      setEditTab('original');
                      setActivePanel('edit');
                    }
                  },
                },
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
                ...(onEditTags
                  ? [
                      {
                        label: 'Tags & AI Re-tag',
                        icon: Tag,
                        onClick: () => {
                          setActivePanel(null);
                          onEditTags(story);
                        },
                      },
                    ]
                  : []),
                {
                  label: 'Edit Story',
                  icon: Pencil,
                  highlight: true,
                  onClick: () => {
                    setEditChapterIdx(Math.min(chapterIdx, Math.max(0, editChapterDrafts.length - 1)));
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
                type="button"
                onClick={() =>
                  setPendingAction({
                    title: 'Apply text cleanup?',
                    message: `This will edit "${story.title}" and remove ${cleanPreview.removedChars} stray characters. You can use Undo right after.`,
                    confirmLabel: 'Apply Cleanup',
                    tone: 'warning',
                    onConfirm: handleApplyCleanText,
                  })
                }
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
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          title: 'Remove source URL?',
                          message: `Delete this source link from "${story.title}"?\n${u}`,
                          confirmLabel: 'Remove URL',
                          tone: 'danger',
                          onConfirm: () => handleRemoveUrl(u),
                        })
                      }
                      aria-label="Remove source URL"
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
          <div className="grid grid-cols-3 border-b border-[#222226] bg-[#0a0a0c] shrink-0">
            <button
              onClick={() => setEditTab('details')}
              className={`py-3 text-xs sm:text-sm font-semibold relative ${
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
              className={`py-3 text-xs sm:text-sm font-semibold relative tabular-nums ${
                editTab === 'content' ? 'text-[#f5b800]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Content ({formatWordCount(editWordCount)})
              {editTab === 'content' && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#f5b800]" />
              )}
            </button>
            <button
              onClick={() => setEditTab('original')}
              className={`py-3 text-xs sm:text-sm font-semibold relative inline-flex items-center justify-center gap-1 ${
                editTab === 'original' ? 'text-[#f5b800]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span>Original</span>
              {editOriginalContent.trim() && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#f5b800]" />
              )}
              {editTab === 'original' && (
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
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800] flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5" /> Source URLs ({editUrls.length})
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={newUrl}
                        onChange={(e) => setNewUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && newUrl.trim()) {
                            e.preventDefault();
                            const trimmed = newUrl.trim();
                            if (!editUrls.includes(trimmed)) setEditUrls((prev) => [...prev, trimmed]);
                            setNewUrl('');
                          }
                        }}
                        placeholder="https://example.com/story-source..."
                        className="flex-1 h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const trimmed = newUrl.trim();
                          if (!trimmed) return;
                          if (!editUrls.includes(trimmed)) setEditUrls((prev) => [...prev, trimmed]);
                          setNewUrl('');
                        }}
                        className="px-3.5 h-10 rounded-xl bg-[#1a1a1e] border border-[#2c2c31] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]"
                      >
                        + Add
                      </button>
                    </div>
                    {editUrls.length > 0 && (
                      <div className="space-y-1 pt-0.5">
                        {editUrls.map((u) => (
                          <div
                            key={u}
                            className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#141418] border border-[#26262e] text-[11px] text-zinc-300"
                          >
                            <span className="truncate font-mono">{u}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setPendingAction({
                                  title: 'Remove source URL?',
                                  message: `Remove "${u}" from this story?`,
                                  confirmLabel: 'Remove',
                                  tone: 'danger',
                                  onConfirm: () => setEditUrls((prev) => prev.filter((x) => x !== u)),
                                })
                              }
                              className="text-zinc-500 hover:text-red-400 shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Cover / Avatar Image Manager */}
                <div className="space-y-3 p-4 rounded-2xl bg-[#121215] border border-[#26262c]">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800] flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5" /> Story Avatar / Cover
                    </label>
                    {editCoverImage && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            title: 'Remove cover image?',
                            message: 'Clear the custom cover/avatar image from this story?',
                            confirmLabel: 'Remove Cover',
                            tone: 'danger',
                            onConfirm: () => setEditCoverImage(''),
                          })
                        }
                        className="text-[11px] font-semibold text-zinc-400 hover:text-red-400"
                      >
                        Reset to Auto
                      </button>
                    )}
                  </div>

                  <div className="flex items-start gap-4">
                    <div className="w-20 h-20 rounded-2xl overflow-hidden bg-zinc-900 border border-[#2f2f36] shrink-0 flex items-center justify-center">
                      {effectiveCoverPreview ? (
                        <img
                          src={effectiveCoverPreview}
                          alt="Story cover preview"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-zinc-600" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-2">
                      <p className="text-[11px] text-zinc-400 leading-snug">
                        {editCoverImage
                          ? 'Using your custom cover image in the Library.'
                          : inlineImagesInStory.length > 0
                            ? 'Automatically using the first inline image from your story.'
                            : 'Upload an image, paste a URL, or add an inline image inside Content.'}
                      </p>
                      <button
                        type="button"
                        disabled={coverUploading}
                        onClick={() => coverFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#221902] border border-[#c99600]/60 text-[#f5b800] text-xs font-bold hover:bg-[#2d2103]"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {coverUploading ? 'Compressing...' : 'Upload Avatar'}
                      </button>
                      <input
                        ref={coverFileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => handleUploadCoverFile(e.target.files)}
                      />
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={coverUrlDraft}
                      onChange={(e) => setCoverUrlDraft(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleApplyCoverUrl())}
                      placeholder="Or paste https:// image URL..."
                      className="flex-1 h-9 bg-[#1a1a1f] border border-[#2c2c31] rounded-xl px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
                    />
                    <button
                      type="button"
                      onClick={handleApplyCoverUrl}
                      className="px-3.5 h-9 rounded-xl bg-[#1f1f24] border border-[#2f2f36] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]"
                    >
                      Set URL
                    </button>
                  </div>

                  {inlineImagesInStory.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        Pick from inline story images:
                      </div>
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {inlineImagesInStory.slice(0, 8).map((src, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setEditCoverImage(src)}
                            className={`w-12 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition-colors ${
                              editCoverImage === src ? 'border-[#f5b800]' : 'border-transparent hover:border-zinc-500'
                            }`}
                          >
                            <img src={src} alt="" className="w-full h-full object-cover" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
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
                          onClick={() =>
                            setPendingAction({
                              title: `Remove tag "${tag}"?`,
                              message: `Remove "${tag}" from this story?`,
                              confirmLabel: 'Remove Tag',
                              tone: 'danger',
                              onConfirm: () => setEditTags((p) => p.filter((x) => x !== tag)),
                            })
                          }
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
                      {allEndingOptions.map((opt) => {
                        const active =
                          !!editEnding &&
                          (endingValueToId(editEnding) || editEnding).toLowerCase() ===
                            opt.id.toLowerCase();
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              if (active) {
                                setPendingAction({
                                  title: `Clear ending "${opt.label}"?`,
                                  message: `Remove the ending type "${opt.label}" from this story?`,
                                  confirmLabel: 'Clear Ending',
                                  tone: 'warning',
                                  onConfirm: () => setEditEnding(null),
                                });
                              } else {
                                setEditEnding(opt.id);
                              }
                            }}
                            className={`px-3 py-1.5 rounded-full border text-xs font-medium ${
                              active
                                ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                                : 'bg-[#17171a] border-[#2e2e33] text-zinc-300'
                            }`}
                          >
                            {opt.label}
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
                      {allIntensityOptions.map((lvl) => {
                        const active =
                          !!editIntensity && editIntensity.toLowerCase() === lvl.toLowerCase();
                        return (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => {
                              if (active) {
                                setPendingAction({
                                  title: `Clear intensity "${lvl}"?`,
                                  message: `Remove the intensity level "${lvl}" from this story?`,
                                  confirmLabel: 'Clear Intensity',
                                  tone: 'warning',
                                  onConfirm: () => setEditIntensity(null),
                                });
                              } else {
                                setEditIntensity(lvl as IntensityLevel);
                              }
                            }}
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
                          onClick={() => {
                            if (active) {
                              setPendingAction({
                                title: `Remove genre "${g}"?`,
                                message: `Remove "${g}" from this story?`,
                                confirmLabel: 'Remove Genre',
                                tone: 'danger',
                                onConfirm: () => setEditGenres((p) => p.filter((x) => x !== g)),
                              });
                            } else {
                              setEditGenres((p) => [...p, g]);
                            }
                          }}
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
                              setPendingAction({
                                title: 'Delete metadata field?',
                                message: `Remove "${row.key || 'this field'}"${row.value ? ` (${row.value})` : ''} from this story?`,
                                confirmLabel: 'Remove Field',
                                tone: 'danger',
                                onConfirm: () =>
                                  setEditMetaRows((rows) => rows.filter((_, i) => i !== idx)),
                              })
                            }
                            aria-label="Remove metadata field"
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
            ) : editTab === 'original' ? (
              <div className="max-w-4xl mx-auto space-y-3 h-full flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Languages className="w-4 h-4 text-[#f5b800]" />
                    <select
                      value={editOriginalLanguage}
                      onChange={(e) => setEditOriginalLanguage(e.target.value)}
                      className="h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                    >
                      <option value="">Auto-detect language</option>
                      <option value="中文">中文 (Chinese)</option>
                      <option value="日本語">日本語 (Japanese)</option>
                      <option value="한국어">한국어 (Korean)</option>
                      <option value="العربية">العربية (Arabic)</option>
                      <option value="English">English</option>
                      <option value="Raw">Raw / Original</option>
                    </select>
                    <span className="text-xs text-zinc-400 tabular-nums">
                      {editOriginalContent.trim().length.toLocaleString()} chars
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => editOriginalFileRef.current?.click()}
                      className="px-3 h-9 rounded-lg bg-[#1b1b20] border border-[#2f2f38] text-xs font-semibold text-zinc-200 hover:border-[#f5b800] inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#f5b800]" />
                      Import .txt
                    </button>
                    <input
                      ref={editOriginalFileRef}
                      type="file"
                      accept=".txt,.md,.markdown"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const txt = await file.text();
                          setEditOriginalContent(txt);
                          if (/[\u4e00-\u9fff]/.test(txt)) {
                            setEditOriginalLanguage((prev) => prev || '中文');
                          }
                          onNotify(`Loaded original text from "${file.name}". Tap Save to keep.`, 'success');
                        } catch {
                          onNotify('Could not read file.', 'error');
                        } finally {
                          if (editOriginalFileRef.current) editOriginalFileRef.current.value = '';
                        }
                      }}
                    />
                    {editOriginalContent.trim() && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            title: 'Clear original text?',
                            message: 'Remove the stored original/raw text from this story? Your main translated story will not be affected.',
                            confirmLabel: 'Clear Original',
                            tone: 'danger',
                            onConfirm: () => setEditOriginalContent(''),
                          })
                        }
                        className="px-3 h-9 rounded-lg bg-red-950/35 border border-red-500/30 text-xs font-semibold text-red-300 hover:bg-red-950/60"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-zinc-400 shrink-0">
                  Keep the original untranslated novel (e.g., Chinese raw) attached here. Tap the <strong className="text-[#f5b800]">Languages</strong> button in the reader header anytime to switch between your translation and the original text (or view side-by-side).
                </p>
                <textarea
                  value={editOriginalContent}
                  onChange={(e) => setEditOriginalContent(e.target.value)}
                  dir={isMostlyRTL(editOriginalContent) ? 'rtl' : 'ltr'}
                  placeholder="Paste original Chinese / Japanese / Korean / raw text here..."
                  className="flex-1 min-h-[320px] w-full bg-[#121215] border border-[#2c2c31] rounded-2xl p-4 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800] leading-relaxed resize-y"
                />
              </div>
            ) : (
              <div className="max-w-4xl mx-auto space-y-3 h-full flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    {editChapterDrafts.length > 1 && (
                      <select
                        value={editChapterIdx}
                        onChange={(e) => setEditChapterIdx(Number(e.target.value))}
                        className="h-8 bg-[#18181b] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800] max-w-[220px]"
                      >
                        {editChapterDrafts.map((ch, idx) => (
                          <option key={ch.id || idx} value={idx}>
                            {idx + 1}. {ch.title}
                          </option>
                        ))}
                      </select>
                    )}
                    <span>{editWordCount.toLocaleString()} total words</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const draft = editChapterDrafts[editChapterIdx];
                      if (!draft) return;
                      const plain = richHtmlToPlainText(draft.richContent) || draft.content;
                      const res = cleanStoryText(plain);
                      const cleanedHtml = plainTextToRichHtml(res.cleaned);
                      setEditChapterDrafts((prev) =>
                        prev.map((c, i) =>
                          i === editChapterIdx ? { ...c, content: res.cleaned, richContent: cleanedHtml } : c
                        )
                      );
                      onNotify(`Cleaned draft text (removed ${res.removedChars} chars).`, 'info');
                    }}
                    className="inline-flex items-center gap-1 text-[#f5b800] hover:underline font-medium"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Clean Text
                  </button>
                </div>

                <RichStoryEditor
                  key={`rich-ch-${editChapterIdx}-${story.id}`}
                  initialHtml={
                    editChapterDrafts[editChapterIdx]?.richContent ||
                    plainTextToRichHtml(editChapterDrafts[editChapterIdx]?.content || editContent)
                  }
                  onChange={(html) => handleRichChapterChange(editChapterIdx, html)}
                  onSetAsCover={(src) => setEditCoverImage(src)}
                  onNotify={onNotify}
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
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['app', 'oled', 'charcoal', 'sepia'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => onReadingSettingsChange({ ...readingSettings, theme: t })}
                    className={`py-2.5 px-2 rounded-xl border text-xs font-semibold capitalize whitespace-nowrap ${
                      readingSettings.theme === t
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1b1b1e] border-[#2c2c31] text-zinc-300'
                    }`}
                  >
                    {t === 'app' ? 'Match App' : t === 'oled' ? 'OLED' : t}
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

      <ConfirmDialog
        open={pendingAction !== null}
        title={pendingAction?.title ?? ''}
        message={pendingAction?.message ?? ''}
        confirmLabel={pendingAction?.confirmLabel ?? 'Confirm'}
        tone={pendingAction?.tone ?? 'danger'}
        onConfirm={async () => {
          const action = pendingAction?.onConfirm;
          setPendingAction(null);
          if (action) await action();
        }}
        onCancel={() => setPendingAction(null)}
      />

      {/* Fullscreen Inline Image Lightbox */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 z-[80] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            aria-label="Close image preview"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 text-white hover:bg-white/20 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxSrc}
            alt="Full size illustration"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[90vh] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}

      {/* Optional Floating Story Codex Button */}
      {codexPlacement === 'floating-button' && !showCodex && !activePanel && (
        <button
          type="button"
          onClick={() => setShowCodex(true)}
          aria-label="Open Story Codex"
          className="fixed bottom-6 right-5 z-40 h-11 px-3.5 rounded-full bg-[#1a1609]/95 border border-[#c99600] text-[#f5b800] shadow-xl shadow-black/60 backdrop-blur-sm hover:bg-[#2a220c] inline-flex items-center gap-2 text-xs font-bold mb-safe"
        >
          <BookOpen className="w-4 h-4" />
          <span>Codex</span>
          {codexPreviewEntries.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#f5b800] text-black text-[10px] font-extrabold tabular-nums">
              {codexPreviewEntries.length}
            </span>
          )}
        </button>
      )}

      {/* Story Codex Overlay (preserves exact reader chapter & scroll position) */}
      <StoryCodexModal
        open={showCodex}
        story={story}
        chapters={chapters}
        currentChapterIndex={chapterIdx}
        codex={codex}
        aiSettings={aiSettings}
        imageAISettings={imageAISettings}
        onSaveCodex={onSaveCodex}
        onSaveImageAISettings={onSaveImageAISettings}
        onJumpToChapter={(targetIdx) => {
          const clamped = Math.max(0, Math.min(Math.max(0, chapters.length - 1), targetIdx));
          setChapterIdx(clamped);
          setShowCodex(false);
          window.setTimeout(() => {
            scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
          }, 80);
        }}
        onOpenSettings={() => {
          setShowCodex(false);
          onClose();
          onOpenSettings();
        }}
        onClose={() => setShowCodex(false)}
        onNotify={onNotify}
      />
    </div>
  );
};
