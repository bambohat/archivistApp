import React, { useState } from 'react';
import {
  X,
  Calendar,
  ArrowUpDown,
  FileText,
  Plus,
  Lock,
  Unlock,
  Heart,
  Skull,
  CircleDot,
  Sun,
} from 'lucide-react';
import {
  DEFAULT_FILTER_STATE,
  type EndingType,
  type FilterState,
  type IntensityLevel,
  type ReadingStatus,
  type TaggingProfile,
} from '../types/archive';
import {
  DEFAULT_CANONICAL_ENDINGS,
  DEFAULT_CANONICAL_GENRES,
  DEFAULT_CANONICAL_INTENSITIES,
  endingDisplayLabel,
  endingValueToId,
} from '../utils/tagTaxonomy';
import { ConfirmDialog } from './ConfirmDialog';

interface FiltersDrawerProps {
  open: boolean;
  filters: FilterState;
  taggingProfile?: TaggingProfile;
  onChange: (next: FilterState) => void;
  onClose: () => void;
}

const ENDING_ICON_MAP: Record<
  string,
  { icon: React.ComponentType<{ className?: string }>; iconColor: string }
> = {
  permanent: { icon: Lock, iconColor: 'text-amber-400' },
  free: { icon: Unlock, iconColor: 'text-emerald-400' },
  hea: { icon: Heart, iconColor: 'text-rose-400' },
  bad_end: { icon: Skull, iconColor: 'text-zinc-300' },
  death: { icon: Skull, iconColor: 'text-red-400' },
  open: { icon: CircleDot, iconColor: 'text-sky-400' },
};

export const FiltersDrawer: React.FC<FiltersDrawerProps> = ({
  open,
  filters,
  taggingProfile,
  onChange,
  onClose,
}) => {
  const [includeInput, setIncludeInput] = useState('');
  const [excludeInput, setExcludeInput] = useState('');
  const [customGenre, setCustomGenre] = useState('');
  const [showAllGenres, setShowAllGenres] = useState(false);
  const [extraGenres, setExtraGenres] = useState<string[]>([]);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'warning';
    onConfirm: () => void;
  } | null>(null);

  if (!open) return null;

  const toggleArr = <T,>(arr: T[], val: T): T[] =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const baseGenres =
    taggingProfile?.canonicalGenres && taggingProfile.canonicalGenres.length > 0
      ? taggingProfile.canonicalGenres
      : DEFAULT_CANONICAL_GENRES;
  const allGenres = Array.from(new Set([...baseGenres, ...extraGenres, ...filters.genres]));
  const visibleGenres = showAllGenres ? allGenres : allGenres.slice(0, 8);

  const baseIntensities =
    taggingProfile?.canonicalIntensities && taggingProfile.canonicalIntensities.length > 0
      ? taggingProfile.canonicalIntensities
      : DEFAULT_CANONICAL_INTENSITIES;
  const selectedIntensities = filters.intensities || [];
  const allIntensities = Array.from(new Set([...baseIntensities, ...selectedIntensities]));

  const baseEndings =
    taggingProfile?.canonicalEndings && taggingProfile.canonicalEndings.length > 0
      ? taggingProfile.canonicalEndings
      : DEFAULT_CANONICAL_ENDINGS;
  const endingOptions = (() => {
    const seen = new Set<string>();
    const list: Array<{
      id: EndingType;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      iconColor: string;
    }> = [];
    const pushEnding = (raw: string) => {
      const id = (endingValueToId(raw) || raw) as EndingType;
      const key = id.toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      const style = ENDING_ICON_MAP[key] || { icon: CircleDot, iconColor: 'text-sky-400' };
      list.push({
        id,
        label: endingDisplayLabel(raw),
        icon: style.icon,
        iconColor: style.iconColor,
      });
    };
    baseEndings.forEach(pushEnding);
    filters.endingTypes.forEach(pushEnding);
    return list;
  })();

  const addIncludeTag = () => {
    const t = includeInput.trim();
    if (!t) return;
    if (!filters.includeTags.includes(t)) {
      onChange({ ...filters, includeTags: [...filters.includeTags, t] });
    }
    setIncludeInput('');
  };

  const addExcludeTag = () => {
    const t = excludeInput.trim();
    if (!t) return;
    if (!filters.excludeTags.includes(t)) {
      onChange({ ...filters, excludeTags: [...filters.excludeTags, t] });
    }
    setExcludeInput('');
  };

  const addCustomGenre = () => {
    const g = customGenre.trim();
    if (!g) return;
    if (!allGenres.includes(g)) setExtraGenres((p) => [...p, g]);
    if (!filters.genres.includes(g)) onChange({ ...filters, genres: [...filters.genres, g] });
    setCustomGenre('');
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px] animate-fade-in">
      <div className="flex-1" onClick={onClose} aria-hidden="true" />
      <aside
        aria-label="Filters"
        className="w-full max-w-[360px] h-full bg-[#101012] border-l border-[#26262a] flex flex-col animate-slide-left"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222226]">
          <h2 className="text-lg font-bold text-white">Filters</h2>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() =>
                setPendingConfirm({
                  title: 'Reset all filters?',
                  message: 'Clear all selected reading statuses, tags, genres, intensity, endings, and word count filters?',
                  confirmLabel: 'Reset Filters',
                  tone: 'warning',
                  onConfirm: () =>
                    onChange({
                      ...DEFAULT_FILTER_STATE,
                      query: filters.query,
                      folderId: filters.folderId,
                      favoritesOnly: filters.favoritesOnly,
                    }),
                })
              }
              className="text-xs font-medium text-zinc-400 hover:text-[#f5b800] transition-colors px-2 py-1"
            >
              Reset
            </button>
            <button
              onClick={onClose}
              aria-label="Close filters"
              className="p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-[#1f1f24]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Filter Sections matching reference screenshot 9 */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6 pb-20">
          {/* Sort By */}
          <section>
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3 flex items-center gap-1.5">
              <ArrowUpDown className="w-3.5 h-3.5" />
              Sort By
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'date_added' as const, label: 'Date Added', icon: Calendar },
                { id: 'title' as const, label: 'Title', icon: ArrowUpDown },
                { id: 'word_count' as const, label: 'Word Count', icon: FileText },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = filters.sortBy === opt.id;
                return (
                  <button
                    key={opt.id}
                    onClick={() =>
                      onChange({
                        ...filters,
                        sortBy: opt.id,
                        sortDir: active && filters.sortDir === 'desc' ? 'asc' : 'desc',
                      })
                    }
                    className={`flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs font-medium transition-colors min-h-[68px] ${
                      active
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#17171a] border-[#2c2c31] text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="whitespace-nowrap">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Reading Status */}
          <section>
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
              Reading Status
            </h3>
            <div className="flex flex-wrap gap-2">
              {[
                { id: 'unread' as ReadingStatus, label: 'Unread', dot: '○' },
                { id: 'in_progress' as ReadingStatus, label: 'In Progress', dot: '◐' },
                { id: 'completed' as ReadingStatus, label: 'Completed', dot: '●' },
              ].map((st) => {
                const active = filters.readingStatus.includes(st.id);
                return (
                  <button
                    key={st.id}
                    onClick={() =>
                      onChange({
                        ...filters,
                        readingStatus: toggleArr(filters.readingStatus, st.id),
                      })
                    }
                    className={`px-3 py-2 rounded-full border text-xs font-medium transition-colors whitespace-nowrap min-h-[36px] ${
                      active
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#17171a] border-[#2e2e33] text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    <span className="mr-1.5 opacity-80">{st.dot}</span>
                    {st.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Include Tags */}
          <section>
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-2.5">
              Include Tags
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={includeInput}
                onChange={(e) => setIncludeInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addIncludeTag()}
                placeholder="Add tag to include..."
                className="flex-1 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]/60"
              />
              <button
                onClick={addIncludeTag}
                aria-label="Add include tag"
                className="w-11 h-11 rounded-xl bg-[#1a1a1e] border border-[#2c2c31] text-zinc-200 hover:border-[#f5b800] hover:text-[#f5b800] flex items-center justify-center shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            {filters.includeTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2.5">
                {filters.includeTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: `Remove filter "${tag}"?`,
                        message: `Remove "${tag}" from Include Tags?`,
                        confirmLabel: 'Remove',
                        tone: 'danger',
                        onConfirm: () =>
                          onChange({
                            ...filters,
                            includeTags: filters.includeTags.filter((x) => x !== tag),
                          }),
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#221902] border border-[#f5b800]/60 text-[#f5b800] text-xs"
                  >
                    {tag} <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Exclude Tags */}
          <section>
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-2.5">
              Exclude Tags
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={excludeInput}
                onChange={(e) => setExcludeInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addExcludeTag()}
                placeholder="Add tag to exclude..."
                className="flex-1 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]/60"
              />
              <button
                onClick={addExcludeTag}
                aria-label="Add exclude tag"
                className="w-11 h-11 rounded-xl bg-[#1a1a1e] border border-[#2c2c31] text-zinc-200 hover:border-red-400 hover:text-red-300 flex items-center justify-center shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            {filters.excludeTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2.5">
                {filters.excludeTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: `Remove excluded tag "${tag}"?`,
                        message: `Stop excluding "${tag}" from your library?`,
                        confirmLabel: 'Remove',
                        tone: 'danger',
                        onConfirm: () =>
                          onChange({
                            ...filters,
                            excludeTags: filters.excludeTags.filter((x) => x !== tag),
                          }),
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-950/60 border border-red-500/50 text-red-200 text-xs"
                  >
                    {tag} <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Genres & Themes */}
          <section>
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
              Genres & Themes
            </h3>
            <div className="flex flex-wrap gap-2 mb-2.5">
              {visibleGenres.map((genre) => {
                const active = filters.genres.includes(genre);
                return (
                  <button
                    key={genre}
                    onClick={() => onChange({ ...filters, genres: toggleArr(filters.genres, genre) })}
                    className={`px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#17171a] border-[#2e2e33] text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
            {allGenres.length > 8 && (
              <button
                onClick={() => setShowAllGenres((v) => !v)}
                className="text-xs font-medium text-[#f5b800] hover:underline mb-3 block"
              >
                {showAllGenres ? 'Show less' : `+${allGenres.length - 8} more`}
              </button>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={customGenre}
                onChange={(e) => setCustomGenre(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addCustomGenre()}
                placeholder="Add custom tag..."
                className="flex-1 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]/60"
              />
              <button
                onClick={addCustomGenre}
                aria-label="Add custom genre"
                className="w-10 h-10 rounded-xl bg-[#1a1a1e] border border-[#2c2c31] text-zinc-200 hover:border-[#f5b800] flex items-center justify-center shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </section>

          {/* Intensity */}
          <section>
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
              Intensity
            </h3>
            <div className="flex flex-wrap gap-2">
              {allIntensities.map((lvl) => {
                const active = selectedIntensities.includes(lvl as IntensityLevel);
                return (
                  <button
                    key={lvl}
                    onClick={() =>
                      onChange({
                        ...filters,
                        intensities: toggleArr(selectedIntensities, lvl as IntensityLevel),
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#17171a] border-[#2e2e33] text-zinc-200 hover:border-zinc-500'
                    }`}
                  >
                    <Sun className={`w-3.5 h-3.5 ${active ? 'text-[#f5b800]' : 'text-amber-400'}`} />
                    {lvl}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Ending Type */}
          <section>
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
              Ending Type
            </h3>
            <div className="flex flex-wrap gap-2">
              {endingOptions.map((opt) => {
                const Icon = opt.icon;
                const active = filters.endingTypes.some(
                  (e) => (endingValueToId(e) || e).toLowerCase() === opt.id.toLowerCase()
                );
                return (
                  <button
                    key={opt.id}
                    onClick={() =>
                      onChange({
                        ...filters,
                        endingTypes: toggleArr(filters.endingTypes, opt.id),
                      })
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#17171a] border-[#2e2e33] text-zinc-200 hover:border-zinc-500'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#f5b800]' : opt.iconColor}`} />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Word Count */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800]">
              Word Count
            </h3>
            <select
              value={filters.wordCountRange}
              onChange={(e) => {
                const next = e.target.value as FilterState['wordCountRange'];
                onChange({
                  ...filters,
                  wordCountRange: next,
                  customWordCountValue:
                    next === 'custom' ? filters.customWordCountValue : null,
                  customWordCountMax:
                    next === 'custom' ? filters.customWordCountMax : null,
                });
              }}
              className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-[#f5b800]/60"
            >
              <option value="any">Any length</option>
              <option value="short">Short (under 2,000 words)</option>
              <option value="medium">Medium (2,000 – 10,000 words)</option>
              <option value="long">Long (10,000 – 50,000 words)</option>
              <option value="novel">Novel (50,000+ words)</option>
              <option value="custom">Custom (exact / less / more / range)</option>
            </select>

            {filters.wordCountRange === 'custom' && (
              <div className="p-3.5 rounded-2xl bg-[#151518] border border-[#2c2c31] space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'exact', label: 'Exact (=)' },
                      { id: 'lt', label: 'Less than (<)' },
                      { id: 'gt', label: 'More than (>)' },
                      { id: 'between', label: 'Range' },
                    ] as const
                  ).map((op) => {
                    const active = filters.customWordCountOp === op.id;
                    return (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() =>
                          onChange({
                            ...filters,
                            customWordCountOp: op.id,
                            customWordCountMax: op.id === 'between' ? filters.customWordCountMax : null,
                          })
                        }
                        className={`py-2 px-2.5 rounded-xl border text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                            : 'bg-[#1a1a1e] border-[#2c2c31] text-zinc-300 hover:border-zinc-500'
                        }`}
                      >
                        {op.label}
                      </button>
                    );
                  })}
                </div>

                {filters.customWordCountOp === 'between' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] text-zinc-400">Min words</label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        value={filters.customWordCountValue ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          onChange({
                            ...filters,
                            customWordCountValue: raw === '' ? null : Math.max(0, Math.floor(Number(raw))),
                          });
                        }}
                        placeholder="e.g. 1000"
                        className="w-full bg-[#1a1a1e] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 tabular-nums focus:outline-none focus:border-[#f5b800]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-zinc-400">Max words</label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        value={filters.customWordCountMax ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value;
                          onChange({
                            ...filters,
                            customWordCountMax: raw === '' ? null : Math.max(0, Math.floor(Number(raw))),
                          });
                        }}
                        placeholder="e.g. 5000"
                        className="w-full bg-[#1a1a1e] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 tabular-nums focus:outline-none focus:border-[#f5b800]"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">
                      {filters.customWordCountOp === 'exact'
                        ? 'Exact word count'
                        : filters.customWordCountOp === 'lt'
                        ? 'Show stories under this count'
                        : 'Show stories over this count'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      value={filters.customWordCountValue ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        onChange({
                          ...filters,
                          customWordCountValue: raw === '' ? null : Math.max(0, Math.floor(Number(raw))),
                        });
                      }}
                      placeholder="Enter word count..."
                      className="w-full bg-[#1a1a1e] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 tabular-nums focus:outline-none focus:border-[#f5b800]"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span className="tabular-nums">
                    {filters.customWordCountOp === 'exact' && filters.customWordCountValue !== null
                      ? `Exactly ${filters.customWordCountValue.toLocaleString()} words`
                      : filters.customWordCountOp === 'lt' && filters.customWordCountValue !== null
                      ? `Less than ${filters.customWordCountValue.toLocaleString()} words`
                      : filters.customWordCountOp === 'gt' && filters.customWordCountValue !== null
                      ? `More than ${filters.customWordCountValue.toLocaleString()} words`
                      : filters.customWordCountOp === 'between' &&
                        (filters.customWordCountValue !== null || filters.customWordCountMax !== null)
                      ? `${(filters.customWordCountValue ?? 0).toLocaleString()} – ${
                          filters.customWordCountMax !== null
                            ? filters.customWordCountMax.toLocaleString()
                            : '∞'
                        } words`
                      : 'Enter a number to filter'}
                  </span>
                  {(filters.customWordCountValue !== null || filters.customWordCountMax !== null) && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...filters,
                          customWordCountValue: null,
                          customWordCountMax: null,
                        })
                      }
                      className="text-[#f5b800] hover:underline font-medium shrink-0"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </aside>

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
        tone={pendingConfirm?.tone ?? 'danger'}
        onConfirm={() => {
          const action = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (action) action();
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
};
