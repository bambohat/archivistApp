import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Tag,
  Sparkles,
  Loader2,
  Plus,
  Search,
  Check,
  SlidersHorizontal,
} from 'lucide-react';
import type { AISettings, Story, TaggingProfile } from '../types/archive';
import { archivistDB } from '../db/database';
import {
  CANONICAL_TAG_CATEGORIES,
  cleanCompletePreview,
  endingDisplayLabel,
  endingValueToId,
  normalizeGenresWithProfile,
  normalizeTagsWithProfile,
  resolveCanonicalFromList,
  resolveCanonicalTag,
} from '../utils/tagTaxonomy';
import { ConfirmDialog } from './ConfirmDialog';

interface QuickTagEditorModalProps {
  story: Story | null;
  aiSettings: AISettings;
  taggingProfile: TaggingProfile;
  onClose: () => void;
  onOpenTagRules?: () => void;
  onSaved: (updated: Story) => Promise<void> | void;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

const MAX_AUTOTAG_CHARS = 450000;

function sampleStoryText(content: string): {
  fullText?: string;
  opening: string;
  middle: string;
  later: string;
  ending: string;
} {
  const clean = (content || '').trim();
  if (clean.length <= MAX_AUTOTAG_CHARS) {
    return {
      fullText: clean,
      opening: '',
      middle: '',
      later: '',
      ending: '',
    };
  }
  const opening = clean.slice(0, 140000);
  const midStart = Math.max(140000, Math.floor(clean.length * 0.38));
  const middle = clean.slice(midStart, midStart + 110000);
  const lateStart = Math.max(midStart + 110000, Math.floor(clean.length * 0.66));
  const later = clean.slice(lateStart, lateStart + 90000);
  const ending = clean.slice(-110000);
  return { opening, middle, later, ending };
}

export const QuickTagEditorModal: React.FC<QuickTagEditorModalProps> = ({
  story,
  aiSettings,
  taggingProfile,
  onClose,
  onOpenTagRules,
  onSaved,
  onNotify,
}) => {
  const [tags, setTags] = useState<string[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [preview, setPreview] = useState('');
  const [intensity, setIntensity] = useState<string | null>(null);
  const [endingType, setEndingType] = useState<string | null>(null);

  const [tagDraft, setTagDraft] = useState('');
  const [genreDraft, setGenreDraft] = useState('');
  const [filterQuery, setFilterQuery] = useState('');

  const [replaceOnAI, setReplaceOnAI] = useState(true);
  const [aiWantTags, setAiWantTags] = useState(true);
  const [aiWantPreview, setAiWantPreview] = useState(true);
  const [aiWantGenres, setAiWantGenres] = useState(true);
  const [aiWantIntensity, setAiWantIntensity] = useState(true);
  const [aiWantEnding, setAiWantEnding] = useState(true);
  const [aiBusy, setAiBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'warning';
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  useEffect(() => {
    if (!story) return;
    setTags(story.tags || []);
    setGenres(story.genres || []);
    setPreview(story.aiPreview || '');
    setIntensity(story.intensity || null);
    setEndingType(story.endingType || null);
    setTagDraft('');
    setGenreDraft('');
    setFilterQuery('');
  }, [story]);

  const lowerTagSet = useMemo(() => new Set(tags.map((t) => t.toLowerCase())), [tags]);
  const lowerGenreSet = useMemo(() => new Set(genres.map((g) => g.toLowerCase())), [genres]);

  const filteredCanonical = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const list = taggingProfile.canonicalTags;
    if (!q) return list;
    return list.filter((t) => t.toLowerCase().includes(q));
  }, [taggingProfile.canonicalTags, filterQuery]);

  if (!story) return null;

  const needsApiKey = aiSettings.provider !== 'ollama' && !aiSettings.apiKey.trim();

  const toggleTag = (tag: string) => {
    const low = tag.toLowerCase();
    if (lowerTagSet.has(low)) {
      setPendingConfirm({
        title: `Remove tag "${tag}"?`,
        message: `Remove "${tag}" from this story?`,
        confirmLabel: 'Remove Tag',
        tone: 'danger',
        onConfirm: () => setTags((prev) => prev.filter((t) => t.toLowerCase() !== low)),
      });
    } else {
      setTags((prev) => [...prev, tag]);
    }
  };

  const toggleGenre = (genre: string) => {
    const low = genre.toLowerCase();
    if (lowerGenreSet.has(low)) {
      setPendingConfirm({
        title: `Remove genre "${genre}"?`,
        message: `Remove "${genre}" from this story?`,
        confirmLabel: 'Remove Genre',
        tone: 'danger',
        onConfirm: () => setGenres((prev) => prev.filter((g) => g.toLowerCase() !== low)),
      });
    } else {
      setGenres((prev) => [...prev, genre]);
    }
  };

  const handleAddManualTag = () => {
    const raw = tagDraft.trim();
    if (!raw) return;
    const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
    const additions: string[] = [];
    for (const part of parts) {
      const resolved = resolveCanonicalTag(part, { ...taggingProfile, strictMode: false });
      const finalTag = resolved || part;
      if (!lowerTagSet.has(finalTag.toLowerCase()) && !additions.some((a) => a.toLowerCase() === finalTag.toLowerCase())) {
        additions.push(finalTag);
      }
    }
    if (additions.length > 0) setTags((prev) => [...prev, ...additions]);
    setTagDraft('');
  };

  const handleAddManualGenre = () => {
    const raw = genreDraft.trim();
    if (!raw) return;
    const resolved = resolveCanonicalFromList(raw, taggingProfile.canonicalGenres, false) || raw;
    if (!lowerGenreSet.has(resolved.toLowerCase())) {
      setGenres((prev) => [...prev, resolved]);
    }
    setGenreDraft('');
  };

  const handleAIRetag = async () => {
    if (needsApiKey) {
      onNotify('Add your AI API key in Settings first.', 'info');
      return;
    }
    if (!aiWantTags && !aiWantPreview && !aiWantGenres && !aiWantIntensity && !aiWantEnding) {
      onNotify('Select at least one field to regenerate.', 'info');
      return;
    }
    setAiBusy(true);
    try {
      const samples = sampleStoryText(story.content);
      const resp = await fetch('/api/ai/autotag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: aiSettings.provider,
          baseUrl: aiSettings.baseUrl,
          apiKey: aiSettings.apiKey,
          model: aiSettings.activeModel,
          title: story.title,
          author: story.author,
          fullText: samples.fullText || '',
          opening: samples.opening,
          middle: samples.middle,
          later: samples.later,
          ending: samples.ending,
          existingTags: replaceOnAI ? [] : tags,
          wantTags: aiWantTags,
          wantPreview: aiWantPreview,
          wantGenres: aiWantGenres,
          wantIntensity: aiWantIntensity,
          wantEnding: aiWantEnding,
          taggingProfile,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'AI re-tag failed.');

      if (aiWantTags && Array.isArray(data.tags)) {
        const cleanedIncoming = normalizeTagsWithProfile(data.tags, taggingProfile);
        if (replaceOnAI) {
          setTags(cleanedIncoming);
        } else {
          setTags((prev) => {
            const seen = new Set(prev.map((t) => t.toLowerCase()));
            const merged = [...prev];
            for (const t of cleanedIncoming) {
              if (!seen.has(t.toLowerCase())) {
                seen.add(t.toLowerCase());
                merged.push(t);
              }
            }
            return merged;
          });
        }
      }
      if (aiWantPreview && typeof data.preview === 'string' && data.preview.trim()) {
        setPreview(cleanCompletePreview(data.preview, taggingProfile.previewMaxChars + 20));
      }
      if (aiWantGenres && Array.isArray(data.genres)) {
        const cleanedGenres = normalizeGenresWithProfile(data.genres, taggingProfile);
        if (replaceOnAI) {
          setGenres(cleanedGenres);
        } else {
          setGenres((prev) => {
            const seen = new Set(prev.map((g) => g.toLowerCase()));
            const merged = [...prev];
            for (const g of cleanedGenres) {
              if (!seen.has(g.toLowerCase())) {
                seen.add(g.toLowerCase());
                merged.push(g);
              }
            }
            return merged;
          });
        }
      }
      if (aiWantIntensity && data.intensity) {
        const resolved = resolveCanonicalFromList(
          String(data.intensity),
          taggingProfile.canonicalIntensities,
          taggingProfile.strictIntensity
        );
        if (resolved && (replaceOnAI || !intensity)) setIntensity(resolved);
      }
      if (aiWantEnding && data.endingType) {
        const resolvedLabel = resolveCanonicalFromList(
          endingDisplayLabel(String(data.endingType)),
          taggingProfile.canonicalEndings,
          taggingProfile.strictEnding
        );
        if (resolvedLabel && (replaceOnAI || !endingType)) {
          setEndingType(endingValueToId(resolvedLabel));
        }
      }
      onNotify('AI refreshed selected fields. Tap Save Changes to keep.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI re-tag failed.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const cleanedPreview = preview.trim()
        ? cleanCompletePreview(preview.trim(), Math.max(220, taggingProfile.previewMaxChars + 60))
        : '';
      const updated = await archivistDB.updateStoryMeta(story.id, {
        tags,
        genres,
        aiPreview: cleanedPreview || undefined,
        intensity,
        endingType,
        aiTaggedAt: Date.now(),
      });
      if (updated) {
        await onSaved(updated);
        onNotify('Saved tags, preview, genres, intensity & ending.', 'success');
      }
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const charCount = preview.trim().length;
  const overSoftLimit = charCount > taggingProfile.previewMaxChars;
  const endingDisplay = endingDisplayLabel(endingType);

  const endingOptions = Array.from(
    new Set([
      ...taggingProfile.canonicalEndings,
      ...(endingDisplay ? [endingDisplay] : []),
    ])
  );
  const intensityOptions = Array.from(
    new Set([
      ...taggingProfile.canonicalIntensities,
      ...(intensity ? [intensity] : []),
    ])
  );
  const genreOptions = Array.from(
    new Set([
      ...taggingProfile.canonicalGenres,
      ...genres,
    ])
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-[2px] p-0 sm:p-4 animate-fade-in"
      onClick={() => {
        if (!aiBusy && !saving) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-[#121214] border-t sm:border border-[#2a2a30] rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden animate-slide-up pb-safe"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222226]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#221902] border border-[#f5b800]/40 flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4 text-[#f5b800]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">Tags, Preview &amp; Classification</h3>
              <p className="text-[11px] text-zinc-400 truncate">{story.title}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={aiBusy || saving}
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-white disabled:opacity-30 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* AI Re-tag Bar (ALL 5 fields in ONE click) */}
          <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#c99600]/40 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#f5b800] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                AI Re-classify All In One Go
              </span>
              {onOpenTagRules && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTagRules();
                  }}
                  className="text-[11px] text-zinc-400 hover:text-[#f5b800] flex items-center gap-1"
                >
                  <SlidersHorizontal className="w-3 h-3" /> Edit Lists &amp; Prompt
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-zinc-300">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={aiWantTags} onChange={(e) => setAiWantTags(e.target.checked)} className="w-3.5 h-3.5 accent-[#f5b800]" />
                Tags
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={aiWantPreview} onChange={(e) => setAiWantPreview(e.target.checked)} className="w-3.5 h-3.5 accent-[#f5b800]" />
                Preview
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={aiWantGenres} onChange={(e) => setAiWantGenres(e.target.checked)} className="w-3.5 h-3.5 accent-[#f5b800]" />
                Genres
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={aiWantIntensity} onChange={(e) => setAiWantIntensity(e.target.checked)} className="w-3.5 h-3.5 accent-[#f5b800]" />
                Intensity
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={aiWantEnding} onChange={(e) => setAiWantEnding(e.target.checked)} className="w-3.5 h-3.5 accent-[#f5b800]" />
                Ending
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-zinc-400">
                <input type="checkbox" checked={replaceOnAI} onChange={(e) => setReplaceOnAI(e.target.checked)} className="w-3.5 h-3.5 accent-[#f5b800]" />
                Overwrite
              </label>
            </div>
            <button
              type="button"
              disabled={aiBusy || needsApiKey}
              onClick={() => {
                if (replaceOnAI && (tags.length > 0 || preview.trim() || genres.length > 0 || intensity || endingType)) {
                  setPendingConfirm({
                    title: 'Overwrite current classification?',
                    message:
                      'AI Re-classify has "Overwrite" checked, so it will replace your current values for the checked fields on this story.',
                    confirmLabel: 'Run AI',
                    tone: 'warning',
                    onConfirm: handleAIRetag,
                  });
                } else {
                  handleAIRetag();
                }
              }}
              className="w-full h-9 rounded-lg bg-[#221902] border border-[#f5b800]/60 text-[#f5b800] text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-[#2f2203] disabled:opacity-40"
            >
              {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              {aiBusy
                ? 'Reading story with your approved lists...'
                : needsApiKey
                ? 'Add AI API Key in Settings First'
                : 'Run AI On This Story'}
            </button>
          </div>

          {/* Short Complete Preview */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                Library Card Preview
              </label>
              <span className={`text-[11px] tabular-nums font-medium ${overSoftLimit ? 'text-amber-400' : 'text-zinc-500'}`}>
                {charCount} / {taggingProfile.previewMaxChars} chars
              </span>
            </div>
            <textarea
              value={preview}
              onChange={(e) => setPreview(e.target.value)}
              rows={2}
              placeholder="One crisp, complete spoiler-free sentence telling the premise, roles & main dynamic..."
              className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800] resize-none leading-relaxed"
            />
          </div>

          {/* Ending Type & Intensity (Approved Lists) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Ending Type
              </label>
              <div className="flex flex-wrap gap-1.5">
                {endingOptions.map((label) => {
                  const idVal = endingValueToId(label);
                  const active =
                    endingType !== null &&
                    endingDisplayLabel(endingType).toLowerCase() === label.toLowerCase();
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        if (active) {
                          setPendingConfirm({
                            title: `Clear ending "${label}"?`,
                            message: `Remove the ending type "${label}" from this story?`,
                            confirmLabel: 'Clear Ending',
                            tone: 'warning',
                            onConfirm: () => setEndingType(null),
                          });
                        } else {
                          setEndingType(idVal);
                        }
                      }}
                      className={`px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-bold'
                          : 'bg-[#18181b] border-[#2c2c34] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Intensity
              </label>
              <div className="flex flex-wrap gap-1.5">
                {intensityOptions.map((lv) => {
                  const active = intensity?.toLowerCase() === lv.toLowerCase();
                  return (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => {
                        if (active) {
                          setPendingConfirm({
                            title: `Clear intensity "${lv}"?`,
                            message: `Remove the intensity level "${lv}" from this story?`,
                            confirmLabel: 'Clear Intensity',
                            tone: 'warning',
                            onConfirm: () => setIntensity(null),
                          });
                        } else {
                          setIntensity(lv);
                        }
                      }}
                      className={`px-3 py-1 rounded-full border text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-[#221902] border-[#f5b800] text-[#facc15] font-bold'
                          : 'bg-[#18181b] border-[#2c2c34] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      {lv}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Genres & Themes */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              Genres &amp; Themes ({genres.length})
            </label>
            <div className="flex flex-wrap gap-1.5">
              {genreOptions.map((g) => {
                const active = lowerGenreSet.has(g.toLowerCase());
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => toggleGenre(g)}
                    className={`px-2.5 py-1 rounded-full border text-[11px] transition-colors ${
                      active
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 font-bold'
                        : 'bg-[#18181b] border-[#2c2c34] text-zinc-300 hover:border-zinc-500'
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
                value={genreDraft}
                onChange={(e) => setGenreDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddManualGenre();
                  }
                }}
                placeholder="Add custom genre/theme..."
                className="flex-1 h-8 bg-[#18181b] border border-[#2c2c31] rounded-lg px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
              <button
                type="button"
                onClick={handleAddManualGenre}
                className="px-3 h-8 rounded-lg bg-[#27272c] text-zinc-100 text-xs font-semibold"
              >
                + Add
              </button>
            </div>
          </div>

          {/* Active Tags */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                Assigned Tags ({tags.length})
              </label>
              {tags.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setPendingConfirm({
                      title: 'Clear all tags?',
                      message: `Remove all ${tags.length} assigned tags from "${story.title}"?`,
                      confirmLabel: 'Clear All',
                      tone: 'danger',
                      onConfirm: () => setTags([]),
                    })
                  }
                  className="text-[11px] text-zinc-500 hover:text-red-300"
                >
                  Clear all
                </button>
              )}
            </div>
            {tags.length === 0 ? (
              <p className="text-xs text-zinc-500 italic">No tags yet. Tap approved tags below or type your own.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => toggleTag(t)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#221902] border border-[#f5b800]/60 text-[11px] font-semibold text-[#facc15] hover:bg-red-950/50 hover:border-red-500/50 hover:text-red-200 transition-colors"
                    title="Tap to remove"
                  >
                    {t}
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddManualTag();
                  }
                }}
                placeholder="Add custom tag (or comma-separated)..."
                className="flex-1 h-9 bg-[#18181b] border border-[#2c2c31] rounded-lg px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
              <button
                type="button"
                onClick={handleAddManualTag}
                className="px-3 h-9 rounded-lg bg-[#27272c] text-zinc-100 text-xs font-semibold flex items-center gap-1 hover:bg-[#32323a]"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </div>

          {/* Unified Taxonomy Quick Picker */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                Approved Tag Library
              </label>
              <div className="relative w-44">
                <Search className="w-3 h-3 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="Filter tags..."
                  className="w-full h-7 bg-[#18181b] border border-[#2a2a30] rounded-lg pl-7 pr-2 text-[11px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
                />
              </div>
            </div>

            {filterQuery.trim() ? (
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto p-2 rounded-xl bg-[#0e0e10] border border-[#222228]">
                {filteredCanonical.length === 0 ? (
                  <span className="text-[11px] text-zinc-500">No matching approved tag.</span>
                ) : (
                  filteredCanonical.map((t) => {
                    const active = lowerTagSet.has(t.toLowerCase());
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => toggleTag(t)}
                        className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                          active
                            ? 'bg-[#f5b800] border-[#f5b800] text-black font-bold'
                            : 'bg-[#18181b] border-[#2c2c34] text-zinc-300 hover:border-zinc-500'
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-44 overflow-y-auto p-3 rounded-xl bg-[#0e0e10] border border-[#222228]">
                {CANONICAL_TAG_CATEGORIES.map((cat) => {
                  const available = cat.tags.filter((t) =>
                    taggingProfile.canonicalTags.some((c) => c.toLowerCase() === t.toLowerCase())
                  );
                  if (available.length === 0) return null;
                  return (
                    <div key={cat.id} className="space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                        {cat.label}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {available.map((t) => {
                          const active = lowerTagSet.has(t.toLowerCase());
                          return (
                            <button
                              key={t}
                              type="button"
                              onClick={() => toggleTag(t)}
                              className={`px-2 py-0.5 rounded-full text-[10px] border transition-colors ${
                                active
                                  ? 'bg-[#f5b800] border-[#f5b800] text-black font-bold'
                                  : 'bg-[#18181b] border-[#2a2a32] text-zinc-300 hover:border-zinc-500'
                              }`}
                            >
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {(() => {
                  const presetLower = new Set(
                    CANONICAL_TAG_CATEGORIES.flatMap((c) => c.tags.map((t) => t.toLowerCase()))
                  );
                  const extras = taggingProfile.canonicalTags.filter(
                    (t) => !presetLower.has(t.toLowerCase())
                  );
                  if (extras.length === 0) return null;
                  return (
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#f5b800]">
                        Your Custom Tags
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {extras.map((t) => {
                          const active = lowerTagSet.has(t.toLowerCase());
                          return (
                            <button
                              key={t}
                              type="button"
                              onClick={() => toggleTag(t)}
                              className={`px-2 py-0.5 rounded-full text-[10px] border transition-colors ${
                                active
                                  ? 'bg-[#f5b800] border-[#f5b800] text-black font-bold'
                                  : 'bg-[#18181b] border-[#c99600]/40 text-amber-200 hover:border-[#f5b800]'
                              }`}
                            >
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-4 border-t border-[#222226] bg-[#101012] flex gap-2.5">
          <button
            type="button"
            disabled={saving || aiBusy}
            onClick={onClose}
            className="flex-1 h-11 rounded-xl bg-[#18181b] border border-[#2c2c31] text-zinc-200 font-semibold text-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || aiBusy}
            onClick={handleSave}
            className="flex-[1.6] h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#facc15] disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            Save Changes
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
        tone={pendingConfirm?.tone ?? 'danger'}
        onConfirm={async () => {
          const action = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (action) await action();
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
};
