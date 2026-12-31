import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Heart, Trash2, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: 'danger' | 'warning' | 'favorite';
  requireAcknowledge?: boolean;
  acknowledgeLabel?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Delete Permanently',
  tone = 'danger',
  requireAcknowledge = false,
  acknowledgeLabel = 'Yes, I understand this cannot be undone',
  onConfirm,
  onCancel,
}) => {
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (open) setChecked(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onCancel]);

  if (!open) return null;

  const canConfirm = !requireAcknowledge || checked;
  const isFavorite = tone === 'favorite';
  const isWarning = tone === 'warning';

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in"
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-sm bg-[#141416] rounded-2xl overflow-hidden shadow-2xl animate-slide-up border ${
          isFavorite
            ? 'border-rose-500/35'
            : isWarning
            ? 'border-[#f5b800]/45'
            : 'border-red-500/35'
        }`}
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                isFavorite
                  ? 'bg-rose-500/15 border-rose-500/35'
                  : isWarning
                  ? 'bg-[#221902] border-[#f5b800]/45'
                  : 'bg-red-500/15 border-red-500/35'
              }`}
            >
              {isFavorite ? (
                <Heart className="w-5 h-5 text-rose-400" />
              ) : isWarning ? (
                <AlertTriangle className="w-5 h-5 text-[#f5b800]" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-red-400" />
              )}
            </div>
            <h3 className="text-base font-bold text-white leading-tight">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="p-1.5 text-zinc-400 hover:text-white rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pb-5 space-y-4">
          <p className="text-sm text-zinc-300 leading-relaxed">{message}</p>

          {requireAcknowledge && (
            <label
              className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer select-none ${
                isWarning
                  ? 'bg-[#1f1907] border-[#f5b800]/30'
                  : 'bg-[#1c1313] border-red-500/25'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
                className={`w-4 h-4 mt-0.5 rounded shrink-0 ${
                  isWarning ? 'accent-[#f5b800]' : 'accent-red-500'
                }`}
              />
              <span
                className={`text-xs font-medium leading-snug ${
                  isWarning ? 'text-amber-200' : 'text-red-200'
                }`}
              >
                {acknowledgeLabel}
              </span>
            </label>
          )}

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="h-11 rounded-xl bg-[#1f1f24] border border-[#2f2f36] text-sm font-semibold text-zinc-100 hover:bg-[#27272d]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={onConfirm}
              className={`h-11 rounded-xl text-sm font-bold flex items-center justify-center gap-1.5 transition-colors disabled:cursor-not-allowed ${
                isFavorite
                  ? 'bg-rose-600 hover:bg-rose-500 text-white disabled:bg-rose-950 disabled:text-rose-300/40'
                  : isWarning
                  ? 'bg-[#f5b800] hover:bg-[#facc15] text-black disabled:opacity-40'
                  : 'bg-red-600 hover:bg-red-500 text-white disabled:bg-red-950 disabled:text-red-300/40'
              }`}
            >
              {isFavorite ? (
                <Heart className="w-4 h-4" />
              ) : isWarning ? (
                <Check className="w-4 h-4" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
