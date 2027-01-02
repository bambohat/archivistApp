import React from 'react';
import { Loader2, Check, Pause, AlertCircle, X, ChevronRight } from 'lucide-react';
import type { PersistedBgJobState } from '../utils/backgroundJobs';
import { isJobActiveStatus } from '../utils/backgroundJobs';

interface BackgroundJobBannerProps {
  jobState: PersistedBgJobState | null;
  uploadingProgress: { sent: number; total: number } | null;
  onOpen: () => void;
  onDismiss: () => void;
}

export const BackgroundJobBanner: React.FC<BackgroundJobBannerProps> = ({
  jobState,
  uploadingProgress,
  onOpen,
  onDismiss,
}) => {
  if (!jobState || jobState.dismissedBanner) return null;

  const status = jobState.summary?.status;
  const active = isJobActiveStatus(status) || Boolean(uploadingProgress);
  const paused = status === 'paused';
  const done = status === 'completed';
  const cancelled = status === 'cancelled';

  const total = uploadingProgress?.total || jobState.summary?.totalExpected || 0;
  const doneCount = jobState.summary?.doneCount || 0;
  const pct = total > 0 ? Math.min(100, Math.round((doneCount / total) * 100)) : 0;

  return (
    <div className="fixed bottom-20 left-3 right-3 sm:left-auto sm:right-5 sm:w-96 z-40 animate-slide-up">
      <div
        onClick={onOpen}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onOpen();
        }}
        className="w-full rounded-2xl bg-[#141417]/95 backdrop-blur-md border border-[#f5b800]/45 shadow-2xl px-3.5 py-2.5 flex items-center gap-3 cursor-pointer hover:border-[#f5b800]"
      >
        <div
          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
            done
              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-400'
              : paused
              ? 'bg-amber-950/70 border-amber-500/40 text-amber-300'
              : cancelled
              ? 'bg-zinc-900 border-zinc-600/40 text-zinc-400'
              : 'bg-[#221902] border-[#f5b800]/40 text-[#f5b800]'
          }`}
        >
          {active ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : done ? (
            <Check className="w-4 h-4" />
          ) : paused ? (
            <Pause className="w-4 h-4" />
          ) : (
            <AlertCircle className="w-4 h-4" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-white">
            <span className="truncate">
              {uploadingProgress
                ? `Queueing ${jobState.kind === 'autotag' ? 'Auto-Tag' : 'Add/Rem'}...`
                : done
                ? `${jobState.kind === 'autotag' ? 'Auto-Tag' : 'Add/Rem'} Complete`
                : paused
                ? `${jobState.kind === 'autotag' ? 'Auto-Tag' : 'Add/Rem'} Paused`
                : cancelled
                ? `${jobState.kind === 'autotag' ? 'Auto-Tag' : 'Add/Rem'} Stopped`
                : `${jobState.kind === 'autotag' ? 'Auto-Tag' : 'Add/Rem'} Running`}
            </span>
            <span className="text-[#f5b800] tabular-nums shrink-0">
              {uploadingProgress
                ? `${uploadingProgress.sent}/${uploadingProgress.total}`
                : `${doneCount}/${total} (${pct}%)`}
            </span>
          </div>

          <div className="mt-1 h-1.5 w-full rounded-full bg-[#242429] overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${done ? 'bg-emerald-400' : paused ? 'bg-amber-400' : 'bg-[#f5b800]'}`}
              style={{
                width: `${
                  uploadingProgress && uploadingProgress.total > 0
                    ? Math.round((uploadingProgress.sent / uploadingProgress.total) * 100)
                    : pct
                }%`,
              }}
            />
          </div>

          <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-400">
            <span className="truncate">
              {jobState.kind === 'targeted'
                ? `${jobState.updatedCount} updated · +${jobState.addedTotal} / −${jobState.removedTotal}`
                : `${jobState.updatedCount} updated`}
              {jobState.errorCount > 0 ? ` · ${jobState.errorCount} err` : ''}
            </span>
            <span className="flex items-center gap-0.5 text-[#f5b800]/90 font-semibold shrink-0">
              {active ? 'Safe to lock' : 'View'}
              <ChevronRight className="w-3 h-3" />
            </span>
          </div>
        </div>

        {!active && (
          <button
            type="button"
            aria-label="Dismiss status"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss();
            }}
            className="p-1 text-zinc-500 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
