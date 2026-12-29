import React, { useMemo, useState } from 'react';
import {
  X,
  RefreshCw,
  Eye,
  EyeOff,
  CircleDot,
  Crown,
  Flame,
  User,
  BookOpen,
  Compass,
  Shield,
  AlertTriangle,
  Loader2,
  Wifi,
  History,
} from 'lucide-react';
import type {
  AISettings,
  Chapter,
  Story,
  StoryIntelAnalysis,
  StoryIntelCharacter,
} from '../types/archive';
import { formatDateShort } from '../utils/textTools';

export interface StoryIntelProgress {
  stage: string;
  current: number;
  total: number;
  elapsedSec: number;
}

interface StoryIntelModalProps {
  open: boolean;
  story: Story;
  chapters: Chapter[];
  analyses: StoryIntelAnalysis[];
  aiSettings: AISettings;
  generating: boolean;
  progress?: StoryIntelProgress | null;
  error?: string | null;
  onGenerate: () => Promise<void>;
  onCancel?: () => void;
  onDismissError?: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
}

const TIMELINE_COLORS = [
  'bg-emerald-500 text-black',
  'bg-[#f5b800] text-black',
  'bg-amber-500 text-black',
  'bg-orange-500 text-black',
  'bg-red-500 text-white',
];

function CharacterAvatar({ icon }: { icon: StoryIntelCharacter['icon'] }) {
  switch (icon) {
    case 'crown':
      return (
        <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
          <Crown className="w-5 h-5 text-[#f5b800]" />
        </div>
      );
    case 'villain':
      return (
        <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center shrink-0">
          <Flame className="w-5 h-5 text-purple-400" />
        </div>
      );
    case 'mentor':
      return (
        <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
          <BookOpen className="w-5 h-5 text-sky-400" />
        </div>
      );
    case 'rebel':
      return (
        <div className="w-9 h-9 rounded-xl bg-orange-500/15 border border-orange-500/30 flex items-center justify-center shrink-0">
          <Shield className="w-5 h-5 text-orange-400" />
        </div>
      );
    case 'detective':
      return (
        <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
          <Compass className="w-5 h-5 text-emerald-400" />
        </div>
      );
    default:
      return (
        <div className="w-9 h-9 rounded-xl bg-zinc-700/40 border border-zinc-600/40 flex items-center justify-center shrink-0">
          <User className="w-5 h-5 text-zinc-300" />
        </div>
      );
  }
}

export const StoryIntelModal: React.FC<StoryIntelModalProps> = ({
  open,
  story,
  chapters,
  analyses,
  aiSettings,
  generating,
  progress,
  error,
  onGenerate,
  onCancel,
  onDismissError,
  onClose,
  onOpenSettings,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [spoilerRevealed, setSpoilerRevealed] = useState(false);

  const activeAnalysis = useMemo(() => {
    if (selectedId) {
      const found = analyses.find((a) => a.id === selectedId);
      if (found) return found;
    }
    return analyses[0] || null;
  }, [analyses, selectedId]);

  if (!open) return null;

  const isOutdated = activeAnalysis ? activeAnalysis.sourceHash !== story.contentHash : false;
  const s = activeAnalysis?.structured;
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.max(6, Math.round((progress.current / progress.total) * 100)))
      : 10;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end sm:items-center sm:justify-center bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full sm:max-w-xl h-[92vh] sm:h-[88vh] bg-[#141416] border border-[#27272a] rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden animate-slide-up shadow-2xl">
        {/* Header matching Screenshot 6 */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#242428] bg-[#141416] shrink-0">
          <h2 className="text-lg font-bold text-white whitespace-nowrap">Story Intel</h2>

          <div className="flex items-center gap-2.5">
            {generating && onCancel ? (
              <button
                onClick={onCancel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/15 border border-red-500/45 text-red-300 text-xs font-bold hover:bg-red-500/25 transition-colors whitespace-nowrap min-h-[38px]"
              >
                <X className="w-3.5 h-3.5" />
                Cancel
              </button>
            ) : (
              <button
                onClick={onGenerate}
                disabled={generating}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#221902] border border-[#c99600] text-[#f5b800] text-xs font-bold hover:bg-[#2c2103] disabled:opacity-50 transition-colors whitespace-nowrap min-h-[38px]"
              >
                {generating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {generating ? 'Analyzing...' : activeAnalysis ? 'Regenerate' : 'Generate'}
              </button>
            )}
            <button
              onClick={onClose}
              aria-label="Close Story Intel"
              className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-[#222226] min-h-[38px] min-w-[38px] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Live Progress Banner */}
          {generating && (
            <div className="p-4 rounded-2xl bg-[#1f1804] border border-[#c99600]/60 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Loader2 className="w-4 h-4 text-[#f5b800] animate-spin shrink-0" />
                  <span className="text-sm font-semibold text-[#fde68a] truncate">
                    {progress?.stage || 'Connecting to AI provider...'}
                  </span>
                </div>
                {progress && (
                  <span className="text-xs font-mono text-zinc-400 shrink-0 tabular-nums">
                    {progress.elapsedSec}s
                  </span>
                )}
              </div>
              <div className="h-1.5 rounded-full bg-black/50 overflow-hidden">
                <div
                  className="h-full bg-[#f5b800] transition-all duration-300 rounded-full"
                  style={{ width: `${pct}%` }}
                />
              </div>
              {progress && progress.total > 1 && (
                <div className="flex items-center justify-between text-xs text-zinc-400 tabular-nums">
                  <span>
                    Step {Math.min(progress.current, progress.total)} of {progress.total}
                  </span>
                  <span className="truncate ml-3">{aiSettings.activeModel}</span>
                </div>
              )}
            </div>
          )}

          {/* Persistent Inline Error Banner */}
          {!generating && error && (
            <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/40 space-y-3">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-1 min-w-0">
                    <div className="text-sm font-bold text-red-200">Story Intel Failed</div>
                    <p className="text-xs text-red-100/90 leading-relaxed break-words">{error}</p>
                  </div>
                </div>
                {onDismissError && (
                  <button
                    type="button"
                    onClick={onDismissError}
                    aria-label="Dismiss error"
                    className="p-1 text-red-300/70 hover:text-red-200 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onGenerate}
                  className="px-3.5 py-2 rounded-xl bg-[#f5b800] text-black text-xs font-bold"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="px-3.5 py-2 rounded-xl bg-[#1c1c20] border border-[#2c2c31] text-zinc-200 text-xs font-semibold"
                >
                  Check AI Settings
                </button>
              </div>
            </div>
          )}

          {/* Outdated Warning Banner if Story was edited after analysis */}
          {isOutdated && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                This saved analysis predates your latest edits to <strong>{story.title}</strong>.
                It remains permanently archived; click <strong>Regenerate</strong> to create a new version.
              </span>
            </div>
          )}

          {/* Version History Switcher when multiple analyses exist */}
          {analyses.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <History className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              {analyses.map((a) => {
                const active = activeAnalysis?.id === a.id;
                return (
                  <button
                    key={a.id}
                    onClick={() => {
                      setSelectedId(a.id);
                      setSpoilerRevealed(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-medium whitespace-nowrap tabular-nums ${
                      active
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1a1a1d] border-[#2c2c31] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    v{a.version} · {formatDateShort(a.generatedAt)}
                  </button>
                );
              })}
            </div>
          )}

          {!activeAnalysis || !s ? (
            <div className="text-center py-8 px-4 space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#221902] border border-[#f5b800]/35 flex items-center justify-center mx-auto">
                <RefreshCw className={`w-6 h-6 text-[#f5b800] ${generating ? 'animate-spin' : ''}`} />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-white">
                  {generating ? 'Analyzing Story...' : 'No Story Intel Saved Yet'}
                </h3>
                <p className="text-sm text-zinc-400 max-w-sm mx-auto leading-relaxed">
                  Story Intel never runs automatically. Click Generate to analyze{' '}
                  {chapters.length > 1 ? `all ${chapters.length} chapters` : 'this story'} using{' '}
                  <span className="text-zinc-200 font-medium break-all">{aiSettings.activeModel}</span>.
                </p>
                <p className="text-xs text-amber-400/90 inline-flex items-center gap-1 pt-1">
                  <Wifi className="w-3.5 h-3.5" />
                  Requires internet (or local Ollama endpoint)
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
                {generating && onCancel ? (
                  <button
                    onClick={onCancel}
                    className="px-5 py-3 rounded-xl bg-red-500/15 border border-red-500/45 text-red-200 font-bold text-sm"
                  >
                    Cancel Analysis
                  </button>
                ) : (
                  <button
                    onClick={onGenerate}
                    disabled={generating}
                    className="px-5 py-3 rounded-xl bg-[#f5b800] text-black font-bold text-sm disabled:opacity-50"
                  >
                    {generating ? 'Generating...' : 'Generate Story Intel'}
                  </button>
                )}
                <button
                  onClick={onOpenSettings}
                  className="px-5 py-3 rounded-xl bg-[#1c1c20] border border-[#2c2c31] text-zinc-200 font-semibold text-sm hover:border-[#f5b800]/50"
                >
                  Configure AI Provider
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* VIBE CHECK matching Screenshot 6 */}
              <section>
                <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
                  Vibe Check
                </h3>
                <div className="rounded-2xl bg-[#1b1b1e] border border-[#29292e] divide-y divide-[#29292e] overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-3.5">
                    <span className="text-sm text-zinc-400">Ending</span>
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                      <CircleDot className="w-4 h-4 text-sky-400" />
                      {s.vibeCheck.endingLabel || s.vibeCheck.endingType}
                    </span>
                  </div>

                  {s.vibeCheck.mood && (
                    <div className="flex items-center justify-between gap-4 px-4 py-3">
                      <span className="text-sm text-zinc-400">Mood</span>
                      <span className="text-xs text-zinc-200 text-right">{s.vibeCheck.mood}</span>
                    </div>
                  )}

                  <div className="px-4 py-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-zinc-400">Spoiler</span>
                      <button
                        onClick={() => setSpoilerRevealed((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f5b800] hover:text-[#facc15]"
                      >
                        {spoilerRevealed ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" /> Hide
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" /> Reveal
                          </>
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSpoilerRevealed((v) => !v)}
                      className="w-full text-left p-3 rounded-xl bg-[#131316] border border-[#26262a]"
                    >
                      <p
                        className={`text-sm text-zinc-200 leading-relaxed transition-all duration-200 ${
                          spoilerRevealed ? 'blur-0 select-text' : 'blur-[6px] select-none'
                        }`}
                      >
                        {s.vibeCheck.spoiler}
                      </p>
                    </button>
                  </div>
                </div>
              </section>

              {/* SUMMARY */}
              <section>
                <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
                  Summary
                </h3>
                <p className="text-[15px] text-zinc-200 leading-relaxed whitespace-pre-wrap">
                  {s.summary}
                </p>
              </section>

              {/* TIMELINE matching Screenshot 6 numbered color circles */}
              {s.timeline && s.timeline.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
                    Timeline
                  </h3>
                  <div className="space-y-3">
                    {s.timeline.map((ev, idx) => {
                      const badgeStyle = TIMELINE_COLORS[idx % TIMELINE_COLORS.length];
                      return (
                        <div key={`${ev.order}-${idx}`} className="flex items-start gap-3">
                          <div
                            className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 mt-1 tabular-nums ${badgeStyle}`}
                          >
                            {ev.order || idx + 1}
                          </div>
                          <div className="flex-1 rounded-2xl bg-[#1b1b1e] border border-[#29292e] px-4 py-3.5">
                            <h4 className="text-sm font-bold text-[#f5b800] mb-1">
                              {ev.title}
                            </h4>
                            <p className="text-sm text-zinc-300 leading-relaxed">
                              {ev.description}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* CHARACTERS matching Screenshot 6 */}
              {s.characters && s.characters.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
                    Characters
                  </h3>
                  <div className="space-y-2.5">
                    {s.characters.map((ch, idx) => (
                      <div
                        key={`${ch.name}-${idx}`}
                        className="flex items-start gap-3.5 rounded-2xl bg-[#1b1b1e] border border-[#29292e] p-4"
                      >
                        <CharacterAvatar icon={ch.icon} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[15px] font-bold text-white leading-snug">
                            {ch.name}
                          </div>
                          <div className="text-xs font-semibold text-[#f5b800] mt-0.5 mb-1.5">
                            {ch.role}
                          </div>
                          <p className="text-sm text-zinc-300 leading-relaxed">
                            {ch.description}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* RELATIONSHIPS, THEMES & OPEN THREADS */}
              {s.relationships && s.relationships.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-3">
                    Relationships
                  </h3>
                  <div className="space-y-2">
                    {s.relationships.map((rel, idx) => (
                      <div key={idx} className="rounded-xl bg-[#1b1b1e] border border-[#29292e] px-4 py-3">
                        <div className="text-sm font-semibold text-white">{rel.pair}</div>
                        <div className="text-xs text-[#f5b800] mt-0.5">{rel.dynamic}</div>
                        <p className="text-xs text-zinc-400 mt-1">{rel.notes}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {s.themes && s.themes.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-2.5">
                    Themes
                  </h3>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    {s.themes.join(' · ')}
                  </p>
                </section>
              )}

              {s.openThreads && s.openThreads.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold tracking-wider uppercase text-[#f5b800] mb-2.5">
                    Open Plot Threads
                  </h3>
                  <ul className="space-y-2 list-disc list-inside text-sm text-zinc-300 leading-relaxed">
                    {s.openThreads.map((th, idx) => (
                      <li key={idx}>{th}</li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Permanent Metadata Footer matching Screenshot 6 */}
              <div className="pt-4 border-t border-[#242428] text-xs text-zinc-500 space-y-1 tabular-nums">
                <div>
                  Generated {formatDateShort(activeAnalysis.generatedAt)} · {activeAnalysis.model}
                </div>
                <div className="font-mono text-[11px] text-zinc-600">
                  v{activeAnalysis.version} · Prompt {activeAnalysis.promptVersion} · Hash{' '}
                  {activeAnalysis.sourceHash.slice(0, 12)} · {activeAnalysis.chaptersProcessed} ch
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
