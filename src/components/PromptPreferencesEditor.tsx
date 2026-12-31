import React, { useState } from 'react';
import {
  Sparkles,
  ChevronDown,
  ChevronUp,
  Palette,
  Flame,
  Eye,
  Ban,
  Camera,
  User,
  RotateCcw,
} from 'lucide-react';
import type {
  PromptArtStylePreset,
  PromptPreferences,
  PromptQualityPreset,
  PromptRatingLevel,
} from '../types/archive';
import {
  DEFAULT_PROMPT_PREFERENCES,
  PROMPT_ART_STYLE_OPTIONS,
  PROMPT_QUALITY_OPTIONS,
  PROMPT_RATING_OPTIONS,
  QUICK_CHIP_SUGGESTIONS,
} from '../utils/imageModels';

interface PromptPreferencesEditorProps {
  value: PromptPreferences;
  onChange: (next: PromptPreferences) => void;
  compact?: boolean;
  defaultExpanded?: boolean;
}

function appendChip(current: string, chip: string): string {
  const clean = current.trim();
  if (!clean) return chip;
  if (clean.toLowerCase().includes(chip.toLowerCase())) return clean;
  return `${clean}, ${chip}`;
}

export const PromptPreferencesEditor: React.FC<PromptPreferencesEditorProps> = ({
  value,
  onChange,
  compact = false,
  defaultExpanded = false,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(defaultExpanded);

  const patch = (partial: Partial<PromptPreferences>) => {
    onChange({ ...value, ...partial });
  };

  const renderChipRow = (
    field: keyof typeof QUICK_CHIP_SUGGESTIONS,
    currentVal: string
  ) => (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {QUICK_CHIP_SUGGESTIONS[field].map((chip) => {
        const active = currentVal.toLowerCase().includes(chip.toLowerCase());
        return (
          <button
            key={chip}
            type="button"
            onClick={() => patch({ [field]: appendChip(currentVal, chip) })}
            className={`px-2 py-1 rounded-lg border text-[10px] font-semibold transition-colors ${
              active
                ? 'bg-[#221902] border-[#f5b800]/80 text-[#facc15]'
                : 'bg-[#17171c] border-[#2b2b34] text-zinc-400 hover:text-zinc-100 hover:border-[#c99600]/60'
            }`}
          >
            {active ? '✓ ' : '+ '}
            {chip}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className={`space-y-4 ${compact ? 'text-[11px]' : 'text-xs'}`}>
      {/* Content / NSFW Rating */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-[#f5b800]" />
            Content Level (Sent to Prompt AI)
          </label>
          <button
            type="button"
            onClick={() => onChange(DEFAULT_PROMPT_PREFERENCES)}
            className="text-[10px] font-semibold text-zinc-500 hover:text-zinc-200 inline-flex items-center gap-1"
            title="Reset taste preferences"
          >
            <RotateCcw className="w-3 h-3" /> Reset
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {PROMPT_RATING_OPTIONS.map((opt) => {
            const active = value.rating === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ rating: opt.id as PromptRatingLevel })}
                className={`p-2.5 rounded-xl border text-left transition-colors ${
                  active
                    ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                    : 'bg-[#151519] border-[#282831] text-zinc-200 hover:border-zinc-500'
                }`}
              >
                <div className="text-[11px] font-bold">{opt.shortLabel}</div>
                <div className={`text-[9px] mt-0.5 leading-snug ${active ? 'text-amber-100/80' : 'text-zinc-500'}`}>
                  {opt.desc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Art Style Preset */}
      <div className="space-y-1.5">
        <label className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
          <Palette className="w-3.5 h-3.5 text-[#f5b800]" />
          Preferred Art Style
        </label>
        <div className="grid grid-cols-4 gap-1.5">
          {PROMPT_ART_STYLE_OPTIONS.map((opt) => {
            const active = value.artStylePreset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ artStylePreset: opt.id as PromptArtStylePreset })}
                className={`py-2 px-1.5 rounded-xl border text-center transition-colors ${
                  active
                    ? 'bg-[#f5b800] border-[#f5b800] text-black'
                    : 'bg-[#151519] border-[#282831] text-zinc-300 hover:border-[#f5b800]/60'
                }`}
                title={opt.desc}
              >
                <div className="text-[11px] font-bold truncate">{opt.shortLabel}</div>
              </button>
            );
          })}
        </div>
        <input
          type="text"
          value={value.artStyleNotes}
          onChange={(e) => patch({ artStyleNotes: e.target.value })}
          placeholder="Plain English style notes (e.g., glossy anime shading, rich skin texture, soft shadows)"
          className="w-full h-10 bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
        />
      </div>

      {/* Female Look */}
      <div className="space-y-1">
        <label className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
          <User className="w-3.5 h-3.5 text-rose-400" />
          How Women Should Look
        </label>
        <textarea
          rows={compact ? 2 : 2}
          value={value.femaleLook}
          onChange={(e) => patch({ femaleLook: e.target.value })}
          placeholder="Write normally, no prompt skills needed — e.g., soft curvy body, pretty expressive face, well-kept pedicured feet"
          className="w-full bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#f5b800]"
        />
        {renderChipRow('femaleLook', value.femaleLook)}
      </div>

      {/* Male Look */}
      <div className="space-y-1">
        <label className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
          <User className="w-3.5 h-3.5 text-sky-400" />
          How Men Should Look
        </label>
        <input
          type="text"
          value={value.maleLook}
          onChange={(e) => patch({ maleLook: e.target.value })}
          placeholder="e.g., average lean build, neat short hair, casual clothes"
          className="w-full h-10 bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
        />
        {renderChipRow('maleLook', value.maleLook)}
      </div>

      {/* Focus / Fetish / What to Emphasize */}
      <div className="space-y-1">
        <label className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-[#f5b800]" />
          What to Focus On (Details / Fetishes / Vibes)
        </label>
        <textarea
          rows={2}
          value={value.focusAndFetish}
          onChange={(e) => patch({ focusAndFetish: e.target.value })}
          placeholder="e.g., bare feet, soft soles and arches, painted toenails, teasing eye contact, stockings"
          className="w-full bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-[#f5b800]"
        />
        {renderChipRow('focusAndFetish', value.focusAndFetish)}
      </div>

      {/* Mood & Camera */}
      <div className="space-y-1">
        <label className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-emerald-400" />
          Lighting & Camera Feel
        </label>
        <input
          type="text"
          value={value.moodAndCamera}
          onChange={(e) => patch({ moodAndCamera: e.target.value })}
          placeholder="e.g., warm sunlight or lamp light, intimate close-ups, blurred background"
          className="w-full h-10 bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
        />
        {renderChipRow('moodAndCamera', value.moodAndCamera)}
      </div>

      {/* Avoid Things */}
      <div className="space-y-1">
        <label className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
          <Ban className="w-3.5 h-3.5 text-red-400" />
          Things to Avoid
        </label>
        <input
          type="text"
          value={value.avoidThings}
          onChange={(e) => patch({ avoidThings: e.target.value })}
          placeholder="e.g., bulky muscles, fake plastic skin, crowded scenes, bad toes/hands"
          className="w-full h-10 bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
        />
        {renderChipRow('avoidThings', value.avoidThings)}
      </div>

      {/* Advanced Quality & Negative Extras */}
      <div className="pt-1 border-t border-[#23232c]">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full flex items-center justify-between py-1.5 text-[11px] font-bold text-zinc-400 hover:text-[#f5b800]"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            Quality Tokens & Extra Negative Words (Optional)
          </span>
          {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
        {showAdvanced && (
          <div className="space-y-2.5 pt-2">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-zinc-300">Quality Token Preset</label>
              <select
                value={value.qualityPrefixMode}
                onChange={(e) => patch({ qualityPrefixMode: e.target.value as PromptQualityPreset })}
                className="w-full h-10 bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
              >
                {PROMPT_QUALITY_OPTIONS.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.label} — {q.desc}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-zinc-300">Always Add These Words to Positive Prompt</label>
              <input
                type="text"
                value={value.customQualityPrefix}
                onChange={(e) => patch({ customQualityPrefix: e.target.value })}
                placeholder="e.g., LoRA trigger word, artist style tag..."
                className="w-full h-10 bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 text-xs text-white font-mono focus:outline-none focus:border-[#f5b800]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-zinc-300">Always Add These Words to Negative Prompt</label>
              <input
                type="text"
                value={value.customNegativeExtra}
                onChange={(e) => patch({ customNegativeExtra: e.target.value })}
                placeholder="e.g., glasses, tattoos, beard, harsh shadows..."
                className="w-full h-10 bg-[#1a1a20] border border-[#2d2d37] rounded-xl px-3 text-xs text-white font-mono focus:outline-none focus:border-[#f5b800]"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
