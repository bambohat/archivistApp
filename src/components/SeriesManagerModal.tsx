import React, { useMemo, useRef, useState } from 'react';
import {
  Layers,
  X,
  Check,
  Sparkles,
  Unlink,
  Loader2,
  BookOpen,
  Link2,
  ArrowUp,
  ArrowDown,
  Square,
  Plus,
} from 'lucide-react';
import type { AISettings, Story, StoryAIFingerprint } from '../types/archive';
import { archivistDB } from '../db/database';
import {
  buildAICandidateBatches,
  detectSeriesGroups,
  type AmbiguousSeriesPair,
  type DetectedSeriesGroup,
} from '../utils/seriesLinker';
import { generateUUID } from '../utils/textTools';
import { ConfirmDialog } from './ConfirmDialog';

interface SeriesManagerModalProps {
  open: boolean;
  stories: Story[];
  aiSettings: AISettings;
  onClose: () => void;
  onOpenStory: (story: Story) => void;
  onRefreshStories: () => Promise<void>;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

export const SeriesManagerModal: React.FC<SeriesManagerModalProps> = ({
  open,
  stories,
  aiSettings,
  onClose,
  onOpenStory,
  onRefreshStories,
  onNotify,
}) => {
  const [tab, setTab] = useState<'scan' | 'linked' | 'manual'>('scan');
  const [includeContentMatch, setIncludeContentMatch] = useState(true);
  const [scanned, setScanned] = useState(false);
  const [groups, setGroups] = useState<DetectedSeriesGroup[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<string>>(new Set());
  const [ambiguousPairs, setAmbiguousPairs] = useState<AmbiguousSeriesPair[]>([]);
  const [verifyingKey, setVerifyingKey] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  // AI Deep Library Discovery state
  const [aiRunning, setAiRunning] = useState(false);
  const [aiPhase, setAiPhase] = useState('');
  const [aiDone, setAiDone] = useState(0);
  const [aiTotal, setAiTotal] = useState(0);
  const [aiError, setAiError] = useState<string | null>(null);
  const [forceRefingerprint, setForceRefingerprint] = useState(false);
  const stopRef = useRef(false);
  const abortSetRef = useRef<Set<AbortController>>(new Set());

  // Manual link builder state
  const [manualSearch, setManualSearch] = useState('');
  const [manualSelectedIds, setManualSelectedIds] = useState<string[]>([]);
  const [manualSeriesTitle, setManualSeriesTitle] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'warning';
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  const fingerprintedCount = useMemo(
    () => stories.filter((s) => Boolean(s.aiFingerprint)).length,
    [stories]
  );

  const existingSeries = useMemo(() => {
    const map = new Map<string, { title: string; reason?: string; stories: Story[] }>();
    for (const s of stories) {
      if (!s.seriesId) continue;
      const entry = map.get(s.seriesId) || {
        title: s.seriesTitle || s.title,
        reason: s.seriesReason,
        stories: [],
      };
      if (!entry.reason && s.seriesReason) entry.reason = s.seriesReason;
      entry.stories.push(s);
      map.set(s.seriesId, entry);
    }
    return Array.from(map.entries())
      .filter(([, v]) => v.stories.length >= 2)
      .map(([seriesId, v]) => ({
        seriesId,
        title: v.title,
        reason: v.reason,
        stories: v.stories.sort((a, b) => (a.seriesOrder ?? 999) - (b.seriesOrder ?? 999)),
      }))
      .sort((a, b) => b.stories.length - a.stories.length || a.title.localeCompare(b.title));
  }, [stories]);

  const manualCandidates = useMemo(() => {
    const q = manualSearch.trim().toLowerCase();
    const list = stories.filter((s) => {
      if (manualSelectedIds.includes(s.id)) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.author.toLowerCase().includes(q)
      );
    });
    return list.slice(0, 30);
  }, [stories, manualSearch, manualSelectedIds]);

  const needsApiKey = aiSettings.provider !== 'ollama' && !aiSettings.apiKey.trim();

  if (!open) return null;

  const stopAIScan = () => {
    stopRef.current = true;
    abortSetRef.current.forEach((ac) => ac.abort());
    abortSetRef.current.clear();
  };

  const handleRunFastScan = () => {
    const result = detectSeriesGroups(stories, {
      includeContentMatching: includeContentMatch,
    });
    const freshGroups = result.groups.filter((g) => {
      const ids = new Set(g.members.map((m) => m.story.seriesId || ''));
      return !(ids.size === 1 && !ids.has(''));
    });
    setGroups(freshGroups);
    setSelectedGroupIds(new Set(freshGroups.map((g) => g.id)));
    setAmbiguousPairs(result.ambiguousPairs);
    setScanned(true);
    if (freshGroups.length === 0 && result.ambiguousPairs.length === 0) {
      onNotify('No obvious title/URL series found. Try AI Deep Library Scan!', 'info');
    }
  };

  const handleRunAIDeepScan = async () => {
    if (needsApiKey) {
      onNotify('Add your AI API key in Settings first.', 'info');
      return;
    }
    if (stories.length < 2) {
      onNotify('Need at least 2 stories to detect sequels.', 'info');
      return;
    }

    stopRef.current = false;
    setAiRunning(true);
    setAiError(null);
    setScanned(true);

    // Working copy so Phase 2 immediately sees freshly computed fingerprints
    const workingStories = stories.map((s) => ({ ...s }));
    const storyMap = new Map(workingStories.map((s) => [s.id, s]));

    try {
      // PHASE 1: Batch AI Fingerprinting (10 stories per call, permanently cached in IndexedDB!)
      const needFp = forceRefingerprint
        ? workingStories
        : workingStories.filter((s) => !s.aiFingerprint);

      if (needFp.length > 0) {
        const chunkSize = 10;
        const fpChunks: Story[][] = [];
        for (let i = 0; i < needFp.length; i += chunkSize) {
          fpChunks.push(needFp.slice(i, i + chunkSize));
        }
        setAiPhase(`Phase 1/2: Reading stories (${needFp.length} to fingerprint)...`);
        setAiDone(0);
        setAiTotal(fpChunks.length);

        let cursor = 0;
        let doneChunks = 0;

        const fpWorker = async () => {
          while (!stopRef.current) {
            const idx = cursor++;
            if (idx >= fpChunks.length) break;
            const chunk = fpChunks[idx];
            const ac = new AbortController();
            abortSetRef.current.add(ac);
            try {
              const resp = await fetch('/api/ai/series-fingerprint', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: ac.signal,
                body: JSON.stringify({
                  provider: aiSettings.provider,
                  baseUrl: aiSettings.baseUrl,
                  apiKey: aiSettings.apiKey,
                  model: aiSettings.activeModel,
                  stories: chunk.map((s) => ({
                    id: s.id,
                    title: s.title,
                    author: s.author,
                    preview: s.aiPreview || s.excerpt,
                    opening: s.content.slice(0, 950),
                    ending: s.content.slice(-850),
                  })),
                }),
              });
              const data = await resp.json();
              if (!resp.ok) throw new Error(data.error || 'Fingerprinting failed.');
              const fps = Array.isArray(data.fingerprints) ? (data.fingerprints as Array<StoryAIFingerprint & { id: string }>) : [];
              for (const fp of fps) {
                const target = storyMap.get(fp.id);
                if (!target) continue;
                const record: StoryAIFingerprint = {
                  characters: fp.characters || [],
                  setting: fp.setting || '',
                  plotHook: fp.plotHook || '',
                  endsOpen: Boolean(fp.endsOpen),
                  startsAsContinuation: Boolean(fp.startsAsContinuation),
                  linkClues: fp.linkClues || [],
                  fingerprintedAt: fp.fingerprintedAt || Date.now(),
                };
                target.aiFingerprint = record;
                await archivistDB.updateStoryMeta(fp.id, { aiFingerprint: record });
              }
            } catch (err) {
              if (!stopRef.current) {
                setAiError(err instanceof Error ? err.message : 'Fingerprint batch failed.');
              }
            } finally {
              abortSetRef.current.delete(ac);
              doneChunks++;
              setAiDone(doneChunks);
            }
          }
        };

        await Promise.all([fpWorker(), ...(fpChunks.length > 1 ? [fpWorker()] : [])]);
        await onRefreshStories();
      }

      if (stopRef.current) {
        onNotify('Paused Phase 1 — all finished story fingerprints are saved!', 'info');
        return;
      }

      // PHASE 2: Build high-recall clusters across the whole library & judge with AI
      const batches = buildAICandidateBatches(workingStories, 16);
      const discovered: DetectedSeriesGroup[] = [];
      const seenGroupSigs = new Set<string>();

      // Include high-confidence deterministic Title/URL matches right away
      const localRes = detectSeriesGroups(workingStories, { includeContentMatching: false });
      for (const g of localRes.groups) {
        const ids = new Set(g.members.map((m) => m.story.seriesId || ''));
        if (ids.size === 1 && !ids.has('')) continue;
        const sig = g.members.map((m) => m.story.id).sort().join('|');
        if (!seenGroupSigs.has(sig)) {
          seenGroupSigs.add(sig);
          discovered.push(g);
        }
      }

      if (batches.length > 0) {
        setAiPhase(`Phase 2/2: Comparing ${batches.length} candidate clusters with AI...`);
        setAiDone(0);
        setAiTotal(batches.length);

        let cursor = 0;
        let doneBatches = 0;

        const judgeWorker = async () => {
          while (!stopRef.current) {
            const idx = cursor++;
            if (idx >= batches.length) break;
            const batch = batches[idx];
            const ac = new AbortController();
            abortSetRef.current.add(ac);
            try {
              const resp = await fetch('/api/ai/discover-series', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: ac.signal,
                body: JSON.stringify({
                  provider: aiSettings.provider,
                  baseUrl: aiSettings.baseUrl,
                  apiKey: aiSettings.apiKey,
                  model: aiSettings.activeModel,
                  stories: batch.map((s) => ({
                    id: s.id,
                    title: s.title,
                    author: s.author,
                    url: s.sourceUrls?.[0] || '',
                    characters: s.aiFingerprint?.characters || [],
                    setting: s.aiFingerprint?.setting || '',
                    plotHook: s.aiFingerprint?.plotHook || s.aiPreview || '',
                    linkClues: s.aiFingerprint?.linkClues || [],
                    endsOpen: Boolean(s.aiFingerprint?.endsOpen),
                    startsAsContinuation: Boolean(s.aiFingerprint?.startsAsContinuation),
                    opening: s.content.slice(0, 480),
                    ending: s.content.slice(-480),
                  })),
                }),
              });
              const data = await resp.json();
              if (!resp.ok) throw new Error(data.error || 'Discovery request failed.');
              const rawGroups = Array.isArray(data.groups) ? data.groups : [];
              for (const g of rawGroups) {
                const members = (Array.isArray(g.members) ? g.members : [])
                  .map((m: { storyId: string; order: number; label: string }, mIdx: number) => {
                    const st = storyMap.get(m.storyId);
                    if (!st) return null;
                    return {
                      story: st,
                      order: Number(m.order) || mIdx + 1,
                      label: m.label || `Part ${mIdx + 1}`,
                      confidenceScore: Number(g.confidence) || 85,
                    };
                  })
                  .filter(Boolean) as DetectedSeriesGroup['members'];

                if (members.length < 2) continue;
                const linkedSet = new Set(members.map((m) => m.story.seriesId || ''));
                if (linkedSet.size === 1 && !linkedSet.has('')) continue;

                const sig = members.map((m) => m.story.id).sort().join('|');
                if (seenGroupSigs.has(sig)) continue;
                seenGroupSigs.add(sig);

                discovered.push({
                  id: generateUUID(),
                  seriesTitle: String(g.seriesTitle || members[0].story.title).slice(0, 120),
                  reason: 'ai',
                  confidence: (Number(g.confidence) || 0) >= 85 ? 'high' : 'medium',
                  confidenceScore: Number(g.confidence) || 85,
                  aiReason: String(g.reason || ''),
                  members: members.sort((a, b) => a.order - b.order),
                });
              }
            } catch (err) {
              if (!stopRef.current) {
                setAiError(err instanceof Error ? err.message : 'Cluster comparison failed.');
              }
            } finally {
              abortSetRef.current.delete(ac);
              doneBatches++;
              setAiDone(doneBatches);
            }
          }
        };

        await Promise.all([judgeWorker(), ...(batches.length > 1 ? [judgeWorker()] : [])]);
      }

      discovered.sort(
        (a, b) =>
          (b.confidenceScore || 90) - (a.confidenceScore || 90) ||
          b.members.length - a.members.length
      );
      setGroups(discovered);
      setSelectedGroupIds(new Set(discovered.map((g) => g.id)));
      setAmbiguousPairs([]);
      onNotify(
        discovered.length > 0
          ? `AI found ${discovered.length} series & sequel chains! Review below before linking.`
          : 'AI scan finished — no new hidden sequels found.',
        discovered.length > 0 ? 'success' : 'info'
      );
    } finally {
      setAiRunning(false);
      setAiPhase('');
    }
  };

  const handleMoveDetectedMember = (groupId: string, idx: number, dir: -1 | 1) => {
    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== groupId) return g;
        const target = idx + dir;
        if (target < 0 || target >= g.members.length) return g;
        const nextMembers = [...g.members];
        const tmp = nextMembers[idx];
        nextMembers[idx] = nextMembers[target];
        nextMembers[target] = tmp;
        return {
          ...g,
          members: nextMembers.map((m, i) => ({ ...m, order: i + 1, label: `Part ${i + 1}` })),
        };
      })
    );
  };

  const handleRemoveDetectedMember = (groupId: string, storyId: string) => {
    setGroups((prev) =>
      prev
        .map((g) => {
          if (g.id !== groupId) return g;
          const nextMembers = g.members
            .filter((m) => m.story.id !== storyId)
            .map((m, i) => ({ ...m, order: i + 1, label: `Part ${i + 1}` }));
          return { ...g, members: nextMembers };
        })
        .filter((g) => g.members.length >= 2)
    );
  };

  const handleRenameDetectedGroup = (groupId: string, newTitle: string) => {
    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, seriesTitle: newTitle } : g))
    );
  };

  const handleApplySelected = async () => {
    const chosen = groups.filter((g) => selectedGroupIds.has(g.id));
    if (chosen.length === 0) return;
    setApplying(true);
    try {
      for (const g of chosen) {
        const seriesId = g.members.find((m) => m.story.seriesId)?.story.seriesId || generateUUID();
        for (let i = 0; i < g.members.length; i++) {
          const m = g.members[i];
          await archivistDB.updateStoryMeta(m.story.id, {
            seriesId,
            seriesTitle: g.seriesTitle.trim() || m.story.title,
            seriesOrder: i + 1,
            seriesLabel: m.label || `Part ${i + 1}`,
            seriesReason: g.aiReason || undefined,
            seriesConfidence: g.confidenceScore || undefined,
          });
        }
      }
      await onRefreshStories();
      setGroups((prev) => prev.filter((g) => !selectedGroupIds.has(g.id)));
      setSelectedGroupIds(new Set());
      onNotify(`Linked ${chosen.length} multi-part series.`, 'success');
      setTab('linked');
    } finally {
      setApplying(false);
    }
  };

  const handleVerifyPairWithAI = async (pair: AmbiguousSeriesPair) => {
    if (needsApiKey) {
      onNotify('Add your AI API key in Settings to use AI verification.', 'info');
      return;
    }
    const key = `${pair.storyA.id}:${pair.storyB.id}`;
    setVerifyingKey(key);
    try {
      const resp = await fetch('/api/ai/verify-series', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: aiSettings.provider,
          baseUrl: aiSettings.baseUrl,
          apiKey: aiSettings.apiKey,
          model: aiSettings.activeModel,
          storyA: {
            title: pair.storyA.title,
            author: pair.storyA.author,
            opening: pair.storyA.content.slice(0, 700),
            ending: pair.storyA.content.slice(-900),
          },
          storyB: {
            title: pair.storyB.title,
            author: pair.storyB.author,
            opening: pair.storyB.content.slice(0, 900),
            ending: pair.storyB.content.slice(-700),
          },
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Verification failed.');

      setAmbiguousPairs((prev) => prev.filter((p) => `${p.storyA.id}:${p.storyB.id}` !== key));

      if (data.sameSeries) {
        const first = data.order === 'B_FIRST' ? pair.storyB : pair.storyA;
        const second = data.order === 'B_FIRST' ? pair.storyA : pair.storyB;
        const seriesId = first.seriesId || second.seriesId || generateUUID();
        const seriesTitle = data.seriesTitle || first.seriesTitle || first.title;
        await archivistDB.updateStoryMeta(first.id, {
          seriesId,
          seriesTitle,
          seriesOrder: 1,
          seriesLabel: 'Part 1',
          seriesReason: data.reason || undefined,
          seriesConfidence: data.confidence || undefined,
        });
        await archivistDB.updateStoryMeta(second.id, {
          seriesId,
          seriesTitle,
          seriesOrder: 2,
          seriesLabel: 'Part 2',
          seriesReason: data.reason || undefined,
          seriesConfidence: data.confidence || undefined,
        });
        await onRefreshStories();
        onNotify(`AI confirmed & linked "${seriesTitle}"!`, 'success');
      } else {
        onNotify(`AI says these are separate stories (${data.confidence}% confidence).`, 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI check failed.', 'error');
    } finally {
      setVerifyingKey(null);
    }
  };

  const handleReorderExisting = async (seriesStories: Story[], idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= seriesStories.length) return;
    const reordered = [...seriesStories];
    const tmp = reordered[idx];
    reordered[idx] = reordered[target];
    reordered[target] = tmp;
    for (let i = 0; i < reordered.length; i++) {
      await archivistDB.updateStoryMeta(reordered[i].id, {
        seriesOrder: i + 1,
        seriesLabel: `Part ${i + 1}`,
      });
    }
    await onRefreshStories();
  };

  const handleRemoveExistingPart = async (story: Story) => {
    await archivistDB.updateStoryMeta(story.id, {
      seriesId: undefined,
      seriesTitle: undefined,
      seriesOrder: undefined,
      seriesLabel: undefined,
      seriesReason: undefined,
      seriesConfidence: undefined,
    });
    await onRefreshStories();
    onNotify(`Removed "${story.title}" from series.`, 'info');
  };

  const handleUnlinkSeries = async (seriesId: string) => {
    const members = stories.filter((s) => s.seriesId === seriesId);
    for (const s of members) {
      await archivistDB.updateStoryMeta(s.id, {
        seriesId: undefined,
        seriesTitle: undefined,
        seriesOrder: undefined,
        seriesLabel: undefined,
        seriesReason: undefined,
        seriesConfidence: undefined,
      });
    }
    await onRefreshStories();
    onNotify('Unlinked series parts.', 'info');
  };

  const handleCreateManualSeries = async () => {
    if (manualSelectedIds.length < 2) {
      onNotify('Select at least 2 stories to link.', 'info');
      return;
    }
    const chosen = manualSelectedIds
      .map((id) => stories.find((s) => s.id === id))
      .filter(Boolean) as Story[];
    const seriesId = generateUUID();
    const title = manualSeriesTitle.trim() || chosen[0].title;
    for (let i = 0; i < chosen.length; i++) {
      await archivistDB.updateStoryMeta(chosen[i].id, {
        seriesId,
        seriesTitle: title,
        seriesOrder: i + 1,
        seriesLabel: `Part ${i + 1}`,
        seriesReason: 'Manually linked',
      });
    }
    await onRefreshStories();
    setManualSelectedIds([]);
    setManualSeriesTitle('');
    setTab('linked');
    onNotify(`Manually linked "${title}" (${chosen.length} parts).`, 'success');
  };

  const reasonBadge = (g: DetectedSeriesGroup) => {
    if (g.reason === 'ai') return `AI Match${g.confidenceScore ? ` · ${g.confidenceScore}%` : ''}`;
    if (g.reason === 'url') return 'URL Sequence';
    if (g.reason === 'title') return 'Title Match';
    if (g.reason === 'mixed') return 'Title + URL';
    return 'Shared Characters';
  };

  const aiPct = aiTotal > 0 ? Math.min(100, Math.round((aiDone / aiTotal) * 100)) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-[2px] p-0 sm:p-4 animate-fade-in"
      onClick={() => {
        if (!aiRunning) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#121214] border-t sm:border border-[#2a2a30] rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden animate-slide-up pb-safe"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222226]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#221902] border border-[#f5b800]/40 flex items-center justify-center">
              <Layers className="w-4 h-4 text-[#f5b800]" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Multi-Part Series &amp; Sequels</h3>
              <p className="text-[11px] text-zinc-400">
                AI reads your library to discover hidden chapters &amp; sequels even with no &quot;Part 1&quot;
              </p>
            </div>
          </div>
          <button
            disabled={aiRunning}
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-white disabled:opacity-30"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 border-b border-[#222226]">
          <button
            type="button"
            disabled={aiRunning}
            onClick={() => setTab('scan')}
            className={`py-3 text-xs font-bold border-b-2 transition-colors ${
              tab === 'scan'
                ? 'border-[#f5b800] text-[#f5b800]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Discover
          </button>
          <button
            type="button"
            disabled={aiRunning}
            onClick={() => setTab('linked')}
            className={`py-3 text-xs font-bold border-b-2 transition-colors ${
              tab === 'linked'
                ? 'border-[#f5b800] text-[#f5b800]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Linked ({existingSeries.length})
          </button>
          <button
            type="button"
            disabled={aiRunning}
            onClick={() => setTab('manual')}
            className={`py-3 text-xs font-bold border-b-2 transition-colors ${
              tab === 'manual'
                ? 'border-[#f5b800] text-[#f5b800]'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Link Manually
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'scan' && (
            <>
              {/* AI Full-Library Deep Scan Card */}
              <div className="p-4 rounded-xl bg-gradient-to-br from-[#221902] to-[#151518] border border-[#c99600]/55 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#f5b800] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      AI Deep Library Sequel Discovery
                    </div>
                    <p className="text-[11px] text-zinc-300 mt-1 leading-relaxed">
                      Reads every story&apos;s opening, ending, characters &amp; unique clues, compares related candidates across the <strong className="text-white">entire library</strong> (even with blank authors &amp; zero &quot;Part 1&quot; titles), and orders genuine sequels automatically.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span className="tabular-nums">
                    Fingerprinted: <strong className="text-zinc-200">{fingerprintedCount} / {stories.length}</strong>
                  </span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={forceRefingerprint}
                      onChange={(e) => setForceRefingerprint(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#f5b800]"
                    />
                    Re-read all
                  </label>
                </div>

                {aiRunning ? (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#facc15] font-semibold flex items-center gap-1.5 truncate">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span className="truncate">{aiPhase}</span>
                      </span>
                      <span className="text-zinc-300 tabular-nums shrink-0 ml-2">
                        {aiDone}/{aiTotal} ({aiPct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-black/60 overflow-hidden border border-[#f5b800]/30">
                      <div
                        className="h-full bg-[#f5b800] transition-all duration-200"
                        style={{ width: `${aiPct}%` }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={stopAIScan}
                      className="w-full h-9 rounded-lg bg-red-600/90 hover:bg-red-600 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop &amp; Keep Cached Fingerprints
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={needsApiKey}
                    onClick={handleRunAIDeepScan}
                    className="w-full h-10 rounded-xl bg-[#f5b800] text-black text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-[#facc15] disabled:opacity-40"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {needsApiKey ? 'Add AI API Key in Settings First' : `Run AI Deep Scan (${stories.length} stories)`}
                  </button>
                )}

                {aiError && (
                  <div className="p-2.5 rounded-lg bg-[#251212] border border-red-500/35 text-[11px] text-red-200">
                    Last notice: {aiError}
                  </div>
                )}
              </div>

              {/* Fast Offline Scan Card */}
              <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-200">Fast Offline Scan (No API)</span>
                  <button
                    type="button"
                    disabled={aiRunning}
                    onClick={handleRunFastScan}
                    className="px-3 py-1.5 rounded-lg bg-[#27272c] hover:bg-[#323239] text-zinc-100 text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Link2 className="w-3 h-3" />
                    Scan Titles &amp; URLs
                  </button>
                </div>
                <label className="flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeContentMatch}
                    onChange={(e) => setIncludeContentMatch(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#f5b800]"
                  />
                  <span>Also match same-author shared character names</span>
                </label>
              </div>

              {scanned && !aiRunning && groups.length === 0 && ambiguousPairs.length === 0 && (
                <p className="text-center text-xs text-zinc-500 py-6">
                  No new unlinked multi-part series were found.
                </p>
              )}

              {groups.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#f5b800]">
                      Detected Series ({groups.length}) — Review &amp; Reorder Before Linking
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedGroupIds.size === groups.length) setSelectedGroupIds(new Set());
                        else setSelectedGroupIds(new Set(groups.map((g) => g.id)));
                      }}
                      className="text-zinc-400 hover:text-white underline shrink-0"
                    >
                      {selectedGroupIds.size === groups.length ? 'Unselect all' : 'Select all'}
                    </button>
                  </div>
                  {groups.map((g) => {
                    const checked = selectedGroupIds.has(g.id);
                    return (
                      <div
                        key={g.id}
                        className={`p-3.5 rounded-xl border space-y-2.5 transition-colors ${
                          checked
                            ? 'bg-[#1f1906] border-[#f5b800]/60'
                            : 'bg-[#161619] border-[#26262a]'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedGroupIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(g.id)) next.delete(g.id);
                                else next.add(g.id);
                                return next;
                              })
                            }
                            className="w-4 h-4 mt-1.5 accent-[#f5b800] rounded shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <input
                                type="text"
                                value={g.seriesTitle}
                                onChange={(e) => handleRenameDetectedGroup(g.id, e.target.value)}
                                className="flex-1 min-w-[160px] bg-black/40 border border-[#3a3520] rounded-lg px-2.5 py-1 text-xs font-bold text-white focus:outline-none focus:border-[#f5b800]"
                              />
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                                  g.reason === 'ai'
                                    ? 'bg-[#f5b800]/20 text-[#facc15] border border-[#f5b800]/40'
                                    : 'bg-white/10 text-zinc-300'
                                }`}
                              >
                                {reasonBadge(g)}
                              </span>
                            </div>
                            {g.aiReason && (
                              <p className="text-[11px] text-amber-100/80 leading-relaxed">
                                {g.aiReason}
                              </p>
                            )}
                            <ol className="space-y-1 pt-0.5">
                              {g.members.map((m, idx) => (
                                <li
                                  key={m.story.id}
                                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/35 text-xs text-zinc-200"
                                >
                                  <span className="text-[#facc15] font-bold shrink-0 tabular-nums text-[11px]">
                                    {m.label}
                                  </span>
                                  <span className="truncate flex-1">{m.story.title}</span>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => handleMoveDetectedMember(g.id, idx, -1)}
                                    className="p-0.5 text-zinc-500 hover:text-white disabled:opacity-25"
                                    title="Move earlier"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === g.members.length - 1}
                                    onClick={() => handleMoveDetectedMember(g.id, idx, 1)}
                                    className="p-0.5 text-zinc-500 hover:text-white disabled:opacity-25"
                                    title="Move later"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingConfirm({
                                        title: 'Remove from detected group?',
                                        message: `Remove "${m.story.title}" from this suggested series group?`,
                                        confirmLabel: 'Remove',
                                        tone: 'danger',
                                        onConfirm: () => handleRemoveDetectedMember(g.id, m.story.id),
                                      })
                                    }
                                    className="p-0.5 text-zinc-500 hover:text-red-300"
                                    title="Remove from group"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </li>
                              ))}
                            </ol>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {ambiguousPairs.length > 0 && (
                <div className="space-y-2.5 pt-2">
                  <div className="text-xs font-bold text-sky-400 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    Possible Matches ({ambiguousPairs.length}) — Check with AI before linking
                  </div>
                  {ambiguousPairs.map((pair) => {
                    const key = `${pair.storyA.id}:${pair.storyB.id}`;
                    const busy = verifyingKey === key;
                    return (
                      <div
                        key={key}
                        className="p-3.5 rounded-xl bg-[#161619] border border-[#2a2a32] space-y-2"
                      >
                        <div className="text-xs text-white font-semibold truncate">
                          • {pair.storyA.title}
                        </div>
                        <div className="text-xs text-white font-semibold truncate">
                          • {pair.storyB.title}
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[11px] text-zinc-400 truncate">{pair.reason}</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleVerifyPairWithAI(pair)}
                            className="shrink-0 px-3 py-1.5 rounded-lg bg-[#221902] border border-[#c99600]/60 text-[#f5b800] text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                            Verify with AI
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {tab === 'linked' &&
            (existingSeries.length === 0 ? (
              <div className="text-center py-10 space-y-2 text-zinc-500">
                <Layers className="w-8 h-8 mx-auto opacity-40" />
                <p className="text-sm">No linked series yet.</p>
                <button
                  type="button"
                  onClick={() => setTab('scan')}
                  className="text-xs text-[#f5b800] underline font-semibold"
                >
                  Run AI Deep Library Scan
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {existingSeries.map((ser) => (
                  <div
                    key={ser.seriesId}
                    className="p-4 rounded-xl bg-[#161619] border border-[#26262a] space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">{ser.title}</div>
                        <div className="text-[11px] text-zinc-400 tabular-nums">
                          {ser.stories.length} linked parts
                          {ser.reason ? ` · ${ser.reason}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: 'Unlink entire series?',
                            message: `Unlink all ${ser.stories.length} parts of "${ser.title}"? The stories themselves will NOT be deleted.`,
                            confirmLabel: 'Unlink Series',
                            tone: 'danger',
                            onConfirm: () => handleUnlinkSeries(ser.seriesId),
                          })
                        }
                        className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#1d1d22] border border-[#2f2f37] text-[11px] text-zinc-300 hover:text-red-300 hover:border-red-500/40 flex items-center gap-1"
                      >
                        <Unlink className="w-3 h-3" /> Unlink
                      </button>
                    </div>
                    <div className="space-y-1">
                      {ser.stories.map((st, idx) => (
                        <div
                          key={st.id}
                          className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#111113]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenStory(st);
                            }}
                            className="flex items-center gap-2 text-xs text-zinc-200 hover:text-[#facc15] flex-1 min-w-0 text-left"
                          >
                            <span className="text-[#facc15] font-bold shrink-0 tabular-nums">
                              {st.seriesLabel || `Part ${idx + 1}`}
                            </span>
                            <span className="truncate flex-1">{st.title}</span>
                            <BookOpen className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleReorderExisting(ser.stories, idx, -1)}
                            className="p-1 text-zinc-500 hover:text-white disabled:opacity-25"
                            title="Move earlier"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === ser.stories.length - 1}
                            onClick={() => handleReorderExisting(ser.stories, idx, 1)}
                            className="p-1 text-zinc-500 hover:text-white disabled:opacity-25"
                            title="Move later"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({
                                title: 'Remove part from series?',
                                message: `Unlink "${st.title}" from "${ser.title}"? The story will stay in your library.`,
                                confirmLabel: 'Remove Part',
                                tone: 'danger',
                                onConfirm: () => handleRemoveExistingPart(st),
                              })
                            }
                            className="p-1 text-zinc-500 hover:text-red-300"
                            title="Remove this part"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}

          {tab === 'manual' && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                  Series Name
                </label>
                <input
                  type="text"
                  value={manualSeriesTitle}
                  onChange={(e) => setManualSeriesTitle(e.target.value)}
                  placeholder="Optional (defaults to Part 1 title)..."
                  className="w-full h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                />
              </div>

              {manualSelectedIds.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-[#f5b800]">
                    Selected Parts in Reading Order ({manualSelectedIds.length})
                  </div>
                  {manualSelectedIds.map((id, idx) => {
                    const st = stories.find((x) => x.id === id);
                    if (!st) return null;
                    return (
                      <div
                        key={id}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#221902] border border-[#f5b800]/40 text-xs text-white"
                      >
                        <span className="text-[#facc15] font-bold tabular-nums shrink-0">
                          Part {idx + 1}
                        </span>
                        <span className="truncate flex-1">{st.title}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingConfirm({
                              title: 'Remove from selection?',
                              message: `Remove "${st.title}" from your manual series list?`,
                              confirmLabel: 'Remove',
                              tone: 'danger',
                              onConfirm: () =>
                                setManualSelectedIds((prev) => prev.filter((x) => x !== id)),
                            })
                          }
                          className="text-zinc-400 hover:text-red-300"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-2">
                <input
                  type="text"
                  value={manualSearch}
                  onChange={(e) => setManualSearch(e.target.value)}
                  placeholder="Search stories to add to this series..."
                  className="w-full h-10 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                />
                <div className="space-y-1 max-h-60 overflow-y-auto">
                  {manualCandidates.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setManualSelectedIds((prev) => [...prev, s.id])}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#161619] hover:bg-[#1e1e23] text-left text-xs text-zinc-200"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{s.title}</div>
                        {s.author && <div className="text-[10px] text-zinc-500 truncate">{s.author}</div>}
                      </div>
                      <Plus className="w-4 h-4 text-[#f5b800] shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {tab === 'scan' && groups.length > 0 && !aiRunning && (
          <div className="px-5 py-4 border-t border-[#222226] bg-[#101012]">
            <button
              type="button"
              disabled={selectedGroupIds.size === 0 || applying}
              onClick={handleApplySelected}
              className="w-full h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 hover:bg-[#facc15]"
            >
              {applying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              Link {selectedGroupIds.size} Selected Series
            </button>
          </div>
        )}

        {tab === 'manual' && (
          <div className="px-5 py-4 border-t border-[#222226] bg-[#101012]">
            <button
              type="button"
              disabled={manualSelectedIds.length < 2}
              onClick={handleCreateManualSeries}
              className="w-full h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 hover:bg-[#facc15]"
            >
              <Link2 className="w-4 h-4" />
              Link {manualSelectedIds.length} Selected Parts
            </button>
          </div>
        )}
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
