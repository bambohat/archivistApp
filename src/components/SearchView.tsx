import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Search,
  Sparkles,
  Tag,
  Zap,
  X,
  Loader2,
  BookOpen,
  Download,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  AISettings,
  IndexStats,
  SearchHit,
  SearchMode,
  Story,
} from '../types/archive';
import { archivistDB } from '../db/database';
import { neuralEmbedder, type NeuralEngineState } from '../search/neuralEmbedder';
import { formatWordCount, isMostlyRTL } from '../utils/textTools';

interface SearchViewProps {
  stories: Story[];
  allTags: string[];
  stats: IndexStats | null;
  aiSettings: AISettings;
  onOpenStory: (story: Story, chapterIndex?: number) => void;
  onStatsChanged: () => Promise<void>;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

function renderHighlighted(text: string, terms: string[]): React.ReactNode {
  const valid = terms
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (valid.length === 0) return text;
  const escaped = valid.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const splitRx = new RegExp(`(${escaped.join('|')})`, 'gi');
  const testRx = new RegExp(`^(?:${escaped.join('|')})$`, 'i');
  const parts = text.split(splitRx);
  return parts.map((part, i) =>
    testRx.test(part) ? (
      <mark key={i} className="bg-[#f5b800]/30 text-[#facc15] rounded px-0.5">
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

export const SearchView: React.FC<SearchViewProps> = ({
  stories,
  allTags,
  stats,
  aiSettings,
  onOpenStory,
  onStatsChanged,
  onNotify,
}) => {
  const [mode, setMode] = useState<SearchMode>('deep');
  const [deepQuery, setDeepQuery] = useState('');
  const [boolQuery, setBoolQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagFilterInput, setTagFilterInput] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [lastEngine, setLastEngine] = useState<'neural' | 'lexical' | 'ai-verified' | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [showDebug, setShowDebug] = useState(false);

  const [neuralState, setNeuralState] = useState<NeuralEngineState>(() => neuralEmbedder.getState());
  const [indexingProgress, setIndexingProgress] = useState<{
    storyIndex: number;
    totalStories: number;
    storyTitle: string;
    chunkDone: number;
    chunkTotal: number;
  } | null>(null);
  const [reranking, setReranking] = useState(false);
  const [smartAIMode, setSmartAIMode] = useState(true);
  const [searchStage, setSearchStage] = useState<string | null>(null);
  const [expandedInfo, setExpandedInfo] = useState<{
    intent: string;
    keywords: string[];
    expandedQueries: string[];
  } | null>(null);
  const [nearMissHits, setNearMissHits] = useState<SearchHit[]>([]);
  const [showNearMisses, setShowNearMisses] = useState(false);

  const boolInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return neuralEmbedder.subscribe(setNeuralState);
  }, []);

  const totalStories = stats?.totalStories ?? stories.length;
  const neuralStories = stats?.neuralStories ?? 0;
  const neuralChunks = stats?.neuralChunks ?? 0;
  const needsNeuralIndexing = totalStories > 0 && neuralStories < totalStories;
  const canUseAIRerank =
    aiSettings.provider === 'ollama' ||
    aiSettings.provider === 'gemini' ||
    Boolean(aiSettings.apiKey.trim());

  const insertBoolOperator = (token: string) => {
    const el = boolInputRef.current;
    if (!el) {
      setBoolQuery((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${token} `);
      return;
    }
    const start = el.selectionStart ?? boolQuery.length;
    const end = el.selectionEnd ?? boolQuery.length;
    const insert = token === '"..."' ? '""' : `${token} `;
    const next = boolQuery.slice(0, start) + insert + boolQuery.slice(end);
    setBoolQuery(next);
    setTimeout(() => {
      el.focus();
      const cursor = token === '"..."' ? start + 1 : start + insert.length;
      el.setSelectionRange(cursor, cursor);
    }, 0);
  };

  const handleEnableAndIndexNeural = async () => {
    if (indexingProgress || neuralState.status === 'loading') return;
    setQueryError(null);
    try {
      await neuralEmbedder.ensureLoaded();
      setIndexingProgress({
        storyIndex: 0,
        totalStories: Math.max(1, totalStories),
        storyTitle: 'Starting...',
        chunkDone: 0,
        chunkTotal: 1,
      });
      const res = await archivistDB.indexAllStoriesWithNeural((info) => {
        setIndexingProgress(info);
      });
      await onStatsChanged();
      onNotify(
        `Neural Search ready: indexed ${res.chunksEmbedded} new scene chunks across ${res.storiesProcessed} stories.`,
        'success'
      );
      if (deepQuery.trim()) {
        const searchRes = await archivistDB.semanticSearch(deepQuery);
        setHits(searchRes.hits);
        setLatencyMs(searchRes.latencyMs);
        setLastEngine(searchRes.engine);
        setSearchedOnce(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to enable neural search model.';
      setQueryError(msg);
      onNotify(msg, 'error');
    } finally {
      setIndexingProgress(null);
    }
  };

  type RerankCandidate = {
    storyId: string;
    title: string;
    tags: string[];
    storyIntel: string;
    chapterIndex: number;
    chapterTitle: string;
    snippet: string;
    passages: Array<{ chapterIndex: number; chapterTitle: string; text: string }>;
  };

  type RerankVerdict = {
    storyId: string;
    score: number;
    match: boolean;
    bestPassageIndex?: number;
    reason: string;
  };

  const applyRerankVerdicts = (
    candidates: RerankCandidate[],
    rankings: RerankVerdict[],
    baseHits: SearchHit[],
    highlightTerms: string[]
  ) => {
    const rankMap = new Map(rankings.map((r) => [r.storyId, r]));
    const storyById = new Map(stories.map((s) => [s.id, s]));
    const existingById = new Map(baseHits.map((h) => [h.story.id, h]));

    const strong: SearchHit[] = [];
    const nearMisses: SearchHit[] = [];

    for (const c of candidates) {
      const verdict = rankMap.get(c.storyId);
      if (!verdict || verdict.score < 25) continue;
      const story = storyById.get(c.storyId);
      if (!story) continue;
      const base = existingById.get(c.storyId);

      const pIdx = Math.max(
        0,
        Math.min(
          Math.max(0, c.passages.length - 1),
          (Number(verdict.bestPassageIndex) || 1) - 1
        )
      );
      const winningPassage = c.passages[pIdx] || c.passages[0];
      const isStrong = Boolean(verdict.match) || verdict.score >= 45;

      const hit: SearchHit = {
        story,
        score: Math.max(0.01, Math.min(0.99, verdict.score / 100)),
        matchedIn: isStrong ? ['AI Verified'] : ['Near Miss'],
        excerpt: winningPassage?.text || base?.excerpt || c.snippet,
        highlightTerms: base?.highlightTerms?.length ? base.highlightTerms : highlightTerms.slice(0, 8),
        chapterIndex: winningPassage?.chapterIndex ?? base?.chapterIndex ?? c.chapterIndex,
        chapterTitle: winningPassage?.chapterTitle || base?.chapterTitle || c.chapterTitle,
        source: winningPassage?.chapterTitle === 'Story Intel' ? 'intel' : base?.source,
        engine: 'ai-verified',
        aiReason: verdict.reason,
        matchTier: isStrong ? 'strong' : 'possible',
      };

      if (isStrong) strong.push(hit);
      else nearMisses.push(hit);
    }

    strong.sort((a, b) => b.score - a.score);
    nearMisses.sort((a, b) => b.score - a.score);
    return { strong, nearMisses };
  };

  const runDeepSearch = async () => {
    const q = deepQuery.trim();
    if (!q || searching) return;
    setSearching(true);
    setQueryError(null);
    setExpandedInfo(null);
    setNearMissHits([]);
    setShowNearMisses(false);
    setSearchStage(null);

    try {
      const useSmartAI = smartAIMode && canUseAIRerank;

      if (!useSmartAI) {
        setSearchStage('Searching scenes locally...');
        const res = await archivistDB.semanticSearch(q);
        setHits(res.hits);
        setLatencyMs(res.latencyMs);
        setLastEngine(res.engine);
        setSearchedOnce(true);
        return;
      }

      // STAGE 1: AI Query Expansion (abstract trope/memory -> concrete prose descriptions + keywords)
      let intent = '';
      let expandedQueries: string[] = [];
      let keywords: string[] = [];
      setSearchStage('Expanding query meaning with AI...');
      try {
        const expResp = await fetch('/api/ai/expand-query', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: aiSettings.provider,
            baseUrl: aiSettings.baseUrl,
            apiKey: aiSettings.apiKey,
            model: aiSettings.activeModel,
            query: q,
          }),
        });
        const expData = await expResp.json();
        if (expResp.ok) {
          intent = String(expData.intent || '').trim();
          expandedQueries = Array.isArray(expData.expandedQueries) ? expData.expandedQueries : [];
          keywords = Array.isArray(expData.keywords) ? expData.keywords : [];
          if (intent || expandedQueries.length > 0 || keywords.length > 0) {
            setExpandedInfo({ intent, keywords, expandedQueries });
          }
        }
      } catch {
        // Proceed smoothly with original query if expansion is unavailable
      }

      // STAGE 2: Local Multi-Vector Neural + Expanded Keyword Scan + Top 4 Distinct Passages per story
      setSearchStage('Scanning scenes & Story Intel...');
      const localRes = await archivistDB.semanticSearchMulti([q, ...expandedQueries], keywords, 20);
      setHits(localRes.hits);
      setLatencyMs(localRes.latencyMs);
      setLastEngine(localRes.engine);
      setSearchedOnce(true);

      const candidates = await archivistDB.getCandidatePassagesForRerank(
        q,
        localRes.hits,
        10,
        expandedQueries,
        keywords
      );
      if (candidates.length === 0) return;

      // STAGE 3: Holistic Story-Level AI Semantic Judge
      setSearchStage(`AI judging ${candidates.length} ${candidates.length === 1 ? 'story' : 'stories'}...`);
      const rerankResp = await fetch('/api/ai/rerank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: aiSettings.provider,
          baseUrl: aiSettings.baseUrl,
          apiKey: aiSettings.apiKey,
          model: aiSettings.activeModel,
          query: q,
          intent,
          candidates,
        }),
      });
      const rerankData = await rerankResp.json();
      if (!rerankResp.ok) {
        const msg = rerankData.error || 'AI judge failed — showing local scene matches instead.';
        setQueryError(msg);
        onNotify(msg, 'error');
        return;
      }

      const { strong, nearMisses } = applyRerankVerdicts(
        candidates,
        (rerankData.rankings || []) as RerankVerdict[],
        localRes.hits,
        keywords
      );
      setHits(strong);
      setNearMissHits(nearMisses);
      setShowNearMisses(strong.length === 0 && nearMisses.length > 0);
      setLastEngine('ai-verified');
      setSearchedOnce(true);
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
      setSearchStage(null);
    }
  };

  const handleAIRerank = async () => {
    const q = deepQuery.trim();
    if (!q || reranking) return;
    setReranking(true);
    setQueryError(null);
    setSearchStage('Gathering best scenes...');
    try {
      const candidates = await archivistDB.getCandidatePassagesForRerank(
        q,
        hits,
        10,
        expandedInfo?.expandedQueries || [],
        expandedInfo?.keywords || []
      );
      if (candidates.length === 0) {
        onNotify('No candidate passages available to verify.', 'info');
        return;
      }
      setSearchStage(`AI judging ${candidates.length} ${candidates.length === 1 ? 'story' : 'stories'}...`);
      const resp = await fetch('/api/ai/rerank', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: aiSettings.provider,
          baseUrl: aiSettings.baseUrl,
          apiKey: aiSettings.apiKey,
          model: aiSettings.activeModel,
          query: q,
          intent: expandedInfo?.intent || '',
          candidates,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'AI verification failed.');

      const { strong, nearMisses } = applyRerankVerdicts(
        candidates,
        (data.rankings || []) as RerankVerdict[],
        hits,
        expandedInfo?.keywords || []
      );

      setHits(strong);
      setNearMissHits(nearMisses);
      setShowNearMisses(strong.length === 0 && nearMisses.length > 0);
      setLastEngine('ai-verified');
      setSearchedOnce(true);
      onNotify(
        strong.length > 0
          ? `AI found ${strong.length} matching ${strong.length === 1 ? 'story' : 'stories'}${nearMisses.length ? ` (+${nearMisses.length} near miss)` : ''}.`
          : nearMisses.length > 0
            ? `No strong matches — showing ${nearMisses.length} near ${nearMisses.length === 1 ? 'miss' : 'misses'}.`
            : 'AI found no matching stories among the inspected passages.',
        strong.length > 0 ? 'success' : 'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI verification failed.';
      setQueryError(msg);
      onNotify(msg, 'error');
    } finally {
      setReranking(false);
      setSearchStage(null);
    }
  };

  const runBooleanSearch = async () => {
    if (!boolQuery.trim()) return;
    setSearching(true);
    setQueryError(null);
    try {
      const res = await archivistDB.booleanSearch(boolQuery);
      setHits(res.hits);
      setLatencyMs(res.latencyMs);
      setLastEngine(null);
      setQueryError(res.error || null);
      setSearchedOnce(true);
    } finally {
      setSearching(false);
    }
  };

  const tagResults = useMemo(() => {
    if (selectedTags.length === 0) return [];
    return stories.filter((s) =>
      selectedTags.every(
        (tag) =>
          s.tags.some((t) => t.toLowerCase() === tag.toLowerCase()) ||
          s.genres.some((g) => g.toLowerCase() === tag.toLowerCase())
      )
    );
  }, [stories, selectedTags]);

  const availableTagChoices = useMemo(() => {
    const set = new Set<string>(allTags);
    for (const s of stories) {
      for (const g of s.genres) set.add(g);
    }
    const q = tagFilterInput.trim().toLowerCase();
    return Array.from(set)
      .filter((t) => !selectedTags.includes(t) && (!q || t.toLowerCase().includes(q)))
      .sort((a, b) => a.localeCompare(b));
  }, [allTags, stories, selectedTags, tagFilterInput]);

  return (
    <div className="min-h-screen bg-black pb-24 lg:pb-12 pt-safe">
      <div className="max-w-3xl mx-auto px-4 lg:px-8 pt-5">
        {/* Header matching Screenshots 3, 4, 7 */}
        <header className="flex items-start justify-between gap-3 mb-5">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
              <Brain className="w-6 h-6 text-[#f5b800]" />
              The Archivist
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
              Semantic Vector Search
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={() => setShowDebug((v) => !v)}
              className={`text-xs font-medium px-2.5 py-1.5 rounded-lg transition-colors ${
                showDebug ? 'text-[#f5b800] bg-[#221902]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Debug
            </button>
            <div className="px-3 py-1.5 rounded-xl bg-[#1a1506] border border-[#c99600]/60 text-[#f5b800] text-xs font-bold tabular-nums whitespace-nowrap">
              {totalStories} Stories
            </div>
          </div>
        </header>

        {/* Optional Debug Inspector */}
        {showDebug && stats && (
          <div className="mb-4 p-3.5 rounded-xl bg-[#101012] border border-[#27272a] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
            <div>
              <div className="text-zinc-500">Neural Indexed</div>
              <div className="text-zinc-100 font-semibold">
                {neuralStories}/{totalStories} ({neuralChunks} ch)
              </div>
            </div>
            <div>
              <div className="text-zinc-500">Total Chunks</div>
              <div className="text-zinc-100 font-semibold">{stats.embeddedChunks}</div>
            </div>
            <div>
              <div className="text-zinc-500">FTS Tokens</div>
              <div className="text-zinc-100 font-semibold">{stats.invertedTokens}</div>
            </div>
            <div>
              <div className="text-zinc-500">Last Query</div>
              <div className="text-[#f5b800] font-semibold">
                {latencyMs !== null ? `${latencyMs} ms` : '—'}
              </div>
            </div>
          </div>
        )}

        {/* Segmented 3-Tab Switcher */}
        <div className="grid grid-cols-3 gap-1.5 p-1 border-b border-[#222226] pb-3 mb-6">
          {[
            { id: 'deep' as SearchMode, label: 'Deep Search', icon: Sparkles },
            { id: 'boolean' as SearchMode, label: 'Boolean', icon: Search },
            { id: 'tags' as SearchMode, label: 'Tags', icon: Tag },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setMode(tab.id);
                  setHits([]);
                  setNearMissHits([]);
                  setShowNearMisses(false);
                  setExpandedInfo(null);
                  setSearchedOnce(false);
                  setLastEngine(null);
                  setQueryError(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl text-xs sm:text-sm font-bold transition-colors whitespace-nowrap min-h-[44px] ${
                  active
                    ? 'bg-[#f5b800] text-black'
                    : 'bg-transparent text-zinc-300 hover:bg-[#141416]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* DEEP SEMANTIC SEARCH */}
        {mode === 'deep' && (
          <div className="space-y-4 animate-fade-in">
            <div className="text-center space-y-2 py-1">
              <div className="w-12 h-12 rounded-2xl bg-[#1a1506] border border-[#f5b800]/30 flex items-center justify-center mx-auto mb-2">
                <Brain className="w-7 h-7 text-[#f5b800]" />
              </div>
              <h2 className="text-xl font-bold text-white">Deep Semantic Search</h2>
              <p className="text-sm text-zinc-400">
                Describe a scene, memory, or outcome across English, Arabic, and Chinese
              </p>

              {/* Real Neural Engine Status Card */}
              {neuralState.status === 'loading' || indexingProgress ? (
                <div className="mt-3 p-3.5 rounded-2xl bg-[#1a1506] border border-[#c99600]/50 text-left space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#fde68a] flex items-center gap-2 truncate">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#f5b800]" />
                      {indexingProgress
                        ? `Indexing ${indexingProgress.storyIndex}/${indexingProgress.totalStories}: ${indexingProgress.storyTitle}`
                        : neuralState.statusText || 'Loading multilingual neural model...'}
                    </span>
                    <span className="font-mono text-[#f5b800] shrink-0 tabular-nums">
                      {indexingProgress
                        ? `${indexingProgress.chunkDone}/${indexingProgress.chunkTotal}`
                        : `${neuralState.progress}%`}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-black/50 overflow-hidden">
                    <div
                      className="h-full bg-[#f5b800] rounded-full transition-all duration-300"
                      style={{
                        width: `${
                          indexingProgress
                            ? Math.max(
                                4,
                                Math.round(
                                  (indexingProgress.chunkDone / Math.max(1, indexingProgress.chunkTotal)) * 100
                                )
                              )
                            : Math.max(4, neuralState.progress)
                        }%`,
                      }}
                    />
                  </div>
                </div>
              ) : needsNeuralIndexing || !neuralState.enabled ? (
                <div className="mt-3 p-3.5 rounded-2xl bg-[#141416] border border-[#c99600]/40 text-left space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <Download className="w-4 h-4 text-[#f5b800] shrink-0 mt-0.5" />
                    <div className="text-xs text-zinc-300 leading-relaxed">
                      <span className="font-bold text-white">
                        {neuralState.enabled
                          ? `${totalStories - neuralStories} ${totalStories - neuralStories === 1 ? 'story needs' : 'stories need'} neural indexing`
                          : 'Enable Local Neural Search for real sentence understanding'}
                      </span>
                      <div className="text-zinc-400 mt-0.5">
                        {neuralState.enabled
                          ? 'Embed all chapters & Story Intel summaries locally so vague scene searches are accurate.'
                          : 'Downloads the multilingual MiniLM-L12-v2 model once (~118 MB), caches it offline in your browser, and understands paraphrases across English, Arabic, and Chinese.'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleEnableAndIndexNeural}
                    className="w-full h-10 rounded-xl bg-[#221902] border border-[#c99600] text-[#f5b800] text-xs font-bold hover:bg-[#2c2103] flex items-center justify-center gap-2 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {neuralState.enabled ? `Index ${totalStories - neuralStories} Unindexed ${totalStories - neuralStories === 1 ? 'Story' : 'Stories'}` : 'Enable Neural Search Model'}
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-400 pt-1 tabular-nums">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Neural Model Active · {neuralStories}/{totalStories} stories ({neuralChunks} scenes)
                </div>
              )}

              {queryError && (
                <div className="flex items-start gap-2 text-left text-xs text-red-300 bg-red-500/10 border border-red-500/35 rounded-xl p-3">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{queryError}</span>
                </div>
              )}
            </div>

            <textarea
              value={deepQuery}
              onChange={(e) => setDeepQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) runDeepSearch();
              }}
              placeholder='Describe a scene or outcome (e.g., "the mentor betrays the protagonist at the station" or "قصة عن مخطوطة سرية")...'
              rows={4}
              className="w-full bg-[#19191d] border border-[#2c2c31] rounded-2xl p-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800] leading-relaxed resize-none"
            />

            {canUseAIRerank && (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#121215] border border-[#26262c]">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#f5b800]" />
                    Smart AI Search
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate">
                    {smartAIMode
                      ? 'Expands tropes & judges top 4 scenes per story on click'
                      : 'Local offline neural search only (zero API calls)'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={smartAIMode}
                  onClick={() => setSmartAIMode((v) => !v)}
                  className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                    smartAIMode ? 'bg-[#f5b800]' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-black shadow transform transition-transform ${
                      smartAIMode ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            )}

            <button
              onClick={runDeepSearch}
              disabled={!deepQuery.trim() || searching}
              className={`w-full h-12 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors ${
                deepQuery.trim()
                  ? 'bg-[#f5b800] text-black hover:bg-[#facc15]'
                  : 'bg-[#7d620b] text-black/80 cursor-not-allowed'
              }`}
            >
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : smartAIMode && canUseAIRerank ? <Sparkles className="w-4 h-4" /> : <Brain className="w-4 h-4" />}
              {searching
                ? searchStage || 'Searching Scenes...'
                : smartAIMode && canUseAIRerank
                  ? 'Smart Semantic Search'
                  : 'Semantic Search'}
            </button>
          </div>
        )}

        {/* BOOLEAN / EXACT PHRASE SEARCH */}
        {mode === 'boolean' && (
          <div className="space-y-4 animate-fade-in">
            <p className="text-center text-sm text-zinc-400">
              Exact phrase and keyword matching
            </p>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="text-sm font-bold text-white">Boolean Query</label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {['AND', 'OR', 'NOT', '(', ')', '"..."'].map((op) => (
                  <button
                    key={op}
                    type="button"
                    onClick={() => insertBoolOperator(op)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#1c1c20] border border-[#323238] text-[#f5b800] text-xs font-mono font-semibold hover:border-[#f5b800] transition-colors min-h-[32px]"
                  >
                    {op}
                  </button>
                ))}
              </div>
            </div>

            <input
              ref={boolInputRef}
              type="text"
              value={boolQuery}
              onChange={(e) => setBoolQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && runBooleanSearch()}
              placeholder='Example: "wax-sealed" OR "مكتبة" OR "日志"'
              className="w-full h-12 bg-[#1a1a1e] border border-[#2c2c31] rounded-xl px-4 text-sm font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
            />

            <p className="text-xs text-zinc-400">
              Use quotes for exact phrases, AND/OR/NOT for logic
            </p>

            {queryError && (
              <p className="text-xs text-red-400">{queryError}</p>
            )}

            <button
              onClick={runBooleanSearch}
              disabled={!boolQuery.trim() || searching}
              className="w-full h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#facc15] disabled:opacity-45"
            >
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              Search Library
            </button>
          </div>
        )}

        {/* TAGS FILTER SEARCH */}
        {mode === 'tags' && (
          <div className="space-y-4 animate-fade-in">
            <div className="min-h-[48px] px-3.5 py-2.5 rounded-2xl bg-[#18181c] border border-[#2c2c31] flex flex-wrap items-center gap-2">
              {selectedTags.length === 0 ? (
                <span className="text-sm italic text-zinc-500">No active filters...</span>
              ) : (
                selectedTags.map((t) => (
                  <button
                    key={t}
                    onClick={() => setSelectedTags((prev) => prev.filter((x) => x !== t))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#221902] border border-[#f5b800] text-[#f5b800] text-xs font-medium"
                  >
                    {t} <X className="w-3 h-3" />
                  </button>
                ))
              )}
              {selectedTags.length > 0 && (
                <button
                  onClick={() => setSelectedTags([])}
                  className="ml-auto text-xs text-zinc-400 hover:text-white"
                >
                  Clear all
                </button>
              )}
            </div>

            <input
              type="text"
              value={tagFilterInput}
              onChange={(e) => setTagFilterInput(e.target.value)}
              placeholder="Filter available tags and genres..."
              className="w-full h-11 bg-[#141416] border border-[#28282c] rounded-xl px-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
            />

            <div className="flex flex-wrap gap-2">
              {availableTagChoices.map((tag) => (
                <button
                  key={tag}
                  onClick={() => setSelectedTags((prev) => [...prev, tag])}
                  className="px-3 py-1.5 rounded-full bg-[#151518] border border-[#2b2b31] text-zinc-200 text-xs font-medium hover:border-[#f5b800] hover:text-[#f5b800] transition-colors"
                >
                  + {tag}
                </button>
              ))}
            </div>

            {selectedTags.length > 0 && (
              <div className="pt-4 space-y-3">
                <div className="text-xs text-zinc-400 tabular-nums">
                  {tagResults.length} matching {tagResults.length === 1 ? 'story' : 'stories'}
                </div>
                {tagResults.map((story) => (
                  <button
                    key={story.id}
                    onClick={() => onOpenStory(story)}
                    className="w-full text-left p-4 rounded-2xl bg-[#141416] border border-[#26262a] hover:border-[#f5b800]/50 transition-colors"
                  >
                    <div className="text-base font-bold text-white">{story.title}</div>
                    <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{story.excerpt}</p>
                    <div className="text-[11px] text-zinc-500 mt-2">
                      {story.author || 'Unknown'} · {formatWordCount(story.wordCount)} words
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Search Results (Deep & Boolean) */}
        {mode !== 'tags' && searchedOnce && (
          <div className="mt-8 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
              <div className="flex items-center gap-2">
                <span>
                  {hits.length} {hits.length === 1 ? 'result' : 'results'}
                </span>
                {lastEngine === 'neural' && (
                  <span className="text-emerald-400 inline-flex items-center gap-1">
                    <Zap className="w-3 h-3" /> Neural
                  </span>
                )}
                {lastEngine === 'lexical' && (
                  <span className="text-amber-400">Strict Keyword Fallback</span>
                )}
                {lastEngine === 'ai-verified' && (
                  <span className="text-[#f5b800] inline-flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" /> AI Verified
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                {mode === 'deep' && canUseAIRerank && (
                  <button
                    type="button"
                    onClick={handleAIRerank}
                    disabled={reranking}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#221902] border border-[#c99600]/70 text-[#f5b800] text-[11px] font-bold hover:bg-[#2c2103] disabled:opacity-50"
                  >
                    {reranking ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3 h-3" />
                    )}
                    {reranking ? 'Verifying...' : 'AI Verify & Re-rank'}
                  </button>
                )}
                {latencyMs !== null && <span>{latencyMs} ms locally</span>}
              </div>
            </div>

            {mode === 'deep' && expandedInfo && (
              <div className="p-3 rounded-xl bg-[#111114] border border-[#26262c] space-y-1.5">
                {expandedInfo.intent && (
                  <p className="text-xs text-zinc-300 leading-snug">
                    <span className="text-[#f5b800] font-semibold">AI interpreted:</span>{' '}
                    {expandedInfo.intent}
                  </p>
                )}
                {expandedInfo.keywords.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {expandedInfo.keywords.slice(0, 10).map((kw) => (
                      <span
                        key={kw}
                        className="px-2 py-0.5 rounded-md bg-[#1a1a1f] border border-[#2b2b33] text-[10px] text-zinc-400"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {hits.length === 0 ? (
              <div className="text-center py-10 px-4 rounded-2xl bg-[#101012] border border-[#222226] space-y-2">
                <BookOpen className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-sm text-zinc-300 font-medium">
                  {nearMissHits.length > 0 ? 'No strong matches found' : 'No matching scenes found'}
                </p>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                  {nearMissHits.length > 0
                    ? `Found ${nearMissHits.length} weaker near ${nearMissHits.length === 1 ? 'miss' : 'misses'} below.`
                    : lastEngine === 'lexical' && !neuralState.enabled
                      ? 'Enable Neural Search above to match paraphrased scenes and vague memories, not just exact words.'
                      : 'Try describing the scene differently or enable Smart AI Search to expand concepts across stories.'}
                </p>
              </div>
            ) : (
              hits.map((hit) => {
                const rtl = isMostlyRTL(`${hit.story.title} ${hit.excerpt}`);
                return (
                  <button
                    key={hit.story.id}
                    onClick={() => onOpenStory(hit.story, hit.chapterIndex)}
                    className="w-full text-left p-4 rounded-2xl bg-[#141416] border border-[#26262a] hover:border-[#f5b800]/55 transition-colors space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <h3
                        dir={rtl ? 'rtl' : 'ltr'}
                        className="text-base font-bold text-white leading-snug"
                      >
                        {renderHighlighted(hit.story.title, hit.highlightTerms)}
                      </h3>
                      <span className="text-xs font-semibold text-[#f5b800] tabular-nums shrink-0">
                        {Math.round(hit.score * 100)}%
                      </span>
                    </div>
                    {hit.aiReason && (
                      <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-2.5 py-1.5 leading-snug">
                        {hit.aiReason}
                      </p>
                    )}
                    <p
                      dir={rtl ? 'rtl' : 'ltr'}
                      className="text-sm text-zinc-300 leading-relaxed line-clamp-4"
                    >
                      {renderHighlighted(hit.excerpt, hit.highlightTerms)}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                      <span>{hit.matchedIn.join(', ')}</span>
                      {hit.chapterTitle && (
                        <>
                          <span>·</span>
                          <span className="text-[#d4a017] font-medium truncate max-w-[200px]">
                            {hit.chapterTitle}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span>{formatWordCount(hit.story.wordCount)} words</span>
                    </div>
                  </button>
                );
              })
            )}

            {mode === 'deep' && nearMissHits.length > 0 && (
              <div className="pt-2 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowNearMisses((v) => !v)}
                  className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl bg-[#121215] border border-[#2a2a31] text-xs font-semibold text-zinc-300 hover:border-[#f5b800]/50 transition-colors"
                >
                  <span>
                    {showNearMisses ? 'Hide' : 'Show'} {nearMissHits.length} near{' '}
                    {nearMissHits.length === 1 ? 'miss' : 'misses'}
                  </span>
                  {showNearMisses ? (
                    <ChevronUp className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-zinc-400" />
                  )}
                </button>

                {showNearMisses &&
                  nearMissHits.map((hit) => {
                    const rtl = isMostlyRTL(`${hit.story.title} ${hit.excerpt}`);
                    return (
                      <button
                        key={`near-${hit.story.id}`}
                        onClick={() => onOpenStory(hit.story, hit.chapterIndex)}
                        className="w-full text-left p-4 rounded-2xl bg-[#111114] border border-[#23232a] hover:border-amber-500/45 transition-colors space-y-2 opacity-90"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <h3
                            dir={rtl ? 'rtl' : 'ltr'}
                            className="text-base font-bold text-zinc-200 leading-snug"
                          >
                            {renderHighlighted(hit.story.title, hit.highlightTerms)}
                          </h3>
                          <span className="text-xs font-semibold text-amber-400 tabular-nums shrink-0">
                            {Math.round(hit.score * 100)}%
                          </span>
                        </div>
                        {hit.aiReason && (
                          <p className="text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5 leading-snug">
                            Possible match: {hit.aiReason}
                          </p>
                        )}
                        <p
                          dir={rtl ? 'rtl' : 'ltr'}
                          className="text-sm text-zinc-400 leading-relaxed line-clamp-3"
                        >
                          {renderHighlighted(hit.excerpt, hit.highlightTerms)}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
                          <span>Near Miss</span>
                          {hit.chapterTitle && (
                            <>
                              <span>·</span>
                              <span className="text-[#c99600] font-medium truncate max-w-[200px]">
                                {hit.chapterTitle}
                              </span>
                            </>
                          )}
                          <span>·</span>
                          <span>{formatWordCount(hit.story.wordCount)} words</span>
                        </div>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
