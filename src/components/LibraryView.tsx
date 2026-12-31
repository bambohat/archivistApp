import React, { useEffect, useMemo, useState } from 'react';
import {
  Home,
  SlidersHorizontal,
  LayoutGrid,
  List,
  Grid2x2,
  AlignLeft,
  BookOpen,
  Heart,
  Folder as FolderIcon,
  FolderPlus,
  CheckSquare,
  Square,
  Trash2,
  CircleDot,
  Sun,
  ChevronRight,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  X,
  Sparkles,
  Layers,
  Tag,
} from 'lucide-react';
import {
  type FilterState,
  type Folder,
  type HistoryEntry,
  type LibrarySubTab,
  type LibraryViewMode,
  type Story,
} from '../types/archive';
import { formatWordCount, isMostlyRTL } from '../utils/textTools';
import { getStoryDisplayImage } from '../utils/richText';
import { endingDisplayLabel } from '../utils/tagTaxonomy';
import { ConfirmDialog } from './ConfirmDialog';

interface LibraryViewProps {
  stories: Story[];
  totalFiltered: number;
  allStoriesCount: number;
  favoritesCount: number;
  untaggedCount?: number;
  seriesCountMap?: Map<string, number>;
  folders: Folder[];
  history: HistoryEntry[];
  filters: FilterState;
  page: number;
  pageSize: number;
  defaultViewMode: LibraryViewMode;
  onPageChange: (p: number) => void;
  onFiltersChange: (next: FilterState) => void;
  onOpenFilters: () => void;
  onOpenAutoTag?: () => void;
  onOpenSeries?: () => void;
  onEditTags?: (story: Story) => void;
  onOpenStory: (story: Story) => void;
  onOpenStoryById: (storyId: string) => void;
  onToggleFavorite: (story: Story) => void;
  onOpenFolderPicker: (storyIds: string[], currentFolderId: string | null) => void;
  onBulkDelete: (storyIds: string[]) => void;
  onCreateFolder: (name: string, parentId: string | null) => Promise<Folder>;
  onDeleteFolder: (id: string) => Promise<void>;
}

const VIEW_MODES: Array<{
  id: LibraryViewMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'cards', label: 'Cards', icon: LayoutGrid },
  { id: 'list', label: 'List', icon: List },
  { id: 'grid', label: 'Grid', icon: Grid2x2 },
  { id: 'minimal', label: 'Minimal', icon: AlignLeft },
];

export const LibraryView: React.FC<LibraryViewProps> = ({
  stories,
  totalFiltered,
  allStoriesCount,
  favoritesCount,
  untaggedCount = 0,
  seriesCountMap,
  folders,
  history,
  filters,
  page,
  pageSize,
  defaultViewMode,
  onPageChange,
  onFiltersChange,
  onOpenFilters,
  onOpenAutoTag,
  onOpenSeries,
  onEditTags,
  onOpenStory,
  onOpenStoryById,
  onToggleFavorite,
  onOpenFolderPicker,
  onBulkDelete,
  onCreateFolder,
  onDeleteFolder,
}) => {
  const [viewMode, setViewMode] = useState<LibraryViewMode>(defaultViewMode);
  useEffect(() => {
    setViewMode(defaultViewMode);
  }, [defaultViewMode]);
  const [subTab, setSubTab] = useState<LibrarySubTab>('library');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParent, setNewFolderParent] = useState<string | null>(null);
  const [pendingBulkDelete, setPendingBulkDelete] = useState<string[] | null>(null);
  const [pendingDeleteFolder, setPendingDeleteFolder] = useState<Folder | null>(null);
  const [jumpInput, setJumpInput] = useState('');
  const [showJumpForm, setShowJumpForm] = useState(false);
  const [expandedTagStoryIds, setExpandedTagStoryIds] = useState<Set<string>>(new Set());

  const folderNameMap = useMemo(
    () => new Map(folders.map((f) => [f.id, f.name])),
    [folders]
  );

  const activeFolder = useMemo(
    () => folders.find((f) => f.id === filters.folderId) || null,
    [folders, filters.folderId]
  );

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.readingStatus.length) n += filters.readingStatus.length;
    if (filters.includeTags.length) n += filters.includeTags.length;
    if (filters.excludeTags.length) n += filters.excludeTags.length;
    if (filters.genres.length) n += filters.genres.length;
    if (filters.intensities?.length) n += filters.intensities.length;
    if (filters.endingTypes.length) n += filters.endingTypes.length;
    if (filters.wordCountRange !== 'any') {
      if (
        filters.wordCountRange !== 'custom' ||
        filters.customWordCountValue !== null ||
        filters.customWordCountMax !== null
      ) {
        n += 1;
      }
    }
    return n;
  }, [filters]);

  const handleSubTab = (tab: LibrarySubTab) => {
    setSubTab(tab);
    if (tab === 'library') {
      onFiltersChange({ ...filters, favoritesOnly: false });
    } else if (tab === 'favorites') {
      onFiltersChange({ ...filters, favoritesOnly: true, folderId: null });
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setSelectionMode(false);
  };

  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));

  const renderFolderTree = (parentId: string | null, depth: number): React.ReactNode => {
    const children = folders.filter((f) => f.parentId === parentId);
    if (children.length === 0) return null;
    return children.map((folder) => (
      <div key={folder.id}>
        <div
          style={{ paddingLeft: `${16 + depth * 22}px` }}
          className="flex items-center justify-between gap-2 pr-3 py-3 rounded-xl bg-[#121214] border border-[#242428] mb-2 hover:border-[#f5b800]/45 transition-colors"
        >
          <button
            onClick={() => {
              onFiltersChange({ ...filters, folderId: folder.id, favoritesOnly: false });
              setSubTab('library');
            }}
            className="flex items-center gap-2.5 flex-1 text-left min-w-0 min-h-[36px]"
          >
            <FolderIcon className="w-5 h-5 text-[#f5b800] shrink-0" />
            <span className="text-sm font-semibold text-white truncate">{folder.name}</span>
            <ChevronRight className="w-4 h-4 text-zinc-500 ml-auto shrink-0" />
          </button>
          <button
            onClick={() => setPendingDeleteFolder(folder)}
            aria-label={`Delete folder ${folder.name}`}
            className="p-2 text-zinc-500 hover:text-red-400 rounded-lg transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
        {renderFolderTree(folder.id, depth + 1)}
      </div>
    ));
  };

  const handleAddFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    await onCreateFolder(newFolderName.trim(), newFolderParent);
    setNewFolderName('');
  };

  return (
    <div className="min-h-screen bg-black pb-24 lg:pb-12 pt-safe">
      <div className="max-w-6xl mx-auto px-4 lg:px-8 pt-4">
        {/* Top Bar matching Screenshot 1 */}
        <div className="flex items-center gap-2.5 mb-4">
          <button
            onClick={() => {
              onFiltersChange({ ...filters, folderId: null, favoritesOnly: false, query: '' });
              setSubTab('library');
            }}
            aria-label="Home Library"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-300 hover:text-[#f5b800] hover:bg-[#141416] transition-colors shrink-0"
          >
            <Home className="w-5 h-5" />
          </button>

          <div className="flex-1 relative">
            <input
              type="text"
              value={filters.query}
              onChange={(e) => onFiltersChange({ ...filters, query: e.target.value })}
              placeholder="Search library..."
              className="w-full h-11 bg-[#1e1e21] border border-[#2c2c31] rounded-xl px-4 text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#f5b800]/65 transition-colors"
            />
            {filters.query && (
              <button
                onClick={() => onFiltersChange({ ...filters, query: '' })}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            onClick={() => setShowHistory(true)}
            aria-label="Reading history"
            className="hidden sm:flex w-11 h-11 rounded-xl items-center justify-center text-zinc-300 hover:text-[#f5b800] hover:bg-[#141416] transition-colors shrink-0"
          >
            <Clock className="w-5 h-5" />
          </button>

          <button
            onClick={onOpenFilters}
            aria-label="Open filters"
            className="relative w-11 h-11 rounded-xl flex items-center justify-center text-zinc-200 hover:text-[#f5b800] hover:bg-[#141416] transition-colors shrink-0"
          >
            <SlidersHorizontal className="w-5 h-5" />
            {activeFilterCount > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#f5b800] text-black text-[10px] font-bold flex items-center justify-center tabular-nums">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* View Mode Switcher Row matching Screenshot 1 */}
        <div className="flex items-center gap-2 overflow-x-auto pb-2 mb-3 no-scrollbar">
          {VIEW_MODES.map((m) => {
            const Icon = m.icon;
            const active = viewMode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => setViewMode(m.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 min-h-[38px] ${
                  active
                    ? 'bg-[#f5b800] border-[#f5b800] text-black'
                    : 'bg-[#0b0b0d] border-[#26262a] text-zinc-300 hover:border-zinc-500'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {m.label}
              </button>
            );
          })}

          <div className="ml-auto flex items-center gap-2 shrink-0">
            {onOpenAutoTag && (
              <button
                type="button"
                onClick={onOpenAutoTag}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-[#c99600]/60 bg-[#221902] text-[#f5b800] hover:border-[#facc15] transition-colors whitespace-nowrap min-h-[38px]"
                title="AI Auto-Tag & 2-line preview"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Auto-Tag
                {untaggedCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#f5b800] text-black text-[10px] font-bold tabular-nums leading-none">
                    {untaggedCount}
                  </span>
                )}
              </button>
            )}
            {onOpenSeries && (
              <button
                type="button"
                onClick={onOpenSeries}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-[#26262a] bg-[#0b0b0d] text-zinc-300 hover:border-[#f5b800]/60 hover:text-[#f5b800] transition-colors whitespace-nowrap min-h-[38px]"
                title="Detect & manage multi-part series"
              >
                <Layers className="w-3.5 h-3.5" />
                Series
              </button>
            )}
            <button
              onClick={() => {
                if (selectionMode) clearSelection();
                else setSelectionMode(true);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap min-h-[38px] ${
                selectionMode
                  ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                  : 'bg-[#0b0b0d] border-[#26262a] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              {selectionMode ? 'Done' : 'Select'}
            </button>
          </div>
        </div>

        {/* Sub-Tabs matching Screenshot 1: Library (n) | Favorites (n) | Folders (n) */}
        <div className="grid grid-cols-3 border-b border-[#222226] mb-5">
          {[
            { id: 'library' as LibrarySubTab, label: 'Library', count: allStoriesCount, icon: BookOpen },
            { id: 'favorites' as LibrarySubTab, label: 'Favorites', count: favoritesCount, icon: Heart },
            { id: 'folders' as LibrarySubTab, label: 'Folders', count: folders.length, icon: FolderIcon },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleSubTab(tab.id)}
                className={`relative flex items-center justify-center gap-1.5 py-3 text-sm font-semibold transition-colors whitespace-nowrap min-h-[46px] ${
                  active ? 'text-[#f5b800]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-85">({tab.count})</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 inset-x-0 h-[2.5px] bg-[#f5b800]"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Active Folder Breadcrumb */}
        {subTab !== 'folders' && activeFolder && (
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 mb-4 rounded-xl bg-[#121214] border border-[#27272a]">
            <div className="flex items-center gap-2 text-sm text-zinc-200 min-w-0">
              <FolderIcon className="w-4 h-4 text-[#f5b800] shrink-0" />
              <span className="truncate font-medium">{activeFolder.name}</span>
            </div>
            <button
              onClick={() => onFiltersChange({ ...filters, folderId: null })}
              className="text-xs font-medium text-[#f5b800] hover:underline whitespace-nowrap"
            >
              All Stories
            </button>
          </div>
        )}

        {/* Bulk Selection Toolbar */}
        {selectionMode && selectedIds.size > 0 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 mb-4 rounded-xl bg-[#221902] border border-[#f5b800]/50">
            <span className="text-sm font-semibold text-[#facc15] tabular-nums">
              {selectedIds.size} selected
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  onOpenFolderPicker(Array.from(selectedIds), null);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#141416] border border-[#f5b800]/40 text-xs font-semibold text-zinc-100 hover:bg-[#1e1e22]"
              >
                Move to Folder
              </button>
              <button
                onClick={() => setPendingBulkDelete(Array.from(selectedIds))}
                className="px-3 py-1.5 rounded-lg bg-red-950/70 border border-red-500/40 text-xs font-semibold text-red-200 hover:bg-red-900/70"
              >
                Delete
              </button>
            </div>
          </div>
        )}

        {/* FOLDERS SUB-TAB */}
        {subTab === 'folders' ? (
          <div className="space-y-5 max-w-2xl">
            <form onSubmit={handleAddFolder} className="p-4 rounded-2xl bg-[#121214] border border-[#26262a] space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#f5b800]">
                <FolderPlus className="w-4 h-4" />
                Create Folder or Nested Collection
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Folder name..."
                  className="flex-1 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]/60"
                />
                {folders.length > 0 && (
                  <select
                    value={newFolderParent || ''}
                    onChange={(e) => setNewFolderParent(e.target.value || null)}
                    className="bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-zinc-300 focus:outline-none focus:border-[#f5b800]/60"
                  >
                    <option value="">Root level</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        Inside: {f.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="submit"
                  disabled={!newFolderName.trim()}
                  className="px-5 py-2.5 rounded-xl bg-[#f5b800] text-black text-sm font-bold disabled:opacity-40 whitespace-nowrap"
                >
                  Create
                </button>
              </div>
            </form>

            {folders.length === 0 ? (
              <div className="text-center py-12 text-zinc-500 text-sm">
                No folders yet. Create unlimited nested folders above.
              </div>
            ) : (
              <div>{renderFolderTree(null, 0)}</div>
            )}
          </div>
        ) : stories.length === 0 ? (
          <div className="text-center py-16 px-4 rounded-2xl bg-[#101012] border border-[#222226]">
            <BookOpen className="w-10 h-10 text-zinc-600 mx-auto mb-3" />
            <p className="text-base font-semibold text-zinc-200 mb-1">No matching stories</p>
            <p className="text-sm text-zinc-500">
              Try adjusting your filters or capture a new entry from the Add tab.
            </p>
          </div>
        ) : (
          <>
            {/* STORY LIST / CARDS / GRID / MINIMAL */}
            <div
              className={
                viewMode === 'cards'
                  ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4'
                  : viewMode === 'grid'
                  ? 'grid grid-cols-2 lg:grid-cols-4 gap-3'
                  : 'flex flex-col gap-2.5'
              }
            >
              {stories.map((story) => {
                const rtl = isMostlyRTL(`${story.title} ${story.excerpt}`);
                const selected = selectedIds.has(story.id);
                const endingLabel = story.endingType ? endingDisplayLabel(story.endingType) : '';
                const folderName = story.folderId ? folderNameMap.get(story.folderId) : undefined;
                const avatarSrc = getStoryDisplayImage(story);
                const previewText = story.aiPreview?.trim() || story.excerpt;
                const seriesTotal = story.seriesId ? (seriesCountMap?.get(story.seriesId) || 0) : 0;
                const showSeriesBadge = seriesTotal > 1;

                if (viewMode === 'minimal') {
                  return (
                    <button
                      key={story.id}
                      onClick={() => (selectionMode ? toggleSelect(story.id) : onOpenStory(story))}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors ${
                        selected
                          ? 'bg-[#221902] border-[#f5b800]'
                          : 'bg-[#121214] border-[#222226] hover:border-[#f5b800]/45'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {selectionMode &&
                          (selected ? (
                            <CheckSquare className="w-4 h-4 text-[#f5b800] shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-zinc-500 shrink-0" />
                          ))}
                        {avatarSrc && (
                          <img
                            src={avatarSrc}
                            alt=""
                            loading="lazy"
                            className="w-7 h-7 rounded-lg object-cover border border-white/10 shrink-0 bg-zinc-900"
                          />
                        )}
                        <span
                          dir={rtl ? 'rtl' : 'ltr'}
                          className="text-sm font-semibold text-white truncate"
                        >
                          {story.title}
                        </span>
                      </div>
                      <span className="text-xs text-zinc-500 tabular-nums shrink-0">
                        {formatWordCount(story.wordCount)} w
                      </span>
                    </button>
                  );
                }

                if (viewMode === 'list') {
                  return (
                    <div
                      key={story.id}
                      className={`flex items-center gap-3 px-4 py-3.5 rounded-xl border transition-colors ${
                        selected
                          ? 'bg-[#221902] border-[#f5b800]'
                          : 'bg-[#141416] border-[#26262a] hover:border-[#f5b800]/40'
                      }`}
                    >
                      {selectionMode && (
                        <button onClick={() => toggleSelect(story.id)} aria-label="Select story">
                          {selected ? (
                            <CheckSquare className="w-5 h-5 text-[#f5b800]" />
                          ) : (
                            <Square className="w-5 h-5 text-zinc-500" />
                          )}
                        </button>
                      )}
                      <button
                        onClick={() => (selectionMode ? toggleSelect(story.id) : onOpenStory(story))}
                        className="flex-1 flex items-center gap-3 text-left min-w-0"
                        dir={rtl ? 'rtl' : 'ltr'}
                      >
                        {avatarSrc ? (
                          <img
                            src={avatarSrc}
                            alt=""
                            loading="lazy"
                            className="w-11 h-11 rounded-xl object-cover border border-white/10 shrink-0 bg-zinc-900"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-xl bg-[#1d1d22] border border-[#2c2c34] flex items-center justify-center shrink-0 text-zinc-500">
                            <BookOpen className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-white truncate">{story.title}</div>
                          <div className="text-xs text-zinc-400 truncate mt-0.5">
                            {story.author || 'Unknown'} · {formatWordCount(story.wordCount)} words
                            {endingLabel ? ` · ${endingLabel}` : ''}
                          </div>
                        </div>
                      </button>
                      <button
                        onClick={() => onToggleFavorite(story)}
                        aria-label="Toggle favorite"
                        className="p-2 text-zinc-400 hover:text-rose-400 shrink-0"
                      >
                        <Heart className={`w-4 h-4 ${story.favorite ? 'fill-rose-400 text-rose-400' : ''}`} />
                      </button>
                    </div>
                  );
                }

                if (viewMode === 'grid') {
                  return (
                    <div
                      key={story.id}
                      onClick={() => (selectionMode ? toggleSelect(story.id) : onOpenStory(story))}
                      className={`cursor-pointer p-3.5 rounded-2xl border flex flex-col justify-between min-h-[152px] transition-colors ${
                        selected
                          ? 'bg-[#221902] border-[#f5b800]'
                          : 'bg-[#141416] border-[#26262a] hover:border-[#f5b800]/45'
                      }`}
                    >
                      <div dir={rtl ? 'rtl' : 'ltr'} className="space-y-2">
                        {avatarSrc && (
                          <div className="w-full aspect-[16/10] rounded-xl overflow-hidden bg-zinc-900 border border-white/10">
                            <img
                              src={avatarSrc}
                              alt=""
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          </div>
                        )}
                        <h3 className="text-sm font-bold text-white line-clamp-2">
                          {story.title}
                        </h3>
                        {showSeriesBadge && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#221902] border border-[#f5b800]/35 text-[10px] font-semibold text-[#facc15] tabular-nums">
                            <Layers className="w-2.5 h-2.5" />
                            {story.seriesLabel || `Part ${story.seriesOrder || 1}`} / {seriesTotal}
                          </span>
                        )}
                        <p className={`text-xs leading-relaxed ${story.aiPreview ? 'text-zinc-300' : 'text-zinc-400 line-clamp-3'}`}>
                          {previewText}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-3 text-[11px] text-zinc-500">
                        <span className="tabular-nums">{formatWordCount(story.wordCount)} w</span>
                        {story.favorite && <Heart className="w-3.5 h-3.5 fill-rose-400 text-rose-400" />}
                      </div>
                    </div>
                  );
                }

                // Default: CARDS — exact match to Screenshot 1!
                return (
                  <article
                    key={story.id}
                    className={`rounded-2xl border overflow-hidden flex flex-col transition-colors ${
                      selected
                        ? 'bg-[#201904] border-[#f5b800]'
                        : 'bg-[#141416] border-[#26262a] hover:border-[#3b3b42]'
                    }`}
                  >
                    <button
                      onClick={() => (selectionMode ? toggleSelect(story.id) : onOpenStory(story))}
                      className="text-left p-4 sm:p-5 flex-1 flex flex-col"
                    >
                      <div className="flex items-start gap-3 mb-2.5 w-full">
                        {avatarSrc && (
                          <img
                            src={avatarSrc}
                            alt=""
                            loading="lazy"
                            className="w-14 h-14 rounded-xl object-cover border border-white/10 shrink-0 bg-zinc-900"
                          />
                        )}
                        <div className="flex-1 min-w-0 flex items-start justify-between gap-2">
                          <h3
                            dir={rtl ? 'rtl' : 'ltr'}
                            className="text-[17px] font-bold text-white leading-snug line-clamp-2 flex-1"
                          >
                            {story.title}
                          </h3>
                          {selectionMode &&
                            (selected ? (
                              <CheckSquare className="w-5 h-5 text-[#f5b800] shrink-0 mt-0.5" />
                            ) : (
                              <Square className="w-5 h-5 text-zinc-500 shrink-0 mt-0.5" />
                            ))}
                        </div>
                      </div>

                      <p
                        dir={rtl ? 'rtl' : 'ltr'}
                        className={`text-[14px] leading-relaxed mb-3 flex-1 ${
                          story.aiPreview ? 'text-zinc-200' : 'text-zinc-400 line-clamp-3'
                        }`}
                      >
                        {previewText}
                      </p>

                      {/* Smart Tags + Series Badge (tap +N to expand all inline) */}
                      {(showSeriesBadge || story.tags.length > 0) && (() => {
                        const expanded = expandedTagStoryIds.has(story.id);
                        const visibleTags = expanded ? story.tags : story.tags.slice(0, 5);
                        const hiddenCount = story.tags.length - visibleTags.length;
                        return (
                          <div className="flex flex-wrap items-center gap-1.5 mb-3">
                            {showSeriesBadge && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#221902] border border-[#f5b800]/45 text-[10px] font-bold text-[#facc15] tabular-nums">
                                <Layers className="w-3 h-3" />
                                {story.seriesLabel || `Part ${story.seriesOrder || 1}`} of {seriesTotal}
                              </span>
                            )}
                            {visibleTags.map((tag) => (
                              <span
                                key={tag}
                                className="px-2 py-0.5 rounded-full bg-[#1d1d22] border border-[#2f2f37] text-[10px] font-medium text-zinc-300"
                              >
                                {tag}
                              </span>
                            ))}
                            {hiddenCount > 0 && (
                              <span
                                role="button"
                                tabIndex={0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedTagStoryIds((prev) => {
                                    const next = new Set(prev);
                                    next.add(story.id);
                                    return next;
                                  });
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setExpandedTagStoryIds((prev) => {
                                      const next = new Set(prev);
                                      next.add(story.id);
                                      return next;
                                    });
                                  }
                                }}
                                className="px-1.5 py-0.5 rounded-full bg-[#27272d] text-[10px] text-[#facc15] font-semibold tabular-nums hover:bg-[#33333c]"
                                title="Show all tags"
                              >
                                +{hiddenCount}
                              </span>
                            )}
                            {expanded && story.tags.length > 5 && (
                              <span
                                role="button"
                                tabIndex={0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedTagStoryIds((prev) => {
                                    const next = new Set(prev);
                                    next.delete(story.id);
                                    return next;
                                  });
                                }}
                                className="text-[10px] text-zinc-500 hover:text-zinc-300 px-1"
                              >
                                less
                              </span>
                            )}
                          </div>
                        );
                      })()}

                      {/* Clean metadata row matching Screenshot 1 (Ending icon + label, Intensity icon + label) */}
                      <div className="flex items-center flex-wrap gap-3 text-xs font-medium">
                        {endingLabel && (
                          <span className="inline-flex items-center gap-1.5 text-zinc-300">
                            <CircleDot className="w-3.5 h-3.5 text-sky-400" />
                            {endingLabel}
                          </span>
                        )}
                        {story.intensity && (
                          <span className="inline-flex items-center gap-1.5 text-amber-400">
                            <Sun className="w-3.5 h-3.5 text-amber-400" />
                            {story.intensity}
                          </span>
                        )}
                        <span className="text-zinc-500 tabular-nums ml-auto">
                          {formatWordCount(story.wordCount)} w
                          {story.chapterCount > 1 ? ` · ${story.chapterCount} ch` : ''}
                        </span>
                      </div>
                    </button>

                    {/* Split Bottom Action Row: Favorite | Tags | Folder */}
                    <div
                      className={`grid ${onEditTags ? 'grid-cols-3' : 'grid-cols-2'} border-t border-[#26262a] divide-x divide-[#26262a]`}
                    >
                      <button
                        onClick={() => onToggleFavorite(story)}
                        className="flex items-center justify-center gap-1.5 py-3 text-xs font-semibold text-zinc-200 hover:bg-[#1b1b1f] transition-colors min-h-[44px]"
                      >
                        <Heart
                          className={`w-4 h-4 ${
                            story.favorite ? 'fill-rose-400 text-rose-400' : 'text-zinc-300'
                          }`}
                        />
                        {story.favorite ? 'Fav' : 'Favorite'}
                      </button>
                      {onEditTags && (
                        <button
                          onClick={() => onEditTags(story)}
                          className="flex items-center justify-center gap-1.5 py-3 text-xs font-semibold text-zinc-200 hover:bg-[#1b1b1f] transition-colors min-h-[44px]"
                          title="Edit tags & preview or AI re-tag this story"
                        >
                          <Tag className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <span>Tags</span>
                        </button>
                      )}
                      <button
                        onClick={() => onOpenFolderPicker([story.id], story.folderId)}
                        className="flex items-center justify-center gap-1.5 py-3 text-xs font-semibold text-zinc-200 hover:bg-[#1b1b1f] transition-colors min-h-[44px] px-2"
                      >
                        <FolderIcon className="w-4 h-4 text-[#f5b800] shrink-0" />
                        <span className="truncate">{folderName || 'Folder'}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Instant Pagination + Custom Jump to Page */}
            {totalPages > 1 && (
              <div className="mt-6 flex flex-col items-center gap-3">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => {
                      onPageChange(1);
                      window.scrollTo({ top: 0, behavior: 'auto' });
                    }}
                    aria-label="First page"
                    className="h-10 w-10 rounded-xl bg-[#141416] border border-[#26262a] text-zinc-200 flex items-center justify-center disabled:opacity-35 hover:border-[#f5b800]/60 transition-colors"
                  >
                    <ChevronsLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => {
                      onPageChange(page - 1);
                      window.scrollTo({ top: 0, behavior: 'auto' });
                    }}
                    className="h-10 px-3.5 rounded-xl bg-[#141416] border border-[#26262a] text-sm font-medium text-zinc-200 flex items-center gap-1 disabled:opacity-35 hover:border-[#f5b800]/60 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Prev
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setJumpInput(String(page));
                      setShowJumpForm((v) => !v);
                    }}
                    className="h-10 px-3.5 rounded-xl bg-[#1c1c20] border border-[#323238] text-xs font-semibold text-zinc-200 tabular-nums hover:border-[#f5b800] hover:text-[#facc15] transition-colors"
                    title="Tap to jump to any page"
                  >
                    Page {page} of {totalPages}
                  </button>

                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => {
                      onPageChange(page + 1);
                      window.scrollTo({ top: 0, behavior: 'auto' });
                    }}
                    className="h-10 px-3.5 rounded-xl bg-[#141416] border border-[#26262a] text-sm font-medium text-zinc-200 flex items-center gap-1 disabled:opacity-35 hover:border-[#f5b800]/60 transition-colors"
                  >
                    Next
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => {
                      onPageChange(totalPages);
                      window.scrollTo({ top: 0, behavior: 'auto' });
                    }}
                    aria-label="Last page"
                    className="h-10 w-10 rounded-xl bg-[#141416] border border-[#26262a] text-zinc-200 flex items-center justify-center disabled:opacity-35 hover:border-[#f5b800]/60 transition-colors"
                  >
                    <ChevronsRight className="w-4 h-4" />
                  </button>
                </div>

                {showJumpForm && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const parsed = parseInt(jumpInput, 10);
                      if (!Number.isNaN(parsed)) {
                        const target = Math.min(Math.max(1, parsed), totalPages);
                        onPageChange(target);
                        window.scrollTo({ top: 0, behavior: 'auto' });
                        setShowJumpForm(false);
                      }
                    }}
                    className="flex items-center gap-2 p-1.5 rounded-xl bg-[#121214] border border-[#2c2c31] animate-fade-in"
                  >
                    <label className="text-xs text-zinc-400 pl-2">Go to page</label>
                    <input
                      type="number"
                      min={1}
                      max={totalPages}
                      inputMode="numeric"
                      value={jumpInput}
                      onChange={(e) => setJumpInput(e.target.value)}
                      autoFocus
                      className="w-20 h-9 rounded-lg bg-[#1c1c20] border border-[#323238] px-2.5 text-sm text-white text-center tabular-nums focus:outline-none focus:border-[#f5b800]"
                    />
                    <button
                      type="submit"
                      className="h-9 px-3.5 rounded-lg bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15]"
                    >
                      Go
                    </button>
                  </form>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Reading History Modal */}
      {showHistory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 animate-fade-in">
          <div className="w-full max-w-md bg-[#121214] border border-[#27272a] rounded-2xl overflow-hidden max-h-[75vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#222226]">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#f5b800]" /> Reading History
              </h3>
              <button onClick={() => setShowHistory(false)} className="p-1.5 text-zinc-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {history.length === 0 ? (
                <p className="text-center text-sm text-zinc-500 py-8">No reading history yet.</p>
              ) : (
                history.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => {
                      setShowHistory(false);
                      onOpenStoryById(h.storyId);
                    }}
                    className="w-full text-left px-3.5 py-2.5 rounded-xl bg-[#18181b] hover:bg-[#1f1f24] transition-colors"
                  >
                    <div className="text-sm font-semibold text-white truncate">{h.storyTitle}</div>
                    <div className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                      Chapter {h.chapterIndex + 1} · {new Date(h.openedAt).toLocaleString()}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingBulkDelete !== null}
        title="Delete selected stories?"
        message={`Are you sure you want to permanently delete ${pendingBulkDelete?.length ?? 0} selected ${(pendingBulkDelete?.length ?? 0) === 1 ? 'story' : 'stories'} along with their chapters, bookmarks, and saved Story Intel analyses?`}
        confirmLabel="Delete Stories"
        requireAcknowledge
        onConfirm={() => {
          if (pendingBulkDelete) onBulkDelete(pendingBulkDelete);
          setPendingBulkDelete(null);
          clearSelection();
        }}
        onCancel={() => setPendingBulkDelete(null)}
      />

      <ConfirmDialog
        open={pendingDeleteFolder !== null}
        title="Delete folder?"
        message={`Are you sure you want to delete "${pendingDeleteFolder?.name ?? ''}"? Stories inside will be safely moved back to Root (not deleted).`}
        confirmLabel="Delete Folder"
        onConfirm={async () => {
          if (pendingDeleteFolder) await onDeleteFolder(pendingDeleteFolder.id);
          setPendingDeleteFolder(null);
        }}
        onCancel={() => setPendingDeleteFolder(null)}
      />
    </div>
  );
};
