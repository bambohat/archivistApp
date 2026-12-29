import React, { useState } from 'react';
import { Folder as FolderIcon, FolderPlus, X, Check } from 'lucide-react';
import type { Folder } from '../types/archive';

interface FolderPickerModalProps {
  open: boolean;
  title?: string;
  folders: Folder[];
  currentFolderId: string | null;
  onSelect: (folderId: string | null) => void;
  onCreateFolder: (name: string, parentId: string | null) => Promise<Folder>;
  onClose: () => void;
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  open,
  title = 'Move to Folder',
  folders,
  currentFolderId,
  onSelect,
  onCreateFolder,
  onClose,
}) => {
  const [newName, setNewName] = useState('');
  const [newParentId, setNewParentId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  if (!open) return null;

  const renderTree = (parentId: string | null, depth: number): React.ReactNode => {
    const children = folders.filter((f) => f.parentId === parentId);
    return children.map((f) => {
      const selected = currentFolderId === f.id;
      return (
        <React.Fragment key={f.id}>
          <button
            onClick={() => onSelect(f.id)}
            style={{ paddingLeft: `${14 + depth * 20}px` }}
            className={`w-full flex items-center gap-2.5 pr-4 py-3 text-left rounded-xl transition-colors min-h-[44px] ${
              selected
                ? 'bg-[#221902] text-[#f5b800] border border-[#f5b800]/40'
                : 'text-zinc-200 hover:bg-[#1e1e22] border border-transparent'
            }`}
          >
            <FolderIcon className={`w-4 h-4 shrink-0 ${selected ? 'text-[#f5b800]' : 'text-amber-400/80'}`} />
            <span className="truncate flex-1 text-sm font-medium">{f.name}</span>
            {selected && <Check className="w-4 h-4 text-[#f5b800] shrink-0" />}
          </button>
          {renderTree(f.id, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setCreating(true);
    try {
      const created = await onCreateFolder(trimmed, newParentId);
      setNewName('');
      onSelect(created.id);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4 animate-fade-in">
      <div className="w-full max-w-md bg-[#121214] border border-[#27272a] rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl animate-slide-up max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#222226]">
          <h3 className="text-base font-bold text-white">{title}</h3>
          <button
            onClick={onClose}
            aria-label="Close folder picker"
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1f1f24] min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <button
            onClick={() => onSelect(null)}
            className={`w-full flex items-center gap-2.5 px-3.5 py-3 text-left rounded-xl transition-colors min-h-[44px] ${
              currentFolderId === null
                ? 'bg-[#221902] text-[#f5b800] border border-[#f5b800]/40'
                : 'text-zinc-300 hover:bg-[#1e1e22] border border-transparent'
            }`}
          >
            <FolderIcon className="w-4 h-4 shrink-0 text-zinc-400" />
            <span className="flex-1 text-sm font-medium">Root (No Folder)</span>
            {currentFolderId === null && <Check className="w-4 h-4 text-[#f5b800] shrink-0" />}
          </button>
          {renderTree(null, 0)}
        </div>

        <form onSubmit={handleCreate} className="p-4 border-t border-[#222226] bg-[#0d0d0f] space-y-2.5">
          <div className="text-xs font-semibold text-zinc-400 flex items-center gap-1.5">
            <FolderPlus className="w-3.5 h-3.5 text-[#f5b800]" />
            Create Nested Folder
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New folder name..."
              className="flex-1 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]/60"
            />
            <button
              type="submit"
              disabled={!newName.trim() || creating}
              className="px-4 py-2.5 rounded-xl bg-[#f5b800] text-black text-sm font-semibold disabled:opacity-40 whitespace-nowrap"
            >
              Add
            </button>
          </div>
          {folders.length > 0 && (
            <select
              value={newParentId || ''}
              onChange={(e) => setNewParentId(e.target.value || null)}
              className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2 text-xs text-zinc-300 focus:outline-none focus:border-[#f5b800]/60"
            >
              <option value="">Parent: Root</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  Parent: {f.name}
                </option>
              ))}
            </select>
          )}
        </form>
      </div>
    </div>
  );
};
