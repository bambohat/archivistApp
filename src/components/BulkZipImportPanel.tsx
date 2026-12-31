import React, { useMemo, useRef, useState } from 'react';
import {
  Package,
  FolderOpen,
  Check,
  Loader2,
  AlertCircle,
  X,
  ArrowRight,
  RotateCcw,
  Sparkles,
  Layers,
} from 'lucide-react';
import type { Folder, Story } from '../types/archive';
import { archivistDB } from '../db/database';
import {
  prepareBulkEntry,
  scanBulkFiles,
  type BulkFormat,
  type BulkScanResult,
} from '../utils/bulkZipImporter';
import { detectSeriesGroups } from '../utils/seriesLinker';
import { normalizeLookupKey } from '../utils/notionImporter';
import { generateUUID } from '../utils/textTools';

interface BulkZipImportPanelProps {
  folders: Folder[];
  existingStories: Story[];
  onCreateFolder: (name: string, parentId: string | null) => Promise<Folder>;
  onFinishImport: () => Promise<void>;
  onOpenLibrary: () => void;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

interface BulkReport {
  imported: number;
  skippedDuplicates: number;
  embeddedImages: number;
  seriesLinked: number;
  errors: number;
  cancelled: boolean;
}

const FORMAT_LABELS: Record<BulkFormat, string> = {
  epub: 'EPUB',
  txt: 'TXT',
  md: 'MD',
  html: 'HTML',
  rtf: 'RTF',
  json: 'JSON',
};

export const BulkZipImportPanel: React.FC<BulkZipImportPanelProps> = ({
  folders,
  existingStories,
  onCreateFolder,
  onFinishImport,
  onOpenLibrary,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);

  const [stage, setStage] = useState<'pick' | 'preview' | 'importing' | 'done'>('pick');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scan, setScan] = useState<BulkScanResult | null>(null);

  // Destination
  const [folderMode, setFolderMode] = useState<'new' | 'existing' | 'root'>('new');
  const [newFolderName, setNewFolderName] = useState('Bulk Import');
  const [selectedFolderId, setSelectedFolderId] = useState('');
  const [preserveSubfolders, setPreserveSubfolders] = useState(true);

  // Options
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [preserveFormatting, setPreserveFormatting] = useState(true);
  const [embedImages, setEmbedImages] = useState(true);
  const [autoLinkSeries, setAutoLinkSeries] = useState(true);

  const [progress, setProgress] = useState({ done: 0, total: 0, currentTitle: '' });
  const [report, setReport] = useState<BulkReport | null>(null);

  const handleReset = () => {
    setStage('pick');
    setScan(null);
    setScanError(null);
    setReport(null);
    cancelRef.current = false;
  };

  const handleFilesSelected = async (files: FileList | null, ref: React.RefObject<HTMLInputElement | null>) => {
    if (!files || files.length === 0) return;
    setScanning(true);
    setScanError(null);
    try {
      const result = await scanBulkFiles(files);
      if (result.entries.length === 0) {
        setScanError(
          'No supported story files (.epub, .txt, .md, .html, .rtf, .json) were found in that selection.'
        );
        return;
      }
      setScan(result);
      const guessedName =
        result.sourceLabel.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 60) ||
        'Bulk Import';
      setNewFolderName(guessedName);
      setStage('preview');
    } catch {
      setScanError('Could not read that ZIP or files. Please make sure the archive is valid.');
    } finally {
      setScanning(false);
      if (ref.current) ref.current.value = '';
    }
  };

  const activeFormats = useMemo(() => {
    if (!scan) return [];
    return (Object.keys(scan.formatCounts) as BulkFormat[]).filter((f) => scan.formatCounts[f] > 0);
  }, [scan]);

  const handleStartImport = async () => {
    if (!scan || scan.entries.length === 0) return;
    cancelRef.current = false;
    setStage('importing');
    setProgress({ done: 0, total: scan.entries.length, currentTitle: 'Preparing folders...' });

    const existingKeys = new Set(existingStories.map((s) => normalizeLookupKey(s.title)));
    const folderCache = new Map<string, Folder>();
    folders.forEach((f) => {
      folderCache.set(`${f.parentId || 'root'}::${f.name.toLowerCase()}`, f);
    });

    const getOrCreateFolder = async (name: string, parentId: string | null): Promise<string | null> => {
      const clean = name.trim().slice(0, 80);
      if (!clean) return parentId;
      const key = `${parentId || 'root'}::${clean.toLowerCase()}`;
      const found = folderCache.get(key);
      if (found) return found.id;
      const created = await onCreateFolder(clean, parentId);
      folderCache.set(key, created);
      return created.id;
    };

    let baseFolderId: string | null = null;
    if (folderMode === 'new' && newFolderName.trim()) {
      baseFolderId = await getOrCreateFolder(newFolderName.trim(), null);
    } else if (folderMode === 'existing' && selectedFolderId) {
      baseFolderId = selectedFolderId;
    }

    let imported = 0;
    let skippedDuplicates = 0;
    let embeddedImages = 0;
    let errors = 0;
    let done = 0;
    const newlySaved: Story[] = [];

    for (const entry of scan.entries) {
      if (cancelRef.current) break;
      done++;
      setProgress({ done, total: scan.entries.length, currentTitle: entry.name });

      try {
        const stories = await prepareBulkEntry(entry, scan, {
          preserveFormatting,
          embedImages,
        });
        for (const prep of stories) {
          const titleKey = normalizeLookupKey(prep.title);
          if (skipDuplicates && titleKey && existingKeys.has(titleKey)) {
            skippedDuplicates++;
            continue;
          }

          let targetFolderId = baseFolderId;
          if (
            preserveSubfolders &&
            prep.folderName &&
            prep.folderName.toLowerCase() !== newFolderName.trim().toLowerCase() &&
            !entry.path.toLowerCase().startsWith(prep.folderName.toLowerCase() + '.zip')
          ) {
            targetFolderId = await getOrCreateFolder(prep.folderName, baseFolderId);
          }

          const saved = await archivistDB.saveStory({
            title: prep.title,
            author: prep.author,
            content: prep.content,
            richContent: prep.richContent,
            coverImage: prep.coverImage,
            chapters: prep.chapters,
            tags: prep.tags,
            genres: prep.genres,
            sourceUrls: prep.sourceUrls,
            folderId: targetFolderId,
          });
          if (prep.excerptOverride) {
            await archivistDB.updateStoryMeta(saved.id, { aiPreview: prep.excerptOverride });
            saved.aiPreview = prep.excerptOverride;
          }

          if (titleKey) existingKeys.add(titleKey);
          newlySaved.push(saved);
          embeddedImages += prep.embeddedImagesCount;
          imported++;
        }
      } catch {
        errors++;
      }

      if (done % 4 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    // Auto-detect & link multi-part series across newly imported + existing stories!
    let seriesLinked = 0;
    if (autoLinkSeries && newlySaved.length > 0 && !cancelRef.current) {
      setProgress({
        done,
        total: scan.entries.length,
        currentTitle: 'Detecting multi-part series...',
      });
      const combined = [...existingStories, ...newlySaved];
      const { groups } = detectSeriesGroups(combined, { includeContentMatching: true });
      const newIds = new Set(newlySaved.map((s) => s.id));
      for (const g of groups) {
        if (!g.members.some((m) => newIds.has(m.story.id))) continue;
        const seriesId = g.members.find((m) => m.story.seriesId)?.story.seriesId || generateUUID();
        for (const m of g.members) {
          await archivistDB.updateStoryMeta(m.story.id, {
            seriesId,
            seriesTitle: g.seriesTitle,
            seriesOrder: m.order,
            seriesLabel: m.label,
          });
        }
        seriesLinked++;
      }
    }

    await onFinishImport();
    setReport({
      imported,
      skippedDuplicates,
      embeddedImages,
      seriesLinked,
      errors,
      cancelled: cancelRef.current,
    });
    setStage('done');
    onNotify(
      cancelRef.current
        ? `Stopped after importing ${imported} stories.`
        : `Imported ${imported} stories${seriesLinked > 0 ? ` & linked ${seriesLinked} series` : ''}!`,
      imported > 0 ? 'success' : 'info'
    );
  };

  if (stage === 'pick') {
    return (
      <div className="space-y-5 animate-fade-in">
        <div className="text-center mb-3">
          <div className="w-12 h-12 rounded-2xl bg-[#1a1506] border border-[#f5b800]/30 flex items-center justify-center mx-auto mb-3">
            <Package className="w-6 h-6 text-[#f5b800]" />
          </div>
          <h1 className="text-2xl font-bold text-white">Bulk ZIP &amp; EPUB Importer</h1>
          <p className="text-sm text-zinc-400 mt-1 max-w-md mx-auto">
            Import any <strong className="text-zinc-200">.ZIP</strong> packed with{' '}
            <strong className="text-zinc-200">EPUB, TXT, HTML, MD, RTF, or JSON</strong> stories at once.
          </p>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={scanning}
          className="w-full py-6 px-5 rounded-2xl bg-[#221902] border-2 border-dashed border-[#f5b800]/70 hover:border-[#facc15] transition-colors flex flex-col items-center gap-2 text-center disabled:opacity-50"
        >
          {scanning ? (
            <Loader2 className="w-7 h-7 text-[#f5b800] animate-spin" />
          ) : (
            <Package className="w-7 h-7 text-[#f5b800]" />
          )}
          <span className="text-base font-bold text-[#f5b800]">
            {scanning ? 'Scanning archive...' : 'Select .ZIP, .EPUB, or Story Files'}
          </span>
          <span className="text-xs text-zinc-300 max-w-sm">
            Works with Literotica packs, nested ZIPs, multi-chapter EPUB books, and saved HTML pages.
          </span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".zip,.epub,.txt,.md,.markdown,.html,.htm,.rtf,.json"
          multiple
          className="hidden"
          onChange={(e) => handleFilesSelected(e.target.files, fileInputRef)}
        />

        <button
          type="button"
          onClick={() => folderInputRef.current?.click()}
          disabled={scanning}
          className="w-full p-4 rounded-2xl bg-[#121214] border border-[#2a2a30] hover:border-[#f5b800]/50 transition-colors flex items-center justify-center gap-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          <FolderOpen className="w-4 h-4 text-zinc-300" />
          Or Select an Extracted Folder
        </button>
        <input
          ref={folderInputRef}
          type="file"
          multiple
          {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
          className="hidden"
          onChange={(e) => handleFilesSelected(e.target.files, folderInputRef)}
        />

        {scanError && (
          <div className="p-4 rounded-xl bg-[#251212] border border-red-500/40 text-xs text-red-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{scanError}</span>
          </div>
        )}

        <div className="p-4 rounded-2xl bg-[#101012] border border-[#232328] space-y-2 text-xs text-zinc-400 leading-relaxed">
          <div className="font-bold text-zinc-200 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#f5b800]" />
            Supported formats inside any ZIP:
          </div>
          <ul className="space-y-1 list-disc list-inside">
            <li><strong className="text-zinc-200">EPUB</strong> — keeps chapters, author, tags, description, cover &amp; inline images.</li>
            <li><strong className="text-zinc-200">HTML / HTM</strong> — extracts clean story body &amp; author from Literotica/web pages.</li>
            <li><strong className="text-zinc-200">TXT / MD / RTF / JSON</strong> — cleans text, converts formatting &amp; embeds local images.</li>
            <li><strong className="text-zinc-200">Auto-Series Linking</strong> — detects &amp; connects multi-part stories automatically.</li>
          </ul>
        </div>
      </div>
    );
  }

  if (stage === 'preview' && scan) {
    return (
      <div className="space-y-5 animate-fade-in">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-white">Ready to Import</h2>
            <p className="text-xs text-zinc-400 truncate max-w-[260px] sm:max-w-md">
              {scan.sourceLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="px-3 py-1.5 rounded-lg bg-[#18181b] border border-[#2c2c31] text-xs text-zinc-300 flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Change
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-[#121214] border border-[#26262a] space-y-3">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-[#f5b800] tabular-nums">
              {scan.entries.length}
            </span>
            <span className="text-sm font-semibold text-zinc-300">
              stories found
            </span>
            {scan.ignoredCount > 0 && (
              <span className="text-xs text-zinc-500 ml-auto">
                {scan.ignoredCount} non-story files skipped
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {activeFormats.map((fmt) => (
              <span
                key={fmt}
                className="px-2.5 py-1 rounded-lg bg-[#1c1c20] border border-[#2d2d34] text-xs font-semibold text-zinc-200 tabular-nums"
              >
                {FORMAT_LABELS[fmt]}: {scan.formatCounts[fmt]}
              </span>
            ))}
          </div>
        </div>

        {/* Folder Destination */}
        <div className="p-4 rounded-2xl bg-[#121214] border border-[#26262a] space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
            Destination Folder
          </div>
          <div className="grid grid-cols-3 gap-2">
            {([
              { id: 'new', label: 'New Folder' },
              { id: 'existing', label: 'Existing' },
              { id: 'root', label: 'Root Library' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFolderMode(opt.id)}
                className={`py-2 rounded-xl border text-xs font-semibold ${
                  folderMode === opt.id
                    ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                    : 'bg-[#18181b] border-[#2c2c31] text-zinc-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {folderMode === 'new' && (
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name..."
              className="w-full h-11 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white focus:outline-none focus:border-[#f5b800]"
            />
          )}
          {folderMode === 'existing' && (
            <select
              value={selectedFolderId}
              onChange={(e) => setSelectedFolderId(e.target.value)}
              className="w-full h-11 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white focus:outline-none focus:border-[#f5b800]"
            >
              <option value="">Choose a folder...</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={preserveSubfolders}
              onChange={(e) => setPreserveSubfolders(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>Keep subfolders found inside the ZIP</span>
          </label>
        </div>

        {/* Options */}
        <div className="p-4 rounded-2xl bg-[#121214] border border-[#26262a] space-y-2.5 text-xs text-zinc-200">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoLinkSeries}
              onChange={(e) => setAutoLinkSeries(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span className="flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#f5b800]" />
              Auto-detect &amp; link multi-part series after import
            </span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(e) => setSkipDuplicates(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>Skip duplicate titles already in library</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={preserveFormatting}
              onChange={(e) => setPreserveFormatting(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>Preserve headings, bold/italic &amp; chapter formatting</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={embedImages}
              onChange={(e) => setEmbedImages(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>Extract &amp; compress EPUB covers and inline images offline</span>
          </label>
        </div>

        <button
          type="button"
          onClick={handleStartImport}
          className="w-full h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#facc15]"
        >
          <Check className="w-4 h-4" />
          Import {scan.entries.length} Stories Now
        </button>
      </div>
    );
  }

  if (stage === 'importing') {
    const pct = progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
    return (
      <div className="py-10 px-4 text-center space-y-5 animate-fade-in">
        <Loader2 className="w-10 h-10 text-[#f5b800] animate-spin mx-auto" />
        <div>
          <h2 className="text-xl font-bold text-white">Importing Stories...</h2>
          <p className="text-sm text-zinc-400 mt-1 tabular-nums">
            {progress.done} / {progress.total} ({pct}%)
          </p>
        </div>
        <div className="w-full max-w-md mx-auto h-2.5 rounded-full bg-[#1c1c20] overflow-hidden border border-[#2c2c31]">
          <div className="h-full bg-[#f5b800] transition-all duration-150" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-xs text-zinc-400 truncate max-w-md mx-auto">{progress.currentTitle}</p>
        <button
          type="button"
          onClick={() => {
            cancelRef.current = true;
          }}
          className="px-4 py-2 rounded-xl bg-[#18181b] border border-[#323238] text-xs font-semibold text-zinc-200 hover:border-red-500/50 hover:text-red-300 inline-flex items-center gap-1.5"
        >
          <X className="w-3.5 h-3.5" />
          Stop Import
        </button>
      </div>
    );
  }

  return (
    <div className="py-6 space-y-5 animate-fade-in">
      <div className="text-center space-y-2">
        <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center mx-auto">
          <Check className="w-7 h-7 text-emerald-400" />
        </div>
        <h2 className="text-2xl font-bold text-white">
          {report?.cancelled ? 'Import Stopped' : 'Bulk Import Complete!'}
        </h2>
      </div>
      {report && (
        <div className="grid grid-cols-2 gap-3">
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-[#f5b800] tabular-nums">{report.imported}</div>
            <div className="text-xs text-zinc-400">Stories added</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-emerald-400 tabular-nums">{report.seriesLinked}</div>
            <div className="text-xs text-zinc-400">Series linked</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-sky-400 tabular-nums">{report.embeddedImages}</div>
            <div className="text-xs text-zinc-400">Images embedded</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-zinc-200 tabular-nums">{report.skippedDuplicates}</div>
            <div className="text-xs text-zinc-400">Duplicates skipped</div>
          </div>
        </div>
      )}
      {report && report.errors > 0 && (
        <div className="p-3 rounded-xl bg-[#251212] border border-red-500/35 text-xs text-red-200 text-center">
          {report.errors} file{report.errors === 1 ? '' : 's'} could not be read and were skipped.
        </div>
      )}
      <div className="flex gap-2.5">
        <button
          type="button"
          onClick={handleReset}
          className="flex-1 h-12 rounded-xl bg-[#18181b] border border-[#2c2c31] text-white font-semibold text-sm"
        >
          Import More
        </button>
        <button
          type="button"
          onClick={onOpenLibrary}
          className="flex-1 h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-1.5"
        >
          Open Library
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
