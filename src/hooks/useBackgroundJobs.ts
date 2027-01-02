import { useCallback, useEffect, useRef, useState } from 'react';
import type { AISettings, Story, TaggingProfile } from '../types/archive';
import { archivistDB } from '../db/database';
import {
  cleanCompletePreview,
  endingDisplayLabel,
  endingValueToId,
  normalizeGenresWithProfile,
  normalizeTagsWithProfile,
  resolveCanonicalFromList,
} from '../utils/tagTaxonomy';
import {
  chunkBgUploadItems,
  isJobActiveStatus,
  loadPersistedBgJob,
  postJobJson,
  savePersistedBgJob,
  type BgAutotagApplyConfig,
  type BgChangeEntry,
  type BgJobKind,
  type BgJobResultItem,
  type BgJobSummary,
  type BgTargetedStoryWork,
  type BgUploadItem,
  type PersistedBgJobState,
} from '../utils/backgroundJobs';

interface UseBackgroundJobsArgs {
  taggingProfile: TaggingProfile;
  aiSettings: AISettings;
  onRefreshStories: () => Promise<void>;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

export interface StartBgJobParams {
  kind: BgJobKind;
  label: string;
  concurrency: number;
  sharedConfig: Record<string, unknown>;
  items: BgUploadItem[];
  autotagConfig?: BgAutotagApplyConfig;
  targetedWorkByStory?: Record<string, BgTargetedStoryWork>;
  targetedSummary?: PersistedBgJobState['targetedSummary'];
}

function normKey(s: string | null | undefined): string {
  return String(s || '').trim().toLowerCase();
}

function storyEndLbl(story: Story): string {
  return story.endingType ? endingDisplayLabel(story.endingType) : '';
}

export function useBackgroundJobs({
  taggingProfile,
  aiSettings,
  onRefreshStories,
  onNotify,
}: UseBackgroundJobsArgs) {
  const [jobState, setJobState] = useState<PersistedBgJobState | null>(() => loadPersistedBgJob());
  const [uploadingProgress, setUploadingProgress] = useState<{ sent: number; total: number } | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);

  const jobRef = useRef<PersistedBgJobState | null>(jobState);
  const profileRef = useRef<TaggingProfile>(taggingProfile);
  const aiRef = useRef<AISettings>(aiSettings);
  const pollingRef = useRef(false);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const syncTimerRef = useRef<number | null>(null);

  jobRef.current = jobState;
  profileRef.current = taggingProfile;
  aiRef.current = aiSettings;

  const commitJob = useCallback((next: PersistedBgJobState | null) => {
    jobRef.current = next;
    setJobState(next);
    savePersistedBgJob(next);
  }, []);

  const maybeNotifyComplete = useCallback((state: PersistedBgJobState) => {
    if (state.notifiedDone) return;
    const msg =
      state.kind === 'autotag'
        ? `Bulk Auto-Tag finished: ${state.updatedCount} stories updated.`
        : `Add/Remove scan finished: ${state.updatedCount} stories updated (+${state.addedTotal} / −${state.removedTotal}).`;
    onNotify(msg, state.updatedCount > 0 || state.errorCount === 0 ? 'success' : 'error');
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
      try {
        new Notification('The Archivist', { body: msg });
      } catch {
        // ignore notification errors
      }
    }
  }, [onNotify]);

  const applyResultsToDB = useCallback(
    async (current: PersistedBgJobState, results: BgJobResultItem[], nextCursor: number, summary: BgJobSummary): Promise<PersistedBgJobState> => {
      const appliedSet = new Set(current.appliedIds);
      const nextCounts = { ...current.itemCounts };
      let nextUpdated = current.updatedCount;
      let nextAdded = current.addedTotal;
      let nextRemoved = current.removedTotal;
      let nextErrors = current.errorCount;
      let nextLastError = current.lastError;
      const nextChanges = [...current.recentChanges];
      const nextFailed = [...current.failedStories];
      const profile = profileRef.current;

      let touchedDB = 0;

      for (const res of results) {
        if (appliedSet.has(res.storyId)) continue;
        appliedSet.add(res.storyId);

        if (!res.ok) {
          nextErrors++;
          nextLastError = res.error || 'Request failed.';
          nextFailed.unshift({
            storyId: res.storyId,
            title: res.title,
            error: nextLastError,
          });
          continue;
        }

        const data = res.data || {};
        const story = await archivistDB.getStoryById(res.storyId);
        if (!story) continue;

        if (current.kind === 'autotag') {
          const cfg = current.autotagConfig || {
            wantTags: true,
            wantPreview: true,
            wantGenres: true,
            wantIntensity: true,
            wantEnding: true,
            replaceExisting: true,
          };
          const patch: Partial<Story> = { aiTaggedAt: Date.now() };
          let finalTags = story.tags;
          let finalGenres = story.genres;
          let finalIntensity = story.intensity;
          let finalEnding = story.endingType;

          if (cfg.wantTags && Array.isArray(data.tags) && data.tags.length > 0) {
            const cleanIncoming = normalizeTagsWithProfile(data.tags as string[], profile);
            if (!cfg.replaceExisting && story.tags.length > 0) {
              const seen = new Set(story.tags.map(normKey));
              const merged = [...story.tags];
              for (const t of cleanIncoming) {
                if (!seen.has(normKey(t))) {
                  seen.add(normKey(t));
                  merged.push(t);
                }
              }
              finalTags = merged.slice(0, Math.max(profile.maxTags, 10));
            } else {
              finalTags = cleanIncoming;
            }
            if (finalTags.length > 0) patch.tags = finalTags;
          }

          if (cfg.wantPreview && typeof data.preview === 'string' && data.preview.trim()) {
            if (cfg.replaceExisting || !story.aiPreview?.trim()) {
              patch.aiPreview = cleanCompletePreview(data.preview.trim(), profile.previewMaxChars + 20);
            }
          }

          if (cfg.wantGenres && Array.isArray(data.genres) && data.genres.length > 0) {
            const cleanGenres = normalizeGenresWithProfile(data.genres as string[], profile);
            if (!cfg.replaceExisting && story.genres.length > 0) {
              const seen = new Set(story.genres.map(normKey));
              const merged = [...story.genres];
              for (const g of cleanGenres) {
                if (!seen.has(normKey(g))) {
                  seen.add(normKey(g));
                  merged.push(g);
                }
              }
              finalGenres = merged.slice(0, Math.max(profile.maxGenres, 4));
            } else {
              finalGenres = cleanGenres;
            }
            if (finalGenres.length > 0) patch.genres = finalGenres;
          }

          if (cfg.wantIntensity && data.intensity) {
            const resolvedInt = resolveCanonicalFromList(
              String(data.intensity),
              profile.canonicalIntensities,
              profile.strictIntensity
            );
            if (resolvedInt && (cfg.replaceExisting || !story.intensity)) {
              finalIntensity = resolvedInt;
              patch.intensity = resolvedInt;
            }
          }

          if (cfg.wantEnding && data.endingType) {
            const resolvedEndLabel = resolveCanonicalFromList(
              endingDisplayLabel(String(data.endingType)),
              profile.canonicalEndings,
              profile.strictEnding
            );
            if (resolvedEndLabel && (cfg.replaceExisting || !story.endingType)) {
              finalEnding = endingValueToId(resolvedEndLabel);
              patch.endingType = finalEnding;
            }
          }

          if (Object.keys(patch).length > 1) {
            await archivistDB.updateStoryMeta(story.id, patch);
            touchedDB++;
            nextUpdated++;
            const entry: BgChangeEntry = {
              storyId: story.id,
              title: story.title,
              tags: finalTags,
              genres: finalGenres,
              intensity: finalIntensity,
              endingType: finalEnding,
              preview: patch.aiPreview || story.aiPreview || '',
              at: res.finishedAt || Date.now(),
            };
            nextChanges.unshift(entry);
          }
        } else {
          // Targeted Add / Remove strict allowlist merge
          const work = current.targetedWorkByStory?.[story.id];
          const patch: Partial<Story> = {};
          const entry: BgChangeEntry = {
            storyId: story.id,
            title: story.title,
            addedTags: [],
            removedTags: [],
            addedGenres: [],
            removedGenres: [],
            at: res.finishedAt || Date.now(),
          };

          const missingTags = work?.missingTags ?? (Array.isArray(data.addTags) ? (data.addTags as string[]) : []);
          const verifyRemTags = work?.verifyRemTags ?? (Array.isArray(data.removeTags) ? (data.removeTags as string[]) : []);
          const missingGenres = work?.missingGenres ?? (Array.isArray(data.addGenres) ? (data.addGenres as string[]) : []);
          const verifyRemGenres = work?.verifyRemGenres ?? (Array.isArray(data.removeGenres) ? (data.removeGenres as string[]) : []);
          const needIntensities = work?.needIntensities ?? (data.addIntensity ? [String(data.addIntensity)] : []);
          const verifyRemIntensities = work?.verifyRemIntensities ?? (data.clearIntensity && story.intensity ? [story.intensity] : []);
          const needEndings = work?.needEndings ?? (data.addEnding ? [endingDisplayLabel(String(data.addEnding))] : []);
          const verifyRemEndings = work?.verifyRemEndings ?? (data.clearEnding && story.endingType ? [storyEndLbl(story)] : []);

          // Tags
          let nextTags = [...story.tags];
          const allowAddTags = new Set(missingTags.map(normKey));
          const allowRemTags = new Set(verifyRemTags.map(normKey));

          if (Array.isArray(data.removeTags) && allowRemTags.size > 0) {
            const toDrop = new Set((data.removeTags as string[]).map(normKey).filter((k) => allowRemTags.has(k)));
            if (toDrop.size > 0) {
              const kept: string[] = [];
              for (const t of nextTags) {
                if (toDrop.has(normKey(t))) {
                  entry.removedTags!.push(t);
                  nextCounts[`-${t}`] = (nextCounts[`-${t}`] || 0) + 1;
                } else {
                  kept.push(t);
                }
              }
              nextTags = kept;
            }
          }
          if (Array.isArray(data.addTags) && allowAddTags.size > 0) {
            const existingSet = new Set(nextTags.map(normKey));
            for (const rawTag of data.addTags as string[]) {
              const canonical = missingTags.find((m) => normKey(m) === normKey(rawTag));
              if (!canonical) continue;
              if (!existingSet.has(normKey(canonical))) {
                existingSet.add(normKey(canonical));
                nextTags.push(canonical);
                entry.addedTags!.push(canonical);
                nextCounts[`+${canonical}`] = (nextCounts[`+${canonical}`] || 0) + 1;
              }
            }
          }
          if (entry.addedTags!.length > 0 || entry.removedTags!.length > 0) {
            patch.tags = nextTags;
          }

          // Genres
          let nextGenres = [...story.genres];
          const allowAddGenres = new Set(missingGenres.map(normKey));
          const allowRemGenres = new Set(verifyRemGenres.map(normKey));

          if (Array.isArray(data.removeGenres) && allowRemGenres.size > 0) {
            const toDrop = new Set((data.removeGenres as string[]).map(normKey).filter((k) => allowRemGenres.has(k)));
            if (toDrop.size > 0) {
              const kept: string[] = [];
              for (const g of nextGenres) {
                if (toDrop.has(normKey(g))) {
                  entry.removedGenres!.push(g);
                  nextCounts[`-Genre: ${g}`] = (nextCounts[`-Genre: ${g}`] || 0) + 1;
                } else {
                  kept.push(g);
                }
              }
              nextGenres = kept;
            }
          }
          if (Array.isArray(data.addGenres) && allowAddGenres.size > 0) {
            const existingSet = new Set(nextGenres.map(normKey));
            for (const rawG of data.addGenres as string[]) {
              const canonical = missingGenres.find((m) => normKey(m) === normKey(rawG));
              if (!canonical) continue;
              if (!existingSet.has(normKey(canonical))) {
                existingSet.add(normKey(canonical));
                nextGenres.push(canonical);
                entry.addedGenres!.push(canonical);
                nextCounts[`+Genre: ${canonical}`] = (nextCounts[`+Genre: ${canonical}`] || 0) + 1;
              }
            }
          }
          if (entry.addedGenres!.length > 0 || entry.removedGenres!.length > 0) {
            patch.genres = nextGenres;
          }

          // Intensity
          if (data.addIntensity && needIntensities.length > 0) {
            const matched = needIntensities.find((x) => normKey(x) === normKey(String(data.addIntensity)));
            if (matched && normKey(matched) !== normKey(story.intensity)) {
              patch.intensity = matched;
              entry.intensityChange = `${story.intensity || 'None'} → ${matched}`;
              nextCounts[`+Intensity: ${matched}`] = (nextCounts[`+Intensity: ${matched}`] || 0) + 1;
            }
          } else if (data.clearIntensity && verifyRemIntensities.length > 0 && story.intensity) {
            entry.intensityChange = `${story.intensity} → (cleared)`;
            nextCounts[`-Intensity: ${story.intensity}`] = (nextCounts[`-Intensity: ${story.intensity}`] || 0) + 1;
            patch.intensity = null;
          }

          // Ending
          if (data.addEnding && needEndings.length > 0) {
            const rawLbl = endingDisplayLabel(String(data.addEnding));
            const matched = needEndings.find((x) => normKey(x) === normKey(rawLbl));
            if (matched) {
              const nextId = endingValueToId(matched);
              if (nextId && normKey(story.endingType) !== normKey(nextId)) {
                patch.endingType = nextId;
                entry.endingChange = `${storyEndLbl(story) || 'None'} → ${matched}`;
                nextCounts[`+Ending: ${matched}`] = (nextCounts[`+Ending: ${matched}`] || 0) + 1;
              }
            }
          } else if (data.clearEnding && verifyRemEndings.length > 0 && story.endingType) {
            const prevLbl = storyEndLbl(story);
            entry.endingChange = `${prevLbl} → (cleared)`;
            nextCounts[`-Ending: ${prevLbl}`] = (nextCounts[`-Ending: ${prevLbl}`] || 0) + 1;
            patch.endingType = null;
          }

          if (Object.keys(patch).length > 0) {
            await archivistDB.updateStoryMeta(story.id, patch);
            touchedDB++;
            nextUpdated++;
            nextAdded +=
              entry.addedTags!.length +
              entry.addedGenres!.length +
              (patch.intensity ? 1 : 0) +
              (patch.endingType ? 1 : 0);
            nextRemoved +=
              entry.removedTags!.length +
              entry.removedGenres!.length +
              (patch.intensity === null ? 1 : 0) +
              (patch.endingType === null ? 1 : 0);
            nextChanges.unshift(entry);
          }
        }
      }

      if (touchedDB > 0) {
        onRefreshStories().catch(() => undefined);
      }

      const isDone = summary.status === 'completed';
      const nextState: PersistedBgJobState = {
        ...current,
        cursor: nextCursor,
        appliedIds: Array.from(appliedSet),
        updatedCount: nextUpdated,
        addedTotal: nextAdded,
        removedTotal: nextRemoved,
        errorCount: summary.errorCount,
        lastError: summary.lastError || nextLastError,
        autoPausedReason: summary.autoPausedReason,
        summary,
        itemCounts: nextCounts,
        recentChanges: nextChanges.slice(0, 60),
        failedStories: nextFailed.slice(0, 200),
        notifiedDone: current.notifiedDone || isDone,
      };
      return nextState;
    },
    [onRefreshStories]
  );

  const syncOnce = useCallback(async () => {
    const current = jobRef.current;
    if (!current || pollingRef.current) return;
    pollingRef.current = true;
    try {
      const resp = await fetch(`/api/jobs/${encodeURIComponent(current.jobId)}?since=${current.cursor}`);
      if (resp.status === 404) {
        // Server restarted; preserve report/progress and mark paused/lost gracefully
        if (isJobActiveStatus(current.summary?.status)) {
          commitJob({
            ...current,
            summary: current.summary
              ? { ...current.summary, status: 'paused', autoPausedReason: 'Server restarted while running. Progress saved locally — tap Resume/Scan to continue remaining stories.' }
              : null,
            autoPausedReason: 'Server restarted while running. All synced changes are saved.',
          });
        }
        return;
      }
      if (!resp.ok) return;
      const payload = (await resp.json()) as {
        job: BgJobSummary;
        nextCursor: number;
        results: BgJobResultItem[];
      };
      const prevDone = current.summary?.status === 'completed';
      const nextState = await applyResultsToDB(current, payload.results || [], payload.nextCursor, payload.job);
      commitJob(nextState);
      if (!prevDone && payload.job.status === 'completed') {
        maybeNotifyComplete({ ...nextState, notifiedDone: false });
      }
    } catch {
      // Transient offline / screen waking up — ignore cleanly, next tick retries
    } finally {
      pollingRef.current = false;
    }
  }, [applyResultsToDB, commitJob, maybeNotifyComplete]);

  // Poll loop + wake/visibility/focus/online instant re-sync
  useEffect(() => {
    const schedule = () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      const cur = jobRef.current;
      if (!cur) return;
      const active = isJobActiveStatus(cur.summary?.status);
      if (!active && cur.cursor >= (cur.summary?.resultCount || 0)) return;
      const delay = document.hidden ? 8000 : 2000;
      syncTimerRef.current = window.setTimeout(async () => {
        await syncOnce();
        schedule();
      }, delay);
    };

    const handleWake = () => {
      if (jobRef.current) {
        syncOnce().then(schedule).catch(() => undefined);
      }
    };

    // Sync immediately on mount if there's an existing job
    handleWake();

    document.addEventListener('visibilitychange', handleWake);
    window.addEventListener('focus', handleWake);
    window.addEventListener('online', handleWake);
    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      document.removeEventListener('visibilitychange', handleWake);
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('online', handleWake);
    };
  }, [jobState?.jobId, jobState?.summary?.status, syncOnce]);

  // Release wake lock on unmount
  useEffect(() => {
    return () => {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
      }
    };
  }, []);

  const toggleWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinel> } }).wakeLock;
    if (!wl) {
      onNotify('Keep-screen-awake is not supported in this browser, but scanning still runs on the server!', 'info');
      return;
    }
    try {
      const sentinel = await wl.request('screen');
      sentinel.addEventListener('release', () => {
        wakeLockRef.current = null;
        setWakeLockActive(false);
      });
      wakeLockRef.current = sentinel;
      setWakeLockActive(true);
      onNotify('Screen will stay awake while this tab is open.', 'success');
    } catch {
      onNotify('Could not lock screen awake — scanning still runs on the server even if screen turns off.', 'info');
    }
  }, [onNotify]);

  const startBackgroundJob = useCallback(
    async (params: StartBgJobParams): Promise<boolean> => {
      if (params.items.length === 0) return false;
      const ai = aiRef.current;

      // Request notification permission softly if undecided (never blocks job)
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => undefined);
      }

      setUploadingProgress({ sent: 0, total: params.items.length });
      try {
        const created = await postJobJson<{ job: BgJobSummary }>('/api/jobs/create', {
          kind: params.kind,
          label: params.label,
          aiConfig: {
            provider: ai.provider,
            baseUrl: ai.baseUrl,
            apiKey: ai.apiKey,
            model: ai.activeModel,
          },
          sharedConfig: params.sharedConfig,
          concurrency: params.concurrency,
          totalExpected: params.items.length,
        });

        const initState: PersistedBgJobState = {
          jobId: created.job.id,
          kind: params.kind,
          label: params.label,
          cursor: 0,
          appliedIds: [],
          startedAt: Date.now(),
          updatedCount: 0,
          addedTotal: 0,
          removedTotal: 0,
          errorCount: 0,
          lastError: null,
          autoPausedReason: null,
          summary: created.job,
          itemCounts: {},
          recentChanges: [],
          failedStories: [],
          autotagConfig: params.autotagConfig,
          targetedWorkByStory: params.targetedWorkByStory,
          targetedSummary: params.targetedSummary,
          dismissedBanner: false,
          notifiedDone: false,
        };
        commitJob(initState);

        // Upload stories in size-safe chunks (server starts working on chunk 1 immediately!)
        const chunks = chunkBgUploadItems(params.items);
        let sent = 0;
        for (const chunk of chunks) {
          let ok = false;
          let lastErr: unknown = null;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const res = await postJobJson<{ job: BgJobSummary }>(
                `/api/jobs/${encodeURIComponent(created.job.id)}/enqueue`,
                { items: chunk }
              );
              if (jobRef.current?.jobId === created.job.id) {
                commitJob({ ...jobRef.current, summary: res.job });
              }
              ok = true;
              break;
            } catch (err) {
              lastErr = err;
              if (attempt === 0) await new Promise((r) => setTimeout(r, 900));
            }
          }
          if (!ok) throw lastErr || new Error('Failed sending stories to background server.');
          sent += chunk.length;
          setUploadingProgress({ sent, total: params.items.length });
        }

        const finalized = await postJobJson<{ job: BgJobSummary }>(
          `/api/jobs/${encodeURIComponent(created.job.id)}/finalize-upload`
        );
        if (jobRef.current?.jobId === created.job.id) {
          commitJob({ ...jobRef.current, summary: finalized.job });
        }
        onNotify(
          `Running in background (${params.items.length} stories) — safe to lock your screen or switch apps!`,
          'success'
        );
        return true;
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not start background job.', 'error');
        return false;
      } finally {
        setUploadingProgress(null);
      }
    },
    [commitJob, onNotify]
  );

  const pauseJob = useCallback(async () => {
    const cur = jobRef.current;
    if (!cur) return;
    try {
      const res = await postJobJson<{ job: BgJobSummary }>(`/api/jobs/${encodeURIComponent(cur.jobId)}/pause`);
      commitJob({ ...cur, summary: res.job });
      onNotify('Background scan paused — progress saved.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not pause job.', 'error');
    }
  }, [commitJob, onNotify]);

  const resumeJob = useCallback(async () => {
    const cur = jobRef.current;
    if (!cur) return;
    const ai = aiRef.current;
    try {
      const res = await postJobJson<{ job: BgJobSummary }>(`/api/jobs/${encodeURIComponent(cur.jobId)}/resume`, {
        aiConfig: {
          provider: ai.provider,
          baseUrl: ai.baseUrl,
          apiKey: ai.apiKey,
          model: ai.activeModel,
        },
      });
      commitJob({ ...cur, summary: res.job, autoPausedReason: null });
      onNotify('Background scan resumed.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Server no longer holds this queue — start a new scan to finish remaining stories.', 'info');
    }
  }, [commitJob, onNotify]);

  const cancelJob = useCallback(async () => {
    const cur = jobRef.current;
    if (!cur) return;
    try {
      const res = await postJobJson<{ job: BgJobSummary }>(`/api/jobs/${encodeURIComponent(cur.jobId)}/cancel`);
      await syncOnce();
      if (jobRef.current) {
        commitJob({ ...jobRef.current, summary: res.job });
      }
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => undefined);
        wakeLockRef.current = null;
        setWakeLockActive(false);
      }
      onNotify('Background scan stopped — all finished updates are saved.', 'info');
    } catch {
      commitJob({ ...cur, summary: cur.summary ? { ...cur.summary, status: 'cancelled' } : null });
    }
  }, [commitJob, onNotify, syncOnce]);

  const dismissBanner = useCallback(() => {
    const cur = jobRef.current;
    if (!cur) return;
    commitJob({ ...cur, dismissedBanner: true });
  }, [commitJob]);

  const clearJob = useCallback(() => {
    const cur = jobRef.current;
    if (cur) {
      fetch(`/api/jobs/${encodeURIComponent(cur.jobId)}`, { method: 'DELETE' }).catch(() => undefined);
    }
    commitJob(null);
  }, [commitJob]);

  return {
    jobState,
    uploadingProgress,
    wakeLockActive,
    toggleWakeLock,
    startBackgroundJob,
    pauseJob,
    resumeJob,
    cancelJob,
    dismissBanner,
    clearJob,
    syncOnce,
  };
}
