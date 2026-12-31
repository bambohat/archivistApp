import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Users,
  MapPin,
  Images,
  Sparkles,
  Plus,
  Pencil,
  Trash2,
  Upload,
  Link2,
  Shield,
  ShieldOff,
  Eye,
  Lock,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Star,
  Wand2,
  BookOpen,
  Settings,
  ImagePlus,
  Package,
  Copy,
  Check,
  AlertCircle,
  AlertTriangle,
  Clapperboard,
  LayoutGrid,
  Rows3,
  Quote,
  ArrowUpRight,
  Palette,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  AISettings,
  Chapter,
  CodexCategory,
  CodexEntry,
  CodexImage,
  CodexRelationship,
  CodexScene,
  ImageAISettings,
  ImageAspectRatio,
  PromptArtStylePreset,
  PromptPreferences,
  Story,
  StoryCodex,
} from '../types/archive';
import {
  ASPECT_RATIO_SIZES,
  DEFAULT_PROMPT_PREFERENCES,
  PROMPT_ART_STYLE_OPTIONS,
  buildPreferencesSummary,
  composeFinalImagePrompt,
  getActiveModelProfile,
  getArtStylePromptHint,
  getEffectiveNegativePrompt,
  getEntryPrimaryImage,
  getPreferredAspectForCategory,
  resolveImagePromptStyle,
} from '../utils/imageModels';
import { archivistDB } from '../db/database';
import { runComfyGeneration } from '../utils/comfyClient';
import { compressImageFile, isSafeImageSrc } from '../utils/richText';
import { generateUUID } from '../utils/textTools';
import { ConfirmDialog } from './ConfirmDialog';
import { PromptPreferencesEditor } from './PromptPreferencesEditor';

type CodexTab = 'scenes' | 'characters' | 'places' | 'gallery';
type GalleryFilter = 'all' | 'scene' | CodexCategory;
type SceneViewMode = 'strip' | 'grid';

interface StoryCodexModalProps {
  open: boolean;
  story: Story;
  chapters: Chapter[];
  currentChapterIndex: number;
  codex: StoryCodex | null;
  aiSettings: AISettings;
  imageAISettings: ImageAISettings;
  onSaveCodex: (next: StoryCodex) => Promise<void>;
  onSaveImageAISettings?: (next: ImageAISettings) => void;
  onJumpToChapter?: (chapterIndex: number) => void;
  onOpenSettings: () => void;
  onClose: () => void;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

interface GalleryItem {
  image: CodexImage;
  title: string;
  subtitle: string;
  ownerType: 'entry' | 'scene';
  ownerId: string;
  imageIndex: number;
  primaryImageIndex: number;
}

const SHOT_TYPE_OPTIONS = [
  'Wide Establishing',
  'Medium Shot',
  'Medium Two-Shot',
  'Close-Up',
  'Over-the-Shoulder',
  'Detail Shot',
  'Full Body',
];

function countPromptWords(text: string): number {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

function isWeakScenePrompt(text: string): boolean {
  const clean = (text || '').trim();
  return clean.length < 100 || countPromptWords(clean) < 18;
}

function getEffectiveImageApiKey(imageSettings: ImageAISettings, textSettings: AISettings): string {
  if (imageSettings.useSameKeyAsText && !imageSettings.apiKey.trim()) {
    return textSettings.apiKey.trim();
  }
  if (imageSettings.useSameKeyAsText && imageSettings.provider !== 'gemini') {
    return textSettings.apiKey.trim() || imageSettings.apiKey.trim();
  }
  return imageSettings.apiKey.trim() || (imageSettings.provider === 'gemini' ? textSettings.apiKey.trim() : '');
}

async function compressDataUrlClient(dataUrl: string, maxDim = 1024, quality = 0.86): Promise<string> {
  if (!dataUrl.startsWith('data:image/')) return dataUrl;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = dataUrl;
    });
    let { width, height } = img;
    if (width <= maxDim && height <= maxDim && dataUrl.length < 520_000) return dataUrl;
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.drawImage(img, 0, 0, width, height);
    const webp = canvas.toDataURL('image/webp', quality);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
  } catch {
    return dataUrl;
  }
}

export const StoryCodexModal: React.FC<StoryCodexModalProps> = ({
  open,
  story,
  chapters,
  currentChapterIndex,
  codex,
  aiSettings,
  imageAISettings,
  onSaveCodex,
  onSaveImageAISettings,
  onJumpToChapter,
  onOpenSettings,
  onClose,
  onNotify,
}) => {
  const [tab, setTab] = useState<CodexTab>('scenes');
  const [sceneViewMode, setSceneViewMode] = useState<SceneViewMode>('strip');
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>('all');
  const [authorMode, setAuthorMode] = useState<boolean>(imageAISettings.codexAuthorModeDefault);
  const [spoilerSafe, setSpoilerSafe] = useState<boolean>(
    codex?.spoilerSafe ?? imageAISettings.codexSpoilerHideDefault
  );

  // Selected profile entry ID
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  // Full-screen swipe lightbox state
  const [lightboxItems, setLightboxItems] = useState<GalleryItem[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number>(0);
  const touchStartX = useRef<number | null>(null);

  // Entry Add / Edit form
  const [editingEntry, setEditingEntry] = useState<{
    mode: 'create' | 'edit';
    id?: string;
    category: CodexCategory;
    name: string;
    role: string;
    age: string;
    description: string;
    appearance: string;
    visualAnchor: string;
    relationships: CodexRelationship[];
    firstChapterIndex: number;
    imagePrompt: string;
    negativePrompt: string;
  } | null>(null);
  const [relDraft, setRelDraft] = useState({ name: '', dynamic: '', notes: '' });

  // Scene Add / Edit form
  const [editingScene, setEditingScene] = useState<{
    mode: 'create' | 'edit';
    id?: string;
    chapterIndex: number;
    title: string;
    caption: string;
    excerpt: string;
    characterNamesText: string;
    placeName: string;
    shotType: string;
    poseSafetyNote: string;
    recommendedAspect: ImageAspectRatio;
    imagePrompt: string;
    negativePrompt: string;
  } | null>(null);

  // Add image URL dialog inside profile
  const [showUrlBox, setShowUrlBox] = useState(false);
  const [imgUrlDraft, setImgUrlDraft] = useState('');
  const [imgCaptionDraft, setImgCaptionDraft] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sceneFileInputRef = useRef<HTMLInputElement>(null);
  const [uploadTargetSceneId, setUploadTargetSceneId] = useState<string | null>(null);

  // AI Codex & Scene Storyboard Generation state
  const [showGenOptions, setShowGenOptions] = useState(false);
  const [genIncludeScenes, setGenIncludeScenes] = useState(true);
  const [showSceneGenOptions, setShowSceneGenOptions] = useState(false);
  const [sceneTargetCount, setSceneTargetCount] = useState(10);
  const [genInstructions, setGenInstructions] = useState('');
  const [generatingCodex, setGeneratingCodex] = useState(false);
  const [genProgress, setGenProgress] = useState<{ stage: string; current: number; total: number } | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const codexAbortRef = useRef<AbortController | null>(null);

  // AI Image Generation state (works for both ComfyUI local & Cloud APIs!)
  const [generatingImageFor, setGeneratingImageFor] = useState<string | null>(null);
  const [liveRenderStatus, setLiveRenderStatus] = useState<string>('');
  const [batchImgProgress, setBatchImgProgress] = useState<{
    current: number;
    total: number;
    label: string;
    status?: string;
  } | null>(null);
  const imgAbortRef = useRef<AbortController | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Persistent inline render feedback per entry/scene id (never vanishes silently on mobile)
  const [renderFeedback, setRenderFeedback] = useState<
    Record<string, { kind: 'success' | 'error'; message: string }>
  >({});
  const [brokenImgIds, setBrokenImgIds] = useState<Record<string, boolean>>({});

  // Prompt Taste drawer inside Story Codex
  const [showTasteSheet, setShowTasteSheet] = useState(false);
  const [tasteDraft, setTasteDraft] = useState<PromptPreferences>(() => ({
    ...DEFAULT_PROMPT_PREFERENCES,
    ...(imageAISettings.promptPreferences || {}),
  }));

  // One-tap Expert Prompt Upgrader modal & inline prompt expanders
  const [rewriteTarget, setRewriteTarget] = useState<
    | { type: 'entry'; entry: CodexEntry }
    | { type: 'scene'; scene: CodexScene }
    | null
  >(null);
  const [rewriteTweak, setRewriteTweak] = useState('');
  const [rewritingPrompt, setRewritingPrompt] = useState(false);
  const [rewriteNote, setRewriteNote] = useState<Record<string, string>>({});
  const [expandedPrompts, setExpandedPrompts] = useState<Record<string, boolean>>({});
  const [upgradingWeakProgress, setUpgradingWeakProgress] = useState<{ current: number; total: number; title: string } | null>(null);

  const promptPrefs = useMemo<PromptPreferences>(
    () => ({
      ...DEFAULT_PROMPT_PREFERENCES,
      ...(imageAISettings.promptPreferences || {}),
    }),
    [imageAISettings.promptPreferences]
  );

  useEffect(() => {
    setTasteDraft(promptPrefs);
  }, [promptPrefs]);

  // Keep latest codex ref to avoid stale-closure overwrites during long ComfyUI renders
  const codexRef = useRef<StoryCodex | null>(codex);
  useEffect(() => {
    codexRef.current = codex;
  }, [codex]);

  // Accidental-touch confirm dialog
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'warning';
    requireAcknowledge?: boolean;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  const isComfy = imageAISettings.provider === 'comfyui';
  const activeProfile = useMemo(() => getActiveModelProfile(imageAISettings), [imageAISettings]);
  const activeModelLabel = isComfy
    ? imageAISettings.comfyUI?.modelName || activeProfile.shortLabel
    : imageAISettings.activeModel;
  const activePromptStyle = useMemo(
    () =>
      resolveImagePromptStyle(
        activeModelLabel,
        imageAISettings.promptStyle,
        isComfy ? imageAISettings.comfyUI?.modelProfile : 'auto'
      ),
    [activeModelLabel, imageAISettings.promptStyle, isComfy, imageAISettings.comfyUI?.modelProfile]
  );

  useEffect(() => {
    if (open) {
      setSpoilerSafe(codex?.spoilerSafe ?? imageAISettings.codexSpoilerHideDefault);
      setGenError(null);
      if ((codex?.scenes?.length || 0) === 0 && (codex?.entries?.length || 0) > 0) {
        setTab('characters');
      } else {
        setTab('scenes');
      }
    }
  }, [open, codex?.storyId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (pendingConfirm) return;
      if (lightboxItems.length > 0) {
        if (e.key === 'ArrowRight') setLightboxIdx((i) => (i + 1) % lightboxItems.length);
        else if (e.key === 'ArrowLeft') setLightboxIdx((i) => (i - 1 + lightboxItems.length) % lightboxItems.length);
        else if (e.key === 'Escape') setLightboxItems([]);
        return;
      }
      if (e.key === 'Escape') {
        if (rewriteTarget) setRewriteTarget(null);
        else if (showTasteSheet) setShowTasteSheet(false);
        else if (editingScene) setEditingScene(null);
        else if (editingEntry) setEditingEntry(null);
        else if (showSceneGenOptions) setShowSceneGenOptions(false);
        else if (showGenOptions) setShowGenOptions(false);
        else if (selectedEntryId) setSelectedEntryId(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, lightboxItems.length, rewriteTarget, showTasteSheet, editingEntry, editingScene, selectedEntryId, showGenOptions, showSceneGenOptions, pendingConfirm, onClose]);

  const entries = useMemo(() => codex?.entries ?? [], [codex?.entries]);
  const scenes = useMemo(
    () => [...(codex?.scenes ?? [])].sort((a, b) => a.chapterIndex - b.chapterIndex || a.order - b.order),
    [codex?.scenes]
  );

  const visibleEntries = useMemo(() => {
    if (!spoilerSafe || chapters.length <= 1) return entries;
    return entries.filter((e) => (e.firstChapterIndex || 0) <= currentChapterIndex);
  }, [entries, spoilerSafe, chapters.length, currentChapterIndex]);

  const visibleScenes = useMemo(() => {
    if (!spoilerSafe || chapters.length <= 1) return scenes;
    return scenes.filter((s) => (s.chapterIndex || 0) <= currentChapterIndex);
  }, [scenes, spoilerSafe, chapters.length, currentChapterIndex]);

  const hiddenCount = entries.length - visibleEntries.length + (scenes.length - visibleScenes.length);

  const characters = useMemo(() => visibleEntries.filter((e) => e.category === 'character'), [visibleEntries]);
  const places = useMemo(() => visibleEntries.filter((e) => e.category === 'place'), [visibleEntries]);
  const others = useMemo(() => visibleEntries.filter((e) => e.category === 'other'), [visibleEntries]);

  const galleryItems = useMemo<GalleryItem[]>(() => {
    const list: GalleryItem[] = [];
    if (galleryFilter === 'all' || galleryFilter === 'scene') {
      for (const sc of visibleScenes) {
        (sc.images || []).forEach((img, idx) => {
          list.push({
            image: img,
            title: `Panel ${sc.order + 1}: ${sc.title}`,
            subtitle: `Scene · Ch ${sc.chapterIndex + 1}`,
            ownerType: 'scene',
            ownerId: sc.id,
            imageIndex: idx,
            primaryImageIndex: sc.primaryImageIndex ?? 0,
          });
        });
      }
    }
    for (const entry of visibleEntries) {
      if (galleryFilter === 'scene') continue;
      if (galleryFilter !== 'all' && entry.category !== galleryFilter) continue;
      (entry.images || []).forEach((img, idx) => {
        list.push({
          image: img,
          title: entry.name,
          subtitle: entry.category,
          ownerType: 'entry',
          ownerId: entry.id,
          imageIndex: idx,
          primaryImageIndex: entry.primaryImageIndex ?? 0,
        });
      });
    }
    return list;
  }, [visibleEntries, visibleScenes, galleryFilter]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.id === selectedEntryId) ?? null,
    [entries, selectedEntryId]
  );

  const missingEntryImagesCount = useMemo(
    () => entries.filter((e) => !e.images || e.images.length === 0).length,
    [entries]
  );
  const missingSceneImagesCount = useMemo(
    () => scenes.filter((s) => !s.images || s.images.length === 0).length,
    [scenes]
  );
  const totalGalleryCount = useMemo(
    () =>
      visibleEntries.reduce((s, e) => s + (e.images?.length || 0), 0) +
      visibleScenes.reduce((s, sc) => s + (sc.images?.length || 0), 0),
    [visibleEntries, visibleScenes]
  );

  if (!open) return null;

  const persistCodex = async (
    nextEntries: CodexEntry[],
    nextScenes: CodexScene[] = scenes,
    extra?: Partial<
      Pick<StoryCodex, 'spoilerSafe' | 'generatedAt' | 'scenesGeneratedAt' | 'model' | 'promptStyle' | 'modelProfile'>
    >
  ) => {
    const base: StoryCodex = {
      storyId: story.id,
      entries: nextEntries,
      scenes: nextScenes,
      spoilerSafe: extra?.spoilerSafe ?? spoilerSafe,
      generatedAt: extra?.generatedAt ?? codex?.generatedAt,
      scenesGeneratedAt: extra?.scenesGeneratedAt ?? codex?.scenesGeneratedAt,
      model: extra?.model ?? codex?.model,
      promptStyle: extra?.promptStyle ?? codex?.promptStyle,
      modelProfile: extra?.modelProfile ?? codex?.modelProfile,
      updatedAt: Date.now(),
    };
    await onSaveCodex(base);
    codexRef.current = base;
  };

  const getLatestCodexState = async (): Promise<{ entries: CodexEntry[]; scenes: CodexScene[] }> => {
    try {
      const fromDb = await archivistDB.getCodexForStory(story.id);
      if (fromDb) {
        return {
          entries: fromDb.entries || [],
          scenes: Array.isArray(fromDb.scenes) ? fromDb.scenes : [],
        };
      }
    } catch {
      // Fallback to in-memory ref
    }
    return {
      entries: codexRef.current?.entries || entries,
      scenes: codexRef.current?.scenes || scenes,
    };
  };

  const handleToggleSpoilerSafe = async () => {
    const next = !spoilerSafe;
    setSpoilerSafe(next);
    if (codex) await persistCodex(entries, scenes, { spoilerSafe: next });
  };

  const copyText = (text: string, id: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
  };

  // Helper to scan chapters/digests for AI codex OR storyboard generation
  const gatherStoryContext = async (
    ac: AbortController,
    stageSuffix: string
  ): Promise<{ mode: 'chapters'; chapters: Array<{ index: number; title: string; content: string }>; totalChapters: number } | { mode: 'digests'; digests: Array<{ label: string; digest: string }>; totalChapters: number }> => {
    const sourceChapters =
      chapters.length > 0
        ? chapters.map((c) => ({ index: c.index, title: c.title, content: c.content }))
        : [{ index: 0, title: story.title, content: story.content }];

    const totalChars = sourceChapters.reduce((sum, ch) => sum + ch.content.length, 0);
    if (totalChars <= 26000 || sourceChapters.length <= 2) {
      setGenProgress({
        stage: `Reading entire story (${sourceChapters.length} ${sourceChapters.length === 1 ? 'part' : 'chapters'}) for ${stageSuffix}...`,
        current: 1,
        total: 2,
      });
      return { mode: 'chapters', chapters: sourceChapters, totalChapters: sourceChapters.length };
    }

    const batches: Array<{ label: string; startIdx: number; chapters: typeof sourceChapters }> = [];
    let bucket: typeof sourceChapters = [];
    let bucketChars = 0;
    let startIdx = 0;
    for (let i = 0; i < sourceChapters.length; i++) {
      const ch = sourceChapters[i];
      const chLen = Math.min(ch.content.length, 12000);
      if (bucket.length > 0 && (bucketChars + chLen > 18000 || bucket.length >= 4)) {
        batches.push({
          label: startIdx === i - 1 ? `Chapter ${startIdx + 1}` : `Chapters ${startIdx + 1}-${i}`,
          startIdx,
          chapters: bucket,
        });
        bucket = [];
        bucketChars = 0;
        startIdx = i;
      }
      bucket.push(ch);
      bucketChars += chLen;
    }
    if (bucket.length > 0) {
      batches.push({
        label:
          startIdx === sourceChapters.length - 1
            ? `Chapter ${startIdx + 1}`
            : `Chapters ${startIdx + 1}-${sourceChapters.length}`,
        startIdx,
        chapters: bucket,
      });
    }

    const totalSteps = batches.length + 1;
    const digests: Array<{ label: string; digest: string }> = new Array(batches.length);
    let doneCount = 0;
    setGenProgress({
      stage: `Scanning ${batches[0].label} (1/${batches.length})...`,
      current: 0,
      total: totalSteps,
    });

    let cursor = 0;
    const runWorker = async () => {
      while (cursor < batches.length && !ac.signal.aborted) {
        const idx = cursor++;
        const b = batches[idx];
        const step = new AbortController();
        const onAbort = () => step.abort();
        ac.signal.addEventListener('abort', onAbort, { once: true });
        const timer = window.setTimeout(() => step.abort(), 70000);
        try {
          const resp = await fetch('/api/ai/codex-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: step.signal,
            body: JSON.stringify({
              provider: aiSettings.provider,
              baseUrl: aiSettings.baseUrl,
              apiKey: aiSettings.apiKey,
              model: aiSettings.activeModel,
              title: story.title,
              batchLabel: b.label,
              startChapterIndex: b.startIdx,
              chapters: b.chapters,
            }),
          });
          const data = (await resp.json().catch(() => ({}))) as { digest?: string; error?: string };
          if (!resp.ok) throw new Error(data.error || `Scan failed (HTTP ${resp.status}).`);
          digests[idx] = { label: b.label, digest: String(data.digest || '') };
          doneCount++;
          setGenProgress({
            stage:
              doneCount < batches.length
                ? `Scanned ${b.label} (${doneCount}/${batches.length})...`
                : `Building ${stageSuffix} for ${activeProfile.shortLabel}...`,
            current: doneCount,
            total: totalSteps,
          });
        } finally {
          window.clearTimeout(timer);
          ac.signal.removeEventListener('abort', onAbort);
        }
      }
    };
    await Promise.all([runWorker(), ...(batches.length > 1 ? [runWorker()] : [])]);
    return { mode: 'digests', digests, totalChapters: sourceChapters.length };
  };

  // =========================================================================
  // AI Full Codex Generation (with optional Storyboard Scenes in one go)
  // =========================================================================
  const handleGenerateCodex = async (replaceExisting: boolean) => {
    if (generatingCodex) return;
    if (aiSettings.provider !== 'ollama' && aiSettings.provider !== 'gemini' && !aiSettings.apiKey.trim()) {
      const msg = 'Configure your Text AI API key in Settings first.';
      setGenError(msg);
      onNotify(msg, 'error');
      return;
    }

    setShowGenOptions(false);
    setGeneratingCodex(true);
    setGenError(null);
    const ac = new AbortController();
    codexAbortRef.current = ac;

    try {
      const ctx = await gatherStoryContext(ac, genIncludeScenes ? 'Codex & comic scenes' : 'Story Codex');
      const resp = await fetch('/api/ai/generate-codex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          provider: aiSettings.provider,
          baseUrl: aiSettings.baseUrl,
          apiKey: aiSettings.apiKey,
          model: aiSettings.activeModel,
          title: story.title,
          ...ctx,
          imageModel: activeModelLabel,
          modelProfile: isComfy ? imageAISettings.comfyUI.modelProfile : 'auto',
          promptStylePref: imageAISettings.promptStyle,
          stylePrefix: imageAISettings.stylePrefix,
          userInstructions: genInstructions,
          promptPreferences: promptPrefs,
          includeScenes: genIncludeScenes,
          sceneCount: sceneTargetCount,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok) throw new Error(String(data.error || `Request failed (HTTP ${resp.status}).`));

      const now = Date.now();
      const mapRaw = (arr: unknown, category: CodexCategory): CodexEntry[] =>
        Array.isArray(arr)
          ? arr
              .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && x.name))
              .map((x) => ({
                id: generateUUID(),
                storyId: story.id,
                category,
                name: String(x.name).trim(),
                role: x.role ? String(x.role).trim() : undefined,
                age: x.age ? String(x.age).trim() : undefined,
                description: String(x.description || '').trim(),
                appearance: x.appearance ? String(x.appearance).trim() : undefined,
                visualAnchor: x.visualAnchor ? String(x.visualAnchor).trim() : undefined,
                relationships: Array.isArray(x.relationships) ? (x.relationships as CodexRelationship[]) : [],
                firstChapterIndex: Number(x.firstChapterIndex) || 0,
                imagePrompt: x.imagePrompt ? String(x.imagePrompt).trim() : '',
                negativePrompt: x.negativePrompt ? String(x.negativePrompt).trim() : undefined,
                images: [],
                primaryImageIndex: 0,
                createdAt: now,
                updatedAt: now,
              }))
          : [];

      const incomingEntries = [
        ...mapRaw(data.characters, 'character'),
        ...mapRaw(data.places, 'place'),
        ...mapRaw(data.other, 'other'),
      ];

      const incomingScenes: CodexScene[] = Array.isArray(data.scenes)
        ? data.scenes
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && x.imagePrompt))
            .map((x, idx) => ({
              id: generateUUID(),
              storyId: story.id,
              order: idx,
              chapterIndex: Math.max(0, Number(x.chapterIndex) || 0),
              title: String(x.title || `Scene ${idx + 1}`).trim(),
              caption: String(x.caption || '').trim(),
              excerpt: x.excerpt ? String(x.excerpt).trim() : undefined,
              characterNames: Array.isArray(x.characterNames)
                ? x.characterNames.map((n) => String(n).trim()).filter(Boolean)
                : [],
              placeName: x.placeName ? String(x.placeName).trim() : undefined,
              shotType: x.shotType ? String(x.shotType).trim() : 'Medium Shot',
              poseSafetyNote: x.poseSafetyNote ? String(x.poseSafetyNote).trim() : undefined,
              recommendedAspect: (['1:1', '2:3', '3:4', '4:3', '16:9'].includes(String(x.recommendedAspect))
                ? String(x.recommendedAspect)
                : '16:9') as ImageAspectRatio,
              imagePrompt: String(x.imagePrompt || '').trim(),
              negativePrompt: x.negativePrompt ? String(x.negativePrompt).trim() : undefined,
              images: [],
              primaryImageIndex: 0,
              createdAt: now,
              updatedAt: now,
            }))
        : [];

      if (incomingEntries.length === 0 && incomingScenes.length === 0) {
        throw new Error('No entries were returned. Try again with a stronger text model.');
      }

      const mergedEntries = replaceExisting
        ? incomingEntries
        : [
            ...entries,
            ...incomingEntries.filter(
              (e) => !entries.some((ex) => ex.category === e.category && ex.name.toLowerCase() === e.name.toLowerCase())
            ),
          ];
      const mergedScenes =
        incomingScenes.length > 0
          ? replaceExisting
            ? incomingScenes
            : [...scenes, ...incomingScenes.map((s, i) => ({ ...s, order: scenes.length + i }))]
          : scenes;

      await persistCodex(mergedEntries, mergedScenes, {
        generatedAt: now,
        scenesGeneratedAt: incomingScenes.length > 0 ? now : codex?.scenesGeneratedAt,
        model: String(data.model || aiSettings.activeModel),
        promptStyle: (data.promptStyle as 'natural' | 'tags') || activePromptStyle,
        modelProfile: (data.modelProfile as StoryCodex['modelProfile']) || activeProfile.id,
      });

      if (incomingScenes.length > 0) setTab('scenes');
      onNotify(
        `Built codex (${incomingEntries.length} cards${incomingScenes.length > 0 ? `, ${incomingScenes.length} comic scenes` : ''}) tuned for ${activeProfile.shortLabel}!`,
        'success'
      );
    } catch (err) {
      if (ac.signal.aborted) onNotify('Codex scan cancelled.', 'info');
      else {
        const msg = err instanceof Error ? err.message : 'Story Codex generation failed.';
        setGenError(msg);
        onNotify(msg, 'error');
      }
    } finally {
      codexAbortRef.current = null;
      setGeneratingCodex(false);
      setGenProgress(null);
    }
  };

  // =========================================================================
  // Dedicated AI Comic-Book Storyboard Scene Generator
  // =========================================================================
  const handleGenerateScenesOnly = async (replaceScenes: boolean) => {
    if (generatingCodex) return;
    if (aiSettings.provider !== 'ollama' && aiSettings.provider !== 'gemini' && !aiSettings.apiKey.trim()) {
      const msg = 'Configure your Text AI API key in Settings first.';
      setGenError(msg);
      onNotify(msg, 'error');
      return;
    }

    setShowSceneGenOptions(false);
    setGeneratingCodex(true);
    setGenError(null);
    const ac = new AbortController();
    codexAbortRef.current = ac;

    try {
      const ctx = await gatherStoryContext(ac, `${sceneTargetCount} comic storyboard scenes`);
      const resp = await fetch('/api/ai/generate-scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          provider: aiSettings.provider,
          baseUrl: aiSettings.baseUrl,
          apiKey: aiSettings.apiKey,
          model: aiSettings.activeModel,
          title: story.title,
          ...ctx,
          characters: entries
            .filter((e) => e.category === 'character')
            .map((c) => ({
              name: c.name,
              age: c.age,
              visualAnchor: c.visualAnchor || c.appearance,
              appearance: c.appearance,
            })),
          places: entries
            .filter((e) => e.category === 'place')
            .map((p) => ({ name: p.name, appearance: p.appearance })),
          imageModel: activeModelLabel,
          modelProfile: isComfy ? imageAISettings.comfyUI.modelProfile : 'auto',
          promptStylePref: imageAISettings.promptStyle,
          stylePrefix: imageAISettings.stylePrefix,
          userInstructions: genInstructions,
          promptPreferences: promptPrefs,
          sceneCount: sceneTargetCount,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        scenes?: Array<Record<string, unknown>>;
        modelProfile?: StoryCodex['modelProfile'];
        promptStyle?: 'natural' | 'tags';
        error?: string;
      };
      if (!resp.ok) throw new Error(data.error || `Scene generation failed (HTTP ${resp.status}).`);

      const now = Date.now();
      const incoming: CodexScene[] = (data.scenes || [])
        .filter((x) => Boolean(x && x.imagePrompt))
        .map((x, idx) => ({
          id: generateUUID(),
          storyId: story.id,
          order: replaceScenes ? idx : scenes.length + idx,
          chapterIndex: Math.max(0, Number(x.chapterIndex) || 0),
          title: String(x.title || `Scene ${idx + 1}`).trim(),
          caption: String(x.caption || '').trim(),
          excerpt: x.excerpt ? String(x.excerpt).trim() : undefined,
          characterNames: Array.isArray(x.characterNames)
            ? x.characterNames.map((n) => String(n).trim()).filter(Boolean)
            : [],
          placeName: x.placeName ? String(x.placeName).trim() : undefined,
          shotType: x.shotType ? String(x.shotType).trim() : 'Medium Shot',
          poseSafetyNote: x.poseSafetyNote ? String(x.poseSafetyNote).trim() : undefined,
          recommendedAspect: (['1:1', '2:3', '3:4', '4:3', '16:9'].includes(String(x.recommendedAspect))
            ? String(x.recommendedAspect)
            : '16:9') as ImageAspectRatio,
          imagePrompt: String(x.imagePrompt || '').trim(),
          negativePrompt: x.negativePrompt ? String(x.negativePrompt).trim() : undefined,
          images: [],
          primaryImageIndex: 0,
          createdAt: now,
          updatedAt: now,
        }));

      if (incoming.length === 0) {
        throw new Error('No scenes returned. Try a different text model.');
      }

      const nextScenes = replaceScenes ? incoming : [...scenes, ...incoming];
      await persistCodex(entries, nextScenes, {
        scenesGeneratedAt: now,
        modelProfile: data.modelProfile || activeProfile.id,
        promptStyle: data.promptStyle || activePromptStyle,
      });
      setTab('scenes');
      onNotify(
        `Created ${incoming.length} comic scenes tuned for ${activeProfile.shortLabel}!`,
        'success'
      );
    } catch (err) {
      if (ac.signal.aborted) onNotify('Scene generation cancelled.', 'info');
      else {
        const msg = err instanceof Error ? err.message : 'Storyboard generation failed.';
        setGenError(msg);
        onNotify(msg, 'error');
      }
    } finally {
      codexAbortRef.current = null;
      setGeneratingCodex(false);
      setGenProgress(null);
    }
  };

  const handleQuickArtStyle = (preset: PromptArtStylePreset) => {
    const nextPrefs: PromptPreferences = {
      ...promptPrefs,
      artStylePreset: preset,
    };
    setTasteDraft(nextPrefs);
    onSaveImageAISettings?.({
      ...imageAISettings,
      promptPreferences: nextPrefs,
    });
    const label = PROMPT_ART_STYLE_OPTIONS.find((x) => x.id === preset)?.label || preset;
    onNotify(`Art style set to ${label}.`, 'success');
  };

  // =========================================================================
  // Unified Image Renderer (Local ComfyUI Direct OR Cloud API Proxy)
  // =========================================================================
  const renderImageUnified = async (params: {
    prompt: string;
    negativePrompt?: string;
    aspectRatio: ImageAspectRatio;
    caption: string;
    signal?: AbortSignal;
    onStatus?: (status: string) => void;
  }): Promise<{ image: CodexImage; promptWordCount: number; positiveNodeId?: string }> => {
    const artHint = getArtStylePromptHint(promptPrefs.artStylePreset, activePromptStyle, params.prompt);
    const combinedPrefix = [
      (promptPrefs.customQualityPrefix || '').trim(),
      artHint,
      (imageAISettings.stylePrefix || '').trim(),
    ]
      .filter(Boolean)
      .join(activePromptStyle === 'tags' ? ', ' : '. ');
    const finalPrompt = composeFinalImagePrompt(
      params.prompt,
      combinedPrefix && !params.prompt.toLowerCase().includes(combinedPrefix.toLowerCase()) ? combinedPrefix : '',
      activePromptStyle
    );
    const promptWordCount = countPromptWords(finalPrompt);
    const finalNegative = getEffectiveNegativePrompt(imageAISettings, params.negativePrompt);

    if (isComfy) {
      const dims = ASPECT_RATIO_SIZES[params.aspectRatio] || ASPECT_RATIO_SIZES['3:4'];
      const res = await runComfyGeneration({
        config: imageAISettings.comfyUI,
        prompt: finalPrompt,
        negativePrompt: finalNegative,
        width: dims.width,
        height: dims.height,
        signal: params.signal,
        onStatus: params.onStatus,
      });
      return {
        image: {
          id: generateUUID(),
          src: res.imageDataUrl,
          caption: params.caption,
          prompt: finalPrompt,
          model: `ComfyUI · ${res.model} (seed ${res.seed})`,
          createdAt: Date.now(),
        },
        promptWordCount: res.promptWordCount,
        positiveNodeId: res.positiveNodeId,
      };
    }

    const apiKey = getEffectiveImageApiKey(imageAISettings, aiSettings);
    if (imageAISettings.provider !== 'custom' && imageAISettings.provider !== 'gemini' && !apiKey) {
      throw new Error('Image API key missing. Open Settings -> Story Codex, ComfyUI & Image AI.');
    }

    params.onStatus?.(`Generating with ${imageAISettings.activeModel}...`);
    const resp = await fetch('/api/ai/generate-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        provider: imageAISettings.provider,
        baseUrl: imageAISettings.baseUrl,
        apiKey,
        model: imageAISettings.activeModel,
        prompt: finalPrompt,
        negativePrompt: finalNegative,
        aspectRatio: params.aspectRatio,
        promptStyle: imageAISettings.promptStyle,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      imageDataUrl?: string;
      error?: string;
      model?: string;
    };
    if (!resp.ok || !data.imageDataUrl) {
      throw new Error(data.error || `Image generation failed (HTTP ${resp.status}).`);
    }
    const compressed = await compressDataUrlClient(data.imageDataUrl, 1024, 0.86);
    return {
      image: {
        id: generateUUID(),
        src: compressed,
        caption: params.caption,
        prompt: finalPrompt,
        model: data.model || imageAISettings.activeModel,
        createdAt: Date.now(),
      },
      promptWordCount,
    };
  };

  const handleGenerateEntryImage = async (entry: CodexEntry) => {
    if (generatingImageFor || batchImgProgress) return;
    setGeneratingImageFor(entry.id);
    setRenderFeedback((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
    setLiveRenderStatus(isComfy ? 'Sending to ComfyUI...' : 'Generating...');
    const ac = new AbortController();
    imgAbortRef.current = ac;
    try {
      const basePrompt =
        entry.imagePrompt?.trim() ||
        (entry.category === 'character'
          ? activePromptStyle === 'tags'
            ? `1girl, solo, upper body, portrait, ${entry.visualAnchor || entry.appearance || entry.description}, cinematic lighting`
            : `Portrait of ${entry.name}${entry.age ? `, age ${entry.age}` : ''}. ${entry.visualAnchor || entry.appearance || entry.description} Soft cinematic lighting.`
          : activePromptStyle === 'tags'
            ? `scenery, no humans, wide shot, ${entry.name}, ${entry.appearance || entry.description}, detailed lighting`
            : `Wide establishing shot of ${entry.name}. ${entry.appearance || entry.description}`);

      const rendered = await renderImageUnified({
        prompt: basePrompt,
        negativePrompt: entry.negativePrompt,
        aspectRatio: getPreferredAspectForCategory(entry.category, imageAISettings.aspectRatio),
        caption: entry.name,
        signal: ac.signal,
        onStatus: setLiveRenderStatus,
      });
      const img = rendered.image;
      if (!isSafeImageSrc(img.src)) {
        throw new Error('Could not read rendered image format.');
      }

      const latest = await getLatestCodexState();
      const targetExists = latest.entries.some((e) => e.id === entry.id);
      const nextEntries = targetExists
        ? latest.entries.map((e) =>
            e.id === entry.id
              ? {
                  ...e,
                  images: [...(e.images || []), img],
                  primaryImageIndex: (e.images?.length || 0) === 0 ? 0 : e.primaryImageIndex ?? 0,
                  updatedAt: Date.now(),
                }
              : e
          )
        : [
            ...latest.entries,
            {
              ...entry,
              images: [...(entry.images || []), img],
              primaryImageIndex: 0,
              updatedAt: Date.now(),
            },
          ];

      await persistCodex(nextEntries, latest.scenes);
      const sentInfo = `${rendered.promptWordCount} words${rendered.positiveNodeId ? ` → Node #${rendered.positiveNodeId}` : ''}`;
      setRenderFeedback((prev) => ({
        ...prev,
        [entry.id]: { kind: 'success', message: `Saved offline · Sent ${sentInfo}` },
      }));
      onNotify(`Rendered & saved image for ${entry.name} (${sentInfo}).`, 'success');
    } catch (err) {
      if (!ac.signal.aborted) {
        const msg = err instanceof Error ? err.message : 'Image generation failed.';
        setRenderFeedback((prev) => ({
          ...prev,
          [entry.id]: { kind: 'error', message: msg },
        }));
        onNotify(msg, 'error');
      }
    } finally {
      imgAbortRef.current = null;
      setGeneratingImageFor(null);
      setLiveRenderStatus('');
    }
  };

  const handleGenerateSceneImage = async (scene: CodexScene) => {
    if (generatingImageFor || batchImgProgress) return;
    setGeneratingImageFor(scene.id);
    setRenderFeedback((prev) => {
      const next = { ...prev };
      delete next[scene.id];
      return next;
    });
    setLiveRenderStatus(isComfy ? 'Sending panel to ComfyUI...' : 'Rendering panel...');
    const ac = new AbortController();
    imgAbortRef.current = ac;
    try {
      const rendered = await renderImageUnified({
        prompt: scene.imagePrompt,
        negativePrompt: scene.negativePrompt,
        aspectRatio: scene.recommendedAspect || '16:9',
        caption: `Panel ${scene.order + 1}: ${scene.title}`,
        signal: ac.signal,
        onStatus: setLiveRenderStatus,
      });
      const img = rendered.image;
      if (!isSafeImageSrc(img.src)) {
        throw new Error('Could not read rendered panel image format.');
      }

      const latest = await getLatestCodexState();
      const targetExists = latest.scenes.some((s) => s.id === scene.id);
      const nextScenes = targetExists
        ? latest.scenes.map((s) =>
            s.id === scene.id
              ? {
                  ...s,
                  images: [...(s.images || []), img],
                  primaryImageIndex: (s.images?.length || 0) === 0 ? 0 : s.primaryImageIndex ?? 0,
                  updatedAt: Date.now(),
                }
              : s
          )
        : [
            ...latest.scenes,
            {
              ...scene,
              images: [...(scene.images || []), img],
              primaryImageIndex: 0,
              updatedAt: Date.now(),
            },
          ];

      await persistCodex(latest.entries, nextScenes);
      const sentInfo = `${rendered.promptWordCount} words${rendered.positiveNodeId ? ` → Node #${rendered.positiveNodeId}` : ''}`;
      setRenderFeedback((prev) => ({
        ...prev,
        [scene.id]: { kind: 'success', message: `Saved offline · Sent ${sentInfo}` },
      }));
      onNotify(`Rendered panel "${scene.title}" (${sentInfo}).`, 'success');
    } catch (err) {
      if (!ac.signal.aborted) {
        const msg = err instanceof Error ? err.message : 'Scene render failed.';
        setRenderFeedback((prev) => ({
          ...prev,
          [scene.id]: { kind: 'error', message: msg },
        }));
        onNotify(msg, 'error');
      }
    } finally {
      imgAbortRef.current = null;
      setGeneratingImageFor(null);
      setLiveRenderStatus('');
    }
  };

  // One-tap Expert Prompt Upgrader (calls /api/ai/rewrite-prompt with user taste!)
  const handleRewritePrompt = async () => {
    if (!rewriteTarget || rewritingPrompt) return;
    if (aiSettings.provider !== 'ollama' && aiSettings.provider !== 'gemini' && !aiSettings.apiKey.trim()) {
      onNotify('Configure your Text AI API key in Settings first.', 'error');
      return;
    }
    setRewritingPrompt(true);
    try {
      const payload =
        rewriteTarget.type === 'entry'
          ? {
              targetType: 'entry',
              category: rewriteTarget.entry.category,
              name: rewriteTarget.entry.name,
              description: rewriteTarget.entry.description,
              appearance: rewriteTarget.entry.appearance,
              visualAnchor: rewriteTarget.entry.visualAnchor,
              currentPrompt: rewriteTarget.entry.imagePrompt,
              currentNegative: rewriteTarget.entry.negativePrompt,
            }
          : {
              targetType: 'scene',
              category: 'scene',
              name: rewriteTarget.scene.title,
              description: `${rewriteTarget.scene.caption}${rewriteTarget.scene.excerpt ? ` Quote: "${rewriteTarget.scene.excerpt}"` : ''}`,
              appearance: `Shot: ${rewriteTarget.scene.shotType || 'Medium Shot'}. Characters: ${rewriteTarget.scene.characterNames.join(', ')}. Place: ${rewriteTarget.scene.placeName || ''}`,
              visualAnchor: entries
                .filter((e) => rewriteTarget.scene.characterNames.some((n) => n.toLowerCase() === e.name.toLowerCase()))
                .map((e) => `${e.name}: ${e.visualAnchor || e.appearance || ''}`)
                .join(' | '),
              currentPrompt: rewriteTarget.scene.imagePrompt,
              currentNegative: rewriteTarget.scene.negativePrompt,
            };

      const resp = await fetch('/api/ai/rewrite-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: aiSettings.provider,
          baseUrl: aiSettings.baseUrl,
          apiKey: aiSettings.apiKey,
          model: aiSettings.activeModel,
          storyTitle: story.title,
          imageModel: activeModelLabel,
          modelProfile: isComfy ? imageAISettings.comfyUI.modelProfile : 'auto',
          promptStylePref: imageAISettings.promptStyle,
          stylePrefix: imageAISettings.stylePrefix,
          promptPreferences: promptPrefs,
          userTweak: rewriteTweak,
          ...payload,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        imagePrompt?: string;
        negativePrompt?: string;
        whyItWorks?: string;
        error?: string;
      };
      if (!resp.ok || !data.imagePrompt) {
        throw new Error(data.error || `Prompt upgrade failed (HTTP ${resp.status}).`);
      }

      const latest = await getLatestCodexState();
      if (rewriteTarget.type === 'entry') {
        const nextEntries = latest.entries.map((e) =>
          e.id === rewriteTarget.entry.id
            ? {
                ...e,
                imagePrompt: data.imagePrompt!,
                negativePrompt: data.negativePrompt !== undefined ? data.negativePrompt : e.negativePrompt,
                updatedAt: Date.now(),
              }
            : e
        );
        await persistCodex(nextEntries, latest.scenes);
        setRewriteNote((prev) => ({
          ...prev,
          [rewriteTarget.entry.id]: data.whyItWorks || 'Upgraded with your taste preferences.',
        }));
      } else {
        const nextScenes = latest.scenes.map((s) =>
          s.id === rewriteTarget.scene.id
            ? {
                ...s,
                imagePrompt: data.imagePrompt!,
                negativePrompt: data.negativePrompt !== undefined ? data.negativePrompt : s.negativePrompt,
                updatedAt: Date.now(),
              }
            : s
        );
        await persistCodex(latest.entries, nextScenes);
        setRewriteNote((prev) => ({
          ...prev,
          [rewriteTarget.scene.id]: data.whyItWorks || 'Upgraded with your taste preferences.',
        }));
      }

      onNotify(`Upgraded prompt for ${activeProfile.shortLabel}!`, 'success');
      setRewriteTarget(null);
      setRewriteTweak('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Prompt upgrade failed.', 'error');
    } finally {
      setRewritingPrompt(false);
    }
  };

  const handleUpgradeWeakScenes = async () => {
    if (upgradingWeakProgress || generatingCodex) return;
    if (aiSettings.provider !== 'ollama' && aiSettings.provider !== 'gemini' && !aiSettings.apiKey.trim()) {
      onNotify('Configure your Text AI API key in Settings first.', 'error');
      return;
    }
    const targets = scenes.filter((s) => isWeakScenePrompt(s.imagePrompt));
    if (targets.length === 0) return;

    let fixedCount = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        const sc = targets[i];
        setUpgradingWeakProgress({ current: i + 1, total: targets.length, title: sc.title });
        try {
          const resp = await fetch('/api/ai/rewrite-prompt', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: aiSettings.provider,
              baseUrl: aiSettings.baseUrl,
              apiKey: aiSettings.apiKey,
              model: aiSettings.activeModel,
              storyTitle: story.title,
              targetType: 'scene',
              category: 'scene',
              name: sc.title,
              description: `${sc.caption}${sc.excerpt ? ` Quote: "${sc.excerpt}"` : ''}`,
              appearance: `Shot: ${sc.shotType || 'Medium Shot'}. Characters: ${sc.characterNames.join(', ')}. Place: ${sc.placeName || ''}`,
              visualAnchor: entries
                .filter((e) => sc.characterNames.some((n) => n.toLowerCase() === e.name.toLowerCase()))
                .map((e) => `${e.name}: ${e.visualAnchor || e.appearance || ''}`)
                .join(' | '),
              currentPrompt: sc.imagePrompt,
              currentNegative: sc.negativePrompt,
              imageModel: activeModelLabel,
              modelProfile: isComfy ? imageAISettings.comfyUI.modelProfile : 'auto',
              promptStylePref: imageAISettings.promptStyle,
              stylePrefix: imageAISettings.stylePrefix,
              promptPreferences: promptPrefs,
            }),
          });
          const data = (await resp.json().catch(() => ({}))) as {
            imagePrompt?: string;
            negativePrompt?: string;
            whyItWorks?: string;
          };
          if (resp.ok && data.imagePrompt) {
            const latest = await getLatestCodexState();
            const nextScenes = latest.scenes.map((s) =>
              s.id === sc.id
                ? {
                    ...s,
                    imagePrompt: data.imagePrompt!,
                    negativePrompt: data.negativePrompt !== undefined ? data.negativePrompt : s.negativePrompt,
                    updatedAt: Date.now(),
                  }
                : s
            );
            await persistCodex(latest.entries, nextScenes);
            setRewriteNote((prev) => ({
              ...prev,
              [sc.id]: data.whyItWorks || 'Expanded into a detailed model-native prompt.',
            }));
            fixedCount++;
          }
        } catch {
          // continue upgrading remaining weak panels
        }
      }
      if (fixedCount > 0) {
        onNotify(`Upgraded ${fixedCount}/${targets.length} weak comic prompts for ${activeProfile.shortLabel}!`, 'success');
      } else {
        onNotify('Could not upgrade prompts. Check your Text AI API settings.', 'error');
      }
    } finally {
      setUpgradingWeakProgress(null);
    }
  };

  const handleBatchRenderMissing = async (mode: 'scenes' | 'entries') => {
    if (batchImgProgress || generatingImageFor) return;
    const ac = new AbortController();
    imgAbortRef.current = ac;

    if (mode === 'scenes') {
      const targets = scenes.filter((s) => !s.images || s.images.length === 0);
      if (targets.length === 0) return;
      let okCount = 0;
      try {
        for (let i = 0; i < targets.length; i++) {
          if (ac.signal.aborted) break;
          const target = targets[i];
          setBatchImgProgress({ current: i + 1, total: targets.length, label: target.title });
          try {
            const rendered = await renderImageUnified({
              prompt: target.imagePrompt,
              negativePrompt: target.negativePrompt,
              aspectRatio: target.recommendedAspect || '16:9',
              caption: `Panel ${target.order + 1}: ${target.title}`,
              signal: ac.signal,
              onStatus: (st) =>
                setBatchImgProgress({ current: i + 1, total: targets.length, label: target.title, status: st }),
            });
            const img = rendered.image;
            if (!isSafeImageSrc(img.src)) throw new Error('Unsupported image format.');
            const latest = await getLatestCodexState();
            const nextScenes = latest.scenes.map((s) =>
              s.id === target.id
                ? { ...s, images: [...(s.images || []), img], primaryImageIndex: 0, updatedAt: Date.now() }
                : s
            );
            await persistCodex(latest.entries, nextScenes);
            const sentInfo = `${rendered.promptWordCount} words${rendered.positiveNodeId ? ` → Node #${rendered.positiveNodeId}` : ''}`;
            setRenderFeedback((prev) => ({
              ...prev,
              [target.id]: { kind: 'success', message: `Saved offline · Sent ${sentInfo}` },
            }));
            okCount++;
          } catch (err) {
            if (ac.signal.aborted) break;
            const msg = err instanceof Error ? err.message : 'failed';
            setRenderFeedback((prev) => ({
              ...prev,
              [target.id]: { kind: 'error', message: msg },
            }));
            onNotify(`Skipped "${target.title}": ${msg}`, 'error');
          }
        }
        if (okCount > 0) onNotify(`Rendered ${okCount}/${targets.length} comic panels!`, 'success');
      } finally {
        imgAbortRef.current = null;
        setBatchImgProgress(null);
      }
      return;
    }

    const targets = entries.filter((e) => !e.images || e.images.length === 0);
    if (targets.length === 0) return;
    let okCount = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        if (ac.signal.aborted) break;
        const target = targets[i];
        setBatchImgProgress({ current: i + 1, total: targets.length, label: target.name });
        try {
          const rendered = await renderImageUnified({
            prompt:
              target.imagePrompt?.trim() ||
              `${target.name}. ${target.visualAnchor || target.appearance || target.description}`,
            negativePrompt: target.negativePrompt,
            aspectRatio: getPreferredAspectForCategory(target.category, imageAISettings.aspectRatio),
            caption: target.name,
            signal: ac.signal,
            onStatus: (st) =>
              setBatchImgProgress({ current: i + 1, total: targets.length, label: target.name, status: st }),
          });
          const img = rendered.image;
          if (!isSafeImageSrc(img.src)) throw new Error('Unsupported image format.');
          const latest = await getLatestCodexState();
          const nextEntries = latest.entries.map((e) =>
            e.id === target.id
              ? { ...e, images: [...(e.images || []), img], primaryImageIndex: 0, updatedAt: Date.now() }
              : e
          );
          await persistCodex(nextEntries, latest.scenes);
          const sentInfo = `${rendered.promptWordCount} words${rendered.positiveNodeId ? ` → Node #${rendered.positiveNodeId}` : ''}`;
          setRenderFeedback((prev) => ({
            ...prev,
            [target.id]: { kind: 'success', message: `Saved offline · Sent ${sentInfo}` },
          }));
          okCount++;
        } catch (err) {
          if (ac.signal.aborted) break;
          const msg = err instanceof Error ? err.message : 'failed';
          setRenderFeedback((prev) => ({
            ...prev,
            [target.id]: { kind: 'error', message: msg },
          }));
          onNotify(`Skipped ${target.name}: ${msg}`, 'error');
        }
      }
      if (okCount > 0) onNotify(`Generated ${okCount}/${targets.length} card images!`, 'success');
    } finally {
      imgAbortRef.current = null;
      setBatchImgProgress(null);
    }
  };

  // =========================================================================
  // Manual Uploads & CRUD (Entries + Scenes)
  // =========================================================================
  const handleManualFileUpload = async (entryId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const added: CodexImage[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const compressed = await compressImageFile(file, 1024, 0.85);
        added.push({
          id: generateUUID(),
          src: compressed,
          caption: file.name.replace(/\.[^.]+$/, ''),
          createdAt: Date.now(),
        });
      }
      const nextEntries = entries.map((e) =>
        e.id === entryId
          ? {
              ...e,
              images: [...(e.images || []), ...added],
              primaryImageIndex: e.images.length === 0 ? 0 : e.primaryImageIndex ?? 0,
              updatedAt: Date.now(),
            }
          : e
      );
      await persistCodex(nextEntries, scenes);
      onNotify(`Added ${added.length} image${added.length === 1 ? '' : 's'}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not upload image.', 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleManualSceneUpload = async (sceneId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const added: CodexImage[] = [];
      for (const file of Array.from(files).slice(0, 4)) {
        const compressed = await compressImageFile(file, 1024, 0.85);
        added.push({
          id: generateUUID(),
          src: compressed,
          caption: file.name.replace(/\.[^.]+$/, ''),
          createdAt: Date.now(),
        });
      }
      const nextScenes = scenes.map((s) =>
        s.id === sceneId
          ? {
              ...s,
              images: [...(s.images || []), ...added],
              primaryImageIndex: s.images.length === 0 ? 0 : s.primaryImageIndex ?? 0,
              updatedAt: Date.now(),
            }
          : s
      );
      await persistCodex(entries, nextScenes);
      onNotify(`Uploaded ${added.length} panel image${added.length === 1 ? '' : 's'}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not upload panel image.', 'error');
    } finally {
      if (sceneFileInputRef.current) sceneFileInputRef.current.value = '';
      setUploadTargetSceneId(null);
    }
  };

  const handleAddImageUrl = async (entryId: string) => {
    const url = imgUrlDraft.trim();
    if (!isSafeImageSrc(url)) {
      onNotify('Enter a valid https:// or http:// image URL.', 'error');
      return;
    }
    const newImg: CodexImage = {
      id: generateUUID(),
      src: url,
      caption: imgCaptionDraft.trim() || undefined,
      createdAt: Date.now(),
    };
    const nextEntries = entries.map((e) =>
      e.id === entryId
        ? {
            ...e,
            images: [...(e.images || []), newImg],
            primaryImageIndex: e.images.length === 0 ? 0 : e.primaryImageIndex ?? 0,
            updatedAt: Date.now(),
          }
        : e
    );
    await persistCodex(nextEntries, scenes);
    setImgUrlDraft('');
    setImgCaptionDraft('');
    setShowUrlBox(false);
    onNotify('Image URL added.', 'success');
  };

  const handleSetPrimary = async (ownerType: 'entry' | 'scene', ownerId: string, imageIndex: number) => {
    if (ownerType === 'scene') {
      const nextScenes = scenes.map((s) =>
        s.id === ownerId ? { ...s, primaryImageIndex: imageIndex, updatedAt: Date.now() } : s
      );
      await persistCodex(entries, nextScenes);
    } else {
      const nextEntries = entries.map((e) =>
        e.id === ownerId ? { ...e, primaryImageIndex: imageIndex, updatedAt: Date.now() } : e
      );
      await persistCodex(nextEntries, scenes);
    }
    setLightboxItems((prev) =>
      prev.map((it) =>
        it.ownerType === ownerType && it.ownerId === ownerId ? { ...it, primaryImageIndex: imageIndex } : it
      )
    );
    onNotify('Updated cover image.', 'success');
  };

  const handleDeleteImage = async (ownerType: 'entry' | 'scene', ownerId: string, imageId: string) => {
    if (ownerType === 'scene') {
      const nextScenes = scenes.map((s) => {
        if (s.id !== ownerId) return s;
        const nextImgs = s.images.filter((i) => i.id !== imageId);
        return {
          ...s,
          images: nextImgs,
          primaryImageIndex: Math.min(s.primaryImageIndex ?? 0, Math.max(0, nextImgs.length - 1)),
          updatedAt: Date.now(),
        };
      });
      await persistCodex(entries, nextScenes);
    } else {
      const nextEntries = entries.map((e) => {
        if (e.id !== ownerId) return e;
        const nextImgs = e.images.filter((i) => i.id !== imageId);
        return {
          ...e,
          images: nextImgs,
          primaryImageIndex: Math.min(e.primaryImageIndex ?? 0, Math.max(0, nextImgs.length - 1)),
          updatedAt: Date.now(),
        };
      });
      await persistCodex(nextEntries, scenes);
    }
    setLightboxItems((prev) => {
      const next = prev.filter((item) => item.image.id !== imageId);
      if (lightboxIdx >= next.length) setLightboxIdx(Math.max(0, next.length - 1));
      return next;
    });
    onNotify('Image removed.', 'info');
  };

  const openCreateEntryForm = (category: CodexCategory) => {
    setRelDraft({ name: '', dynamic: '', notes: '' });
    setEditingEntry({
      mode: 'create',
      category,
      name: '',
      role: '',
      age: '',
      description: '',
      appearance: '',
      visualAnchor: '',
      relationships: [],
      firstChapterIndex: Math.min(currentChapterIndex, Math.max(0, chapters.length - 1)),
      imagePrompt: '',
      negativePrompt: activeProfile.defaultNegative,
    });
  };

  const openEditEntryForm = (entry: CodexEntry) => {
    setRelDraft({ name: '', dynamic: '', notes: '' });
    setEditingEntry({
      mode: 'edit',
      id: entry.id,
      category: entry.category,
      name: entry.name,
      role: entry.role || '',
      age: entry.age || '',
      description: entry.description || '',
      appearance: entry.appearance || '',
      visualAnchor: entry.visualAnchor || '',
      relationships: [...(entry.relationships || [])],
      firstChapterIndex: entry.firstChapterIndex || 0,
      imagePrompt: entry.imagePrompt || '',
      negativePrompt: entry.negativePrompt || '',
    });
  };

  const handleSaveEntryForm = async () => {
    if (!editingEntry || !editingEntry.name.trim()) {
      onNotify('Please enter a name.', 'error');
      return;
    }
    const name = editingEntry.name.trim();
    const now = Date.now();
    if (editingEntry.mode === 'create') {
      const created: CodexEntry = {
        id: generateUUID(),
        storyId: story.id,
        category: editingEntry.category,
        name,
        role: editingEntry.role.trim() || undefined,
        age: editingEntry.age.trim() || undefined,
        description: editingEntry.description.trim(),
        appearance: editingEntry.appearance.trim() || undefined,
        visualAnchor: editingEntry.visualAnchor.trim() || undefined,
        relationships: editingEntry.relationships,
        firstChapterIndex: Math.max(0, editingEntry.firstChapterIndex),
        imagePrompt: editingEntry.imagePrompt.trim() || undefined,
        negativePrompt: editingEntry.negativePrompt.trim() || undefined,
        images: [],
        primaryImageIndex: 0,
        createdAt: now,
        updatedAt: now,
      };
      await persistCodex([...entries, created], scenes);
      setSelectedEntryId(created.id);
      setTab(created.category === 'character' ? 'characters' : created.category === 'place' ? 'places' : 'gallery');
      onNotify(`Added "${created.name}".`, 'success');
    } else {
      const nextEntries = entries.map((e) =>
        e.id === editingEntry.id
          ? {
              ...e,
              category: editingEntry.category,
              name,
              role: editingEntry.role.trim() || undefined,
              age: editingEntry.age.trim() || undefined,
              description: editingEntry.description.trim(),
              appearance: editingEntry.appearance.trim() || undefined,
              visualAnchor: editingEntry.visualAnchor.trim() || undefined,
              relationships: editingEntry.relationships,
              firstChapterIndex: Math.max(0, editingEntry.firstChapterIndex),
              imagePrompt: editingEntry.imagePrompt.trim() || undefined,
              negativePrompt: editingEntry.negativePrompt.trim() || undefined,
              updatedAt: now,
            }
          : e
      );
      await persistCodex(nextEntries, scenes);
      onNotify(`Updated "${name}".`, 'success');
    }
    setEditingEntry(null);
  };

  const openCreateSceneForm = () => {
    setEditingScene({
      mode: 'create',
      chapterIndex: Math.min(currentChapterIndex, Math.max(0, chapters.length - 1)),
      title: '',
      caption: '',
      excerpt: '',
      characterNamesText: '',
      placeName: '',
      shotType: 'Medium Two-Shot',
      poseSafetyNote: '',
      recommendedAspect: '16:9',
      imagePrompt: '',
      negativePrompt: activeProfile.defaultNegative,
    });
  };

  const openEditSceneForm = (sc: CodexScene) => {
    setEditingScene({
      mode: 'edit',
      id: sc.id,
      chapterIndex: sc.chapterIndex,
      title: sc.title,
      caption: sc.caption,
      excerpt: sc.excerpt || '',
      characterNamesText: (sc.characterNames || []).join(', '),
      placeName: sc.placeName || '',
      shotType: sc.shotType || 'Medium Shot',
      poseSafetyNote: sc.poseSafetyNote || '',
      recommendedAspect: sc.recommendedAspect || '16:9',
      imagePrompt: sc.imagePrompt || '',
      negativePrompt: sc.negativePrompt || '',
    });
  };

  const handleSaveSceneForm = async () => {
    if (!editingScene || !editingScene.title.trim()) {
      onNotify('Enter a scene title.', 'error');
      return;
    }
    const now = Date.now();
    const charNames = editingScene.characterNamesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (editingScene.mode === 'create') {
      const created: CodexScene = {
        id: generateUUID(),
        storyId: story.id,
        order: scenes.length,
        chapterIndex: Math.max(0, editingScene.chapterIndex),
        title: editingScene.title.trim(),
        caption: editingScene.caption.trim(),
        excerpt: editingScene.excerpt.trim() || undefined,
        characterNames: charNames,
        placeName: editingScene.placeName.trim() || undefined,
        shotType: editingScene.shotType,
        poseSafetyNote: editingScene.poseSafetyNote.trim() || undefined,
        recommendedAspect: editingScene.recommendedAspect,
        imagePrompt: editingScene.imagePrompt.trim(),
        negativePrompt: editingScene.negativePrompt.trim() || undefined,
        images: [],
        primaryImageIndex: 0,
        createdAt: now,
        updatedAt: now,
      };
      await persistCodex(entries, [...scenes, created]);
      setTab('scenes');
      onNotify(`Added scene "${created.title}".`, 'success');
    } else {
      const nextScenes = scenes.map((s) =>
        s.id === editingScene.id
          ? {
              ...s,
              chapterIndex: Math.max(0, editingScene.chapterIndex),
              title: editingScene.title.trim(),
              caption: editingScene.caption.trim(),
              excerpt: editingScene.excerpt.trim() || undefined,
              characterNames: charNames,
              placeName: editingScene.placeName.trim() || undefined,
              shotType: editingScene.shotType,
              poseSafetyNote: editingScene.poseSafetyNote.trim() || undefined,
              recommendedAspect: editingScene.recommendedAspect,
              imagePrompt: editingScene.imagePrompt.trim(),
              negativePrompt: editingScene.negativePrompt.trim() || undefined,
              updatedAt: now,
            }
          : s
      );
      await persistCodex(entries, nextScenes);
      onNotify(`Updated scene "${editingScene.title.trim()}".`, 'success');
    }
    setEditingScene(null);
  };

  const openSceneLightbox = (sc: CodexScene, startIdx = 0) => {
    const items: GalleryItem[] = (sc.images || []).map((img, i) => ({
      image: img,
      title: `Panel ${sc.order + 1}: ${sc.title}`,
      subtitle: `Scene · Ch ${sc.chapterIndex + 1}`,
      ownerType: 'scene',
      ownerId: sc.id,
      imageIndex: i,
      primaryImageIndex: sc.primaryImageIndex ?? 0,
    }));
    if (items.length === 0) return;
    setLightboxItems(items);
    setLightboxIdx(startIdx);
  };

  const openEntryLightbox = (entry: CodexEntry, startIdx = 0) => {
    const items: GalleryItem[] = (entry.images || []).map((img, i) => ({
      image: img,
      title: entry.name,
      subtitle: entry.category,
      ownerType: 'entry',
      ownerId: entry.id,
      imageIndex: i,
      primaryImageIndex: entry.primaryImageIndex ?? 0,
    }));
    if (items.length === 0) return;
    setLightboxItems(items);
    setLightboxIdx(startIdx);
  };

  const renderCardGrid = (items: CodexEntry[], emptyCat: CodexCategory) => {
    if (items.length === 0) {
      return (
        <div className="rounded-2xl bg-[#121215] border border-[#26262a] p-6 text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-[#1f1a0a] border border-[#c99600]/40 flex items-center justify-center mx-auto text-[#f5b800]">
            {emptyCat === 'character' ? <Users className="w-5 h-5" /> : emptyCat === 'place' ? <MapPin className="w-5 h-5" /> : <Package className="w-5 h-5" />}
          </div>
          <div className="text-sm font-semibold text-zinc-200">
            No {emptyCat === 'character' ? 'characters' : emptyCat === 'place' ? 'places' : 'items'} yet
          </div>
          {authorMode && (
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => openCreateEntryForm(emptyCat)}
                className="px-3.5 py-2 rounded-xl bg-[#1c1c20] border border-[#2c2c31] text-xs font-bold text-zinc-100 hover:border-[#f5b800]/60 inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Add Manually
              </button>
              <button
                type="button"
                onClick={() => setShowGenOptions(true)}
                className="px-3.5 py-2 rounded-xl bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15] inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" /> Generate with AI
              </button>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className={`grid gap-3 ${emptyCat === 'place' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4'}`}>
        {items.map((entry) => {
          const cover = getEntryPrimaryImage(entry);
          const isBusy = generatingImageFor === entry.id;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => setSelectedEntryId(entry.id)}
              className="group text-left rounded-2xl overflow-hidden bg-[#121215] border border-[#26262a] hover:border-[#f5b800]/70 transition-all flex flex-col"
            >
              <div className={`relative w-full overflow-hidden bg-[#18181c] ${emptyCat === 'place' ? 'aspect-[16/10]' : 'aspect-[3/4]'}`}>
                {cover ? (
                  <img src={cover} alt={entry.name} loading="lazy" className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300" />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-zinc-600 p-3 text-center">
                    {isBusy ? <Loader2 className="w-6 h-6 animate-spin text-[#f5b800]" /> : emptyCat === 'character' ? <Users className="w-8 h-8 opacity-40" /> : emptyCat === 'place' ? <MapPin className="w-8 h-8 opacity-40" /> : <Package className="w-8 h-8 opacity-40" />}
                    <span className="text-[11px] font-medium text-zinc-500">
                      {isBusy ? liveRenderStatus || 'Rendering...' : authorMode ? 'Tap to add image' : 'No image'}
                    </span>
                  </div>
                )}
                {entry.images.length > 1 && (
                  <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-black/75 border border-white/15 text-[10px] font-bold text-white tabular-nums">
                    {entry.images.length}
                  </span>
                )}
                {chapters.length > 1 && entry.firstChapterIndex > 0 && (
                  <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-black/75 border border-white/10 text-[10px] font-medium text-zinc-300 tabular-nums">
                    Ch {entry.firstChapterIndex + 1}
                  </span>
                )}
                <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/90 via-black/40 to-transparent pointer-events-none" />
                <div className="absolute inset-x-0 bottom-0 p-2.5">
                  <div className="text-sm font-bold text-white leading-tight line-clamp-1">{entry.name}</div>
                  {(entry.role || entry.age) && (
                    <div className="text-[11px] text-[#facc15]/90 truncate mt-0.5">
                      {[entry.role, entry.age].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  const renderArtStyleBar = () => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-zinc-300 inline-flex items-center gap-1.5">
          <Palette className="w-3.5 h-3.5 text-[#f5b800]" />
          Comic Art Style
        </span>
        <span className="text-[10px] text-zinc-500">
          {PROMPT_ART_STYLE_OPTIONS.find((x) => x.id === promptPrefs.artStylePreset)?.label || 'Match Model'} · {activeProfile.shortLabel}
        </span>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar -mx-1 px-1">
        {PROMPT_ART_STYLE_OPTIONS.map((opt) => {
          const active = promptPrefs.artStylePreset === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleQuickArtStyle(opt.id)}
              title={opt.desc}
              className={`shrink-0 px-2.5 h-8 rounded-lg border text-[11px] font-bold transition-colors ${
                active
                  ? 'bg-[#f5b800] border-[#f5b800] text-black'
                  : 'bg-[#141418] border-[#282831] text-zinc-300 hover:border-[#f5b800]/60 hover:text-white'
              }`}
            >
              {opt.shortLabel}
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderScenesTab = () => {
    const weakCount = visibleScenes.filter((s) => isWeakScenePrompt(s.imagePrompt)).length;

    if (visibleScenes.length === 0) {
      return (
        <div className="space-y-4 mt-2">
          <div className="rounded-2xl bg-[#121215] border border-[#26262a] p-3.5">
            {renderArtStyleBar()}
          </div>
          <div className="rounded-3xl bg-[#121215] border border-[#26262a] p-6 sm:p-10 text-center space-y-5">
            <div className="w-16 h-16 rounded-3xl bg-[#221902] border border-[#c99600]/60 flex items-center justify-center mx-auto text-[#f5b800]">
              <Clapperboard className="w-8 h-8" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <h2 className="text-lg sm:text-xl font-bold text-white">Comic-Book Scene Storyboard</h2>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Turn key moments from this story into chronological illustrated panels—complete with captions, quotes, locked character looks, and full prompts tailored for <strong className="text-[#facc15]">{activeProfile.shortLabel}</strong>.
              </p>
            </div>
            {authorMode ? (
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={generatingCodex}
                  onClick={() => setShowSceneGenOptions(true)}
                  className="w-full sm:w-auto px-5 h-12 rounded-xl bg-[#f5b800] text-black text-sm font-bold hover:bg-[#facc15] inline-flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  Generate Storyboard Scenes
                </button>
                <button
                  type="button"
                  onClick={openCreateSceneForm}
                  className="w-full sm:w-auto px-5 h-12 rounded-xl bg-[#1a1a1f] border border-[#2e2e36] text-zinc-100 text-sm font-bold hover:border-[#f5b800]/60 inline-flex items-center justify-center gap-2"
                >
                  <Plus className="w-4 h-4 text-[#f5b800]" />
                  Add Panel Manually
                </button>
              </div>
            ) : (
              <p className="text-xs text-zinc-500">Switch to Author mode in the top-right to build scenes.</p>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {/* Quick In-Page Comic Art Style Picker */}
        <div className="rounded-2xl bg-[#111115] border border-[#25252e] p-3">
          {renderArtStyleBar()}
        </div>

        {/* Weak Prompt Warning + One-Tap Fix */}
        {authorMode && weakCount > 0 && (
          <div className="rounded-xl bg-amber-950/35 border border-amber-500/50 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-start gap-2 text-xs text-amber-100 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                <strong>{weakCount} panel{weakCount === 1 ? ' has a' : 's have'} short/vague prompt{weakCount === 1 ? '' : 's'}.</strong> Upgrade them into detailed {activeProfile.shortLabel} prompts before rendering.
              </span>
            </div>
            <button
              type="button"
              disabled={Boolean(upgradingWeakProgress) || generatingCodex}
              onClick={handleUpgradeWeakScenes}
              className="h-8 px-3 rounded-lg bg-[#f5b800] text-black text-[11px] font-bold hover:bg-[#facc15] disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
            >
              {upgradingWeakProgress ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {upgradingWeakProgress.current}/{upgradingWeakProgress.total}
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Upgrade All Weak
                </>
              )}
            </button>
          </div>
        )}

        {/* Scene Toolbar: Strip vs Grid */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSceneViewMode('strip')}
              className={`h-8 px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 ${
                sceneViewMode === 'strip'
                  ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                  : 'bg-[#141418] border-[#292930] text-zinc-400'
              }`}
            >
              <Rows3 className="w-3.5 h-3.5" /> Comic Strip
            </button>
            <button
              type="button"
              onClick={() => setSceneViewMode('grid')}
              className={`h-8 px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 ${
                sceneViewMode === 'grid'
                  ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                  : 'bg-[#141418] border-[#292930] text-zinc-400'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Grid
            </button>
          </div>
          <span className="text-[11px] text-zinc-400 font-medium">
            {activeProfile.shortLabel} · {PROMPT_ART_STYLE_OPTIONS.find((x) => x.id === promptPrefs.artStylePreset)?.shortLabel || 'Auto'}
          </span>
        </div>

        {/* Panels Container */}
        <div className={sceneViewMode === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 gap-4' : 'space-y-6 max-w-2xl mx-auto'}>
          {visibleScenes.map((sc, displayIdx) => {
            const cover = getEntryPrimaryImage(sc);
            const isBusy = generatingImageFor === sc.id;
            const weakPrompt = isWeakScenePrompt(sc.imagePrompt);
            const pWords = countPromptWords(sc.imagePrompt);
            const promptExpanded = Boolean(expandedPrompts[sc.id]);
            const panelAspect =
              sc.recommendedAspect === '3:4'
                ? 'aspect-[3/4]'
                : sc.recommendedAspect === '4:3'
                  ? 'aspect-[4/3]'
                  : sc.recommendedAspect === '1:1'
                    ? 'aspect-square'
                    : 'aspect-[16/9]';

            return (
              <article
                key={sc.id}
                className="rounded-2xl overflow-hidden bg-[#111114] border-2 border-[#2a2a32] hover:border-[#c99600]/65 transition-colors shadow-xl shadow-black/50"
              >
                {/* Top Comic Panel Frame Header */}
                <div className="px-3.5 py-2.5 bg-[#17171c] border-b border-[#26262e] flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-[#f5b800] text-black text-[10px] font-black tabular-nums shrink-0">
                      #{displayIdx + 1}
                    </span>
                    <h3 className="text-xs sm:text-sm font-bold text-white truncate">{sc.title}</h3>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {sc.shotType && (
                      <span className="hidden sm:inline px-2 py-0.5 rounded bg-black/50 border border-[#2f2f38] text-[10px] font-semibold text-zinc-300">
                        {sc.shotType}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onJumpToChapter?.(sc.chapterIndex)}
                      className="px-2 py-0.5 rounded-md bg-[#221902] border border-[#c99600]/60 text-[10px] font-bold text-[#facc15] inline-flex items-center gap-0.5 hover:bg-[#332605]"
                      title={`Jump reader to Chapter ${sc.chapterIndex + 1}`}
                    >
                      Ch {sc.chapterIndex + 1}
                      {onJumpToChapter && <ArrowUpRight className="w-3 h-3" />}
                    </button>
                  </div>
                </div>

                {/* Artwork Area */}
                <div className={`relative w-full bg-[#09090b] overflow-hidden ${cover ? panelAspect : 'min-h-[200px] sm:min-h-[240px]'}`}>
                  {cover ? (
                    <button
                      type="button"
                      onClick={() => openSceneLightbox(sc, sc.primaryImageIndex ?? 0)}
                      className="w-full h-full block group"
                    >
                      <img
                        src={cover}
                        alt={sc.title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                      />
                    </button>
                  ) : (
                    <div className="w-full h-full p-6 flex flex-col items-center justify-center text-center gap-2.5">
                      {isBusy ? (
                        <>
                          <Loader2 className="w-7 h-7 animate-spin text-[#f5b800]" />
                          <div className="text-xs font-bold text-[#facc15]">{liveRenderStatus || 'Rendering panel...'}</div>
                          <button
                            type="button"
                            onClick={() => imgAbortRef.current?.abort()}
                            className="px-3 py-1 rounded-lg bg-black/70 border border-white/15 text-[11px] font-bold text-zinc-200"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <Clapperboard className="w-8 h-8 text-zinc-600" />
                          <div className="text-xs font-semibold text-zinc-300">Panel artwork not rendered yet</div>
                          {authorMode && (
                            <div className="flex flex-wrap justify-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={Boolean(generatingImageFor) || Boolean(batchImgProgress)}
                                onClick={() => handleGenerateSceneImage(sc)}
                                className="px-3.5 h-9 rounded-xl bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15] inline-flex items-center gap-1.5"
                              >
                                <Wand2 className="w-3.5 h-3.5" />
                                Render {isComfy ? 'on ComfyUI' : 'Panel'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setUploadTargetSceneId(sc.id);
                                  sceneFileInputRef.current?.click();
                                }}
                                className="px-3 h-9 rounded-xl bg-[#1b1b20] border border-[#2f2f38] text-xs font-bold text-zinc-100 inline-flex items-center gap-1.5"
                              >
                                <Upload className="w-3.5 h-3.5 text-[#f5b800]" />
                                Upload
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {sc.images.length > 1 && (
                    <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/80 border border-white/15 text-[10px] font-bold text-white tabular-nums">
                      {sc.images.length} takes
                    </span>
                  )}
                </div>

                {/* Comic Narration Caption + Quote Box */}
                <div className="p-3.5 space-y-2.5 bg-[#121216]">
                  {sc.caption && (
                    <div className="border-l-2 border-[#f5b800] pl-3 py-0.5 bg-[#1a1811]/70 rounded-r-lg pr-2.5">
                      <p className="text-xs sm:text-[13px] text-zinc-100 leading-relaxed font-medium">
                        {sc.caption}
                      </p>
                    </div>
                  )}

                  {sc.excerpt && (
                    <div className="flex items-start gap-2 rounded-xl bg-[#191920] border border-[#2b2b36] px-3 py-2">
                      <Quote className="w-3.5 h-3.5 text-[#facc15] shrink-0 mt-0.5" />
                      <p className="text-xs text-amber-100/90 italic leading-relaxed">“{sc.excerpt}”</p>
                    </div>
                  )}

                  {/* Linked Character & Place Chips */}
                  {(sc.characterNames?.length > 0 || sc.placeName) && (
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      {sc.characterNames?.map((name) => {
                        const match = entries.find((e) => e.category === 'character' && e.name.toLowerCase() === name.toLowerCase());
                        return (
                          <button
                            key={name}
                            type="button"
                            disabled={!match}
                            onClick={() => match && setSelectedEntryId(match.id)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border inline-flex items-center gap-1 ${
                              match
                                ? 'bg-[#1c1c23] border-[#30303b] text-zinc-100 hover:border-[#f5b800]/70'
                                : 'bg-[#18181d] border-[#26262e] text-zinc-400 cursor-default'
                            }`}
                          >
                            <Users className="w-2.5 h-2.5 text-[#f5b800]" />
                            {name}
                          </button>
                        );
                      })}
                      {sc.placeName && (
                        <button
                          type="button"
                          onClick={() => {
                            const match = entries.find((e) => e.category === 'place' && e.name.toLowerCase() === sc.placeName?.toLowerCase());
                            if (match) setSelectedEntryId(match.id);
                          }}
                          className="px-2 py-0.5 rounded-md text-[10px] font-semibold border bg-[#161920] border-[#283140] text-sky-200 inline-flex items-center gap-1"
                        >
                          <MapPin className="w-2.5 h-2.5 text-sky-400" />
                          {sc.placeName}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Author Controls & Visible Prompt Preview */}
                  {authorMode && (
                    <div className="pt-2 border-t border-[#222229] space-y-2">
                      <div
                        className={`rounded-xl border px-2.5 py-2 space-y-1 ${
                          weakPrompt
                            ? 'bg-amber-950/30 border-amber-500/45'
                            : 'bg-[#0e0e12] border-[#24242d]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPrompts((prev) => ({ ...prev, [sc.id]: !prev[sc.id] }))
                          }
                          className="w-full flex items-center justify-between gap-2 text-left"
                        >
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 ${
                              weakPrompt ? 'text-amber-300' : 'text-zinc-400'
                            }`}
                          >
                            {weakPrompt && <AlertTriangle className="w-3 h-3 text-amber-400" />}
                            Image Prompt ({pWords}w){weakPrompt ? ' · Weak' : ''}
                          </span>
                          {promptExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          )}
                        </button>
                        <p
                          onClick={() =>
                            setExpandedPrompts((prev) => ({ ...prev, [sc.id]: !prev[sc.id] }))
                          }
                          className={`text-[11px] font-mono leading-relaxed cursor-pointer ${
                            weakPrompt ? 'text-amber-100/90' : 'text-zinc-300'
                          } ${promptExpanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-2'}`}
                        >
                          {sc.imagePrompt || '(Empty prompt — tap Upgrade or Edit)'}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            disabled={Boolean(generatingImageFor) || Boolean(batchImgProgress)}
                            onClick={() => handleGenerateSceneImage(sc)}
                            className="h-8 px-2.5 rounded-lg bg-[#221902] border border-[#c99600]/70 text-[#f5b800] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                            {cover ? 'Re-render' : 'Render'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setUploadTargetSceneId(sc.id);
                              sceneFileInputRef.current?.click();
                            }}
                            className="h-8 px-2.5 rounded-lg bg-[#1b1b20] border border-[#2d2d36] text-zinc-200 text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <Upload className="w-3 h-3" /> Upload
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRewriteTweak('');
                              setRewriteTarget({ type: 'scene', scene: sc });
                            }}
                            className="h-8 px-2.5 rounded-lg bg-[#1d180c] border border-[#c99600]/45 text-[#facc15] text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <Sparkles className="w-3 h-3" /> Upgrade
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(sc.imagePrompt, `sc:${sc.id}`)}
                            className="h-8 px-2.5 rounded-lg bg-[#1b1b20] border border-[#2d2d36] text-zinc-300 text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            {copiedId === `sc:${sc.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            Prompt
                          </button>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditSceneForm(sc)}
                            aria-label="Edit panel"
                            className="w-8 h-8 rounded-lg bg-[#1b1b20] border border-[#2d2d36] text-zinc-300 hover:text-[#f5b800] flex items-center justify-center"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({
                                title: `Delete panel "${sc.title}"?`,
                                message: `Remove this comic scene and its ${sc.images.length} saved images?`,
                                confirmLabel: 'Delete Panel',
                                tone: 'danger',
                                onConfirm: async () => {
                                  const next = scenes.filter((s) => s.id !== sc.id);
                                  await persistCodex(entries, next);
                                  onNotify('Panel removed.', 'info');
                                },
                              })
                            }
                            aria-label="Delete panel"
                            className="w-8 h-8 rounded-lg bg-red-950/35 border border-red-500/25 text-red-300 hover:bg-red-950/70 flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {renderFeedback[sc.id] && (
                        <div
                          className={`rounded-lg px-2.5 py-2 text-[11px] flex items-start justify-between gap-2 border ${
                            renderFeedback[sc.id].kind === 'error'
                              ? 'bg-red-950/40 border-red-500/40 text-red-200'
                              : 'bg-emerald-950/30 border-emerald-500/35 text-emerald-200'
                          }`}
                        >
                          <span className="flex items-start gap-1.5">
                            {renderFeedback[sc.id].kind === 'error' ? (
                              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                            )}
                            <span>{renderFeedback[sc.id].message}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setRenderFeedback((prev) => {
                                const next = { ...prev };
                                delete next[sc.id];
                                return next;
                              })
                            }
                            className="opacity-70 hover:opacity-100 shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      {rewriteNote[sc.id] && (
                        <div className="text-[10px] text-amber-200/85 bg-[#1b170b] border border-[#c99600]/30 rounded-lg px-2.5 py-1.5">
                          <strong>Prompt upgraded:</strong> {rewriteNote[sc.id]}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {/* Hidden shared file input for scene manual uploads */}
        <input
          ref={sceneFileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          className="hidden"
          onChange={(e) => {
            if (uploadTargetSceneId) handleManualSceneUpload(uploadTargetSceneId, e.target.files);
          }}
        />
      </div>
    );
  };

  const activeLightbox = lightboxItems[lightboxIdx] || null;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-zinc-100 animate-fade-in">
      {/* Header */}
      <header className="flex items-center justify-between gap-2 px-3 sm:px-5 py-3 border-b border-[#222227] bg-[#0a0a0c] shrink-0 pt-safe">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1 px-2.5 h-9 rounded-xl bg-[#16161a] border border-[#2a2a30] text-xs font-bold text-zinc-100 hover:border-[#f5b800]/60 shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
          Back
        </button>

        <div className="flex-1 min-w-0 px-1 text-center">
          <div className="text-sm font-bold text-white truncate">Story Codex</div>
          <div className="text-[11px] text-zinc-400 truncate">{story.title}</div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {chapters.length > 1 && (
            <button
              type="button"
              onClick={handleToggleSpoilerSafe}
              className={`h-9 px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1 ${
                spoilerSafe
                  ? 'bg-[#1a180d] border-[#c99600]/70 text-[#f5b800]'
                  : 'bg-[#16161a] border-[#2a2a30] text-zinc-400'
              }`}
            >
              {spoilerSafe ? <Shield className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{spoilerSafe ? 'Ch Lock' : 'All Ch'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setAuthorMode((v) => !v)}
            className={`h-9 px-2.5 rounded-xl border text-xs font-bold flex items-center gap-1 ${
              authorMode
                ? 'bg-[#f5b800] border-[#f5b800] text-black'
                : 'bg-[#16161a] border-[#2a2a30] text-zinc-200'
            }`}
          >
            {authorMode ? <Pencil className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{authorMode ? 'Author' : 'Reader'}</span>
          </button>
        </div>
      </header>

      {/* 4 Main Tabs: Scenes, Characters, Places, Gallery */}
      <div className="bg-[#0e0e11] border-b border-[#222227] px-2 sm:px-5 pt-2 shrink-0">
        <div className="max-w-4xl mx-auto grid grid-cols-4 gap-1">
          {(
            [
              { id: 'scenes' as CodexTab, label: 'Scenes', icon: Clapperboard, count: visibleScenes.length },
              { id: 'characters' as CodexTab, label: 'Cast', icon: Users, count: characters.length },
              { id: 'places' as CodexTab, label: 'Places', icon: MapPin, count: places.length },
              { id: 'gallery' as CodexTab, label: 'Gallery', icon: Images, count: totalGalleryCount },
            ]
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setSelectedEntryId(null);
                }}
                className={`py-2.5 px-1 text-[11px] sm:text-sm font-bold flex items-center justify-center gap-1 border-b-2 transition-colors ${
                  active ? 'border-[#f5b800] text-[#f5b800]' : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="truncate">{t.label}</span>
                <span
                  className={`text-[9px] sm:text-[10px] px-1 py-0.5 rounded tabular-nums ${
                    active ? 'bg-[#f5b800]/20 text-[#facc15]' : 'bg-[#1c1c20] text-zinc-400'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Author Toolbar */}
      {authorMode && (
        <div className="bg-[#111114] border-b border-[#222227] px-3 sm:px-5 py-2.5 shrink-0">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {tab === 'scenes' ? (
                <>
                  <button
                    type="button"
                    onClick={openCreateSceneForm}
                    className="h-9 px-3 rounded-xl bg-[#1b1b20] border border-[#2f2f36] text-xs font-bold text-white hover:border-[#f5b800]/60 inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#f5b800]" /> Add Panel
                  </button>
                  <button
                    type="button"
                    disabled={generatingCodex}
                    onClick={() => setShowSceneGenOptions(true)}
                    className="h-9 px-3 rounded-xl bg-[#221902] border border-[#c99600]/80 text-xs font-bold text-[#f5b800] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {generatingCodex ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {scenes.length > 0 ? 'Refresh Scenes' : 'AI Storyboard'}
                  </button>
                  {missingSceneImagesCount > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(batchImgProgress) || Boolean(generatingImageFor)}
                      onClick={() =>
                        setPendingConfirm({
                          title: `Render ${missingSceneImagesCount} comic panels?`,
                          message: `Queues ${missingSceneImagesCount} unrendered panels on ${
                            isComfy ? `local ComfyUI (${activeProfile.shortLabel})` : imageAISettings.activeModel
                          }. You can Stop/Interrupt anytime.`,
                          confirmLabel: `Render All (${missingSceneImagesCount})`,
                          tone: 'warning',
                          onConfirm: () => handleBatchRenderMissing('scenes'),
                        })
                      }
                      className="h-9 px-3 rounded-xl bg-[#1b1b20] border border-[#2f2f36] text-xs font-bold text-zinc-200 hover:border-[#f5b800]/60 inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-[#f5b800]" />
                      Render ({missingSceneImagesCount})
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => openCreateEntryForm(tab === 'places' ? 'place' : tab === 'gallery' ? 'other' : 'character')}
                    className="h-9 px-3 rounded-xl bg-[#1b1b20] border border-[#2f2f36] text-xs font-bold text-white hover:border-[#f5b800]/60 inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#f5b800]" />
                    Add {tab === 'places' ? 'Place' : tab === 'gallery' ? 'Item' : 'Character'}
                  </button>
                  <button
                    type="button"
                    disabled={generatingCodex}
                    onClick={() => setShowGenOptions(true)}
                    className="h-9 px-3 rounded-xl bg-[#221902] border border-[#c99600]/80 text-xs font-bold text-[#f5b800] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {generatingCodex ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {entries.length > 0 ? 'Refresh Codex' : 'Generate Codex'}
                  </button>
                  {missingEntryImagesCount > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(batchImgProgress) || Boolean(generatingImageFor)}
                      onClick={() =>
                        setPendingConfirm({
                          title: `Render ${missingEntryImagesCount} missing card images?`,
                          message: `Generates images using ${isComfy ? `local ComfyUI (${activeProfile.shortLabel})` : imageAISettings.activeModel} for every card without an image.`,
                          confirmLabel: `Render (${missingEntryImagesCount})`,
                          tone: 'warning',
                          onConfirm: () => handleBatchRenderMissing('entries'),
                        })
                      }
                      className="h-9 px-3 rounded-xl bg-[#1b1b20] border border-[#2f2f36] text-xs font-bold text-zinc-200 hover:border-[#f5b800]/60 inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-[#f5b800]" />
                      Fill ({missingEntryImagesCount})
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowTasteSheet(true)}
                className="h-8 px-2.5 rounded-lg bg-[#1c180c] border border-[#c99600]/55 text-[11px] font-bold text-[#facc15] inline-flex items-center gap-1 hover:bg-[#2a2107]"
                title="Control art style, NSFW level, character looks & avoid list"
              >
                <Palette className="w-3.5 h-3.5" />
                <span>My Taste</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                className="text-[11px] font-semibold text-zinc-400 hover:text-[#f5b800] inline-flex items-center gap-1.5"
              >
                <Settings className="w-3.5 h-3.5" />
                <span className="px-1.5 py-0.5 rounded bg-[#1d1d22] border border-[#2e2e38] text-[10px] text-[#facc15] font-bold">
                  {isComfy ? `ComfyUI · ${activeProfile.shortLabel}` : activeProfile.shortLabel}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Progress Banners */}
      {(genProgress || batchImgProgress || genError) && (
        <div className="px-3 sm:px-5 pt-2.5 shrink-0">
          <div className="max-w-4xl mx-auto space-y-2">
            {genProgress && (
              <div className="rounded-xl bg-[#1d1604] border border-[#c99600]/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-[#facc15] flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">{genProgress.stage}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-black/50 overflow-hidden">
                    <div
                      className="h-full bg-[#f5b800] transition-all duration-300"
                      style={{
                        width: `${Math.max(8, Math.round((genProgress.current / Math.max(1, genProgress.total)) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => codexAbortRef.current?.abort()}
                  className="px-2.5 py-1 rounded-lg bg-black/50 border border-white/15 text-[11px] font-bold text-zinc-200 shrink-0"
                >
                  Cancel
                </button>
              </div>
            )}

            {batchImgProgress && (
              <div className="rounded-xl bg-[#141720] border border-sky-500/40 px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-sky-300 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">
                      {batchImgProgress.current}/{batchImgProgress.total}: {batchImgProgress.label}
                      {batchImgProgress.status ? ` · ${batchImgProgress.status}` : ''}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-black/50 overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-all duration-300"
                      style={{
                        width: `${Math.round((batchImgProgress.current / Math.max(1, batchImgProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => imgAbortRef.current?.abort()}
                  className="px-2.5 py-1 rounded-lg bg-black/50 border border-white/15 text-[11px] font-bold text-zinc-200 shrink-0"
                >
                  Stop
                </button>
              </div>
            )}

            {genError && (
              <div className="rounded-xl bg-red-950/40 border border-red-500/40 px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs text-red-200">
                <span className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                  <span>{genError}</span>
                </span>
                <button type="button" onClick={() => setGenError(null)} className="text-red-300 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 pb-24">
        <div className="max-w-4xl mx-auto space-y-4">
          {spoilerSafe && hiddenCount > 0 && (
            <button
              type="button"
              onClick={handleToggleSpoilerSafe}
              className="w-full rounded-xl bg-[#15130a] border border-[#c99600]/35 px-3.5 py-2 text-left flex items-center justify-between gap-2 text-xs text-amber-200/90 hover:border-[#f5b800]/60"
            >
              <span className="inline-flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-[#f5b800] shrink-0" />
                <span>
                  Hiding <strong>{hiddenCount}</strong> items from later chapters (currently on Ch {currentChapterIndex + 1})
                </span>
              </span>
              <span className="font-bold text-[#f5b800] shrink-0">Show All</span>
            </button>
          )}

          {entries.length === 0 && scenes.length === 0 ? (
            <div className="rounded-3xl bg-[#121215] border border-[#26262a] p-6 sm:p-10 text-center space-y-5 mt-4">
              <div className="w-16 h-16 rounded-3xl bg-[#221902] border border-[#c99600]/60 flex items-center justify-center mx-auto text-[#f5b800]">
                <BookOpen className="w-8 h-8" />
              </div>
              <div className="space-y-2 max-w-md mx-auto">
                <h2 className="text-lg sm:text-xl font-bold text-white">Build This Story’s Codex & Comic</h2>
                <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Create illustrated characters, places, and chronological comic-book scenes powered by your local ComfyUI ({activeProfile.shortLabel}) or manual uploads—without losing your page.
                </p>
              </div>
              {authorMode ? (
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={generatingCodex}
                    onClick={() => setShowGenOptions(true)}
                    className="w-full sm:w-auto px-5 h-12 rounded-xl bg-[#f5b800] text-black text-sm font-bold hover:bg-[#facc15] inline-flex items-center justify-center gap-2"
                  >
                    <Sparkles className="w-4 h-4" />
                    Generate Codex + Comic Scenes
                  </button>
                  <button
                    type="button"
                    onClick={openCreateSceneForm}
                    className="w-full sm:w-auto px-5 h-12 rounded-xl bg-[#1a1a1f] border border-[#2e2e36] text-zinc-100 text-sm font-bold hover:border-[#f5b800]/60 inline-flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4 text-[#f5b800]" />
                    Add Manually (No AI)
                  </button>
                </div>
              ) : (
                <p className="text-xs text-zinc-500">Switch to Author mode to add entries.</p>
              )}
            </div>
          ) : tab === 'scenes' ? (
            renderScenesTab()
          ) : tab === 'characters' ? (
            renderCardGrid(characters, 'character')
          ) : tab === 'places' ? (
            renderCardGrid(places, 'place')
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                {(
                  [
                    { id: 'all' as GalleryFilter, label: 'All' },
                    { id: 'scene' as GalleryFilter, label: 'Scenes' },
                    { id: 'character' as GalleryFilter, label: 'Characters' },
                    { id: 'place' as GalleryFilter, label: 'Places' },
                    { id: 'other' as GalleryFilter, label: 'Other' },
                  ]
                ).map((f) => {
                  const active = galleryFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setGalleryFilter(f.id)}
                      className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold ${
                        active
                          ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                          : 'bg-[#141418] border-[#292930] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>

              {galleryItems.length === 0 ? (
                <div className="rounded-2xl bg-[#121215] border border-[#26262a] p-8 text-center space-y-2">
                  <Images className="w-8 h-8 text-zinc-600 mx-auto" />
                  <div className="text-sm font-semibold text-zinc-200">No images in this album yet</div>
                  <p className="text-xs text-zinc-500">Render scenes or cards with ComfyUI, or upload images manually.</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {galleryItems.map((item, idx) => (
                    <button
                      key={`${item.ownerType}-${item.ownerId}-${item.image.id}`}
                      type="button"
                      onClick={() => {
                        setLightboxItems(galleryItems);
                        setLightboxIdx(idx);
                      }}
                      className="group relative aspect-square rounded-2xl overflow-hidden bg-[#141418] border border-[#26262a] hover:border-[#f5b800]/70"
                    >
                      <img src={item.image.src} alt={item.title} loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                      <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/90 via-black/45 to-transparent text-left">
                        <div className="text-xs font-bold text-white truncate">{item.title}</div>
                        <div className="text-[10px] text-zinc-300 capitalize truncate">{item.subtitle}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {(galleryFilter === 'all' || galleryFilter === 'other') && others.length > 0 && (
                <div className="space-y-2.5 pt-3 border-t border-[#222227]">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                    Other & Key Items ({others.length})
                  </div>
                  {renderCardGrid(others, 'other')}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* Entry Profile Detail Sheet                                         */}
      {/* ================================================================= */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-[2px] p-0 sm:p-4 animate-fade-in"
          onClick={() => {
            setSelectedEntryId(null);
            setShowUrlBox(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-[#121215] border border-[#2a2a31] rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-[#24242a] shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-base sm:text-lg font-bold text-white truncate">{selectedEntry.name}</h3>
                  <span className="px-2 py-0.5 rounded-md bg-[#1e1e24] border border-[#2e2e36] text-[10px] font-bold uppercase text-zinc-300">
                    {selectedEntry.category}
                  </span>
                </div>
                {(selectedEntry.role || selectedEntry.age || chapters.length > 1) && (
                  <div className="text-xs text-[#facc15] truncate mt-0.5">
                    {[
                      selectedEntry.role,
                      selectedEntry.age ? `Age ${selectedEntry.age}` : '',
                      chapters.length > 1 ? `First seen Ch ${selectedEntry.firstChapterIndex + 1}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {authorMode && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditEntryForm(selectedEntry)}
                      className="w-9 h-9 rounded-xl bg-[#1b1b20] border border-[#2d2d35] text-zinc-200 hover:border-[#f5b800] flex items-center justify-center"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingConfirm({
                          title: `Delete "${selectedEntry.name}"?`,
                          message: `Removes this ${selectedEntry.category} and its ${selectedEntry.images.length} images.`,
                          confirmLabel: 'Delete Entry',
                          tone: 'danger',
                          onConfirm: async () => {
                            await persistCodex(
                              entries.filter((e) => e.id !== selectedEntry.id),
                              scenes
                            );
                            setSelectedEntryId(null);
                            onNotify(`Removed "${selectedEntry.name}".`, 'info');
                          },
                        })
                      }
                      className="w-9 h-9 rounded-xl bg-red-950/35 border border-red-500/25 text-red-300 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEntryId(null);
                    setShowUrlBox(false);
                  }}
                  className="w-9 h-9 rounded-xl text-zinc-400 hover:text-white flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {selectedEntry.images.length > 0 ? (
                <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x">
                  {selectedEntry.images.map((img, idx) => {
                    const isPrimary = (selectedEntry.primaryImageIndex ?? 0) === idx;
                    return (
                      <div
                        key={img.id}
                        className={`relative shrink-0 snap-start rounded-2xl overflow-hidden bg-black border ${
                          isPrimary ? 'border-[#f5b800]' : 'border-[#2a2a31]'
                        } ${selectedEntry.category === 'place' ? 'w-64 sm:w-72 aspect-[16/10]' : 'w-44 sm:w-52 aspect-[3/4]'}`}
                      >
                        <button type="button" onClick={() => openEntryLightbox(selectedEntry, idx)} className="w-full h-full block">
                          {brokenImgIds[img.id] ? (
                            <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center gap-1.5 text-zinc-400 text-[11px]">
                              <AlertCircle className="w-5 h-5 text-red-400" />
                              <span>Image could not display</span>
                            </div>
                          ) : (
                            <img
                              src={img.src}
                              alt={img.caption || selectedEntry.name}
                              onError={() => setBrokenImgIds((prev) => ({ ...prev, [img.id]: true }))}
                              className="w-full h-full object-cover"
                            />
                          )}
                        </button>
                        {authorMode && (
                          <div className="absolute top-2 right-2 flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleSetPrimary('entry', selectedEntry.id, idx)}
                              className={`w-7 h-7 rounded-lg flex items-center justify-center border ${
                                isPrimary ? 'bg-[#f5b800] border-[#f5b800] text-black' : 'bg-black/75 border-white/20 text-white'
                              }`}
                            >
                              <Star className="w-3.5 h-3.5" fill={isPrimary ? 'currentColor' : 'none'} />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setPendingConfirm({
                                  title: 'Remove image?',
                                  message: `Remove this image from "${selectedEntry.name}"?`,
                                  confirmLabel: 'Remove',
                                  tone: 'danger',
                                  onConfirm: () => handleDeleteImage('entry', selectedEntry.id, img.id),
                                })
                              }
                              className="w-7 h-7 rounded-lg bg-black/75 border border-red-400/40 text-red-300 flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl bg-[#18181c] border border-dashed border-[#34343d] p-6 text-center space-y-1.5">
                  <ImagePlus className="w-7 h-7 text-zinc-500 mx-auto" />
                  <div className="text-xs font-semibold text-zinc-300">No images yet</div>
                </div>
              )}

              {authorMode && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={generatingImageFor === selectedEntry.id || Boolean(batchImgProgress)}
                      onClick={() => handleGenerateEntryImage(selectedEntry)}
                      className="flex-1 min-w-[150px] h-10 px-3 rounded-xl bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15] disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                    >
                      {generatingImageFor === selectedEntry.id ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> {liveRenderStatus || 'Rendering...'}
                        </>
                      ) : (
                        <>
                          <Wand2 className="w-3.5 h-3.5" /> Render {isComfy ? 'on ComfyUI' : 'Image'}
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-10 px-3.5 rounded-xl bg-[#1b1b20] border border-[#2f2f36] text-xs font-bold text-zinc-100 inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#f5b800]" /> Upload
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      className="hidden"
                      onChange={(e) => handleManualFileUpload(selectedEntry.id, e.target.files)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowUrlBox((v) => !v)}
                      className="h-10 px-3.5 rounded-xl bg-[#1b1b20] border border-[#2f2f36] text-xs font-bold text-zinc-100 inline-flex items-center gap-1.5"
                    >
                      <Link2 className="w-3.5 h-3.5 text-[#f5b800]" /> URL
                    </button>
                  </div>
                  {showUrlBox && (
                    <div className="p-3 rounded-xl bg-[#18181c] border border-[#2b2b33] space-y-2">
                      <input
                        type="url"
                        value={imgUrlDraft}
                        onChange={(e) => setImgUrlDraft(e.target.value)}
                        placeholder="https://example.com/image.jpg"
                        className="w-full h-10 bg-[#101013] border border-[#2d2d36] rounded-lg px-3 text-xs text-white"
                      />
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={imgCaptionDraft}
                          onChange={(e) => setImgCaptionDraft(e.target.value)}
                          placeholder="Optional caption"
                          className="flex-1 h-9 bg-[#101013] border border-[#2d2d36] rounded-lg px-3 text-xs text-white"
                        />
                        <button type="button" onClick={() => handleAddImageUrl(selectedEntry.id)} className="px-4 h-9 rounded-lg bg-[#f5b800] text-black text-xs font-bold">
                          Add
                        </button>
                      </div>
                    </div>
                  )}
                  {renderFeedback[selectedEntry.id] && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs flex items-start justify-between gap-2 border ${
                        renderFeedback[selectedEntry.id].kind === 'error'
                          ? 'bg-red-950/40 border-red-500/45 text-red-200'
                          : 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
                      }`}
                    >
                      <span className="flex items-start gap-2">
                        {renderFeedback[selectedEntry.id].kind === 'error' ? (
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                        )}
                        <span className="leading-relaxed">{renderFeedback[selectedEntry.id].message}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setRenderFeedback((prev) => {
                            const next = { ...prev };
                            delete next[selectedEntry.id];
                            return next;
                          })
                        }
                        className="opacity-70 hover:opacity-100 shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {selectedEntry.description && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Description</div>
                  <p className="text-sm text-zinc-200 leading-relaxed">{selectedEntry.description}</p>
                </div>
              )}

              {selectedEntry.appearance && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    {selectedEntry.category === 'place' ? 'Setting & Atmosphere' : 'Appearance'}
                  </div>
                  <p className="text-sm text-zinc-300 leading-relaxed">{selectedEntry.appearance}</p>
                </div>
              )}

              {authorMode && selectedEntry.visualAnchor && (
                <div className="rounded-xl bg-[#16150f] border border-[#c99600]/35 p-3 space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#f5b800]">
                    Locked Visual Anchor (reused across comic panels)
                  </div>
                  <p className="text-xs text-amber-100/90 font-mono leading-relaxed">{selectedEntry.visualAnchor}</p>
                </div>
              )}

              {selectedEntry.relationships?.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Relationships</div>
                  <div className="space-y-1.5">
                    {selectedEntry.relationships.map((rel, i) => {
                      const linked = entries.find((e) => e.name.toLowerCase() === rel.name.toLowerCase());
                      return (
                        <button
                          key={i}
                          type="button"
                          disabled={!linked}
                          onClick={() => linked && setSelectedEntryId(linked.id)}
                          className={`w-full text-left p-3 rounded-xl border ${
                            linked ? 'bg-[#17171b] border-[#292930] hover:border-[#f5b800]/60' : 'bg-[#151518] border-[#24242a]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold text-white">{rel.name}</span>
                            <span className="text-[11px] font-semibold text-[#facc15]">{rel.dynamic}</span>
                          </div>
                          {rel.notes && <div className="text-xs text-zinc-400 mt-1">{rel.notes}</div>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {authorMode && (
                <div className="rounded-xl bg-[#101013] border border-[#26262d] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Prompt ({activeProfile.shortLabel})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRewriteTweak('');
                          setRewriteTarget({ type: 'entry', entry: selectedEntry });
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#221902] border border-[#c99600]/60 text-[11px] font-bold text-[#f5b800] inline-flex items-center gap-1"
                      >
                        <Sparkles className="w-3 h-3" /> Upgrade Prompt
                      </button>
                      {selectedEntry.imagePrompt && (
                        <button
                          type="button"
                          onClick={() => copyText(selectedEntry.imagePrompt || '', `en:${selectedEntry.id}`)}
                          className="text-[11px] font-semibold text-zinc-300 hover:text-[#f5b800] inline-flex items-center gap-1"
                        >
                          {copiedId === `en:${selectedEntry.id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedId === `en:${selectedEntry.id}` ? 'Copied' : 'Copy'}
                        </button>
                      )}
                    </div>
                  </div>
                  {rewriteNote[selectedEntry.id] && (
                    <div className="text-[10px] text-amber-200/85 bg-[#1b170b] border border-[#c99600]/30 rounded-lg px-2.5 py-1.5">
                      <strong>Upgraded:</strong> {rewriteNote[selectedEntry.id]}
                    </div>
                  )}
                  <p className="text-xs text-zinc-400 font-mono leading-relaxed break-words">
                    {selectedEntry.imagePrompt || 'No custom prompt yet — tap Upgrade Prompt to write an expert one using your taste.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* AI Codex Generator Dialog                                          */}
      {/* ================================================================= */}
      {showGenOptions && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 p-4" onClick={() => setShowGenOptions(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl bg-[#141417] border border-[#2c2c34] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#f5b800]" />
                Generate Story Codex
              </h3>
              <button type="button" onClick={() => setShowGenOptions(false)} className="text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Reads the full story ({chapters.length} {chapters.length === 1 ? 'part' : 'chapters'}) and writes prompts engineered for <strong className="text-[#facc15]">{activeProfile.label}</strong> with locked character visual anchors & anatomy guardrails.
            </p>
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#1a1811] border border-[#c99600]/40 cursor-pointer">
              <span className="text-xs font-bold text-amber-100">Also build comic storyboard scenes</span>
              <input
                type="checkbox"
                checked={genIncludeScenes}
                onChange={(e) => setGenIncludeScenes(e.target.checked)}
                className="w-4 h-4 accent-[#f5b800]"
              />
            </label>
            {genIncludeScenes && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-300 font-semibold">Number of comic panels</span>
                <div className="flex gap-1.5">
                  {[6, 10, 14, 18].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSceneTargetCount(n)}
                      className={`px-2.5 h-8 rounded-lg border font-bold ${
                        sceneTargetCount === n ? 'bg-[#f5b800] border-[#f5b800] text-black' : 'bg-[#1b1b20] border-[#2d2d36] text-zinc-300'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowTasteSheet(true)}
              className="w-full rounded-xl bg-[#1a170d] border border-[#c99600]/45 px-3 py-2 text-left flex items-center justify-between gap-2 text-[11px] hover:border-[#f5b800]"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Palette className="w-3.5 h-3.5 text-[#f5b800] shrink-0" />
                <span className="text-amber-100 font-semibold truncate">{buildPreferencesSummary(promptPrefs)}</span>
              </span>
              <span className="text-[#f5b800] font-bold shrink-0">Edit Taste</span>
            </button>
            <textarea
              rows={2}
              value={genInstructions}
              onChange={(e) => setGenInstructions(e.target.value)}
              placeholder="Optional direction for this story (tone, lighting, outfit focus, framing preferences)..."
              className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#f5b800]"
            />
            <div className="flex flex-col sm:flex-row gap-2">
              {entries.length > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleGenerateCodex(false)}
                    className="flex-1 h-11 rounded-xl bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15]"
                  >
                    Merge New
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: 'Replace entire Codex?',
                        message: 'Replaces all existing characters, places, and scenes (including uploaded images).',
                        confirmLabel: 'Replace All',
                        tone: 'warning',
                        requireAcknowledge: true,
                        onConfirm: () => handleGenerateCodex(true),
                      })
                    }
                    className="h-11 px-4 rounded-xl bg-[#1f1a10] border border-[#c99600]/60 text-[#f5b800] text-xs font-bold"
                  >
                    Replace All
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleGenerateCodex(true)}
                  className="w-full h-11 rounded-xl bg-[#f5b800] text-black text-sm font-bold hover:bg-[#facc15]"
                >
                  Scan Story & Build
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Dedicated Storyboard Scene Generator Dialog                        */}
      {/* ================================================================= */}
      {showSceneGenOptions && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 p-4" onClick={() => setShowSceneGenOptions(false)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl bg-[#141417] border border-[#2c2c34] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Clapperboard className="w-4 h-4 text-[#f5b800]" />
                Generate Comic Storyboard
              </h3>
              <button type="button" onClick={() => setShowSceneGenOptions(false)} className="text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="rounded-xl bg-[#1a1811] border border-[#c99600]/35 p-3 text-xs text-zinc-300 space-y-1">
              <div className="font-bold text-[#facc15]">Active Model: {activeProfile.label}</div>
              <p className="text-[11px] text-zinc-400 leading-relaxed">{activeProfile.anatomyGuardSummary}</p>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-zinc-300">Art Style</div>
              <div className="grid grid-cols-4 gap-1.5">
                {PROMPT_ART_STYLE_OPTIONS.map((opt) => {
                  const active = promptPrefs.artStylePreset === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleQuickArtStyle(opt.id)}
                      className={`py-1.5 px-1 rounded-lg border text-[10px] font-bold truncate ${
                        active
                          ? 'bg-[#f5b800] border-[#f5b800] text-black'
                          : 'bg-[#1b1b20] border-[#2d2d36] text-zinc-300 hover:border-[#f5b800]/60'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-zinc-300">How many comic panels across the whole story?</div>
              <div className="grid grid-cols-4 gap-2">
                {[6, 10, 14, 18].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setSceneTargetCount(n)}
                    className={`h-10 rounded-xl border font-bold ${
                      sceneTargetCount === n ? 'bg-[#f5b800] border-[#f5b800] text-black' : 'bg-[#1b1b20] border-[#2d2d36] text-zinc-200'
                    }`}
                  >
                    {n} Panels
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowTasteSheet(true)}
              className="w-full rounded-xl bg-[#1a170d] border border-[#c99600]/45 px-3 py-2 text-left flex items-center justify-between gap-2 text-[11px] hover:border-[#f5b800]"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Palette className="w-3.5 h-3.5 text-[#f5b800] shrink-0" />
                <span className="text-amber-100 font-semibold truncate">{buildPreferencesSummary(promptPrefs)}</span>
              </span>
              <span className="text-[#f5b800] font-bold shrink-0">Edit Taste</span>
            </button>
            <textarea
              rows={2}
              value={genInstructions}
              onChange={(e) => setGenInstructions(e.target.value)}
              placeholder="Optional scene direction for this story (e.g., intimate angles, bare feet focus, warm lamp light)..."
              className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#f5b800]"
            />
            <div className="flex flex-col sm:flex-row gap-2">
              {scenes.length > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleGenerateScenesOnly(false)}
                    className="flex-1 h-11 rounded-xl bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15]"
                  >
                    Append Panels
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: 'Replace all comic panels?',
                        message: `Replaces all ${scenes.length} existing scenes and their rendered images.`,
                        confirmLabel: 'Replace Panels',
                        tone: 'warning',
                        requireAcknowledge: true,
                        onConfirm: () => handleGenerateScenesOnly(true),
                      })
                    }
                    className="h-11 px-4 rounded-xl bg-[#1f1a10] border border-[#c99600]/60 text-[#f5b800] text-xs font-bold"
                  >
                    Replace All
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleGenerateScenesOnly(true)}
                  className="w-full h-11 rounded-xl bg-[#f5b800] text-black text-sm font-bold hover:bg-[#facc15]"
                >
                  Create {sceneTargetCount} Comic Scenes
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Add / Edit Entry Form                                              */}
      {/* ================================================================= */}
      {editingEntry && (
        <div className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4" onClick={() => setEditingEntry(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-[#141417] border border-[#2c2c34] max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#24242c]">
              <h3 className="text-base font-bold text-white">
                {editingEntry.mode === 'create' ? 'Add Codex Entry' : 'Edit Codex Entry'}
              </h3>
              <button type="button" onClick={() => setEditingEntry(null)} className="text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                {(['character', 'place', 'other'] as CodexCategory[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setEditingEntry({ ...editingEntry, category: cat })}
                    className={`h-9 rounded-xl border font-bold capitalize ${
                      editingEntry.category === cat ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]' : 'bg-[#1b1b20] border-[#2d2d36] text-zinc-300'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={editingEntry.name}
                onChange={(e) => setEditingEntry({ ...editingEntry, name: e.target.value })}
                placeholder="Name *"
                className="w-full h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-sm text-white"
              />
              {editingEntry.category === 'character' && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={editingEntry.role}
                    onChange={(e) => setEditingEntry({ ...editingEntry, role: e.target.value })}
                    placeholder="Role"
                    className="h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={editingEntry.age}
                    onChange={(e) => setEditingEntry({ ...editingEntry, age: e.target.value })}
                    placeholder="Age"
                    className="h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-white"
                  />
                </div>
              )}
              {chapters.length > 1 && (
                <select
                  value={editingEntry.firstChapterIndex}
                  onChange={(e) => setEditingEntry({ ...editingEntry, firstChapterIndex: Number(e.target.value) })}
                  className="w-full h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-white"
                >
                  {chapters.map((ch, idx) => (
                    <option key={ch.id} value={idx}>First appears Ch {idx + 1}: {ch.title}</option>
                  ))}
                </select>
              )}
              <textarea
                rows={2}
                value={editingEntry.description}
                onChange={(e) => setEditingEntry({ ...editingEntry, description: e.target.value })}
                placeholder="Short description..."
                className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white"
              />
              <textarea
                rows={2}
                value={editingEntry.appearance}
                onChange={(e) => setEditingEntry({ ...editingEntry, appearance: e.target.value })}
                placeholder={editingEntry.category === 'place' ? 'Setting & atmosphere...' : 'Physical appearance & outfit...'}
                className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white"
              />
              {editingEntry.category === 'character' && (
                <textarea
                  rows={2}
                  value={editingEntry.visualAnchor}
                  onChange={(e) => setEditingEntry({ ...editingEntry, visualAnchor: e.target.value })}
                  placeholder="Locked Visual Anchor (reused in every comic scene for consistency)..."
                  className="w-full rounded-xl bg-[#18160f] border border-[#c99600]/45 px-3 py-2 text-xs text-amber-100 font-mono"
                />
              )}
              {editingEntry.category === 'character' && (
                <div className="space-y-1.5">
                  {editingEntry.relationships.map((rel, idx) => (
                    <div key={idx} className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[#1a1a20] border border-[#2a2a33]">
                      <span><strong>{rel.name}</strong> <span className="text-[#facc15]">({rel.dynamic})</span></span>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: 'Remove relationship?',
                            message: `Remove link to "${rel.name}"?`,
                            confirmLabel: 'Remove',
                            tone: 'danger',
                            onConfirm: () =>
                              setEditingEntry((prev) =>
                                prev ? { ...prev, relationships: prev.relationships.filter((_, i) => i !== idx) } : null
                              ),
                          })
                        }
                        className="text-zinc-400 hover:text-red-400"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  <div className="flex gap-1.5">
                    <input value={relDraft.name} onChange={(e) => setRelDraft({ ...relDraft, name: e.target.value })} placeholder="Name" className="flex-1 h-9 rounded-lg bg-[#1c1c21] border border-[#2f2f38] px-2 text-xs text-white" />
                    <input value={relDraft.dynamic} onChange={(e) => setRelDraft({ ...relDraft, dynamic: e.target.value })} placeholder="Dynamic" className="flex-1 h-9 rounded-lg bg-[#1c1c21] border border-[#2f2f38] px-2 text-xs text-white" />
                    <button
                      type="button"
                      onClick={() => {
                        if (!relDraft.name.trim()) return;
                        setEditingEntry({
                          ...editingEntry,
                          relationships: [...editingEntry.relationships, { name: relDraft.name.trim(), dynamic: relDraft.dynamic.trim() || 'Connected' }],
                        });
                        setRelDraft({ name: '', dynamic: '', notes: '' });
                      }}
                      className="px-3 h-9 rounded-lg bg-[#221902] border border-[#c99600]/60 text-[#f5b800] font-bold"
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}
              <textarea
                rows={3}
                value={editingEntry.imagePrompt}
                onChange={(e) => setEditingEntry({ ...editingEntry, imagePrompt: e.target.value })}
                placeholder={`Image prompt (${activeProfile.shortLabel})...`}
                className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white font-mono"
              />
              <input
                type="text"
                value={editingEntry.negativePrompt}
                onChange={(e) => setEditingEntry({ ...editingEntry, negativePrompt: e.target.value })}
                placeholder="Negative prompt (optional)"
                className="w-full h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-white font-mono"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-[#24242c] flex gap-2">
              <button type="button" onClick={() => setEditingEntry(null)} className="px-4 h-11 rounded-xl bg-[#1b1b20] border border-[#2d2d36] text-xs font-bold text-zinc-200">Cancel</button>
              <button type="button" onClick={handleSaveEntryForm} className="flex-1 h-11 rounded-xl bg-[#f5b800] text-black text-sm font-bold">Save Entry</button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Add / Edit Comic Scene Panel Form                                  */}
      {/* ================================================================= */}
      {editingScene && (
        <div className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4" onClick={() => setEditingScene(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-[#141417] border border-[#2c2c34] max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#24242c]">
              <h3 className="text-base font-bold text-white">
                {editingScene.mode === 'create' ? 'Add Comic Scene Panel' : 'Edit Comic Scene Panel'}
              </h3>
              <button type="button" onClick={() => setEditingScene(null)} className="text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3 text-xs">
              <input
                type="text"
                value={editingScene.title}
                onChange={(e) => setEditingScene({ ...editingScene, title: e.target.value })}
                placeholder="Panel title * (e.g., Confrontation in the Rain)"
                className="w-full h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-sm text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={editingScene.chapterIndex}
                  onChange={(e) => setEditingScene({ ...editingScene, chapterIndex: Number(e.target.value) })}
                  className="h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-2.5 text-xs text-white"
                >
                  {chapters.map((ch, idx) => (
                    <option key={ch.id} value={idx}>Ch {idx + 1}: {ch.title}</option>
                  ))}
                </select>
                <select
                  value={editingScene.recommendedAspect}
                  onChange={(e) => setEditingScene({ ...editingScene, recommendedAspect: e.target.value as ImageAspectRatio })}
                  className="h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-2.5 text-xs text-white"
                >
                  {(Object.keys(ASPECT_RATIO_SIZES) as ImageAspectRatio[]).map((r) => (
                    <option key={r} value={r}>{ASPECT_RATIO_SIZES[r].label}</option>
                  ))}
                </select>
              </div>
              <select
                value={editingScene.shotType}
                onChange={(e) => setEditingScene({ ...editingScene, shotType: e.target.value })}
                className="w-full h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-2.5 text-xs text-white"
              >
                {SHOT_TYPE_OPTIONS.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
              <textarea
                rows={2}
                value={editingScene.caption}
                onChange={(e) => setEditingScene({ ...editingScene, caption: e.target.value })}
                placeholder="Comic narration caption box..."
                className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white"
              />
              <input
                type="text"
                value={editingScene.excerpt}
                onChange={(e) => setEditingScene({ ...editingScene, excerpt: e.target.value })}
                placeholder="Optional dialogue/quote from the scene..."
                className="w-full h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={editingScene.characterNamesText}
                  onChange={(e) => setEditingScene({ ...editingScene, characterNamesText: e.target.value })}
                  placeholder="Characters (comma-separated)"
                  className="h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-white"
                />
                <input
                  type="text"
                  value={editingScene.placeName}
                  onChange={(e) => setEditingScene({ ...editingScene, placeName: e.target.value })}
                  placeholder="Place name"
                  className="h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-white"
                />
              </div>
              <input
                type="text"
                value={editingScene.poseSafetyNote}
                onChange={(e) => setEditingScene({ ...editingScene, poseSafetyNote: e.target.value })}
                placeholder="Camera / framing note (optional)"
                className="w-full h-10 rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 text-xs text-zinc-200"
              />
              <textarea
                rows={4}
                value={editingScene.imagePrompt}
                onChange={(e) => setEditingScene({ ...editingScene, imagePrompt: e.target.value })}
                placeholder={`Scene image prompt tuned for ${activeProfile.shortLabel}...`}
                className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white font-mono"
              />
              <textarea
                rows={2}
                value={editingScene.negativePrompt}
                onChange={(e) => setEditingScene({ ...editingScene, negativePrompt: e.target.value })}
                placeholder="Negative prompt..."
                className="w-full rounded-xl bg-[#1c1c21] border border-[#2f2f38] px-3 py-2 text-xs text-white font-mono"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-[#24242c] flex gap-2">
              <button type="button" onClick={() => setEditingScene(null)} className="px-4 h-11 rounded-xl bg-[#1b1b20] border border-[#2d2d36] text-xs font-bold text-zinc-200">Cancel</button>
              <button type="button" onClick={handleSaveSceneForm} className="flex-1 h-11 rounded-xl bg-[#f5b800] text-black text-sm font-bold">Save Panel</button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* Full-Screen Swipe Lightbox                                         */}
      {/* ================================================================= */}
      {activeLightbox && (
        <div
          className="fixed inset-0 z-[80] bg-black flex flex-col animate-fade-in"
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null || lightboxItems.length <= 1) return;
            const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(dx) > 45) {
              setLightboxIdx((i) =>
                dx < 0 ? (i + 1) % lightboxItems.length : (i - 1 + lightboxItems.length) % lightboxItems.length
              );
            }
          }}
        >
          <div className="flex items-center justify-between gap-2 px-4 py-3 bg-black/80 pt-safe shrink-0">
            <div className="min-w-0">
              <div className="text-sm font-bold text-white truncate">{activeLightbox.title}</div>
              <div className="text-[11px] text-zinc-400 tabular-nums">
                {lightboxIdx + 1} / {lightboxItems.length} · <span className="capitalize">{activeLightbox.subtitle}</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {authorMode && (
                <>
                  <button
                    type="button"
                    onClick={() => handleSetPrimary(activeLightbox.ownerType, activeLightbox.ownerId, activeLightbox.imageIndex)}
                    title="Set as cover"
                    className="w-9 h-9 rounded-xl bg-white/10 text-[#f5b800] flex items-center justify-center"
                  >
                    <Star
                      className="w-4 h-4"
                      fill={activeLightbox.primaryImageIndex === activeLightbox.imageIndex ? 'currentColor' : 'none'}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: 'Remove image?',
                        message: `Remove this image from "${activeLightbox.title}"?`,
                        confirmLabel: 'Remove',
                        tone: 'danger',
                        onConfirm: () => handleDeleteImage(activeLightbox.ownerType, activeLightbox.ownerId, activeLightbox.image.id),
                      })
                    }
                    className="w-9 h-9 rounded-xl bg-red-950/60 text-red-300 flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              )}
              <button type="button" onClick={() => setLightboxItems([])} className="w-9 h-9 rounded-xl bg-white/10 text-white flex items-center justify-center">
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 relative flex items-center justify-center p-2 overflow-hidden">
            <img src={activeLightbox.image.src} alt={activeLightbox.image.caption || activeLightbox.title} className="max-w-full max-h-full object-contain select-none" />
            {lightboxItems.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setLightboxIdx((i) => (i - 1 + lightboxItems.length) % lightboxItems.length)}
                  className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white flex items-center justify-center"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxIdx((i) => (i + 1) % lightboxItems.length)}
                  className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/65 border border-white/15 text-white flex items-center justify-center"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
          </div>

          {(activeLightbox.image.caption || activeLightbox.image.model) && (
            <div className="px-4 py-3 bg-black/85 border-t border-white/10 text-center pb-safe shrink-0">
              {activeLightbox.image.caption && <div className="text-xs text-zinc-200">{activeLightbox.image.caption}</div>}
              {activeLightbox.image.model && <div className="text-[10px] text-zinc-500 mt-0.5">{activeLightbox.image.model}</div>}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* Prompt Taste & Style Sheet (editable directly inside Codex!)        */}
      {/* ================================================================= */}
      {showTasteSheet && (
        <div
          className="fixed inset-0 z-[78] flex items-end sm:items-center justify-center bg-black/85 p-0 sm:p-4"
          onClick={() => setShowTasteSheet(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-t-3xl sm:rounded-2xl bg-[#121216] border border-[#c99600]/45 max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#24242c] shrink-0">
              <div>
                <h3 className="text-base font-bold text-[#f5b800] flex items-center gap-2">
                  <Palette className="w-4 h-4" />
                  My Prompt Taste & Style
                </h3>
                <p className="text-[11px] text-zinc-400">
                  Saved permanently — the prompt AI applies this to every character, place, and comic scene.
                </p>
              </div>
              <button type="button" onClick={() => setShowTasteSheet(false)} className="text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <PromptPreferencesEditor value={tasteDraft} onChange={setTasteDraft} compact />
            </div>
            <div className="px-5 py-3.5 border-t border-[#24242c] flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowTasteSheet(false)}
                className="px-4 h-11 rounded-xl bg-[#1b1b20] border border-[#2d2d36] text-xs font-bold text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onSaveImageAISettings) {
                    onSaveImageAISettings({ ...imageAISettings, promptPreferences: tasteDraft });
                  }
                  setShowTasteSheet(false);
                  onNotify('Saved your prompt taste preferences!', 'success');
                }}
                className="flex-1 h-11 rounded-xl bg-[#f5b800] text-black text-sm font-bold hover:bg-[#facc15]"
              >
                Save My Taste
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* One-Tap Expert Prompt Upgrader Dialog                              */}
      {/* ================================================================= */}
      {rewriteTarget && (
        <div
          className="fixed inset-0 z-[79] flex items-end sm:items-center justify-center bg-black/85 p-0 sm:p-4"
          onClick={() => !rewritingPrompt && setRewriteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-[#141418] border border-[#c99600]/50 p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#f5b800]" />
                  Upgrade Prompt ({activeProfile.shortLabel})
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Rewrites <strong className="text-zinc-200">{rewriteTarget.type === 'entry' ? rewriteTarget.entry.name : rewriteTarget.scene.title}</strong> into an expert {activeProfile.shortLabel} prompt using your taste ({buildPreferencesSummary(promptPrefs)}).
                </p>
              </div>
              <button
                type="button"
                disabled={rewritingPrompt}
                onClick={() => setRewriteTarget(null)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-zinc-200">
                Optional plain-English tweak:
              </label>
              <textarea
                rows={2}
                value={rewriteTweak}
                onChange={(e) => setRewriteTweak(e.target.value)}
                placeholder="e.g., closer low-angle shot, teasing smile, bare feet clearly visible, warmer lighting..."
                className="w-full rounded-xl bg-[#1b1b22] border border-[#2f2f3a] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#f5b800]"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setShowTasteSheet(true)}
                className="text-[#facc15] font-semibold hover:underline inline-flex items-center gap-1"
              >
                <Palette className="w-3.5 h-3.5" /> Edit My Taste
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={rewritingPrompt}
                onClick={() => setRewriteTarget(null)}
                className="px-4 h-11 rounded-xl bg-[#1b1b20] border border-[#2d2d36] text-xs font-bold text-zinc-200 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rewritingPrompt}
                onClick={handleRewritePrompt}
                className="flex-1 h-11 rounded-xl bg-[#f5b800] text-black text-sm font-bold hover:bg-[#facc15] disabled:opacity-60 inline-flex items-center justify-center gap-2"
              >
                {rewritingPrompt ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {rewritingPrompt ? 'Upgrading...' : 'Upgrade Prompt Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
        tone={pendingConfirm?.tone ?? 'danger'}
        requireAcknowledge={pendingConfirm?.requireAcknowledge ?? false}
        onConfirm={async () => {
          const fn = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (fn) await fn();
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
};
