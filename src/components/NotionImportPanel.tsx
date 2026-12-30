import React, { useMemo, useRef, useState } from 'react';
import {
  FolderArchive,
  FolderOpen,
  Files,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Sparkles,
  Image as ImageIcon,
  AlertCircle,
  X,
  ArrowRight,
  RotateCcw,
  FileSpreadsheet,
  Tags,
} from 'lucide-react';
import type { Folder, Story } from '../types/archive';
import { archivistDB } from '../db/database';
import {
  NOTION_FIELD_OPTIONS,
  normalizeLookupKey,
  prepareStoryFromCsvOnlyRow,
  prepareStoryFromNotionDoc,
  scanNotionFiles,
  scanNotionZip,
  type NotionFieldTarget,
  type NotionScanResult,
} from '../utils/notionImporter';

interface NotionImportPanelProps {
  folders: Folder[];
  existingStories: Story[];
  onCreateFolder: (name: string, parentId: string | null) => Promise<Folder>;
  onFinishImport: () => Promise<void>;
  onOpenLibrary: () => void;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

interface ImportReport {
  imported: number;
  skippedDuplicates: number;
  embeddedImages: number;
  foldersCreated: number;
  errors: number;
  cancelled: boolean;
}

export const NotionImportPanel: React.FC<NotionImportPanelProps> = ({
  folders,
  existingStories,
  onCreateFolder,
  onFinishImport,
  onOpenLibrary,
  onNotify,
}) => {
  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);

  const [stage, setStage] = useState<'pick' | 'preview' | 'importing' | 'done'>('pick');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scan, setScan] = useState<NotionScanResult | null>(null);
  const [mapping, setMapping] = useState<Record<string, NotionFieldTarget>>({});
  const [showMapping, setShowMapping] = useState(false);

  // Destination options
  const [folderMode, setFolderMode] = useState<'new' | 'existing' | 'root'>('new');
  const [newFolderName, setNewFolderName] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string>('');
  const [useCsvSubfolders, setUseCsvSubfolders] = useState(true);

  // Behavior options
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [richFormatting, setRichFormatting] = useState(true);
  const [embedImages, setEmbedImages] = useState(true);
  const [saveExtraMeta, setSaveExtraMeta] = useState(true);
  const [includeCsvOnlyRows, setIncludeCsvOnlyRows] = useState(false);

  // Progress & report
  const [progress, setProgress] = useState({ done: 0, total: 0, currentTitle: '' });
  const [report, setReport] = useState<ImportReport | null>(null);

  const handleReset = () => {
    setStage('pick');
    setScan(null);
    setScanError(null);
    setReport(null);
    setShowMapping(false);
    cancelRef.current = false;
  };

  const applyScanResult = (result: NotionScanResult) => {
    if (result.docs.length === 0 && result.csvRows.length === 0) {
      setScanError(
        'No Markdown (.md) stories or CSV files were found inside that selection. Make sure you chose your Notion "Markdown & CSV" export ZIP or folder.'
      );
      return;
    }
    setScan(result);
    setMapping(result.suggestedMapping);
    setNewFolderName(result.detectedDatabaseName || 'Notion Import');
    setFolderMode('new');
    setScanError(null);
    setStage('preview');
  };

  const handleZipChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setScanning(true);
    setScanError(null);
    try {
      const result = await scanNotionZip(files[0], existingStories);
      applyScanResult(result);
    } catch {
      setScanError('Could not open that ZIP file. Make sure it is a valid Notion export archive.');
    } finally {
      setScanning(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const handleFolderOrFilesChange = async (files: FileList | null, ref: React.RefObject<HTMLInputElement | null>) => {
    if (!files || files.length === 0) return;
    setScanning(true);
    setScanError(null);
    try {
      const result = await scanNotionFiles(files, existingStories);
      applyScanResult(result);
    } catch {
      setScanError('Could not read the selected files. Try selecting the Notion .ZIP file directly instead.');
    } finally {
      setScanning(false);
      if (ref.current) ref.current.value = '';
    }
  };

  const hasCsvFolderColumn = useMemo(
    () => Object.values(mapping).includes('folder'),
    [mapping]
  );

  const matchedDocsCount = useMemo(
    () => (scan ? scan.docs.filter((d) => d.matchedCsvRow !== null).length : 0),
    [scan]
  );

  const totalToImport = useMemo(() => {
    if (!scan) return 0;
    return scan.docs.length + (includeCsvOnlyRows ? scan.unmatchedCsvRows.length : 0);
  }, [scan, includeCsvOnlyRows]);

  const samplePreviews = useMemo(() => {
    if (!scan) return [];
    return scan.docs.slice(0, 6).map((doc) => {
      let author = doc.inlineProps.Author || '';
      const tags: string[] = [];
      if (doc.matchedCsvRow) {
        for (const [col, val] of Object.entries(doc.matchedCsvRow.values)) {
          if (!val) continue;
          const target = mapping[col];
          if (target === 'author' && !author) author = val;
          if (target === 'tags' || target === 'genres') {
            val.split(/[,;|]+/).forEach((t) => {
              const trimmed = t.trim();
              if (trimmed && tags.length < 4) tags.push(trimmed);
            });
          }
        }
      }
      return {
        title: doc.cleanTitle,
        author,
        tags,
        wordCount: doc.wordCount,
        imagesCount: doc.localImageRefs.length,
        matched: doc.matchedCsvRow !== null,
      };
    });
  }, [scan, mapping]);

  const handleStartImport = async () => {
    if (!scan || totalToImport === 0) return;

    cancelRef.current = false;
    setStage('importing');
    setProgress({ done: 0, total: totalToImport, currentTitle: 'Preparing folders...' });

    const existingTitleKeys = new Set(existingStories.map((s) => normalizeLookupKey(s.title)));
    const folderCache = new Map<string, Folder>();
    folders.forEach((f) => {
      folderCache.set(`${f.parentId || 'root'}::${f.name.toLowerCase()}`, f);
    });

    let foldersCreated = 0;
    const getOrCreateFolder = async (name: string, parentId: string | null): Promise<string | null> => {
      const cleanName = name.trim().slice(0, 80);
      if (!cleanName) return parentId;
      const cacheKey = `${parentId || 'root'}::${cleanName.toLowerCase()}`;
      const found = folderCache.get(cacheKey);
      if (found) return found.id;
      const created = await onCreateFolder(cleanName, parentId);
      folderCache.set(cacheKey, created);
      foldersCreated++;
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

    for (const doc of scan.docs) {
      if (cancelRef.current) break;
      done++;
      setProgress({ done, total: totalToImport, currentTitle: doc.cleanTitle });

      try {
        const prepared = await prepareStoryFromNotionDoc(doc, scan, mapping, {
          embedImages,
          richFormatting,
          saveExtraMeta,
        });
        const key = normalizeLookupKey(prepared.title);
        if (skipDuplicates && key && existingTitleKeys.has(key)) {
          skippedDuplicates++;
          continue;
        }

        let targetFolderId = baseFolderId;
        if (useCsvSubfolders && prepared.folderName) {
          targetFolderId = await getOrCreateFolder(prepared.folderName, baseFolderId);
        }

        await archivistDB.saveStory({
          title: prepared.title,
          author: prepared.author,
          content: prepared.content,
          richContent: prepared.richContent,
          coverImage: prepared.coverImage,
          tags: prepared.tags,
          genres: prepared.genres,
          tone: prepared.tone,
          warnings: prepared.warnings,
          endingType: prepared.endingType,
          intensity: prepared.intensity,
          readingStatus: prepared.readingStatus,
          favorite: prepared.favorite,
          folderId: targetFolderId,
          sourceUrls: prepared.sourceUrls,
          customMetadata: prepared.customMetadata,
        });

        if (key) existingTitleKeys.add(key);
        embeddedImages += prepared.embeddedImagesCount;
        imported++;
      } catch {
        errors++;
      }

      // Yield briefly to keep Android/browser UI responsive during large batches
      if (done % 4 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (includeCsvOnlyRows && !cancelRef.current) {
      for (const row of scan.unmatchedCsvRows) {
        if (cancelRef.current) break;
        done++;
        const prepared = prepareStoryFromCsvOnlyRow(row, mapping, saveExtraMeta);
        setProgress({ done, total: totalToImport, currentTitle: prepared.title });
        try {
          const key = normalizeLookupKey(prepared.title);
          if (skipDuplicates && key && existingTitleKeys.has(key)) {
            skippedDuplicates++;
            continue;
          }
          let targetFolderId = baseFolderId;
          if (useCsvSubfolders && prepared.folderName) {
            targetFolderId = await getOrCreateFolder(prepared.folderName, baseFolderId);
          }
          await archivistDB.saveStory({
            title: prepared.title,
            author: prepared.author,
            content: prepared.content,
            tags: prepared.tags,
            genres: prepared.genres,
            tone: prepared.tone,
            warnings: prepared.warnings,
            endingType: prepared.endingType,
            intensity: prepared.intensity,
            readingStatus: prepared.readingStatus,
            favorite: prepared.favorite,
            folderId: targetFolderId,
            sourceUrls: prepared.sourceUrls,
            customMetadata: prepared.customMetadata,
          });
          if (key) existingTitleKeys.add(key);
          imported++;
        } catch {
          errors++;
        }
        if (done % 8 === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    }

    await onFinishImport();
    setReport({
      imported,
      skippedDuplicates,
      embeddedImages,
      foldersCreated,
      errors,
      cancelled: cancelRef.current,
    });
    setStage('done');
    onNotify(
      cancelRef.current
        ? `Import paused after saving ${imported} stories.`
        : `Imported ${imported} stories from Notion.`,
      imported > 0 ? 'success' : 'info'
    );
  };

  if (stage === 'pick') {
    return (
      <div className="space-y-5 animate-fade-in">
        <div className="text-center mb-4">
          <div className="w-12 h-12 rounded-2xl bg-[#1a1506] border border-[#f5b800]/30 flex items-center justify-center mx-auto mb-3">
            <FolderArchive className="w-6 h-6 text-[#f5b800]" />
          </div>
          <h1 className="text-2xl font-bold text-white">Smart Notion Importer</h1>
          <p className="text-sm text-zinc-400 mt-1 max-w-md mx-auto">
            Imports your entire Notion <strong className="text-zinc-200">Markdown &amp; CSV</strong> export with tags, metadata, formatting, and inline images in one go.
          </p>
        </div>

        <button
          type="button"
          onClick={() => zipInputRef.current?.click()}
          disabled={scanning}
          className="w-full py-6 px-5 rounded-2xl bg-[#221902] border-2 border-dashed border-[#f5b800]/70 hover:border-[#facc15] transition-colors flex flex-col items-center gap-2 text-center disabled:opacity-50"
        >
          {scanning ? (
            <Loader2 className="w-7 h-7 text-[#f5b800] animate-spin" />
          ) : (
            <FolderArchive className="w-7 h-7 text-[#f5b800]" />
          )}
          <span className="text-base font-bold text-[#f5b800]">
            {scanning ? 'Scanning Notion export...' : 'Select Notion .ZIP File'}
          </span>
          <span className="text-xs text-zinc-300 max-w-sm">
            Recommended — no need to unzip! Works even with hundreds of stories &amp; nested export parts.
          </span>
        </button>

        <input
          ref={zipInputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => handleZipChange(e.target.files)}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            disabled={scanning}
            className="p-4 rounded-2xl bg-[#121214] border border-[#2a2a30] hover:border-[#f5b800]/50 transition-colors flex flex-col items-center gap-1.5 text-center disabled:opacity-50"
          >
            <FolderOpen className="w-5 h-5 text-zinc-200" />
            <span className="text-sm font-semibold text-white">Select Extracted Folder</span>
            <span className="text-[11px] text-zinc-400">
              Already unzipped your Notion export? Pick the folder.
            </span>
          </button>
          <input
            ref={folderInputRef}
            type="file"
            multiple
            {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            className="hidden"
            onChange={(e) => handleFolderOrFilesChange(e.target.files, folderInputRef)}
          />

          <button
            type="button"
            onClick={() => filesInputRef.current?.click()}
            disabled={scanning}
            className="p-4 rounded-2xl bg-[#121214] border border-[#2a2a30] hover:border-[#f5b800]/50 transition-colors flex flex-col items-center gap-1.5 text-center disabled:opacity-50"
          >
            <Files className="w-5 h-5 text-zinc-200" />
            <span className="text-sm font-semibold text-white">Pick .MD / .CSV Files</span>
            <span className="text-[11px] text-zinc-400">
              Choose multiple story files &amp; your CSV together.
            </span>
          </button>
          <input
            ref={filesInputRef}
            type="file"
            accept=".md,.markdown,.csv,.zip,.png,.jpg,.jpeg,.webp,.gif"
            multiple
            className="hidden"
            onChange={(e) => handleFolderOrFilesChange(e.target.files, filesInputRef)}
          />
        </div>

        {scanError && (
          <div className="p-4 rounded-xl bg-[#251212] border border-red-500/40 text-xs text-red-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{scanError}</span>
          </div>
        )}

        <div className="p-4 rounded-2xl bg-[#101012] border border-[#232328] space-y-2 text-xs text-zinc-400 leading-relaxed">
          <div className="font-bold text-zinc-200 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#f5b800]" />
            What gets handled automatically:
          </div>
          <ul className="space-y-1 list-disc list-inside">
            <li>Cleans Notion&apos;s random ID codes from titles &amp; skips tiny index pages.</li>
            <li>Prefers the full <code className="text-zinc-300">_all.csv</code> metadata file and matches each row to its story.</li>
            <li>Auto-maps Author, Tags, Genres, Status, Favorite, Source URL &amp; custom columns.</li>
            <li>Compresses and embeds local images inside each story so avatars work automatically.</li>
            <li>Runs 100% on your device — nothing is uploaded to any server.</li>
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
            <p className="text-xs text-zinc-400 mt-0.5 truncate max-w-[260px] sm:max-w-md">
              Source: {scan.sourceLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="px-3 py-1.5 rounded-lg bg-[#18181b] border border-[#2c2c31] text-xs font-medium text-zinc-300 hover:text-white flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Choose another
          </button>
        </div>

        {/* Scan Summary Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-[#121214] border border-[#26262a]">
            <div className="text-xl font-extrabold text-[#f5b800] tabular-nums">{scan.docs.length}</div>
            <div className="text-[11px] text-zinc-400">Stories found</div>
          </div>
          <div className="p-3 rounded-xl bg-[#121214] border border-[#26262a]">
            <div className="text-xl font-extrabold text-emerald-400 tabular-nums">{matchedDocsCount}</div>
            <div className="text-[11px] text-zinc-400">Matched to CSV</div>
          </div>
          <div className="p-3 rounded-xl bg-[#121214] border border-[#26262a]">
            <div className="text-xl font-extrabold text-sky-400 tabular-nums">{scan.imageAssetsCount}</div>
            <div className="text-[11px] text-zinc-400">Images found</div>
          </div>
          <div className="p-3 rounded-xl bg-[#121214] border border-[#26262a]">
            <div className="text-xl font-extrabold text-zinc-200 tabular-nums">{scan.skippedStubs}</div>
            <div className="text-[11px] text-zinc-400">Index pages skipped</div>
          </div>
        </div>

        {scan.csvFilesUsed.length > 0 && (
          <div className="p-3 rounded-xl bg-[#0e1510] border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 shrink-0 text-emerald-400" />
            <span className="truncate">
              Using metadata from <strong>{scan.csvFilesUsed.map((p) => p.split('/').pop()).join(', ')}</strong> ({scan.csvHeaders.length} columns)
            </span>
          </div>
        )}

        {/* Destination Folder */}
        <div className="p-4 rounded-2xl bg-[#121214] border border-[#26262a] space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
            Where should these stories go?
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
                className={`py-2 px-2 rounded-xl border text-xs font-semibold transition-colors ${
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
              placeholder="Folder name (e.g. Notion Stories)"
              className="w-full h-11 bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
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

          {hasCsvFolderColumn && (
            <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={useCsvSubfolders}
                onChange={(e) => setUseCsvSubfolders(e.target.checked)}
                className="w-4 h-4 accent-[#f5b800] rounded"
              />
              <span>Auto-create subfolders from the mapped Folder / Collection column</span>
            </label>
          )}
        </div>

        {/* Collapsible CSV Column Mapping */}
        {scan.csvHeaders.length > 0 && (
          <div className="rounded-2xl bg-[#121214] border border-[#26262a] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowMapping((v) => !v)}
              className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-white/[0.02]"
            >
              <div className="flex items-center gap-2">
                <Tags className="w-4 h-4 text-[#f5b800]" />
                <span className="text-sm font-bold text-white">
                  CSV Column Mapping ({scan.csvHeaders.length})
                </span>
              </div>
              {showMapping ? (
                <ChevronUp className="w-4 h-4 text-zinc-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400" />
              )}
            </button>
            {showMapping && (
              <div className="px-4 pb-4 space-y-2.5 border-t border-[#222227] pt-3">
                <p className="text-[11px] text-zinc-400">
                  We auto-detected your Notion columns. Adjust any dropdown if you want it saved somewhere else.
                </p>
                {scan.csvHeaders.map((col) => {
                  const sampleVal =
                    scan.csvRows.find((r) => r.values[col]?.trim())?.values[col] || '';
                  return (
                    <div
                      key={col}
                      className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 p-2.5 rounded-xl bg-[#18181b] border border-[#27272d]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white truncate">{col}</div>
                        {sampleVal && (
                          <div className="text-[11px] text-zinc-500 truncate">
                            e.g. {sampleVal.slice(0, 60)}
                          </div>
                        )}
                      </div>
                      <select
                        value={mapping[col] || 'customMetadata'}
                        onChange={(e) =>
                          setMapping((prev) => ({
                            ...prev,
                            [col]: e.target.value as NotionFieldTarget,
                          }))
                        }
                        className="h-9 bg-[#101012] border border-[#323238] rounded-lg px-2.5 text-xs text-zinc-100 focus:outline-none focus:border-[#f5b800] sm:w-44"
                      >
                        {NOTION_FIELD_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Import Options */}
        <div className="p-4 rounded-2xl bg-[#121214] border border-[#26262a] space-y-2.5 text-xs text-zinc-200">
          <div className="font-bold uppercase tracking-wider text-[#f5b800] text-[11px] mb-1">
            Import Options
          </div>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(e) => setSkipDuplicates(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>
              Skip duplicate titles already in library
              {scan.duplicateCountHint > 0 && (
                <span className="text-amber-300"> ({scan.duplicateCountHint} detected)</span>
              )}
            </span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={richFormatting}
              onChange={(e) => setRichFormatting(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>Preserve Markdown formatting (headings, bold, italic, quotes, links)</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={embedImages}
              onChange={(e) => setEmbedImages(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>Embed &amp; compress local inline images offline (auto-sets Library avatars)</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={saveExtraMeta}
              onChange={(e) => setSaveExtraMeta(e.target.checked)}
              className="w-4 h-4 accent-[#f5b800] rounded"
            />
            <span>Keep extra CSV columns as custom story metadata</span>
          </label>
          {scan.unmatchedCsvRows.length > 0 && (
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCsvOnlyRows}
                onChange={(e) => setIncludeCsvOnlyRows(e.target.checked)}
                className="w-4 h-4 accent-[#f5b800] rounded"
              />
              <span>
                Also import {scan.unmatchedCsvRows.length} CSV-only rows that have no .md story text
              </span>
            </label>
          )}
        </div>

        {/* Sample Preview */}
        {samplePreviews.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Preview (first {samplePreviews.length} of {scan.docs.length})
            </div>
            <div className="space-y-2">
              {samplePreviews.map((item, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-[#121214] border border-[#242429] flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{item.title}</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                      {item.author && <span>{item.author}</span>}
                      <span>{item.wordCount.toLocaleString()} words</span>
                      {item.imagesCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-sky-400">
                          <ImageIcon className="w-3 h-3" /> {item.imagesCount}
                        </span>
                      )}
                      {item.tags.slice(0, 3).map((t) => (
                        <span key={t} className="text-[#facc15]">#{t}</span>
                      ))}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                      item.matched
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-zinc-700/40 text-zinc-400'
                    }`}
                  >
                    {item.matched ? 'CSV' : 'MD'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleStartImport}
          disabled={totalToImport === 0}
          className="w-full h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#facc15] disabled:opacity-40"
        >
          <Check className="w-4 h-4" />
          Import {totalToImport.toLocaleString()} Stories Now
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
          <h2 className="text-xl font-bold text-white">Importing Your Notion Library...</h2>
          <p className="text-sm text-zinc-400 mt-1 tabular-nums">
            {progress.done.toLocaleString()} / {progress.total.toLocaleString()} ({pct}%)
          </p>
        </div>
        <div className="w-full max-w-md mx-auto h-2.5 rounded-full bg-[#1c1c20] overflow-hidden border border-[#2c2c31]">
          <div
            className="h-full bg-[#f5b800] transition-all duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-xs text-zinc-400 truncate max-w-md mx-auto">
          {progress.currentTitle}
        </p>
        <p className="text-[11px] text-zinc-500">
          Keep this tab open until finished — everything is being saved safely to your device.
        </p>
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
          {report?.cancelled ? 'Import Stopped' : 'Notion Import Complete!'}
        </h2>
        <p className="text-sm text-zinc-400">
          Your stories are now saved offline and ready to read and search.
        </p>
      </div>

      {report && (
        <div className="grid grid-cols-2 gap-3">
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-[#f5b800] tabular-nums">{report.imported}</div>
            <div className="text-xs text-zinc-400">Stories added</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-zinc-200 tabular-nums">{report.skippedDuplicates}</div>
            <div className="text-xs text-zinc-400">Duplicates skipped</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-sky-400 tabular-nums">{report.embeddedImages}</div>
            <div className="text-xs text-zinc-400">Images embedded</div>
          </div>
          <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-center">
            <div className="text-2xl font-extrabold text-emerald-400 tabular-nums">{report.foldersCreated}</div>
            <div className="text-xs text-zinc-400">Folders created</div>
          </div>
        </div>
      )}

      {report && report.errors > 0 && (
        <div className="p-3 rounded-xl bg-[#251212] border border-red-500/35 text-xs text-red-200 text-center">
          {report.errors} file{report.errors === 1 ? '' : 's'} could not be imported and were skipped.
        </div>
      )}

      <div className="flex gap-2.5">
        <button
          type="button"
          onClick={handleReset}
          className="flex-1 h-12 rounded-xl bg-[#18181b] border border-[#2c2c31] text-white font-semibold text-sm hover:border-[#f5b800]/50"
        >
          Import More
        </button>
        <button
          type="button"
          onClick={onOpenLibrary}
          className="flex-1 h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-1.5 hover:bg-[#facc15]"
        >
          Open Library
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
