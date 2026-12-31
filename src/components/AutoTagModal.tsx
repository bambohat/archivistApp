import React, { useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  X,
  Play,
  Square,
  Loader2,
  Check,
  AlertCircle,
  Settings2,
  SlidersHorizontal,
  Wand2,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type { AISettings, Story, TaggingProfile } from '../types/archive';
import { archivistDB } from '../db/database';
import {
  cleanCompletePreview,
  computeLibraryTagUnification,
  DEFAULT_TAGGING_PROFILE,
  endingDisplayLabel,
  endingValueToId,
  normalizeGenresWithProfile,
  normalizeTagsWithProfile,
  resolveCanonicalFromList,
} from '../utils/tagTaxonomy';

interface AutoTagModalProps {
  open: boolean;
  initialTab?: 'scan' | 'rules' | 'unify';
  stories: Story[];
  aiSettings: AISettings;
  taggingProfile: TaggingProfile;
  onChangeTaggingProfile: (next: TaggingProfile) => void;
  onClose: () => void;
  onOpenSettings: () => void;
  onRefreshStories: () => Promise<void>;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

type ScopeMode = 'missing_any' | 'untagged' | 'no_preview' | 'no_ending' | 'all';

interface LastResultPreview {
  title: string;
  tags: string[];
  genres: string[];
  intensity: string | null;
  endingType: string | null;
  preview: string;
}

function sampleStoryText(content: string): {
  opening: string;
  middle: string;
  later: string;
  ending: string;
} {
  const clean = (content || '').trim();
  if (clean.length <= 3200) {
    return {
      opening: clean,
      middle: '',
      later: '',
      ending: clean.length > 1000 ? clean.slice(-1500) : clean,
    };
  }
  const opening = clean.slice(0, 2400);
  const midStart = Math.max(2400, Math.floor(clean.length * 0.42));
  const middle = clean.slice(midStart, midStart + 1800);
  const lateStart = Math.max(midStart + 1800, Math.floor(clean.length * 0.7));
  const later = clean.length > lateStart + 250 ? clean.slice(lateStart, lateStart + 1500) : '';
  const ending = clean.slice(-1800);
  return { opening, middle, later, ending };
}

export const AutoTagModal: React.FC<AutoTagModalProps> = ({
  open,
  initialTab = 'scan',
  stories,
  aiSettings,
  taggingProfile,
  onChangeTaggingProfile,
  onClose,
  onOpenSettings,
  onRefreshStories,
  onNotify,
}) => {
  const [tab, setTab] = useState<'scan' | 'rules' | 'unify'>(initialTab);
  const [scope, setScope] = useState<ScopeMode>('missing_any');
  const [batchLimit, setBatchLimit] = useState<number>(50); // 0 = all
  const [concurrency, setConcurrency] = useState<number>(2);

  // All 5 fields done in ONE single AI pass per story
  const [wantTags, setWantTags] = useState(true);
  const [wantPreview, setWantPreview] = useState(true);
  const [wantGenres, setWantGenres] = useState(true);
  const [wantIntensity, setWantIntensity] = useState(true);
  const [wantEnding, setWantEnding] = useState(true);
  const [replaceExisting, setReplaceExisting] = useState(true);

  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [taggedCount, setTaggedCount] = useState(0);
  const [errorCount, setErrorCount] = useState(0);
  const [totalTarget, setTotalTarget] = useState(0);
  const [currentTitle, setCurrentTitle] = useState('');
  const [lastPreview, setLastPreview] = useState<LastResultPreview | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  // Rules tab drafts
  const [newCanonicalTag, setNewCanonicalTag] = useState('');
  const [newCanonicalGenre, setNewCanonicalGenre] = useState('');
  const [newCanonicalIntensity, setNewCanonicalIntensity] = useState('');
  const [newCanonicalEnding, setNewCanonicalEnding] = useState('');
  const [newAliasFrom, setNewAliasFrom] = useState('');
  const [newAliasTo, setNewAliasTo] = useState('');
  const [newBannedTag, setNewBannedTag] = useState('');

  // Unify tab state
  const [dropUnknownOnUnify, setDropUnknownOnUnify] = useState(false);
  const [unifying, setUnifying] = useState(false);

  const stopRef = useRef(false);
  const abortControllersRef = useRef<Set<AbortController>>(new Set());

  React.useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const stats = useMemo(() => {
    const untagged = stories.filter((s) => s.tags.length === 0).length;
    const noPreview = stories.filter((s) => !s.aiPreview?.trim()).length;
    const noEnding = stories.filter((s) => !s.endingType).length;
    const noIntensity = stories.filter((s) => !s.intensity).length;
    const noGenre = stories.filter((s) => s.genres.length === 0).length;
    const missingAny = stories.filter(
      (s) =>
        s.tags.length === 0 ||
        !s.aiPreview?.trim() ||
        !s.endingType ||
        !s.intensity ||
        s.genres.length === 0
    ).length;
    return { total: stories.length, untagged, noPreview, noEnding, noIntensity, noGenre, missingAny };
  }, [stories]);

  const targetStories = useMemo(() => {
    const filtered = stories.filter((s) => {
      if (scope === 'untagged') return s.tags.length === 0;
      if (scope === 'no_preview') return !s.aiPreview?.trim();
      if (scope === 'no_ending') return !s.endingType || !s.intensity;
      if (scope === 'missing_any') {
        return (
          s.tags.length === 0 ||
          !s.aiPreview?.trim() ||
          !s.endingType ||
          !s.intensity ||
          s.genres.length === 0
        );
      }
      return true;
    });
    return batchLimit > 0 ? filtered.slice(0, batchLimit) : filtered;
  }, [stories, scope, batchLimit]);

  const unifyChanges = useMemo(
    () => (open ? computeLibraryTagUnification(stories, taggingProfile, dropUnknownOnUnify) : []),
    [open, stories, taggingProfile, dropUnknownOnUnify]
  );

  const needsApiKey = aiSettings.provider !== 'ollama' && !aiSettings.apiKey.trim();

  if (!open) return null;

  const updateProfile = (patch: Partial<TaggingProfile>) => {
    onChangeTaggingProfile({ ...taggingProfile, ...patch });
  };

  const handleStop = () => {
    stopRef.current = true;
    abortControllersRef.current.forEach((ac) => ac.abort());
    abortControllersRef.current.clear();
  };

  const handleStart = async () => {
    if (needsApiKey) {
      onNotify('Add your AI API key in Settings first.', 'info');
      return;
    }
    if (!wantTags && !wantPreview && !wantGenres && !wantIntensity && !wantEnding) {
      onNotify('Select at least one field to auto-fill.', 'info');
      return;
    }
    const queue = [...targetStories];
    if (queue.length === 0) {
      onNotify('No stories match that filter.', 'info');
      return;
    }

    stopRef.current = false;
    setRunning(true);
    setFinished(false);
    setDoneCount(0);
    setTaggedCount(0);
    setErrorCount(0);
    setTotalTarget(queue.length);
    setLastError(null);
    setLastPreview(null);

    let cursor = 0;
    let localDone = 0;
    let localTagged = 0;
    let localErrors = 0;

    const processOne = async (story: Story) => {
      const ac = new AbortController();
      abortControllersRef.current.add(ac);
      setCurrentTitle(story.title);

      try {
        const samples = sampleStoryText(story.content);
        const needTags = wantTags && (replaceExisting || story.tags.length === 0);
        const needPreview = wantPreview && (replaceExisting || !story.aiPreview?.trim());
        const needGenres = wantGenres && (replaceExisting || story.genres.length === 0);
        const needIntensity = wantIntensity && (replaceExisting || !story.intensity);
        const needEnding = wantEnding && (replaceExisting || !story.endingType);

        const resp = await fetch('/api/ai/autotag', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ac.signal,
          body: JSON.stringify({
            provider: aiSettings.provider,
            baseUrl: aiSettings.baseUrl,
            apiKey: aiSettings.apiKey,
            model: aiSettings.activeModel,
            title: story.title,
            author: story.author,
            opening: samples.opening,
            middle: samples.middle,
            later: samples.later,
            ending: samples.ending,
            existingTags: replaceExisting ? [] : story.tags,
            wantTags: needTags || wantTags,
            wantPreview: needPreview || wantPreview,
            wantGenres: needGenres || wantGenres,
            wantIntensity: needIntensity || wantIntensity,
            wantEnding: needEnding || wantEnding,
            taggingProfile,
          }),
        });

        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'AI request failed.');

        const patch: Partial<Story> = { aiTaggedAt: Date.now() };
        let finalTags = story.tags;
        let finalGenres = story.genres;
        let finalIntensity = story.intensity;
        let finalEnding = story.endingType;

        if (wantTags && Array.isArray(data.tags) && data.tags.length > 0) {
          const cleanIncoming = normalizeTagsWithProfile(data.tags as string[], taggingProfile);
          if (!replaceExisting && story.tags.length > 0) {
            const seen = new Set(story.tags.map((t) => t.toLowerCase()));
            const merged = [...story.tags];
            for (const t of cleanIncoming) {
              if (!seen.has(t.toLowerCase())) {
                seen.add(t.toLowerCase());
                merged.push(t);
              }
            }
            finalTags = merged.slice(0, Math.max(taggingProfile.maxTags, 10));
          } else {
            finalTags = cleanIncoming;
          }
          if (finalTags.length > 0) patch.tags = finalTags;
        }

        if (wantPreview && typeof data.preview === 'string' && data.preview.trim()) {
          if (replaceExisting || !story.aiPreview?.trim()) {
            patch.aiPreview = cleanCompletePreview(data.preview.trim(), taggingProfile.previewMaxChars + 20);
          }
        }

        if (wantGenres && Array.isArray(data.genres) && data.genres.length > 0) {
          const cleanGenres = normalizeGenresWithProfile(data.genres as string[], taggingProfile);
          if (!replaceExisting && story.genres.length > 0) {
            const seen = new Set(story.genres.map((g) => g.toLowerCase()));
            const merged = [...story.genres];
            for (const g of cleanGenres) {
              if (!seen.has(g.toLowerCase())) {
                seen.add(g.toLowerCase());
                merged.push(g);
              }
            }
            finalGenres = merged.slice(0, Math.max(taggingProfile.maxGenres, 4));
          } else {
            finalGenres = cleanGenres;
          }
          if (finalGenres.length > 0) patch.genres = finalGenres;
        }

        if (wantIntensity && data.intensity) {
          const resolvedInt = resolveCanonicalFromList(
            String(data.intensity),
            taggingProfile.canonicalIntensities,
            taggingProfile.strictIntensity
          );
          if (resolvedInt && (replaceExisting || !story.intensity)) {
            finalIntensity = resolvedInt;
            patch.intensity = resolvedInt;
          }
        }

        if (wantEnding && data.endingType) {
          const resolvedEndLabel = resolveCanonicalFromList(
            endingDisplayLabel(String(data.endingType)),
            taggingProfile.canonicalEndings,
            taggingProfile.strictEnding
          );
          if (resolvedEndLabel && (replaceExisting || !story.endingType)) {
            finalEnding = endingValueToId(resolvedEndLabel);
            patch.endingType = finalEnding;
          }
        }

        if (Object.keys(patch).length > 1) {
          await archivistDB.updateStoryMeta(story.id, patch);
          localTagged++;
          setTaggedCount(localTagged);
          setLastPreview({
            title: story.title,
            tags: finalTags,
            genres: finalGenres,
            intensity: finalIntensity,
            endingType: finalEnding,
            preview: patch.aiPreview || story.aiPreview || '',
          });
        }
      } catch (err) {
        if (!stopRef.current) {
          localErrors++;
          setErrorCount(localErrors);
          setLastError(err instanceof Error ? err.message : 'Request failed.');
        }
      } finally {
        abortControllersRef.current.delete(ac);
        localDone++;
        setDoneCount(localDone);
        if (localDone % 8 === 0) onRefreshStories().catch(() => undefined);
      }
    };

    const worker = async () => {
      while (!stopRef.current) {
        const idx = cursor++;
        if (idx >= queue.length) break;
        await processOne(queue[idx]);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
    await onRefreshStories();
    setRunning(false);
    setFinished(true);
    onNotify(
      stopRef.current
        ? `Stopped after updating ${localTagged} stories (all saved).`
        : `Finished! Updated ${localTagged} stories in one go.`,
      localTagged > 0 ? 'success' : 'info'
    );
  };

  const handleApplyUnify = async () => {
    if (unifyChanges.length === 0) return;
    setUnifying(true);
    try {
      for (const ch of unifyChanges) {
        const patch: Partial<Story> = { tags: ch.after };
        if (ch.genresAfter !== undefined) patch.genres = ch.genresAfter;
        if (ch.intensityAfter !== undefined) patch.intensity = ch.intensityAfter;
        if (ch.endingAfter !== undefined) patch.endingType = ch.endingAfter;
        await archivistDB.updateStoryMeta(ch.storyId, patch);
      }
      await onRefreshStories();
      onNotify(`Unified metadata across ${unifyChanges.length} stories.`, 'success');
    } finally {
      setUnifying(false);
    }
  };

  const pct = totalTarget > 0 ? Math.min(100, Math.round((doneCount / totalTarget) * 100)) : 0;
  const aliasEntries = Object.entries(taggingProfile.aliases || {}).sort((a, b) => a[0].localeCompare(b[0]));

  const addUnique = (list: string[], raw: string): string[] => {
    const t = raw.trim();
    if (!t) return list;
    if (list.some((x) => x.toLowerCase() === t.toLowerCase())) return list;
    return [...list, t];
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-[2px] p-0 sm:p-4 animate-fade-in"
      onClick={() => {
        if (!running) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#121214] border-t sm:border border-[#2a2a30] rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden animate-slide-up pb-safe"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222226]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#221902] border border-[#f5b800]/40 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-[#f5b800]" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Auto-Tag &amp; Classification</h3>
              <p className="text-[11px] text-zinc-400">
                Tags · Preview · Genres · Intensity · Ending — all in one go (temp {taggingProfile.temperature})
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-white disabled:opacity-30"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-tab bar */}
        <div className="grid grid-cols-3 border-b border-[#222226]">
          <button
            type="button"
            disabled={running}
            onClick={() => setTab('scan')}
            className={`py-3 text-xs font-bold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
              tab === 'scan'
                ? 'border-[#f5b800] text-[#f5b800]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Bulk Scan
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => setTab('rules')}
            className={`py-3 text-xs font-bold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
              tab === 'rules'
                ? 'border-[#f5b800] text-[#f5b800]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Approved Lists
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => setTab('unify')}
            className={`py-3 text-xs font-bold border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
              tab === 'unify'
                ? 'border-[#f5b800] text-[#f5b800]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5" />
            Unify ({unifyChanges.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'scan' && (
            <>
              {needsApiKey && (
                <div className="p-3.5 rounded-xl bg-[#221902] border border-[#c99600]/50 text-xs text-amber-200 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#f5b800]" />
                    <span>Connect your AI API key in Settings to scan and tag your library.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#f5b800] text-black font-bold text-[11px] flex items-center gap-1"
                  >
                    <Settings2 className="w-3 h-3" /> Settings
                  </button>
                </div>
              )}

              <div className="grid grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl bg-[#18181b] border border-[#26262a] text-center">
                  <div className="text-base font-extrabold text-[#f5b800] tabular-nums">{stats.untagged}</div>
                  <div className="text-[10px] text-zinc-400">No tags</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#18181b] border border-[#26262a] text-center">
                  <div className="text-base font-extrabold text-sky-400 tabular-nums">{stats.noPreview}</div>
                  <div className="text-[10px] text-zinc-400">No preview</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#18181b] border border-[#26262a] text-center">
                  <div className="text-base font-extrabold text-emerald-400 tabular-nums">{stats.noEnding}</div>
                  <div className="text-[10px] text-zinc-400">No ending</div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#18181b] border border-[#26262a] text-center">
                  <div className="text-base font-extrabold text-amber-300 tabular-nums">{stats.noIntensity}</div>
                  <div className="text-[10px] text-zinc-400">No intensity</div>
                </div>
              </div>

              {!running && !finished && (
                <>
                  <div className="space-y-2">
                    <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                      Which stories to scan
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { id: 'missing_any', label: `Missing any field (${stats.missingAny})` },
                        { id: 'untagged', label: `Untagged only (${stats.untagged})` },
                        { id: 'no_preview', label: `Missing preview (${stats.noPreview})` },
                        { id: 'no_ending', label: `Missing ending/intensity (${stats.noEnding})` },
                        { id: 'all', label: `Re-classify all (${stats.total})` },
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setScope(opt.id)}
                          className={`py-2.5 px-3 rounded-xl border text-xs font-semibold text-left transition-colors ${
                            opt.id === 'all' ? 'col-span-2' : ''
                          } ${
                            scope === opt.id
                              ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                              : 'bg-[#18181b] border-[#2c2c31] text-zinc-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Batch limit
                      </label>
                      <select
                        value={batchLimit}
                        onChange={(e) => setBatchLimit(Number(e.target.value))}
                        className="w-full h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                      >
                        <option value={10}>10 stories (test)</option>
                        <option value={25}>25 stories</option>
                        <option value={50}>50 stories</option>
                        <option value={100}>100 stories</option>
                        <option value={250}>250 stories</option>
                        <option value={0}>All matching</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Speed
                      </label>
                      <select
                        value={concurrency}
                        onChange={(e) => setConcurrency(Number(e.target.value))}
                        className="w-full h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                      >
                        <option value={1}>Safe (1 at a time)</option>
                        <option value={2}>Balanced (2 at a time)</option>
                        <option value={3}>Fast (3 at a time)</option>
                      </select>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-2 text-xs text-zinc-200">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#f5b800] mb-1">
                      Generate All In One AI Call
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wantTags}
                          onChange={(e) => setWantTags(e.target.checked)}
                          className="w-4 h-4 accent-[#f5b800] rounded"
                        />
                        <span>Tags ({taggingProfile.minTags}–{taggingProfile.maxTags})</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wantPreview}
                          onChange={(e) => setWantPreview(e.target.checked)}
                          className="w-4 h-4 accent-[#f5b800] rounded"
                        />
                        <span>Short preview (≤{taggingProfile.previewMaxChars} chars)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wantGenres}
                          onChange={(e) => setWantGenres(e.target.checked)}
                          className="w-4 h-4 accent-[#f5b800] rounded"
                        />
                        <span>Genres &amp; Themes (1–{taggingProfile.maxGenres})</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wantIntensity}
                          onChange={(e) => setWantIntensity(e.target.checked)}
                          className="w-4 h-4 accent-[#f5b800] rounded"
                        />
                        <span>Intensity ({taggingProfile.canonicalIntensities.length} approved)</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
                        <input
                          type="checkbox"
                          checked={wantEnding}
                          onChange={(e) => setWantEnding(e.target.checked)}
                          className="w-4 h-4 accent-[#f5b800] rounded"
                        />
                        <span>Ending Type ({taggingProfile.canonicalEndings.length} approved — reads actual ending privately, zero spoilers in preview)</span>
                      </label>
                    </div>
                    <div className="pt-2 border-t border-[#26262e]">
                      <label className="flex items-center gap-2 cursor-pointer text-zinc-300">
                        <input
                          type="checkbox"
                          checked={replaceExisting}
                          onChange={(e) => setReplaceExisting(e.target.checked)}
                          className="w-4 h-4 accent-[#f5b800] rounded"
                        />
                        <span>Overwrite existing values (uncheck to only fill blank fields)</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span>
                      Model: <strong className="text-zinc-300">{aiSettings.activeModel || 'default'}</strong> · Temp{' '}
                      <strong className="text-zinc-300">{taggingProfile.temperature}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setTab('rules')}
                      className="text-[#f5b800] hover:underline font-semibold"
                    >
                      Edit approved lists &amp; prompt →
                    </button>
                  </div>
                </>
              )}

              {(running || finished) && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white flex items-center gap-1.5">
                        {running ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 text-[#f5b800] animate-spin" />
                            Scanning library...
                          </>
                        ) : (
                          <>
                            <Check className="w-4 h-4 text-emerald-400" />
                            {stopRef.current ? 'Paused — Progress Saved' : 'Scan Complete'}
                          </>
                        )}
                      </span>
                      <span className="text-zinc-400 tabular-nums">
                        {doneCount} / {totalTarget} ({pct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[#1c1c20] overflow-hidden border border-[#2c2c31]">
                      <div
                        className="h-full bg-[#f5b800] transition-all duration-200"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {running && currentTitle && (
                      <p className="text-[11px] text-zinc-400 truncate">Now reading: {currentTitle}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-center">
                    <div className="p-3 rounded-xl bg-[#18181b] border border-[#26262a]">
                      <div className="text-lg font-extrabold text-emerald-400 tabular-nums">{taggedCount}</div>
                      <div className="text-[11px] text-zinc-400">Updated</div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#18181b] border border-[#26262a]">
                      <div className="text-lg font-extrabold text-red-400 tabular-nums">{errorCount}</div>
                      <div className="text-[11px] text-zinc-400">Errors</div>
                    </div>
                  </div>

                  {lastPreview && (
                    <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e36] space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#f5b800]">
                        Latest Classified
                      </div>
                      <div className="text-xs font-bold text-white">{lastPreview.title}</div>
                      {lastPreview.preview && (
                        <p className="text-xs text-zinc-200 leading-relaxed">{lastPreview.preview}</p>
                      )}
                      <div className="flex flex-wrap gap-1">
                        {lastPreview.tags.map((t) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 rounded-full bg-[#221902] border border-[#f5b800]/35 text-[10px] font-medium text-[#facc15]"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-zinc-300 pt-0.5">
                        {lastPreview.endingType && (
                          <span className="text-sky-300 font-semibold">
                            Ending: {endingDisplayLabel(lastPreview.endingType)}
                          </span>
                        )}
                        {lastPreview.intensity && (
                          <span className="text-amber-300 font-semibold">
                            Intensity: {lastPreview.intensity}
                          </span>
                        )}
                        {lastPreview.genres.length > 0 && (
                          <span className="text-zinc-400">
                            Genres: {lastPreview.genres.join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {lastError && (
                    <div className="p-3 rounded-xl bg-[#251212] border border-red-500/35 text-[11px] text-red-200">
                      Last error: {lastError}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'rules' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-zinc-400">
                  Applies to <strong className="text-white">Bulk Scan</strong>, single-story{' '}
                  <strong className="text-white">Tags &amp; AI Re-tag</strong>, Filters, and Editor. Auto-saved.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onChangeTaggingProfile(DEFAULT_TAGGING_PROFILE);
                    onNotify('Reset all approved lists & prompt to defaults.', 'info');
                  }}
                  className="shrink-0 text-[11px] text-zinc-400 hover:text-[#f5b800] flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              </div>

              {/* Master Custom Prompt */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                  Custom LLM Master Prompt
                </label>
                <textarea
                  value={taggingProfile.customPrompt}
                  onChange={(e) => updateProfile({ customPrompt: e.target.value })}
                  rows={3}
                  placeholder="Tell the AI exactly how to classify tags, genres, intensity, and ending types..."
                  className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800] leading-relaxed"
                />
              </div>

              {/* Preview Style & Max Length */}
              <div className="space-y-2 p-3.5 rounded-xl bg-[#18181b] border border-[#26262a]">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-sky-400">
                    Short Preview Instruction
                  </label>
                  <span className="text-[11px] text-zinc-400 tabular-nums">
                    Max {taggingProfile.previewMaxChars} chars
                  </span>
                </div>
                <textarea
                  value={taggingProfile.previewStylePrompt}
                  onChange={(e) => updateProfile({ previewStylePrompt: e.target.value })}
                  rows={2}
                  className="w-full bg-[#111114] border border-[#2c2c31] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#f5b800] leading-relaxed"
                />
                <input
                  type="range"
                  min={90}
                  max={200}
                  step={5}
                  value={taggingProfile.previewMaxChars}
                  onChange={(e) => updateProfile({ previewMaxChars: Number(e.target.value) })}
                  className="w-full accent-[#f5b800]"
                />
              </div>

              {/* Determinism Controls */}
              <div className="grid grid-cols-4 gap-2">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Min Tags
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={taggingProfile.maxTags}
                    value={taggingProfile.minTags}
                    onChange={(e) =>
                      updateProfile({
                        minTags: Math.max(1, Math.min(taggingProfile.maxTags, Number(e.target.value) || 1)),
                      })
                    }
                    className="w-full h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-2 text-xs text-white text-center tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Max Tags
                  </label>
                  <input
                    type="number"
                    min={taggingProfile.minTags}
                    max={12}
                    value={taggingProfile.maxTags}
                    onChange={(e) =>
                      updateProfile({
                        maxTags: Math.max(taggingProfile.minTags, Math.min(12, Number(e.target.value) || 7)),
                      })
                    }
                    className="w-full h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-2 text-xs text-white text-center tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Max Genres
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={taggingProfile.maxGenres}
                    onChange={(e) =>
                      updateProfile({
                        maxGenres: Math.max(1, Math.min(5, Number(e.target.value) || 2)),
                      })
                    }
                    className="w-full h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-2 text-xs text-white text-center tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Temp
                  </label>
                  <select
                    value={taggingProfile.temperature}
                    onChange={(e) => updateProfile({ temperature: Number(e.target.value) })}
                    className="w-full h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-1.5 text-xs text-white"
                  >
                    <option value={0}>0.0 Strict</option>
                    <option value={0.1}>0.1 Steady</option>
                    <option value={0.2}>0.2 Bal.</option>
                    <option value={0.4}>0.4 Flex</option>
                  </select>
                </div>
              </div>

              {/* Approved Ending Types */}
              <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-sky-400">
                    Approved Ending Types ({taggingProfile.canonicalEndings.length})
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taggingProfile.strictEnding}
                      onChange={(e) => updateProfile({ strictEnding: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#f5b800]"
                    />
                    Strict list only
                  </label>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCanonicalEnding}
                    onChange={(e) => setNewCanonicalEnding(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        updateProfile({
                          canonicalEndings: addUnique(taggingProfile.canonicalEndings, newCanonicalEnding),
                        });
                        setNewCanonicalEnding('');
                      }
                    }}
                    placeholder="Add ending (e.g. Bittersweet, Cliffhanger)..."
                    className="flex-1 h-8 bg-[#111114] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      updateProfile({
                        canonicalEndings: addUnique(taggingProfile.canonicalEndings, newCanonicalEnding),
                      });
                      setNewCanonicalEnding('');
                    }}
                    className="px-3 h-8 rounded-lg bg-[#f5b800] text-black text-xs font-bold"
                  >
                    + Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {taggingProfile.canonicalEndings.map((e) => (
                    <button
                      key={e}
                      type="button"
                      onClick={() =>
                        updateProfile({
                          canonicalEndings: taggingProfile.canonicalEndings.filter((x) => x !== e),
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#111114] border border-sky-500/35 text-[11px] text-sky-200 hover:border-red-500/60 hover:text-red-200"
                    >
                      {e} <X className="w-2.5 h-2.5 opacity-70" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Approved Intensity Levels */}
              <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    Approved Intensity Levels ({taggingProfile.canonicalIntensities.length})
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taggingProfile.strictIntensity}
                      onChange={(e) => updateProfile({ strictIntensity: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#f5b800]"
                    />
                    Strict list only
                  </label>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCanonicalIntensity}
                    onChange={(e) => setNewCanonicalIntensity(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        updateProfile({
                          canonicalIntensities: addUnique(
                            taggingProfile.canonicalIntensities,
                            newCanonicalIntensity
                          ),
                        });
                        setNewCanonicalIntensity('');
                      }
                    }}
                    placeholder="Add level (e.g. Extreme, Soft)..."
                    className="flex-1 h-8 bg-[#111114] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      updateProfile({
                        canonicalIntensities: addUnique(
                          taggingProfile.canonicalIntensities,
                          newCanonicalIntensity
                        ),
                      });
                      setNewCanonicalIntensity('');
                    }}
                    className="px-3 h-8 rounded-lg bg-[#f5b800] text-black text-xs font-bold"
                  >
                    + Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {taggingProfile.canonicalIntensities.map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      onClick={() =>
                        updateProfile({
                          canonicalIntensities: taggingProfile.canonicalIntensities.filter((x) => x !== lv),
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#111114] border border-amber-500/35 text-[11px] text-amber-200 hover:border-red-500/60 hover:text-red-200"
                    >
                      {lv} <X className="w-2.5 h-2.5 opacity-70" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Approved Genres & Themes */}
              <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    Approved Genres &amp; Themes ({taggingProfile.canonicalGenres.length})
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taggingProfile.strictGenres}
                      onChange={(e) => updateProfile({ strictGenres: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#f5b800]"
                    />
                    Strict list only
                  </label>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCanonicalGenre}
                    onChange={(e) => setNewCanonicalGenre(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        updateProfile({
                          canonicalGenres: addUnique(taggingProfile.canonicalGenres, newCanonicalGenre),
                        });
                        setNewCanonicalGenre('');
                      }
                    }}
                    placeholder="Add genre/theme..."
                    className="flex-1 h-8 bg-[#111114] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      updateProfile({
                        canonicalGenres: addUnique(taggingProfile.canonicalGenres, newCanonicalGenre),
                      });
                      setNewCanonicalGenre('');
                    }}
                    className="px-3 h-8 rounded-lg bg-[#f5b800] text-black text-xs font-bold"
                  >
                    + Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {taggingProfile.canonicalGenres.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() =>
                        updateProfile({
                          canonicalGenres: taggingProfile.canonicalGenres.filter((x) => x !== g),
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#111114] border border-emerald-500/30 text-[10px] text-emerald-200 hover:border-red-500/60 hover:text-red-200"
                    >
                      {g} <X className="w-2.5 h-2.5 opacity-70" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Approved Canonical Tags */}
              <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                    Approved Tags ({taggingProfile.canonicalTags.length})
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taggingProfile.strictMode}
                      onChange={(e) => updateProfile({ strictMode: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#f5b800]"
                    />
                    Strict list only
                  </label>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCanonicalTag}
                    onChange={(e) => setNewCanonicalTag(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        updateProfile({
                          canonicalTags: addUnique(taggingProfile.canonicalTags, newCanonicalTag),
                        });
                        setNewCanonicalTag('');
                      }
                    }}
                    placeholder="Add approved tag..."
                    className="flex-1 h-8 bg-[#111114] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      updateProfile({
                        canonicalTags: addUnique(taggingProfile.canonicalTags, newCanonicalTag),
                      });
                      setNewCanonicalTag('');
                    }}
                    className="px-3 h-8 rounded-lg bg-[#f5b800] text-black text-xs font-bold flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2 rounded-xl bg-[#0e0e10] border border-[#222228]">
                  {taggingProfile.canonicalTags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() =>
                        updateProfile({
                          canonicalTags: taggingProfile.canonicalTags.filter((c) => c !== t),
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#18181b] border border-[#2e2e36] text-[10px] text-zinc-200 hover:border-red-500/60 hover:text-red-200"
                    >
                      {t}
                      <X className="w-2.5 h-2.5 opacity-60" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Alias Mapping */}
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                  Tag Unification Aliases ({aliasEntries.length})
                </label>
                <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                  <input
                    type="text"
                    value={newAliasFrom}
                    onChange={(e) => setNewAliasFrom(e.target.value)}
                    placeholder="Variant (e.g. feet)"
                    className="h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                  />
                  <input
                    type="text"
                    value={newAliasTo}
                    onChange={(e) => setNewAliasTo(e.target.value)}
                    placeholder="Map to (e.g. Foot Fetish)"
                    className="h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const k = newAliasFrom.trim().toLowerCase();
                      const v = newAliasTo.trim();
                      if (k && v && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
                        updateProfile({ aliases: { ...taggingProfile.aliases, [k]: v } });
                        setNewAliasFrom('');
                        setNewAliasTo('');
                      }
                    }}
                    className="px-3 h-9 rounded-lg bg-[#27272c] text-white text-xs font-bold"
                  >
                    Map
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2.5 rounded-xl bg-[#0e0e10] border border-[#222228]">
                  {aliasEntries.map(([k, v]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        const next = { ...taggingProfile.aliases };
                        delete next[k];
                        updateProfile({ aliases: next });
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#18181b] border border-[#2e2e36] text-[10px] text-zinc-300 hover:border-red-500/60"
                    >
                      <span className="text-zinc-500">{k}</span>
                      <span>→</span>
                      <span className="text-[#facc15]">{v}</span>
                      <X className="w-2.5 h-2.5 opacity-60" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Banned Tags */}
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                  Banned Filler Tags ({taggingProfile.bannedTags.length})
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newBannedTag}
                    onChange={(e) => setNewBannedTag(e.target.value)}
                    placeholder="Ban vague tag (e.g. misc)..."
                    className="flex-1 h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const b = newBannedTag.trim().toLowerCase();
                      if (b && !taggingProfile.bannedTags.includes(b)) {
                        updateProfile({ bannedTags: [...taggingProfile.bannedTags, b] });
                      }
                      setNewBannedTag('');
                    }}
                    className="px-3 h-9 rounded-lg bg-[#27272c] text-white text-xs font-bold"
                  >
                    Ban
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2.5 rounded-xl bg-[#0e0e10] border border-[#222228]">
                  {taggingProfile.bannedTags.map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() =>
                        updateProfile({
                          bannedTags: taggingProfile.bannedTags.filter((x) => x !== b),
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#241212] border border-red-500/30 text-[10px] text-red-200"
                    >
                      {b}
                      <X className="w-2.5 h-2.5 opacity-60" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'unify' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-2.5">
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Clean up duplicate casings, merge tag aliases, normalize <strong className="text-white">Genres, Intensity &amp; Ending Types</strong>, and strip banned filler tags across your entire library — <strong className="text-[#f5b800]">offline, zero API cost</strong>.
                </p>
                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dropUnknownOnUnify}
                    onChange={(e) => setDropUnknownOnUnify(e.target.checked)}
                    className="w-4 h-4 accent-[#f5b800]"
                  />
                  <span>Also remove values not in my Approved Lists</span>
                </label>
              </div>

              {unifyChanges.length === 0 ? (
                <div className="text-center py-8 text-xs text-zinc-500">
                  Your library tags, genres, intensities &amp; endings are already unified!
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-[#f5b800]">
                    {unifyChanges.length} {unifyChanges.length === 1 ? 'story' : 'stories'} will be unified:
                  </div>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {unifyChanges.slice(0, 40).map((ch) => (
                      <div key={ch.storyId} className="p-3 rounded-xl bg-[#161619] border border-[#26262a] space-y-1 text-[11px]">
                        <div className="text-xs font-bold text-white truncate">{ch.title}</div>
                        {ch.before.join(',') !== ch.after.join(',') && (
                          <>
                            <div className="text-red-300/80 line-through truncate">Tags: {ch.before.join(', ')}</div>
                            <div className="text-emerald-300 truncate">Tags: {ch.after.join(', ') || '(cleared)'}</div>
                          </>
                        )}
                        {ch.genresAfter !== undefined && (
                          <div className="text-sky-300 truncate">
                            Genres: {ch.genresBefore?.join(', ')} → {ch.genresAfter.join(', ') || '(cleared)'}
                          </div>
                        )}
                        {ch.intensityAfter !== undefined && (
                          <div className="text-amber-300">
                            Intensity: {ch.intensityBefore} → {ch.intensityAfter || '(cleared)'}
                          </div>
                        )}
                        {ch.endingAfter !== undefined && (
                          <div className="text-indigo-300">
                            Ending: {endingDisplayLabel(ch.endingBefore)} → {endingDisplayLabel(ch.endingAfter) || '(cleared)'}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-[#222226] bg-[#101012]">
          {tab === 'scan' ? (
            running ? (
              <button
                type="button"
                onClick={handleStop}
                className="w-full h-11 rounded-xl bg-red-600/90 hover:bg-red-600 text-white font-bold text-sm flex items-center justify-center gap-2"
              >
                <Square className="w-4 h-4 fill-current" />
                Stop &amp; Keep Progress
              </button>
            ) : finished ? (
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setFinished(false);
                    stopRef.current = false;
                  }}
                  className="flex-1 h-11 rounded-xl bg-[#18181b] border border-[#2c2c31] text-white font-semibold text-sm"
                >
                  Scan More
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm"
                >
                  Done
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={targetStories.length === 0 || needsApiKey}
                onClick={handleStart}
                className="w-full h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 hover:bg-[#facc15]"
              >
                <Play className="w-4 h-4 fill-current" />
                Start Scan ({targetStories.length} {targetStories.length === 1 ? 'story' : 'stories'})
              </button>
            )
          ) : tab === 'unify' ? (
            <button
              type="button"
              disabled={unifyChanges.length === 0 || unifying}
              onClick={handleApplyUnify}
              className="w-full h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 hover:bg-[#facc15]"
            >
              {unifying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              Unify {unifyChanges.length} Stories Now (Offline)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTab('scan')}
              className="w-full h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#facc15]"
            >
              <Check className="w-4 h-4" />
              Done — Go to Bulk Scan
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
