import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_AI_SETTINGS,
  DEFAULT_FILTER_STATE,
  DEFAULT_READING_SETTINGS,
  type AISettings,
  type BackupSnapshot,
  type Bookmark,
  type Chapter,
  type EndingType,
  type FilterState,
  type Folder,
  type HistoryEntry,
  type ImageAISettings,
  type IndexStats,
  type IntensityLevel,
  type LibraryViewMode,
  type NavTab,
  type ReadingSettings,
  type Story,
  type StoryCodex,
  type StoryIntelAnalysis,
  type TaggingProfile,
} from './types/archive';
import {
  archivistDB,
  filterAndSortStories,
  loadAISettings,
  loadDefaultLibraryView,
  loadImageAISettings,
  loadReadingSettings,
  loadTaggingProfile,
  saveAISettingsLocal,
  saveDefaultLibraryViewLocal,
  saveImageAISettingsLocal,
  saveReadingSettingsLocal,
  saveTaggingProfileLocal,
} from './db/database';
import { DEFAULT_TAGGING_PROFILE } from './utils/tagTaxonomy';
import { DEFAULT_IMAGE_AI_SETTINGS } from './utils/imageModels';
import {
  applyAppThemeToDocument,
  loadAppTheme,
  saveAppTheme,
  type AppThemeId,
} from './utils/themes';
import { generateUUID } from './utils/textTools';
import { NavBar } from './components/NavBar';
import { LibraryView } from './components/LibraryView';
import { FiltersDrawer } from './components/FiltersDrawer';
import { AddView } from './components/AddView';
import { SearchView } from './components/SearchView';
import { SettingsView } from './components/SettingsView';
import { ReaderView } from './components/ReaderView';
import type { StoryIntelProgress } from './components/StoryIntelModal';
import { FolderPickerModal } from './components/FolderPickerModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { AutoTagModal } from './components/AutoTagModal';
import { QuickTagEditorModal } from './components/QuickTagEditorModal';
import { SeriesManagerModal } from './components/SeriesManagerModal';
import { Toast, type ToastMessage } from './components/Toast';
import { BackgroundJobBanner } from './components/BackgroundJobBanner';
import { useBackgroundJobs } from './hooks/useBackgroundJobs';
import { useOnlineStatus } from './hooks/usePWAInstall';

const PAGE_SIZE = 24;

export default function App() {
  const [ready, setReady] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('library');
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTER_STATE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);

  const [allStories, setAllStories] = useState<Story[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [backups, setBackups] = useState<BackupSnapshot[]>([]);
  const [stats, setStats] = useState<IndexStats | null>(null);
  const refreshSeqRef = useRef(0);

  const [aiSettings, setAISettings] = useState<AISettings>(() =>
    loadAISettings(DEFAULT_AI_SETTINGS)
  );
  const [readingSettings, setReadingSettings] = useState<ReadingSettings>(() =>
    loadReadingSettings(DEFAULT_READING_SETTINGS)
  );
  const [defaultLibraryView, setDefaultLibraryView] = useState<LibraryViewMode>(() =>
    loadDefaultLibraryView('cards')
  );
  const [taggingProfile, setTaggingProfile] = useState<TaggingProfile>(() =>
    loadTaggingProfile(DEFAULT_TAGGING_PROFILE)
  );
  const [imageAISettings, setImageAISettings] = useState<ImageAISettings>(() =>
    loadImageAISettings(DEFAULT_IMAGE_AI_SETTINGS)
  );
  const [appTheme, setAppTheme] = useState<AppThemeId>(() => loadAppTheme());

  const handleChangeAppTheme = useCallback((next: AppThemeId) => {
    setAppTheme(next);
    saveAppTheme(next);
    applyAppThemeToDocument(next);
  }, []);

  useEffect(() => {
    applyAppThemeToDocument(appTheme);
  }, [appTheme]);

  const handleChangeDefaultLibraryView = (mode: LibraryViewMode) => {
    setDefaultLibraryView(mode);
    saveDefaultLibraryViewLocal(mode);
  };

  const handleChangeTaggingProfile = (next: TaggingProfile) => {
    setTaggingProfile(next);
    saveTaggingProfileLocal(next);
  };

  const handleSaveImageAISettings = (next: ImageAISettings) => {
    setImageAISettings(next);
    saveImageAISettingsLocal(next);
  };

  // Active Reader State
  const [readingStory, setReadingStory] = useState<Story | null>(null);
  const [readingInitialChapter, setReadingInitialChapter] = useState<number | undefined>(undefined);
  const [readingChapters, setReadingChapters] = useState<Chapter[]>([]);
  const [readingBookmarks, setReadingBookmarks] = useState<Bookmark[]>([]);
  const [readingAnalyses, setReadingAnalyses] = useState<StoryIntelAnalysis[]>([]);
  const [readingCodex, setReadingCodex] = useState<StoryCodex | null>(null);
  const [generatingIntel, setGeneratingIntel] = useState(false);
  const [intelProgress, setIntelProgress] = useState<StoryIntelProgress | null>(null);
  const [intelError, setIntelError] = useState<string | null>(null);
  const intelAbortRef = useRef<AbortController | null>(null);

  // Folder Picker State
  const [folderPicker, setFolderPicker] = useState<{
    open: boolean;
    storyIds: string[];
    currentFolderId: string | null;
  }>({ open: false, storyIds: [], currentFolderId: null });

  // Favorite Confirmation State
  const [pendingFavoriteStory, setPendingFavoriteStory] = useState<Story | null>(null);
  const [autoTagOpen, setAutoTagOpen] = useState(false);
  const [autoTagTab, setAutoTagTab] = useState<'scan' | 'patch' | 'rules' | 'unify'>('scan');
  const [quickTagStory, setQuickTagStory] = useState<Story | null>(null);
  const [seriesOpen, setSeriesOpen] = useState(false);

  // Android Web Share Target Draft
  const [sharedDraft, setSharedDraft] = useState<{
    title?: string;
    text?: string;
    url?: string;
  } | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);
  const isOnline = useOnlineStatus();

  const notify = useCallback((text: string, kind: 'success' | 'error' | 'info' = 'info') => {
    const id = generateUUID();
    setToast({ id, text, kind });
    setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3600);
  }, []);

  const refreshData = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const [fullStories, folderList, histList, backupList, st] = await Promise.all([
      archivistDB.getAllStories(),
      archivistDB.getFolders(),
      archivistDB.getHistory(),
      archivistDB.getBackups(),
      archivistDB.getStats(),
    ]);
    // Ignore stale out-of-order refreshes so rapid actions never jump backward
    if (seq !== refreshSeqRef.current) return;
    setAllStories(fullStories);
    setFolders(folderList);
    setHistory(histList);
    setBackups(backupList);
    setStats(st);
  }, []);

  const bgJobs = useBackgroundJobs({
    taggingProfile,
    aiSettings,
    onRefreshStories: refreshData,
    onNotify: notify,
  });

  // Register Service Worker & Initialize DB + Check Android Share Target query params
  useEffect(() => {
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    const params = new URLSearchParams(window.location.search);
    const shareTitle = params.get('share_title');
    const shareText = params.get('share_text');
    const shareUrl = params.get('share_url');
    if (shareTitle || shareText || shareUrl) {
      setSharedDraft({
        title: shareTitle || undefined,
        text: shareText || undefined,
        url: shareUrl || undefined,
      });
      setActiveTab('add');
      window.history.replaceState({}, '', window.location.pathname);
    }

    (async () => {
      await archivistDB.ensureInitialized();
      await refreshData();
      setReady(true);

      // Session auto-backup check
      const currentSettings = loadAISettings(DEFAULT_AI_SETTINGS);
      const last = currentSettings.lastBackupAt || 0;
      const shouldBackup =
        currentSettings.autoBackupMode === 'session'
          ? Date.now() - last > 1000 * 60 * 30
          : Date.now() - last > 1000 * 60 * 60 * 24;
      if (shouldBackup && last > 0) {
        const snap = await archivistDB.createBackupSnapshot(
          currentSettings.autoBackupMode,
          currentSettings.keepBackups
        );
        const updated = { ...currentSettings, lastBackupAt: snap.createdAt };
        setAISettings(updated);
        saveAISettingsLocal(updated);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Instant 0ms in-memory filtering, sorting & pagination (never hits IndexedDB!)
  const { filtered: filteredStories, allTags } = useMemo(
    () => filterAndSortStories(allStories, filters),
    [allStories, filters]
  );
  const totalFiltered = filteredStories.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const storiesPage = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredStories.slice(start, start + PAGE_SIZE);
  }, [filteredStories, safePage]);

  const handleOpenStory = async (story: Story, targetChapterIndex?: number) => {
    const [chapters, bookmarks, analyses, codex] = await Promise.all([
      archivistDB.getChaptersForStory(story.id),
      archivistDB.getBookmarksForStory(story.id),
      archivistDB.getAnalysesForStory(story.id),
      archivistDB.getCodexForStory(story.id),
    ]);
    setReadingInitialChapter(targetChapterIndex);
    setReadingStory(story);
    setReadingChapters(chapters);
    setReadingBookmarks(bookmarks);
    setReadingAnalyses(analyses);
    setReadingCodex(codex);
    setIntelError(null);
    await archivistDB.recordHistory(
      story,
      targetChapterIndex !== undefined ? targetChapterIndex : (story.lastChapterIndex || 0)
    );
    await refreshData();
  };

  const handleSaveNewStory = async (payload: {
    title?: string;
    author?: string;
    content: string;
    tags?: string[];
    genres?: string[];
    endingType?: EndingType | null;
    intensity?: IntensityLevel | null;
    folderId?: string | null;
    sourceUrls?: string[];
    originalContent?: string | null;
    originalLanguage?: string;
  }) => {
    const saved = await archivistDB.saveStory(payload);
    await refreshData();
    return saved;
  };

  const handleBulkImportJson = async (rawJson: string): Promise<number> => {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed.stories) && parsed.schema === 'the-archivist-v1') {
      const res = await archivistDB.restoreFromArchiveObject(parsed);
      await refreshData();
      return res.storiesRestored;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    let count = 0;
    for (const item of items) {
      if (item && typeof item.content === 'string') {
        await archivistDB.saveStory({
          title: item.title,
          author: item.author,
          content: item.content,
          tags: Array.isArray(item.tags) ? item.tags : [],
          genres: Array.isArray(item.genres) ? item.genres : [],
        });
        count++;
      }
    }
    await refreshData();
    return count;
  };

  const handleToggleFavorite = (story: Story) => {
    setPendingFavoriteStory(story);
  };

  const confirmToggleFavorite = async () => {
    if (!pendingFavoriteStory) return;
    const nextFavorite = !pendingFavoriteStory.favorite;
    await archivistDB.updateStoryMeta(pendingFavoriteStory.id, { favorite: nextFavorite });
    setPendingFavoriteStory(null);
    await refreshData();
    notify(
      nextFavorite ? 'Added to Favorites.' : 'Removed from Favorites.',
      'info'
    );
  };

  const handleMoveStoriesToFolder = async (folderId: string | null) => {
    for (const sid of folderPicker.storyIds) {
      await archivistDB.updateStoryMeta(sid, { folderId });
    }
    setFolderPicker({ open: false, storyIds: [], currentFolderId: null });
    await refreshData();
    notify('Updated folder assignment.', 'success');
  };

  const handleBulkDelete = async (ids: string[]) => {
    await archivistDB.deleteStories(ids);
    await refreshData();
    notify(`Deleted ${ids.length} ${ids.length === 1 ? 'story' : 'stories'}.`, 'info');
  };

  const handleCreateFolder = async (name: string, parentId: string | null) => {
    const created = await archivistDB.saveFolder({ name, parentId });
    await refreshData();
    notify(`Created folder "${created.name}".`, 'success');
    return created;
  };

  const handleDeleteFolder = async (id: string) => {
    await archivistDB.deleteFolder(id);
    if (filters.folderId === id) {
      setFilters((f) => ({ ...f, folderId: null }));
    }
    await refreshData();
    notify('Folder removed. Stories moved to root.', 'info');
  };

  const handleUpdateStoryContent = async (
    storyId: string,
    patch: {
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
      readingStatus?: Story['readingStatus'];
      folderId?: string | null;
      favorite?: boolean;
      customMetadata?: Record<string, string>;
    }
  ) => {
    const updated = await archivistDB.saveStory({ id: storyId, ...patch });
    const [chapters, analyses] = await Promise.all([
      archivistDB.getChaptersForStory(storyId),
      archivistDB.getAnalysesForStory(storyId),
    ]);
    setReadingStory(updated);
    setReadingChapters(chapters);
    setReadingAnalyses(analyses);
    await refreshData();
  };

  const handleCancelIntel = () => {
    intelAbortRef.current?.abort();
    intelAbortRef.current = null;
    setGeneratingIntel(false);
    setIntelProgress(null);
    notify('Story Intel analysis cancelled.', 'info');
  };

  const handleGenerateIntel = async () => {
    if (!readingStory || generatingIntel) return;

    if (
      aiSettings.provider !== 'ollama' &&
      aiSettings.provider !== 'gemini' &&
      !aiSettings.apiKey.trim()
    ) {
      const msg = 'No API key configured. Open Settings, enter your API key, and tap Save API Settings.';
      setIntelError(msg);
      notify(msg, 'error');
      return;
    }

    const controller = new AbortController();
    intelAbortRef.current = controller;
    const startedAt = Date.now();
    setGeneratingIntel(true);
    setIntelError(null);
    setIntelProgress({
      stage: 'Preparing story chapters...',
      current: 0,
      total: 1,
      elapsedSec: 0,
    });

    const elapsedTimer = window.setInterval(() => {
      setIntelProgress((prev) =>
        prev ? { ...prev, elapsedSec: Math.floor((Date.now() - startedAt) / 1000) } : prev
      );
    }, 1000);

    const postJsonWithTimeout = async (
      url: string,
      body: Record<string, unknown>,
      timeoutMs: number
    ) => {
      const stepAbort = new AbortController();
      const onParentAbort = () => stepAbort.abort();
      controller.signal.addEventListener('abort', onParentAbort, { once: true });
      const timer = window.setTimeout(() => stepAbort.abort(), timeoutMs);
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: stepAbort.signal,
          body: JSON.stringify(body),
        });
        const text = await resp.text();
        let data: Record<string, unknown> = {};
        try {
          data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
        } catch {
          throw new Error(
            resp.ok
              ? 'Server returned an unexpected non-JSON response.'
              : `Server error (HTTP ${resp.status}). Try again or use a faster model.`
          );
        }
        if (!resp.ok) {
          throw new Error(String(data.error || `Request failed (HTTP ${resp.status}).`));
        }
        return data;
      } catch (err) {
        if (controller.signal.aborted) {
          throw new DOMException('Cancelled by user', 'AbortError');
        }
        if (stepAbort.signal.aborted) {
          throw new Error(
            `Request timed out after ${Math.round(timeoutMs / 1000)}s. The AI provider took too long to respond.`
          );
        }
        throw err;
      } finally {
        window.clearTimeout(timer);
        controller.signal.removeEventListener('abort', onParentAbort);
      }
    };

    try {
      const sourceChapters = readingChapters.map((c) => ({ title: c.title, content: c.content }));
      const totalChars = sourceChapters.reduce((sum, ch) => sum + ch.content.length, 0);
      const basePayload = {
        provider: aiSettings.provider,
        baseUrl: aiSettings.baseUrl,
        apiKey: aiSettings.apiKey,
        model: aiSettings.activeModel,
        title: readingStory.title,
      };

      let finalData: Record<string, unknown>;

      if (totalChars <= 400000) {
        // Up to ~100k tokens: single direct full-story request
        setIntelProgress({
          stage: `Analyzing ${sourceChapters.length > 1 ? `${sourceChapters.length} chapters` : 'story'}...`,
          current: 1,
          total: 1,
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        });
        finalData = await postJsonWithTimeout(
          '/api/ai/story-intel',
          {
            ...basePayload,
            chapters: sourceChapters,
            totalChapters: sourceChapters.length,
          },
          240000
        );
      } else {
        // Ultra-long book (>100k tokens): group chapters into large ~280k-char batches
        const batches: Array<{ label: string; chapters: Array<{ title: string; content: string }> }> = [];
        let bucket: Array<{ title: string; content: string }> = [];
        let bucketChars = 0;
        let startIdx = 0;

        for (let i = 0; i < sourceChapters.length; i++) {
          const ch = sourceChapters[i];
          const chLen = Math.min(ch.content.length, 200000);
          if (bucket.length > 0 && (bucketChars + chLen > 280000 || bucket.length >= 20)) {
            const label =
              startIdx === i - 1 ? `Chapter ${startIdx + 1}` : `Chapters ${startIdx + 1}-${i}`;
            batches.push({ label, chapters: bucket });
            bucket = [];
            bucketChars = 0;
            startIdx = i;
          }
          bucket.push(ch);
          bucketChars += chLen;
        }
        if (bucket.length > 0) {
          const label =
            startIdx === sourceChapters.length - 1
              ? `Chapter ${startIdx + 1}`
              : `Chapters ${startIdx + 1}-${sourceChapters.length}`;
          batches.push({ label, chapters: bucket });
        }

        const totalSteps = batches.length + 1;
        const digests: Array<{ label: string; digest: string }> = new Array(batches.length);
        let completedBatches = 0;

        setIntelProgress({
          stage: `Reading ${batches[0].label} (batch 1 of ${batches.length})...`,
          current: 0,
          total: totalSteps,
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        });

        // Process batches with concurrency = 2 (fast without overwhelming rate limits)
        let nextIndex = 0;
        let fatalFailed = false;
        const runWorker = async () => {
          while (nextIndex < batches.length && !fatalFailed && !controller.signal.aborted) {
            const idx = nextIndex++;
            const batch = batches[idx];

            let batchRes: Record<string, unknown> | null = null;
            let lastErr: unknown = null;
            for (let attempt = 0; attempt < 2; attempt++) {
              try {
                batchRes = await postJsonWithTimeout(
                  '/api/ai/story-intel-batch',
                  {
                    ...basePayload,
                    batchLabel: batch.label,
                    chapters: batch.chapters,
                  },
                  180000
                );
                break;
              } catch (err) {
                lastErr = err;
                if (controller.signal.aborted || fatalFailed) throw err;
                if (attempt === 0) {
                  await new Promise((r) => setTimeout(r, 800));
                }
              }
            }
            if (!batchRes) {
              fatalFailed = true;
              throw lastErr || new Error(`Failed reading ${batch.label}.`);
            }
            if (fatalFailed || controller.signal.aborted) return;

            digests[idx] = {
              label: batch.label,
              digest: String(batchRes.digest || ''),
            };
            completedBatches++;
            setIntelProgress({
              stage:
                completedBatches < batches.length
                  ? `Finished ${batch.label} (${completedBatches}/${batches.length} batches)...`
                  : `Combining all ${sourceChapters.length} chapters into Story Intel...`,
              current: completedBatches,
              total: totalSteps,
              elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
            });
          }
        };

        await Promise.all([runWorker(), ...(batches.length > 1 ? [runWorker()] : [])]);

        setIntelProgress({
          stage: `Combining all ${sourceChapters.length} chapters into Story Intel...`,
          current: batches.length,
          total: totalSteps,
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        });

        finalData = await postJsonWithTimeout(
          '/api/ai/story-intel',
          {
            ...basePayload,
            digests,
            totalChapters: sourceChapters.length,
          },
          240000
        );
      }

      const nextVersion = (readingAnalyses[0]?.version || 0) + 1;
      const record: StoryIntelAnalysis = {
        id: generateUUID(),
        storyId: readingStory.id,
        version: nextVersion,
        provider: String(finalData.provider || aiSettings.provider),
        model: String(finalData.model || aiSettings.activeModel),
        promptVersion: String(finalData.promptVersion || 'v1.1'),
        sourceHash: readingStory.contentHash,
        chaptersProcessed: Number(finalData.chaptersProcessed) || sourceChapters.length,
        generatedAt: Number(finalData.generatedAt) || Date.now(),
        structured: finalData.structured as StoryIntelAnalysis['structured'],
      };
      await archivistDB.saveAnalysis(record);
      const refreshed = await archivistDB.getAnalysesForStory(readingStory.id);
      setReadingAnalyses(refreshed);
      await refreshData();
      setIntelError(null);
      notify(`Saved Story Intel v${nextVersion}.`, 'success');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const message = err instanceof Error ? err.message : 'Story Intel request failed.';
      setIntelError(message);
      notify(message, 'error');
    } finally {
      window.clearInterval(elapsedTimer);
      if (intelAbortRef.current === controller) {
        intelAbortRef.current = null;
      }
      setGeneratingIntel(false);
      setIntelProgress(null);
    }
  };

  const handleSaveAISettings = (next: AISettings) => {
    setAISettings(next);
    saveAISettingsLocal(next);
  };

  const handleReadingSettingsChange = (next: ReadingSettings) => {
    setReadingSettings(next);
    saveReadingSettingsLocal(next);
  };

  const handleBackupNow = async () => {
    const snap = await archivistDB.createBackupSnapshot('manual', aiSettings.keepBackups);
    const next = { ...aiSettings, lastBackupAt: snap.createdAt };
    handleSaveAISettings(next);
    await refreshData();
    notify(`Saved local backup snapshot (${snap.storyCount} stories).`, 'success');
  };

  const handleRestoreBackupJson = async (jsonText: string) => {
    const parsed = JSON.parse(jsonText);
    const res = await archivistDB.restoreFromArchiveObject(parsed);
    setFilters(DEFAULT_FILTER_STATE);
    setPage(1);
    await refreshData();
    notify(`Restored ${res.storiesRestored} stories and rebuilt indexes.`, 'success');
  };

  const handleRebuildIndexes = async () => {
    await archivistDB.rebuildAllIndexes();
    await refreshData();
    notify('Rebuilt full-text and semantic vector indexes.', 'success');
  };

  const favoritesCount = useMemo(
    () => allStories.reduce((acc, s) => acc + (s.favorite ? 1 : 0), 0),
    [allStories]
  );

  const untaggedCount = useMemo(
    () => allStories.reduce((acc, s) => acc + (s.tags.length === 0 ? 1 : 0), 0),
    [allStories]
  );

  const seriesCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of allStories) {
      if (s.seriesId) map.set(s.seriesId, (map.get(s.seriesId) || 0) + 1);
    }
    return map;
  }, [allStories]);

  const readingSeriesStories = useMemo(() => {
    if (!readingStory?.seriesId) return [];
    return allStories
      .filter((s) => s.seriesId === readingStory.seriesId)
      .sort((a, b) => (a.seriesOrder ?? 999) - (b.seriesOrder ?? 999));
  }, [allStories, readingStory?.seriesId]);

  return (
    <div className="min-h-screen th-canvas lg:pl-60">
      <NavBar
        activeTab={activeTab}
        onChange={setActiveTab}
        totalStories={allStories.length}
        appTheme={appTheme}
      />

      {!isOnline && (
        <div className="sticky top-0 z-30 bg-[#221902] border-b border-[#c99600]/50 text-[#facc15] text-xs font-medium text-center py-1.5 px-4">
          Offline mode — local archive and search remain fully available
        </div>
      )}

      {!ready ? (
        <div className="min-h-screen flex items-center justify-center bg-black text-zinc-400 text-sm">
          Opening local archive...
        </div>
      ) : (
        <main>
          {activeTab === 'library' && (
            <LibraryView
              stories={storiesPage}
              totalFiltered={totalFiltered}
              allStoriesCount={allStories.length}
              favoritesCount={favoritesCount}
              untaggedCount={untaggedCount}
              seriesCountMap={seriesCountMap}
              folders={folders}
              history={history}
              filters={filters}
              page={safePage}
              pageSize={PAGE_SIZE}
              defaultViewMode={defaultLibraryView}
              onPageChange={(nextPage) => setPage(Math.min(Math.max(1, nextPage), totalPages))}
              onFiltersChange={(next) => {
                setFilters(next);
                setPage(1);
              }}
              onOpenFilters={() => setFiltersOpen(true)}
              onOpenAutoTag={() => {
                setAutoTagTab('scan');
                setAutoTagOpen(true);
              }}
              onOpenSeries={() => setSeriesOpen(true)}
              onEditTags={(story) => setQuickTagStory(story)}
              onOpenStory={handleOpenStory}
              onOpenStoryById={async (storyId) => {
                const found = await archivistDB.getStoryById(storyId);
                if (found) handleOpenStory(found);
              }}
              onToggleFavorite={handleToggleFavorite}
              onOpenFolderPicker={(storyIds, currentFolderId) =>
                setFolderPicker({ open: true, storyIds, currentFolderId })
              }
              onBulkDelete={handleBulkDelete}
              onCreateFolder={handleCreateFolder}
              onDeleteFolder={handleDeleteFolder}
            />
          )}

          {activeTab === 'add' && (
            <AddView
              folders={folders}
              existingStories={allStories}
              taggingProfile={taggingProfile}
              sharedDraft={sharedDraft}
              onConsumeSharedDraft={() => setSharedDraft(null)}
              onSaveStory={handleSaveNewStory}
              onBulkImportJson={handleBulkImportJson}
              onCreateFolder={(name, parentId) => archivistDB.saveFolder({ name, parentId })}
              onFinishBulkImport={async () => {
                await refreshData();
              }}
              onOpenLibrary={() => setActiveTab('library')}
              onNotify={notify}
              onOpenStory={handleOpenStory}
            />
          )}

          {activeTab === 'search' && (
            <SearchView
              stories={allStories}
              allTags={allTags}
              stats={stats}
              aiSettings={aiSettings}
              onOpenStory={handleOpenStory}
              onStatsChanged={refreshData}
              onNotify={notify}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              aiSettings={aiSettings}
              imageAISettings={imageAISettings}
              stats={stats}
              backups={backups}
              appTheme={appTheme}
              onChangeAppTheme={handleChangeAppTheme}
              defaultLibraryView={defaultLibraryView}
              onChangeDefaultLibraryView={handleChangeDefaultLibraryView}
              onSaveAISettings={handleSaveAISettings}
              onSaveImageAISettings={handleSaveImageAISettings}
              onBackupNow={handleBackupNow}
              onRestoreBackupJson={handleRestoreBackupJson}
              onRebuildIndexes={handleRebuildIndexes}
              onRunIntegrityCheck={() => archivistDB.runIntegrityCheck()}
              onRunBenchmark={() => archivistDB.runIsolatedBenchmark(2500)}
              onNotify={notify}
            />
          )}
        </main>
      )}

      <FiltersDrawer
        open={filtersOpen}
        filters={filters}
        taggingProfile={taggingProfile}
        onChange={(next) => {
          setFilters(next);
          setPage(1);
        }}
        onClose={() => setFiltersOpen(false)}
      />

      <FolderPickerModal
        open={folderPicker.open}
        folders={folders}
        currentFolderId={folderPicker.currentFolderId}
        onSelect={handleMoveStoriesToFolder}
        onCreateFolder={handleCreateFolder}
        onClose={() => setFolderPicker({ open: false, storyIds: [], currentFolderId: null })}
      />

      <ConfirmDialog
        open={Boolean(pendingFavoriteStory)}
        tone="favorite"
        title={pendingFavoriteStory?.favorite ? 'Remove from Favorites?' : 'Add to Favorites?'}
        message={
          pendingFavoriteStory
            ? pendingFavoriteStory.favorite
              ? `Remove "${pendingFavoriteStory.title}" from your Favorites?`
              : `Add "${pendingFavoriteStory.title}" to your Favorites?`
            : ''
        }
        confirmLabel={pendingFavoriteStory?.favorite ? 'Remove Favorite' : 'Add Favorite'}
        onConfirm={confirmToggleFavorite}
        onCancel={() => setPendingFavoriteStory(null)}
      />

      <AutoTagModal
        open={autoTagOpen}
        initialTab={autoTagTab}
        stories={allStories}
        aiSettings={aiSettings}
        taggingProfile={taggingProfile}
        bgJobs={bgJobs}
        onChangeTaggingProfile={handleChangeTaggingProfile}
        onClose={() => setAutoTagOpen(false)}
        onOpenSettings={() => setActiveTab('settings')}
        onRefreshStories={refreshData}
        onNotify={notify}
      />

      <QuickTagEditorModal
        story={quickTagStory}
        aiSettings={aiSettings}
        taggingProfile={taggingProfile}
        onClose={() => setQuickTagStory(null)}
        onOpenTagRules={() => {
          setAutoTagTab('rules');
          setAutoTagOpen(true);
        }}
        onSaved={async (updated) => {
          if (readingStory?.id === updated.id) setReadingStory(updated);
          await refreshData();
        }}
        onNotify={notify}
      />

      <SeriesManagerModal
        open={seriesOpen}
        stories={allStories}
        aiSettings={aiSettings}
        onClose={() => setSeriesOpen(false)}
        onOpenStory={(st) => handleOpenStory(st)}
        onRefreshStories={refreshData}
        onNotify={notify}
      />

      {readingStory && (
        <ReaderView
          key={readingStory.id}
          story={readingStory}
          folders={folders}
          chapters={readingChapters}
          bookmarks={readingBookmarks}
          analyses={readingAnalyses}
          codex={readingCodex}
          aiSettings={aiSettings}
          imageAISettings={imageAISettings}
          readingSettings={readingSettings}
          taggingProfile={taggingProfile}
          initialChapterIndex={readingInitialChapter}
          seriesStories={readingSeriesStories}
          onOpenSeriesStory={(part) => handleOpenStory(part, 0)}
          onEditTags={(st) => setQuickTagStory(st)}
          onSaveCodex={async (next) => {
            const saved = await archivistDB.saveCodex(next);
            setReadingCodex(saved);
          }}
          onSaveImageAISettings={handleSaveImageAISettings}
          onReadingSettingsChange={handleReadingSettingsChange}
          onClose={() => {
            setReadingStory(null);
            setReadingCodex(null);
            setReadingInitialChapter(undefined);
          }}
          onUpdateStoryContent={handleUpdateStoryContent}
          onAddBookmark={async (chapterIndex, label, snippet) => {
            await archivistDB.addBookmark({
              storyId: readingStory.id,
              chapterIndex,
              label,
              snippet,
              scrollRatio: 0,
            });
            setReadingBookmarks(await archivistDB.getBookmarksForStory(readingStory.id));
          }}
          onDeleteBookmark={async (id) => {
            await archivistDB.deleteBookmark(id);
            setReadingBookmarks(await archivistDB.getBookmarksForStory(readingStory.id));
          }}
          onGenerateIntel={handleGenerateIntel}
          onCancelIntel={handleCancelIntel}
          onDismissIntelError={() => setIntelError(null)}
          generatingIntel={generatingIntel}
          intelProgress={intelProgress}
          intelError={intelError}
          onOpenSettings={() => setActiveTab('settings')}
          onDeleteStory={async (id) => {
            await archivistDB.deleteStories([id]);
            await refreshData();
            notify('Story deleted.', 'info');
          }}
          onNotify={notify}
        />
      )}

      {!autoTagOpen && !readingStory && (
        <BackgroundJobBanner
          jobState={bgJobs.jobState}
          uploadingProgress={bgJobs.uploadingProgress}
          onOpen={() => {
            setAutoTagTab(bgJobs.jobState?.kind === 'targeted' ? 'patch' : 'scan');
            setAutoTagOpen(true);
          }}
          onDismiss={bgJobs.dismissBanner}
        />
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
