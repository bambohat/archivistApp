import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Minus,
  Play,
  Square,
  Pause,
  Loader2,
  Check,
  AlertCircle,
  Trash2,
  Sparkles,
  Settings2,
  Pencil,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Zap,
  RotateCcw,
  Sun,
  Smartphone,
} from 'lucide-react';
import type { AISettings, Story, TaggingProfile } from '../types/archive';
import { archivistDB } from '../db/database';
import { endingDisplayLabel, endingValueToId } from '../utils/tagTaxonomy';
import {
  isJobActiveStatus,
  loadTargetedDraft,
  prepareBgStoryText,
  saveTargetedDraft,
  type BgTargetedStoryWork,
  type BgUploadItem,
  type PersistedBgJobState,
} from '../utils/backgroundJobs';
import type { StartBgJobParams } from '../hooks/useBackgroundJobs';

type TargetCat = 'tags' | 'genres' | 'intensities' | 'endings';

export interface BgJobsController {
  jobState: PersistedBgJobState | null;
  uploadingProgress: { sent: number; total: number } | null;
  wakeLockActive: boolean;
  toggleWakeLock: () => Promise<void>;
  startBackgroundJob: (params: StartBgJobParams) => Promise<boolean>;
  pauseJob: () => Promise<void>;
  resumeJob: () => Promise<void>;
  cancelJob: () => Promise<void>;
  clearJob: () => void;
}

interface TargetedUpdateTabProps {
  stories: Story[];
  aiSettings: AISettings;
  taggingProfile: TaggingProfile;
  bgJobs: BgJobsController;
  onChangeTaggingProfile: (next: TaggingProfile) => void;
  onRefreshStories: () => Promise<void>;
  onOpenSettings: () => void;
  onCloseModal: () => void;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
  onRequestConfirm: (opts: {
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'warning';
    requireAcknowledge?: boolean;
    onConfirm: () => void | Promise<void>;
  }) => void;
}

function parseBatchInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const cleaned = part.trim().replace(/^#+/, '').replace(/\s+/g, ' ');
    if (!cleaned || cleaned.length > 60) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function mergeUniqueStrings(base: string[], additions: string[]): string[] {
  const seen = new Set(base.map((x) => x.toLowerCase()));
  const next = [...base];
  for (const item of additions) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      next.push(item);
    }
  }
  return next;
}

function normalizeKey(s: string | null | undefined): string {
  return String(s || '').trim().toLowerCase();
}

function storyEndingLabel(story: Story): string {
  return story.endingType ? endingDisplayLabel(story.endingType) : '';
}

const CAT_META: Record<
  TargetCat,
  {
    label: string;
    placeholder: string;
    canonicalField: 'canonicalTags' | 'canonicalGenres' | 'canonicalIntensities' | 'canonicalEndings';
    defField: 'tagDefinitions' | 'genreDefinitions' | 'intensityDefinitions' | 'endingDefinitions';
  }
> = {
  tags: {
    label: 'Tags',
    placeholder:
      'Paste tags (one per line or comma-separated):\nFeminization\nToilet slave\nCastration\nBallbusting\nPiss drinking',
    canonicalField: 'canonicalTags',
    defField: 'tagDefinitions',
  },
  genres: {
    label: 'Genres',
    placeholder: 'e.g. Dark Romance, Thriller, Slice of Life',
    canonicalField: 'canonicalGenres',
    defField: 'genreDefinitions',
  },
  intensities: {
    label: 'Intensity',
    placeholder: 'e.g. Extreme, Heavy, Soft',
    canonicalField: 'canonicalIntensities',
    defField: 'intensityDefinitions',
  },
  endings: {
    label: 'Ending',
    placeholder: 'e.g. Permanent, Free, Bad End, Bittersweet',
    canonicalField: 'canonicalEndings',
    defField: 'endingDefinitions',
  },
};

export const TargetedUpdateTab: React.FC<TargetedUpdateTabProps> = ({
  stories,
  aiSettings,
  taggingProfile,
  bgJobs,
  onChangeTaggingProfile,
  onRefreshStories,
  onOpenSettings,
  onCloseModal,
  onNotify,
  onRequestConfirm,
}) => {
  const initialDraft = useMemo(() => loadTargetedDraft(), []);
  const [cat, setCat] = useState<TargetCat>('tags');

  // Target lists for Add (persisted in localStorage!)
  const [addTags, setAddTags] = useState<string[]>(() => initialDraft?.addTags || []);
  const [addGenres, setAddGenres] = useState<string[]>(() => initialDraft?.addGenres || []);
  const [addIntensities, setAddIntensities] = useState<string[]>(() => initialDraft?.addIntensities || []);
  const [addEndings, setAddEndings] = useState<string[]>(() => initialDraft?.addEndings || []);

  // Target lists for Remove (persisted in localStorage!)
  const [remTags, setRemTags] = useState<string[]>(() => initialDraft?.remTags || []);
  const [remGenres, setRemGenres] = useState<string[]>(() => initialDraft?.remGenres || []);
  const [remIntensities, setRemIntensities] = useState<string[]>(() => initialDraft?.remIntensities || []);
  const [remEndings, setRemEndings] = useState<string[]>(() => initialDraft?.remEndings || []);

  // Draft inputs
  const [addDraft, setAddDraft] = useState('');
  const [remDraft, setRemDraft] = useState('');
  const [showLibPicker, setShowLibPicker] = useState(false);
  const [libPickerFilter, setLibPickerFilter] = useState('');

  // Optional custom definitions per target item (lowercase key -> meaning)
  const [customDefs, setCustomDefs] = useState<Record<TargetCat, Record<string, string>>>(() => ({
    tags: initialDraft?.customDefs?.tags || {},
    genres: initialDraft?.customDefs?.genres || {},
    intensities: initialDraft?.customDefs?.intensities || {},
    endings: initialDraft?.customDefs?.endings || {},
  }));
  const [editingDefKey, setEditingDefKey] = useState<string | null>(null);

  // Controls
  const [removeMode, setRemoveMode] = useState<'instant' | 'ai'>(
    () => initialDraft?.removeMode || 'instant'
  );
  const [syncToApproved, setSyncToApproved] = useState<boolean>(
    () => initialDraft?.syncToApproved ?? true
  );
  const [addRemovedToBanned, setAddRemovedToBanned] = useState<boolean>(
    () => initialDraft?.addRemovedToBanned ?? false
  );
  const [overwriteSingleFields, setOverwriteSingleFields] = useState<boolean>(
    () => initialDraft?.overwriteSingleFields ?? true
  );
  const [onlyNeeded, setOnlyNeeded] = useState<boolean>(() => initialDraft?.onlyNeeded ?? true);
  const [batchLimit, setBatchLimit] = useState<number>(() => initialDraft?.batchLimit ?? 0);
  const [concurrency, setConcurrency] = useState<number>(() => initialDraft?.concurrency ?? 2);
  const [extraInstructions, setExtraInstructions] = useState<string>(
    () => initialDraft?.extraInstructions || ''
  );
  const [instantBusy, setInstantBusy] = useState(false);
  const [showAllChanges, setShowAllChanges] = useState(false);
  const [dismissedViewForJobId, setDismissedViewForJobId] = useState<string | null>(null);

  // Persist draft automatically so screen locks / reloads / modal closes NEVER lose typed tags!
  useEffect(() => {
    saveTargetedDraft({
      addTags,
      addGenres,
      addIntensities,
      addEndings,
      remTags,
      remGenres,
      remIntensities,
      remEndings,
      customDefs,
      removeMode,
      syncToApproved,
      addRemovedToBanned,
      overwriteSingleFields,
      onlyNeeded,
      batchLimit,
      concurrency,
      extraInstructions,
    });
  }, [
    addTags,
    addGenres,
    addIntensities,
    addEndings,
    remTags,
    remGenres,
    remIntensities,
    remEndings,
    customDefs,
    removeMode,
    syncToApproved,
    addRemovedToBanned,
    overwriteSingleFields,
    onlyNeeded,
    batchLimit,
    concurrency,
    extraInstructions,
  ]);

  const targetedJob = bgJobs.jobState?.kind === 'targeted' ? bgJobs.jobState : null;
  const targetedStatus = targetedJob?.summary?.status;
  const isThisJobActive = isJobActiveStatus(targetedStatus);
  const isThisJobPaused = targetedStatus === 'paused';
  const isOtherJobActive =
    Boolean(bgJobs.jobState && bgJobs.jobState.kind !== 'targeted') &&
    isJobActiveStatus(bgJobs.jobState?.summary?.status);
  const isUploadingThis = Boolean(bgJobs.uploadingProgress && bgJobs.jobState?.kind === 'targeted');
  const showJobPanel =
    Boolean(targetedJob) &&
    (isThisJobActive || isThisJobPaused || isUploadingThis || targetedJob?.jobId !== dismissedViewForJobId);

  const getAddList = (c: TargetCat): string[] =>
    c === 'tags' ? addTags : c === 'genres' ? addGenres : c === 'intensities' ? addIntensities : addEndings;
  const setAddList = (c: TargetCat, next: string[]) => {
    if (c === 'tags') setAddTags(next);
    else if (c === 'genres') setAddGenres(next);
    else if (c === 'intensities') setAddIntensities(next);
    else setAddEndings(next);
  };
  const getRemList = (c: TargetCat): string[] =>
    c === 'tags' ? remTags : c === 'genres' ? remGenres : c === 'intensities' ? remIntensities : remEndings;
  const setRemList = (c: TargetCat, next: string[]) => {
    if (c === 'tags') setRemTags(next);
    else if (c === 'genres') setRemGenres(next);
    else if (c === 'intensities') setRemIntensities(next);
    else setRemEndings(next);
  };

  const activeAdd = getAddList(cat);
  const activeRem = getRemList(cat);
  const totalAddCount = addTags.length + addGenres.length + addIntensities.length + addEndings.length;
  const totalRemCount = remTags.length + remGenres.length + remIntensities.length + remEndings.length;
  const hasAnyTargets = totalAddCount > 0 || totalRemCount > 0;

  // Library frequency counts for all 4 categories
  const libCounts = useMemo(() => {
    const countMap = (itemsFn: (s: Story) => string[]) => {
      const m = new Map<string, { label: string; count: number }>();
      for (const s of stories) {
        const seen = new Set<string>();
        for (const raw of itemsFn(s)) {
          const clean = String(raw || '').trim();
          if (!clean) continue;
          const k = clean.toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          const prev = m.get(k);
          if (prev) prev.count++;
          else m.set(k, { label: clean, count: 1 });
        }
      }
      return m;
    };
    return {
      tags: countMap((s) => s.tags || []),
      genres: countMap((s) => s.genres || []),
      intensities: countMap((s) => (s.intensity ? [s.intensity] : [])),
      endings: countMap((s) => {
        const lbl = storyEndingLabel(s);
        return lbl ? [lbl] : [];
      }),
    };
  }, [stories]);

  const sortedPickerItems = useMemo(() => {
    const filter = libPickerFilter.trim().toLowerCase();
    return Array.from(libCounts[cat].values())
      .filter((x) => !filter || x.label.toLowerCase().includes(filter))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [libCounts, cat, libPickerFilter]);

  const getItemCount = (c: TargetCat, item: string): number =>
    libCounts[c].get(normalizeKey(item))?.count || 0;

  const getEffectiveDef = (c: TargetCat, item: string): string => {
    const low = item.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(customDefs[c], low)) {
      return customDefs[c][low];
    }
    const profileMap = taggingProfile[CAT_META[c].defField] || {};
    const foundKey = Object.keys(profileMap).find((k) => k.toLowerCase() === low);
    return foundKey ? profileMap[foundKey] || '' : '';
  };

  const setItemDef = (c: TargetCat, item: string, value: string) => {
    const low = item.toLowerCase();
    setCustomDefs((prev) => ({
      ...prev,
      [c]: { ...prev[c], [low]: value.slice(0, 400) },
    }));
  };

  // Stories affected by INSTANT remove
  const instantRemoveMatches = useMemo(() => {
    const rt = new Set(remTags.map(normalizeKey));
    const rg = new Set(remGenres.map(normalizeKey));
    const ri = new Set(remIntensities.map(normalizeKey));
    const re = new Set(remEndings.map(normalizeKey));
    if (rt.size === 0 && rg.size === 0 && ri.size === 0 && re.size === 0) return [];
    return stories.filter((s) => {
      if (rt.size > 0 && s.tags.some((t) => rt.has(normalizeKey(t)))) return true;
      if (rg.size > 0 && s.genres.some((g) => rg.has(normalizeKey(g)))) return true;
      if (ri.size > 0 && s.intensity && ri.has(normalizeKey(s.intensity))) return true;
      if (re.size > 0 && s.endingType && re.has(normalizeKey(storyEndingLabel(s)))) return true;
      return false;
    });
  }, [stories, remTags, remGenres, remIntensities, remEndings]);

  const getStoryWork = (s: Story): BgTargetedStoryWork & { needsWork: boolean } => {
    const tagSet = new Set(s.tags.map(normalizeKey));
    const genreSet = new Set(s.genres.map(normalizeKey));
    const intKey = normalizeKey(s.intensity);
    const endKey = normalizeKey(storyEndingLabel(s));

    const missingTags = addTags.filter((t) => !tagSet.has(normalizeKey(t)));
    const missingGenres = addGenres.filter((g) => !genreSet.has(normalizeKey(g)));
    const needIntensities =
      addIntensities.length > 0 &&
      (overwriteSingleFields || !s.intensity) &&
      !addIntensities.some((x) => normalizeKey(x) === intKey)
        ? addIntensities
        : [];
    const needEndings =
      addEndings.length > 0 &&
      (overwriteSingleFields || !s.endingType) &&
      !addEndings.some((x) => normalizeKey(x) === endKey)
        ? addEndings
        : [];

    const verifyRemTags =
      removeMode === 'ai' ? remTags.filter((t) => tagSet.has(normalizeKey(t))) : [];
    const verifyRemGenres =
      removeMode === 'ai' ? remGenres.filter((g) => genreSet.has(normalizeKey(g))) : [];
    const verifyRemIntensities =
      removeMode === 'ai' && s.intensity && remIntensities.some((x) => normalizeKey(x) === intKey)
        ? [s.intensity]
        : [];
    const verifyRemEndings =
      removeMode === 'ai' && s.endingType && remEndings.some((x) => normalizeKey(x) === endKey)
        ? [storyEndingLabel(s)]
        : [];

    const needsWork =
      missingTags.length > 0 ||
      missingGenres.length > 0 ||
      needIntensities.length > 0 ||
      needEndings.length > 0 ||
      verifyRemTags.length > 0 ||
      verifyRemGenres.length > 0 ||
      verifyRemIntensities.length > 0 ||
      verifyRemEndings.length > 0;

    return {
      missingTags,
      missingGenres,
      needIntensities,
      needEndings,
      verifyRemTags,
      verifyRemGenres,
      verifyRemIntensities,
      verifyRemEndings,
      needsWork,
    };
  };

  const hasAIWorkConfigured = totalAddCount > 0 || (removeMode === 'ai' && totalRemCount > 0);

  const matchingAIStories = useMemo(() => {
    if (!hasAIWorkConfigured) return [];
    const base = onlyNeeded ? stories.filter((s) => getStoryWork(s).needsWork) : stories;
    return batchLimit > 0 ? base.slice(0, batchLimit) : base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    stories,
    addTags,
    addGenres,
    addIntensities,
    addEndings,
    remTags,
    remGenres,
    remIntensities,
    remEndings,
    removeMode,
    overwriteSingleFields,
    onlyNeeded,
    batchLimit,
    hasAIWorkConfigured,
  ]);

  const totalNeededCount = useMemo(() => {
    if (!hasAIWorkConfigured) return 0;
    return stories.filter((s) => getStoryWork(s).needsWork).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    stories,
    addTags,
    addGenres,
    addIntensities,
    addEndings,
    remTags,
    remGenres,
    remIntensities,
    remEndings,
    removeMode,
    overwriteSingleFields,
    hasAIWorkConfigured,
  ]);

  const needsApiKey = aiSettings.provider !== 'ollama' && !aiSettings.apiKey.trim();

  const handleAddDraft = () => {
    const items = parseBatchInput(addDraft);
    if (items.length === 0) return;
    setAddList(cat, mergeUniqueStrings(activeAdd, items));
    const addedLow = new Set(items.map(normalizeKey));
    const filteredRem = activeRem.filter((x) => !addedLow.has(normalizeKey(x)));
    if (filteredRem.length !== activeRem.length) setRemList(cat, filteredRem);
    setAddDraft('');
  };

  const handleRemDraft = () => {
    const items = parseBatchInput(remDraft);
    if (items.length === 0) return;
    setRemList(cat, mergeUniqueStrings(activeRem, items));
    const remLow = new Set(items.map(normalizeKey));
    const filteredAdd = activeAdd.filter((x) => !remLow.has(normalizeKey(x)));
    if (filteredAdd.length !== activeAdd.length) setAddList(cat, filteredAdd);
    setRemDraft('');
  };

  const togglePickerRemoveItem = (label: string) => {
    const key = normalizeKey(label);
    const exists = activeRem.some((x) => normalizeKey(x) === key);
    if (exists) {
      setRemList(cat, activeRem.filter((x) => normalizeKey(x) !== key));
    } else {
      setRemList(cat, [...activeRem, label]);
      setAddList(cat, activeAdd.filter((x) => normalizeKey(x) !== key));
    }
  };

  const persistTargetsToProfile = (saveAdditions: boolean, saveBannedRemovals: boolean) => {
    let changed = false;
    const nextProfile: TaggingProfile = {
      ...taggingProfile,
      tagDefinitions: { ...(taggingProfile.tagDefinitions || {}) },
      genreDefinitions: { ...(taggingProfile.genreDefinitions || {}) },
      intensityDefinitions: { ...(taggingProfile.intensityDefinitions || {}) },
      endingDefinitions: { ...(taggingProfile.endingDefinitions || {}) },
    };

    if (saveAdditions) {
      const applyCat = (c: TargetCat, items: string[]) => {
        if (items.length === 0) return;
        const listKey = CAT_META[c].canonicalField;
        const defKey = CAT_META[c].defField;
        const merged = mergeUniqueStrings(nextProfile[listKey] || [], items);
        if (merged.length !== (nextProfile[listKey] || []).length) {
          nextProfile[listKey] = merged;
          changed = true;
        }
        for (const item of items) {
          const defVal = getEffectiveDef(c, item).trim();
          if (defVal && nextProfile[defKey][item] !== defVal) {
            nextProfile[defKey][item] = defVal;
            changed = true;
          }
        }
      };
      applyCat('tags', addTags);
      applyCat('genres', addGenres);
      applyCat('intensities', addIntensities);
      applyCat('endings', addEndings);
    }

    if (saveBannedRemovals && remTags.length > 0) {
      const mergedBanned = mergeUniqueStrings(
        nextProfile.bannedTags || [],
        remTags.map((t) => t.toLowerCase())
      );
      if (mergedBanned.length !== (nextProfile.bannedTags || []).length) {
        nextProfile.bannedTags = mergedBanned;
        changed = true;
      }
    }

    if (changed) onChangeTaggingProfile(nextProfile);
  };

  const handleInstantRemove = async () => {
    if (instantRemoveMatches.length === 0) return;
    setInstantBusy(true);
    try {
      const rt = new Set(remTags.map(normalizeKey));
      const rg = new Set(remGenres.map(normalizeKey));
      const ri = new Set(remIntensities.map(normalizeKey));
      const re = new Set(remEndings.map(normalizeKey));
      let modified = 0;
      let removedCount = 0;

      for (const s of instantRemoveMatches) {
        const patch: Partial<Story> = {};
        if (rt.size > 0) {
          const nextTags = s.tags.filter((t) => !rt.has(normalizeKey(t)));
          if (nextTags.length !== s.tags.length) {
            removedCount += s.tags.length - nextTags.length;
            patch.tags = nextTags;
          }
        }
        if (rg.size > 0) {
          const nextGenres = s.genres.filter((g) => !rg.has(normalizeKey(g)));
          if (nextGenres.length !== s.genres.length) {
            removedCount += s.genres.length - nextGenres.length;
            patch.genres = nextGenres;
          }
        }
        if (ri.size > 0 && s.intensity && ri.has(normalizeKey(s.intensity))) {
          removedCount++;
          patch.intensity = null;
        }
        if (re.size > 0 && s.endingType && re.has(normalizeKey(storyEndingLabel(s)))) {
          removedCount++;
          patch.endingType = null;
        }
        if (Object.keys(patch).length > 0) {
          await archivistDB.updateStoryMeta(s.id, patch);
          modified++;
        }
      }

      if (addRemovedToBanned && remTags.length > 0) {
        persistTargetsToProfile(false, true);
      }

      await onRefreshStories();
      onNotify(
        `Removed ${removedCount} item${removedCount === 1 ? '' : 's'} across ${modified} ${modified === 1 ? 'story' : 'stories'}. All other tags untouched.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Removal failed.', 'error');
    } finally {
      setInstantBusy(false);
    }
  };

  const launchScan = async (subsetStories: Story[]) => {
    if (needsApiKey) {
      onNotify('Add your AI API key in Settings first.', 'info');
      return;
    }
    if (isOtherJobActive) {
      onNotify('Wait for or pause the current Bulk Scan before starting a new job.', 'info');
      return;
    }

    const buildDefsFor = (c: TargetCat, items: string[]): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const item of items) {
        const d = getEffectiveDef(c, item).trim();
        if (d) out[item] = d;
      }
      return out;
    };

    const items: BgUploadItem[] = [];
    const workByStory: Record<string, BgTargetedStoryWork> = {};

    for (const story of subsetStories) {
      const work = getStoryWork(story);
      if (!work.needsWork) continue;
      const samples = prepareBgStoryText(story.content);
      const defs = {
        tags: buildDefsFor('tags', [...work.missingTags, ...work.verifyRemTags]),
        genres: buildDefsFor('genres', [...work.missingGenres, ...work.verifyRemGenres]),
        intensities: buildDefsFor('intensities', [...work.needIntensities, ...work.verifyRemIntensities]),
        endings: buildDefsFor('endings', [...work.needEndings, ...work.verifyRemEndings]),
      };
      workByStory[story.id] = {
        missingTags: work.missingTags,
        missingGenres: work.missingGenres,
        needIntensities: work.needIntensities,
        needEndings: work.needEndings,
        verifyRemTags: work.verifyRemTags,
        verifyRemGenres: work.verifyRemGenres,
        verifyRemIntensities: work.verifyRemIntensities,
        verifyRemEndings: work.verifyRemEndings,
      };
      items.push({
        storyId: story.id,
        title: story.title,
        author: story.author,
        payload: {
          fullText: samples.fullText || '',
          opening: samples.opening,
          middle: samples.middle,
          later: samples.later,
          ending: samples.ending,
          addTargets: {
            tags: work.missingTags,
            genres: work.missingGenres,
            intensities: work.needIntensities,
            endings: work.needEndings,
          },
          verifyRemoveTargets: {
            tags: work.verifyRemTags,
            genres: work.verifyRemGenres,
            intensities: work.verifyRemIntensities,
            endings: work.verifyRemEndings,
          },
          definitions: defs,
          existingTags: story.tags,
          existingGenres: story.genres,
          existingIntensity: story.intensity,
          existingEnding: storyEndingLabel(story) || null,
        },
      });
    }

    if (items.length === 0) {
      onNotify('All stories already match your targets — nothing to scan!', 'info');
      return;
    }

    if (syncToApproved && totalAddCount > 0) {
      persistTargetsToProfile(true, false);
    }

    setDismissedViewForJobId(null);
    await bgJobs.startBackgroundJob({
      kind: 'targeted',
      label: `Add/Remove (${items.length})`,
      concurrency,
      sharedConfig: {
        temperature: taggingProfile.temperature,
        customInstructions: extraInstructions.trim(),
      },
      items,
      targetedWorkByStory: workByStory,
      targetedSummary: {
        addTags: [...addTags],
        addGenres: [...addGenres],
        addIntensities: [...addIntensities],
        addEndings: [...addEndings],
        remTags: [...remTags],
        remGenres: [...remGenres],
        remIntensities: [...remIntensities],
        remEndings: [...remEndings],
      },
    });
  };

  const handleRetryFailed = () => {
    if (!targetedJob || targetedJob.failedStories.length === 0) return;
    const failedIds = new Set(targetedJob.failedStories.map((f) => f.storyId));
    const subset = stories.filter((s) => failedIds.has(s.id));
    if (subset.length === 0) {
      onNotify('Could not find those failed stories in library.', 'info');
      return;
    }
    launchScan(subset);
  };

  const totalTarget =
    bgJobs.uploadingProgress?.total || targetedJob?.summary?.totalExpected || 0;
  const doneCount = targetedJob?.summary?.doneCount || 0;
  const pct = totalTarget > 0 ? Math.min(100, Math.round((doneCount / totalTarget) * 100)) : 0;
  const currentTitles = targetedJob?.summary?.currentTitles || [];
  const itemCountsEntries = targetedJob
    ? Object.entries(targetedJob.itemCounts).sort((a, b) => b[1] - a[1])
    : [];

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {needsApiKey && hasAIWorkConfigured && (
          <div className="p-3.5 rounded-xl bg-[#221902] border border-[#c99600]/50 text-xs text-amber-200 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#f5b800]" />
              <span>Connect your AI API key in Settings to run targeted AI scans. (Instant Remove works offline.)</span>
            </div>
            <button
              type="button"
              onClick={() => {
                onCloseModal();
                onOpenSettings();
              }}
              className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#f5b800] text-black font-bold text-[11px] flex items-center gap-1"
            >
              <Settings2 className="w-3 h-3" /> Settings
            </button>
          </div>
        )}

        {/* LIVE BACKGROUND JOB / LAST REPORT PANEL */}
        {showJobPanel && targetedJob && (
          <div className="p-4 rounded-2xl bg-[#16161a] border border-[#f5b800]/35 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                {isThisJobActive || isUploadingThis ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 text-[#f5b800] animate-spin" />
                    {isUploadingThis
                      ? `Uploading queue (${bgJobs.uploadingProgress?.sent}/${bgJobs.uploadingProgress?.total})...`
                      : 'Running on Server (Background)'}
                  </>
                ) : isThisJobPaused ? (
                  <>
                    <Pause className="w-3.5 h-3.5 text-amber-300" />
                    Paused — Progress Saved
                  </>
                ) : targetedStatus === 'cancelled' ? (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-zinc-400" />
                    Stopped — Saved Changes Kept
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" />
                    Last Targeted Scan Report
                  </>
                )}
              </span>
              <span className="text-[11px] text-zinc-400 tabular-nums">
                {doneCount} / {totalTarget} ({pct}%)
              </span>
            </div>

            {(isThisJobActive || isUploadingThis) && (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-emerald-950/35 border border-emerald-500/30 text-[11px] text-emerald-200">
                <span className="flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  {isUploadingThis
                    ? 'Keep open for a moment while uploading stories...'
                    : 'Safe to lock screen or switch apps — runs on server!'}
                </span>
                <button
                  type="button"
                  onClick={bgJobs.toggleWakeLock}
                  className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 ${
                    bgJobs.wakeLockActive
                      ? 'bg-[#f5b800] text-black border-[#f5b800]'
                      : 'bg-[#18181b] text-zinc-300 border-[#2c2c31]'
                  }`}
                >
                  <Sun className="w-3 h-3" />
                  {bgJobs.wakeLockActive ? 'Awake ON' : 'Keep Awake'}
                </button>
              </div>
            )}

            <div className="w-full h-2.5 rounded-full bg-[#222227] overflow-hidden border border-[#2c2c31]">
              <div
                className={`h-full transition-all duration-200 ${
                  targetedStatus === 'completed' ? 'bg-emerald-400' : isThisJobPaused ? 'bg-amber-400' : 'bg-[#f5b800]'
                }`}
                style={{
                  width: `${
                    isUploadingThis && bgJobs.uploadingProgress && bgJobs.uploadingProgress.total > 0
                      ? Math.round((bgJobs.uploadingProgress.sent / bgJobs.uploadingProgress.total) * 100)
                      : pct
                  }%`,
                }}
              />
            </div>

            {isThisJobActive && currentTitles.length > 0 && (
              <p className="text-[11px] text-zinc-400 truncate">
                Checking: {currentTitles.join(' · ')}
              </p>
            )}

            <div className="grid grid-cols-4 gap-2">
              <div className="p-2 rounded-xl bg-[#111114] border border-[#26262a] text-center">
                <div className="text-sm font-extrabold text-white tabular-nums">{targetedJob.updatedCount}</div>
                <div className="text-[10px] text-zinc-400">Updated</div>
              </div>
              <div className="p-2 rounded-xl bg-[#111114] border border-[#26262a] text-center">
                <div className="text-sm font-extrabold text-emerald-400 tabular-nums">+{targetedJob.addedTotal}</div>
                <div className="text-[10px] text-zinc-400">Added</div>
              </div>
              <div className="p-2 rounded-xl bg-[#111114] border border-[#26262a] text-center">
                <div className="text-sm font-extrabold text-red-400 tabular-nums">−{targetedJob.removedTotal}</div>
                <div className="text-[10px] text-zinc-400">Removed</div>
              </div>
              <div className="p-2 rounded-xl bg-[#111114] border border-[#26262a] text-center">
                <div className="text-sm font-extrabold text-amber-300 tabular-nums">{targetedJob.errorCount}</div>
                <div className="text-[10px] text-zinc-400">Errors</div>
              </div>
            </div>

            {/* Per-tag exact results summary */}
            {itemCountsEntries.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                  Exact Changes By Item
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {itemCountsEntries.map(([key, count]) => {
                    const isAdd = key.startsWith('+');
                    const label = key.slice(1);
                    return (
                      <span
                        key={key}
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold tabular-nums ${
                          isAdd
                            ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                            : 'bg-red-950/60 border-red-500/40 text-red-200'
                        }`}
                      >
                        {isAdd ? '+' : '−'} {label}: {count}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Recent updated stories log */}
            {targetedJob.recentChanges.length > 0 && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => setShowAllChanges((v) => !v)}
                  className="text-[10px] font-bold uppercase tracking-wider text-[#f5b800] flex items-center gap-1"
                >
                  {showAllChanges ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  Updated Stories Log ({targetedJob.recentChanges.length})
                </button>
                <div className={`space-y-1.5 ${showAllChanges ? 'max-h-56 overflow-y-auto pr-1' : ''}`}>
                  {(showAllChanges ? targetedJob.recentChanges : targetedJob.recentChanges.slice(0, 2)).map(
                    (ch) => (
                      <div
                        key={`${ch.storyId}-${ch.at}`}
                        className="p-2.5 rounded-xl bg-[#111114] border border-[#26262a] space-y-1"
                      >
                        <div className="text-[11px] font-bold text-white truncate">{ch.title}</div>
                        <div className="flex flex-wrap gap-1 text-[10px]">
                          {ch.addedTags?.map((t) => (
                            <span
                              key={`at-${t}`}
                              className="px-1.5 py-0.5 rounded bg-emerald-950/70 border border-emerald-500/35 text-emerald-200"
                            >
                              + {t}
                            </span>
                          ))}
                          {ch.removedTags?.map((t) => (
                            <span
                              key={`rt-${t}`}
                              className="px-1.5 py-0.5 rounded bg-red-950/70 border border-red-500/35 text-red-200 line-through"
                            >
                              {t}
                            </span>
                          ))}
                          {ch.addedGenres?.map((g) => (
                            <span
                              key={`ag-${g}`}
                              className="px-1.5 py-0.5 rounded bg-sky-950/70 border border-sky-500/35 text-sky-200"
                            >
                              + Genre: {g}
                            </span>
                          ))}
                          {ch.removedGenres?.map((g) => (
                            <span
                              key={`rg-${g}`}
                              className="px-1.5 py-0.5 rounded bg-red-950/70 border border-red-500/35 text-red-200 line-through"
                            >
                              Genre: {g}
                            </span>
                          ))}
                          {ch.intensityChange && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-500/35 text-amber-200">
                              {ch.intensityChange}
                            </span>
                          )}
                          {ch.endingChange && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-950/70 border border-indigo-500/35 text-indigo-200">
                              {ch.endingChange}
                            </span>
                          )}
                        </div>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {(targetedJob.autoPausedReason || targetedJob.lastError) && (
              <div className="p-2.5 rounded-xl bg-red-950/40 border border-red-500/40 text-[11px] text-red-200">
                {targetedJob.autoPausedReason || `Last error: ${targetedJob.lastError}`}
              </div>
            )}

            {!isThisJobActive && !isUploadingThis && (
              <div className="flex flex-wrap gap-2 pt-1">
                {targetedJob.failedStories.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRetryFailed}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[11px] font-bold flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Retry Failed ({targetedJob.failedStories.length})
                  </button>
                )}
                {!isThisJobPaused && (
                  <button
                    type="button"
                    onClick={() => setDismissedViewForJobId(targetedJob.jobId)}
                    className="px-3 py-1.5 rounded-lg bg-[#222227] border border-[#32323a] text-zinc-300 text-[11px] font-semibold"
                  >
                    Hide Report
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] text-xs text-zinc-300 leading-relaxed">
          <strong className="text-[#f5b800]">Auto-saved &amp; runs in background.</strong>{' '}
          Your target lists never vanish if you lock your phone or close this window — and scans keep running on the server even with your screen off.
        </div>

        {/* Category selector pills */}
        <div className="grid grid-cols-4 gap-1.5">
          {(['tags', 'genres', 'intensities', 'endings'] as TargetCat[]).map((c) => {
            const count = getAddList(c).length + getRemList(c).length;
            const active = cat === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setCat(c);
                  setEditingDefKey(null);
                  setLibPickerFilter('');
                }}
                className={`py-2 px-1.5 rounded-xl text-[11px] font-bold border transition-colors flex items-center justify-center gap-1 ${
                  active
                    ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                    : 'bg-[#18181b] border-[#2c2c31] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{CAT_META[c].label}</span>
                {count > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#f5b800] text-black text-[9px] leading-none font-extrabold tabular-nums">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Target Editor (always visible unless actively running this job so user can see what's queued) */}
        {!isThisJobActive && !isUploadingThis && (
          <>
            {/* ADD SECTION */}
            <div className="p-3.5 rounded-xl bg-[#161916] border border-emerald-500/30 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  Add missing {CAT_META[cat].label.toLowerCase()}
                </div>
                {activeAdd.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAddList(cat, [])}
                    className="text-[10px] text-zinc-500 hover:text-red-300"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <textarea
                  rows={cat === 'tags' ? 3 : 2}
                  value={addDraft}
                  onChange={(e) => setAddDraft(e.target.value)}
                  placeholder={CAT_META[cat].placeholder}
                  className="w-full rounded-xl bg-[#111311] border border-emerald-500/25 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400 resize-none"
                />
                <button
                  type="button"
                  disabled={!addDraft.trim()}
                  onClick={handleAddDraft}
                  className="w-full h-9 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add to scan list (auto-saved)
                </button>
              </div>

              {activeAdd.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap gap-1.5">
                    {activeAdd.map((item) => {
                      const have = getItemCount(cat, item);
                      const def = getEffectiveDef(cat, item);
                      const isEditing = editingDefKey === `${cat}:${item.toLowerCase()}`;
                      return (
                        <div
                          key={item}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] ${
                            def
                              ? 'bg-emerald-950/60 border-emerald-400/50 text-emerald-100'
                              : 'bg-emerald-950/35 border-emerald-500/30 text-emerald-200'
                          }`}
                        >
                          <span className="font-semibold">{item}</span>
                          <span className="text-[10px] text-emerald-400/80 tabular-nums">({have} have)</span>
                          <button
                            type="button"
                            title="Optional rule / meaning for AI"
                            onClick={() =>
                              setEditingDefKey(isEditing ? null : `${cat}:${item.toLowerCase()}`)
                            }
                            className="p-0.5 text-emerald-300/70 hover:text-white"
                          >
                            <Pencil className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddList(cat, activeAdd.filter((x) => x !== item))}
                            className="p-0.5 text-zinc-400 hover:text-red-300"
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {editingDefKey &&
                    editingDefKey.startsWith(`${cat}:`) &&
                    (() => {
                      const target = activeAdd.find(
                        (x) => `${cat}:${x.toLowerCase()}` === editingDefKey
                      );
                      if (!target) return null;
                      return (
                        <div className="p-2.5 rounded-lg bg-[#101210] border border-emerald-500/30 space-y-1.5">
                          <label className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                            Exact meaning for &ldquo;{target}&rdquo; (optional)
                          </label>
                          <input
                            type="text"
                            value={getEffectiveDef(cat, target)}
                            onChange={(e) => setItemDef(cat, target, e.target.value)}
                            placeholder="Explain clearly when AI should add this..."
                            className="w-full h-8 rounded-md bg-[#181a18] border border-[#2c2f2c] px-2.5 text-[11px] text-white focus:outline-none focus:border-emerald-400"
                          />
                        </div>
                      );
                    })()}
                </div>
              )}

              <div className="space-y-1.5 pt-2 border-t border-emerald-500/15">
                <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncToApproved}
                    onChange={(e) => setSyncToApproved(e.target.checked)}
                    className="w-3.5 h-3.5 accent-emerald-500 rounded"
                  />
                  <span>Also save added items (and their meanings) to my Approved Lists</span>
                </label>
                {(addIntensities.length > 0 || addEndings.length > 0) && (
                  <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overwriteSingleFields}
                      onChange={(e) => setOverwriteSingleFields(e.target.checked)}
                      className="w-3.5 h-3.5 accent-emerald-500 rounded"
                    />
                    <span>Update Intensity/Ending even if a story already has one (only if matched)</span>
                  </label>
                )}
              </div>
            </div>

            {/* REMOVE SECTION */}
            <div className="p-3.5 rounded-xl bg-[#1a1516] border border-red-500/30 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-red-400 flex items-center gap-1.5">
                  <Minus className="w-3.5 h-3.5" />
                  Remove unwanted {CAT_META[cat].label.toLowerCase()}
                </div>
                {activeRem.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRemList(cat, [])}
                    className="text-[10px] text-zinc-500 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex gap-2">
                <textarea
                  rows={2}
                  value={remDraft}
                  onChange={(e) => setRemDraft(e.target.value)}
                  placeholder={`Paste ${CAT_META[cat].label.toLowerCase()} to remove (comma or newline separated)...`}
                  className="flex-1 rounded-xl bg-[#141011] border border-red-500/25 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-400 resize-none"
                />
                <button
                  type="button"
                  disabled={!remDraft.trim()}
                  onClick={handleRemDraft}
                  className="px-3 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-red-200 text-xs font-bold disabled:opacity-40"
                >
                  Add
                </button>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowLibPicker((v) => !v)}
                  className="text-[11px] font-semibold text-zinc-400 hover:text-zinc-200 flex items-center gap-1"
                >
                  {showLibPicker ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  Pick from existing {CAT_META[cat].label.toLowerCase()} in library ({libCounts[cat].size})
                </button>
                {showLibPicker && (
                  <div className="mt-2 p-2.5 rounded-xl bg-[#110e0f] border border-[#2d2224] space-y-2">
                    <input
                      type="text"
                      value={libPickerFilter}
                      onChange={(e) => setLibPickerFilter(e.target.value)}
                      placeholder={`Filter ${CAT_META[cat].label.toLowerCase()}...`}
                      className="w-full h-8 rounded-lg bg-[#1a1617] border border-[#34282a] px-2.5 text-[11px] text-white focus:outline-none focus:border-red-400"
                    />
                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                      {sortedPickerItems.length === 0 ? (
                        <span className="text-[11px] text-zinc-500 py-2">No matching items found.</span>
                      ) : (
                        sortedPickerItems.slice(0, 120).map((it) => {
                          const selected = activeRem.some(
                            (x) => normalizeKey(x) === normalizeKey(it.label)
                          );
                          return (
                            <button
                              key={it.label}
                              type="button"
                              onClick={() => togglePickerRemoveItem(it.label)}
                              className={`px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                selected
                                  ? 'bg-red-600/30 border-red-400 text-red-100'
                                  : 'bg-[#1a1617] border-[#2f2527] text-zinc-300 hover:border-red-500/40'
                              }`}
                            >
                              {selected ? '− ' : ''}
                              {it.label} <span className="text-zinc-500 tabular-nums">({it.count})</span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {activeRem.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {activeRem.map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center gap-1 rounded-lg bg-red-950/50 border border-red-500/40 px-2 py-1 text-[11px] text-red-100"
                    >
                      <span className="line-through decoration-red-400">{item}</span>
                      <span className="text-[10px] text-red-300/80 tabular-nums">
                        ({getItemCount(cat, item)})
                      </span>
                      <button
                        type="button"
                        onClick={() => setRemList(cat, activeRem.filter((x) => x !== item))}
                        className="p-0.5 text-zinc-400 hover:text-white"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {totalRemCount > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-red-500/15">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setRemoveMode('instant')}
                      className={`p-2 rounded-xl border text-left text-[11px] transition-colors ${
                        removeMode === 'instant'
                          ? 'bg-red-950/50 border-red-400 text-red-100'
                          : 'bg-[#141011] border-[#2c2224] text-zinc-400'
                      }`}
                    >
                      <div className="font-bold flex items-center gap-1">
                        <Zap className="w-3 h-3" /> Instant Remove
                      </div>
                      <div className="text-[10px] text-zinc-400 mt-0.5">Strip everywhere (0 AI)</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRemoveMode('ai')}
                      className={`p-2 rounded-xl border text-left text-[11px] transition-colors ${
                        removeMode === 'ai'
                          ? 'bg-amber-950/40 border-[#f5b800] text-amber-100'
                          : 'bg-[#141011] border-[#2c2224] text-zinc-400'
                      }`}
                    >
                      <div className="font-bold flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" /> AI Audit First
                      </div>
                      <div className="text-[10px] text-zinc-400 mt-0.5">Only remove if wrong</div>
                    </button>
                  </div>

                  {remTags.length > 0 && (
                    <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={addRemovedToBanned}
                        onChange={(e) => setAddRemovedToBanned(e.target.checked)}
                        className="w-3.5 h-3.5 accent-red-500 rounded"
                      />
                      <span>Also add removed tags to Banned List (so future scans skip them)</span>
                    </label>
                  )}

                  {removeMode === 'instant' && (
                    <button
                      type="button"
                      disabled={instantBusy || instantRemoveMatches.length === 0}
                      onClick={() =>
                        onRequestConfirm({
                          title: `Remove from ${instantRemoveMatches.length} ${instantRemoveMatches.length === 1 ? 'story' : 'stories'}?`,
                          message: `This will immediately strip ${[
                            remTags.length ? `${remTags.length} tag(s)` : '',
                            remGenres.length ? `${remGenres.length} genre(s)` : '',
                            remIntensities.length ? `${remIntensities.length} intensity value(s)` : '',
                            remEndings.length ? `${remEndings.length} ending type(s)` : '',
                          ]
                            .filter(Boolean)
                            .join(', ')} from ${instantRemoveMatches.length} stories offline. Every other tag and preview stays completely untouched.`,
                          confirmLabel: 'Remove Now',
                          tone: 'danger',
                          requireAcknowledge: instantRemoveMatches.length >= 25,
                          onConfirm: handleInstantRemove,
                        })
                      }
                      className="w-full h-9 rounded-lg bg-red-600/85 hover:bg-red-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      {instantBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      Remove Offline Now ({instantRemoveMatches.length}{' '}
                      {instantRemoveMatches.length === 1 ? 'story' : 'stories'})
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* AI SCAN CONTROLS */}
            {hasAIWorkConfigured && (
              <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#26262a] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#f5b800] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> Background AI Queue
                  </span>
                  <span className="text-[11px] text-zinc-400 tabular-nums">
                    {totalNeededCount} need scan
                    {stories.length - totalNeededCount > 0
                      ? ` · ${stories.length - totalNeededCount} skipped`
                      : ''}
                  </span>
                </div>

                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyNeeded}
                    onChange={(e) => setOnlyNeeded(e.target.checked)}
                    className="w-4 h-4 accent-[#f5b800] rounded"
                  />
                  <span>Skip stories that already have all added targets (recommended)</span>
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      Batch limit
                    </label>
                    <select
                      value={batchLimit}
                      onChange={(e) => setBatchLimit(Number(e.target.value))}
                      className="w-full h-9 bg-[#121214] border border-[#2c2c31] rounded-xl px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                    >
                      <option value={10}>10 stories (test)</option>
                      <option value={25}>25 stories</option>
                      <option value={50}>50 stories</option>
                      <option value={100}>100 stories</option>
                      <option value={250}>250 stories</option>
                      <option value={500}>500 stories</option>
                      <option value={0}>All matching</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      Speed
                    </label>
                    <select
                      value={concurrency}
                      onChange={(e) => setConcurrency(Number(e.target.value))}
                      className="w-full h-9 bg-[#121214] border border-[#2c2c31] rounded-xl px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                    >
                      <option value={1}>Safe (1 at a time)</option>
                      <option value={2}>Balanced (2 at a time)</option>
                      <option value={3}>Fast (3 at a time)</option>
                      <option value={4}>Turbo (4 at a time)</option>
                    </select>
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={extraInstructions}
                  onChange={(e) => setExtraInstructions(e.target.value)}
                  placeholder="Optional extra instruction for AI (e.g. 'Catch implied feminization and watersports even when subtle')..."
                  className="w-full rounded-xl bg-[#121214] border border-[#2c2c31] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800] resize-none"
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky Footer */}
      <div className="px-5 py-4 border-t border-[#222226] bg-[#101012]">
        {isThisJobActive || isUploadingThis ? (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={isUploadingThis}
              onClick={bgJobs.pauseJob}
              className="flex-1 h-11 rounded-xl bg-amber-600/80 hover:bg-amber-600 text-white font-bold text-sm flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Pause className="w-4 h-4 fill-current" />
              Pause
            </button>
            <button
              type="button"
              onClick={bgJobs.cancelJob}
              className="px-4 h-11 rounded-xl bg-red-600/85 hover:bg-red-600 text-white font-bold text-sm flex items-center justify-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop
            </button>
            <button
              type="button"
              onClick={onCloseModal}
              className="px-4 h-11 rounded-xl bg-[#1e1e24] border border-[#32323a] text-zinc-200 font-semibold text-xs"
            >
              Run in BG
            </button>
          </div>
        ) : isThisJobPaused && targetedJob ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={bgJobs.resumeJob}
              className="flex-1 h-11 rounded-xl bg-[#f5b800] hover:bg-[#facc15] text-black font-bold text-sm flex items-center justify-center gap-1.5"
            >
              <Play className="w-4 h-4 fill-current" />
              Resume Scan
            </button>
            <button
              type="button"
              onClick={bgJobs.cancelJob}
              className="px-4 h-11 rounded-xl bg-red-600/85 text-white font-bold text-sm"
            >
              Stop
            </button>
          </div>
        ) : hasAIWorkConfigured ? (
          <button
            type="button"
            disabled={matchingAIStories.length === 0 || needsApiKey || isOtherJobActive}
            onClick={() => launchScan(matchingAIStories)}
            className="w-full h-11 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 hover:bg-[#facc15]"
          >
            <Play className="w-4 h-4 fill-current" />
            {isOtherJobActive
              ? 'Bulk Scan currently running...'
              : `Start Background Scan (${matchingAIStories.length} ${matchingAIStories.length === 1 ? 'story' : 'stories'})`}
          </button>
        ) : (
          <button
            type="button"
            disabled={!hasAnyTargets}
            onClick={onCloseModal}
            className="w-full h-11 rounded-xl bg-[#18181b] border border-[#2c2c31] text-zinc-300 font-semibold text-sm disabled:opacity-40"
          >
            {hasAnyTargets ? 'Done' : 'Add targets above to begin'}
          </button>
        )}
      </div>
    </div>
  );
};
