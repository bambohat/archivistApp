import React from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  text: string;
  kind: 'success' | 'error' | 'info';
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export const Toast: React.FC<ToastProps> = ({ toast, onDismiss }) => {
  if (!toast) return null;

  const colors =
    toast.kind === 'error'
      ? 'bg-[#251212] border-red-500/40 text-red-200'
      : toast.kind === 'success'
      ? 'bg-[#1a180d] border-[#f5b800]/45 text-[#fde68a]'
      : 'bg-[#18181b] border-[#2e2e32] text-zinc-100';

  const Icon =
    toast.kind === 'error' ? AlertCircle : toast.kind === 'success' ? CheckCircle2 : Info;

  return (
    <div className="fixed bottom-[88px] lg:bottom-6 right-4 left-4 lg:left-auto z-50 flex justify-center lg:justify-end pointer-events-none pb-safe">
      <div
        role="status"
        className={`pointer-events-auto animate-slide-up flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-2xl max-w-md text-sm font-medium ${colors}`}
      >
        <Icon className="w-4 h-4 shrink-0" />
        <span className="flex-1">{toast.text}</span>
        <button
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="p-1 opacity-70 hover:opacity-100 transition-opacity"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
