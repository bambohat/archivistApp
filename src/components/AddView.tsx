import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Link2,
  FileText,
  PenLine,
  Upload,
  Loader2,
  Check,
  ArrowLeft,
  Sparkles,
  Wifi,
  ClipboardPaste,
  Copy,
  FolderArchive,
  Package,
  Languages,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  type EndingType,
  type Folder,
  type IntensityLevel,
  type Story,
  type TaggingProfile,
} from '../types/archive';
import {
  DEFAULT_CANONICAL_ENDINGS,
  DEFAULT_CANONICAL_GENRES,
  DEFAULT_CANONICAL_INTENSITIES,
  endingDisplayLabel,
  endingValueToId,
} from '../utils/tagTaxonomy';
import { cleanStoryText, countWords, inferTitleFromText } from '../utils/textTools';
import { NotionImportPanel } from './NotionImportPanel';
import { BulkZipImportPanel } from './BulkZipImportPanel';

interface AddViewProps {
  folders: Folder[];
  existingStories: Story[];
  taggingProfile?: TaggingProfile;
  sharedDraft?: { title?: string; text?: string; url?: string } | null;
  onConsumeSharedDraft?: () => void;
  onSaveStory: (payload: {
    title?: string;
    author?: string;
    content: string;
    tags?: string[];
    genres?: string[];
    endingType?: EndingType | null;
    intensity?: IntensityLevel | null;
    folderId?: string | null;
    sourceUrls?: string[];
    originalContent?: string | null;
    originalLanguage?: string;
  }) => Promise<Story>;
  onBulkImportJson: (rawJson: string) => Promise<number>;
  onCreateFolder: (name: string, parentId: string | null) => Promise<Folder>;
  onFinishBulkImport: () => Promise<void>;
  onOpenLibrary: () => void;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
  onOpenStory: (story: Story) => void;
}

export const AddView: React.FC<AddViewProps> = ({
  folders,
  existingStories,
  taggingProfile,
  sharedDraft,
  onConsumeSharedDraft,
  onSaveStory,
  onBulkImportJson,
  onCreateFolder,
  onFinishBulkImport,
  onOpenLibrary,
  onNotify,
  onOpenStory,
}) => {
  const [mode, setMode] = useState<'url' | 'manual' | 'notion'>('manual');
  const [bulkSource, setBulkSource] = useState<'zip' | 'notion'>('zip');
  const [step, setStep] = useState<'entry' | 'review'>('entry');

  // Entry fields
  const [urlInput, setUrlInput] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [fetchFullStory, setFetchFullStory] = useState(true);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [showPasteFallback, setShowPasteFallback] = useState(false);
  const [pastedRaw, setPastedRaw] = useState('');
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [content, setContent] = useState('');
  const [sourceUrls, setSourceUrls] = useState<string[]>([]);
  const [originalContent, setOriginalContent] = useState('');
  const [originalLanguage, setOriginalLanguage] = useState('');
  const [showOriginalBox, setShowOriginalBox] = useState(false);
  const [fetchAsOriginal, setFetchAsOriginal] = useState(false);

  // Optional Review fields (never required before saving!)
  const [tagsInput, setTagsInput] = useState('');
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [endingType, setEndingType] = useState<EndingType | null>(null);
  const [intensity, setIntensity] = useState<IntensityLevel | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const originalFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (sharedDraft) {
      if (sharedDraft.title) setTitle(sharedDraft.title);
      if (sharedDraft.text) setContent(sharedDraft.text);
      if (sharedDraft.url) {
        setUrlInput(sharedDraft.url);
        setSourceUrls([sharedDraft.url]);
      }
      setMode('manual');
      setStep('entry');
      onConsumeSharedDraft?.();
    }
  }, [sharedDraft, onConsumeSharedDraft]);

  const wordCount = useMemo(() => countWords(content), [content]);

  const handleFetchUrl = async () => {
    const raw = urlInput.trim();
    if (!raw) return;
    setFetchingUrl(true);
    setUrlError(null);
    try {
      const resp = await fetch('/api/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: raw, fullStory: fetchFullStory }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (data.blocked) {
          setShowPasteFallback(true);
          setUrlError(data.error || 'Site blocked server fetching.');
        } else {
          setUrlError(data.error || 'Failed to fetch URL.');
        }
        throw new Error(data.error || 'Failed to fetch URL.');
      }
      setTitle((prev) => prev || data.title || inferTitleFromText(data.text || ''));
      setAuthor((prev) => prev || data.author || '');
      if (fetchAsOriginal) {
        setOriginalContent(data.text || '');
        setShowOriginalBox(true);
        if (/[\u4e00-\u9fff]/.test(data.text || '')) setOriginalLanguage((prev) => prev || '中文');
      } else {
        setContent(data.text || '');
      }
      setSourceUrls([raw]);
      setMode('manual');
      const pagesLabel = data.pagesFetched > 1 ? ` (${data.pagesFetched} pages combined)` : '';
      onNotify(
        fetchAsOriginal
          ? `Fetched original raw text${pagesLabel}. Paste your translation in Story Content.`
          : `Fetched full story${pagesLabel}. Ready to review or save.`,
        'success'
      );
    } catch {
      // Inline error panel displays the full message cleanly without a duplicate toast
    } finally {
      setFetchingUrl(false);
    }
  };

  const parseHtmlString = (raw: string): { title: string; text: string } => {
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    const extractedTitle =
      doc.querySelector('h1')?.textContent?.trim() ||
      doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
      doc.title?.trim() ||
      '';
    doc
      .querySelectorAll('script,style,noscript,nav,header,footer,aside,form,iframe,svg')
      .forEach((el) => el.remove());
    const mainContainer = (doc.querySelector(
      'article, main, .aa_ht, .b-story-body-x, .story-body, .entry-content, .post-content'
    ) || doc.body) as HTMLElement | null;
    const extractedText = (mainContainer?.innerText || mainContainer?.textContent || '').trim();
    return { title: extractedTitle, text: cleanStoryText(extractedText).cleaned };
  };

  const applyExtractedText = (raw: string, fallbackTitle = '') => {
    const isHtml = /<[a-z][\s\S]*>/i.test(raw);
    const { title: parsedTitle, text: cleaned } = isHtml
      ? parseHtmlString(raw)
      : { title: '', text: cleanStoryText(raw).cleaned };

    setTitle((prev) => prev || parsedTitle || fallbackTitle || inferTitleFromText(cleaned));
    setContent((prev) => (prev.trim() ? `${prev.trim()}\n\n${cleaned}` : cleaned));
    if (urlInput.trim() && !sourceUrls.includes(urlInput.trim())) {
      setSourceUrls([urlInput.trim()]);
    }
    setPastedRaw('');
    setShowPasteFallback(false);
    setUrlError(null);
    setMode('manual');
    onNotify('Extracted clean text into editor. Append more pages or save now.', 'success');
  };

  const handleExtractFromPasted = () => {
    const raw = pastedRaw.trim();
    if (!raw) return;
    applyExtractedText(raw);
  };

  const handlePasteFromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        onNotify('Clipboard is empty. Copy the story page text first.', 'info');
        return;
      }
      applyExtractedText(clip);
    } catch {
      setShowPasteFallback(true);
      onNotify('Browser blocked clipboard access — paste into the box below.', 'info');
    }
  };

  const handleCopyBookmarklet = async () => {
    const code = `javascript:(()=>{const d=document.cloneNode(true);d.querySelectorAll('script,style,nav,header,footer,aside,iframe,svg').forEach(e=>e.remove());const el=d.querySelector('article,main,.aa_ht,.b-story-body-x,.story-body,.entry-content,.post-content')||d.body;const t=(document.querySelector('h1')?.innerText||document.title).trim();const txt=(el.innerText||el.textContent||'').trim();navigator.clipboard.writeText(t+'\\n\\n'+txt).then(()=>{const b=document.createElement('div');b.textContent='Copied for The Archivist';b.style='position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#000;color:#f5b800;border:1px solid #f5b800;padding:10px 16px;border-radius:10px;font:600 13px system-ui;z-index:999999';document.body.appendChild(b);setTimeout(()=>b.remove(),2200);});})();`;
    try {
      await navigator.clipboard.writeText(code);
      onNotify('Bookmarklet copied! Save it as a browser bookmark to clip any open page.', 'success');
    } catch {
      onNotify('Could not copy automatically — please allow clipboard access.', 'error');
    }
  };

  const handleFileImport = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let importedCount = 0;
    for (const file of Array.from(files)) {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json')) {
        try {
          const count = await onBulkImportJson(text);
          importedCount += count;
        } catch {
          onNotify(`Could not parse JSON in ${file.name}.`, 'error');
        }
      } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        const parsed = parseHtmlString(text);
        const fallbackTitle = file.name.replace(/\.(html|htm)$/i, '').replace(/[_-]+/g, ' ');
        await onSaveStory({
          title: parsed.title || fallbackTitle || inferTitleFromText(parsed.text),
          content: parsed.text,
        });
        importedCount++;
      } else {
        const cleanTitle = file.name.replace(/\.(txt|md|markdown)$/i, '').replace(/[_-]+/g, ' ');
        await onSaveStory({
          title: cleanTitle || inferTitleFromText(text),
          content: text,
        });
        importedCount++;
      }
    }
    if (importedCount > 0) {
      onNotify(`Imported ${importedCount} item${importedCount === 1 ? '' : 's'} into your archive.`, 'success');
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleOriginalFileImport = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      const extracted = lower.endsWith('.html') || lower.endsWith('.htm') ? parseHtmlString(text).text : text;
      setOriginalContent(extracted);
      setShowOriginalBox(true);
      if (/[\u4e00-\u9fff]/.test(extracted)) setOriginalLanguage((prev) => prev || '中文');
      onNotify(`Loaded original text from "${file.name}".`, 'success');
    } catch {
      onNotify('Could not read original text file.', 'error');
    } finally {
      if (originalFileInputRef.current) originalFileInputRef.current.value = '';
    }
  };

  const resetForm = () => {
    setTitle('');
    setAuthor('');
    setContent('');
    setUrlInput('');
    setSourceUrls([]);
    setOriginalContent('');
    setOriginalLanguage('');
    setShowOriginalBox(false);
    setFetchAsOriginal(false);
    setTagsInput('');
    setSelectedGenres([]);
    setFolderId(null);
    setEndingType(null);
    setIntensity(null);
    setStep('entry');
  };

  const handleSave = async (openAfter = false) => {
    if (!content.trim()) {
      onNotify('Paste or write your main story / translation first.', 'info');
      return;
    }
    setSaving(true);
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const mergedUrls = Array.from(
        new Set([
          ...sourceUrls.map((u) => u.trim()).filter(Boolean),
          ...(urlInput.trim() ? [urlInput.trim()] : []),
        ])
      );
      const saved = await onSaveStory({
        title: title.trim() || inferTitleFromText(content),
        author: author.trim(),
        content,
        tags,
        genres: selectedGenres,
        endingType,
        intensity,
        folderId,
        sourceUrls: mergedUrls,
        originalContent: originalContent.trim() || null,
        originalLanguage: originalLanguage.trim() || undefined,
      });
      onNotify(`Saved "${saved.title}" locally.`, 'success');
      resetForm();
      if (openAfter) onOpenStory(saved);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-black pb-24 lg:pb-12 pt-safe">
      <div className="max-w-2xl mx-auto px-4 lg:px-6 pt-5">
        {/* Top Mode Toggle */}
        <div className="grid grid-cols-3 gap-2 mb-7">
          <button
            onClick={() => {
              setMode('url');
              setStep('entry');
            }}
            className={`flex items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors min-h-[46px] ${
              mode === 'url'
                ? 'bg-[#221902] border-[#c99600] text-[#f5b800]'
                : 'bg-[#0a0a0c] border-[#26262a] text-zinc-200 hover:border-zinc-500'
            }`}
          >
            <Link2 className="w-4 h-4 shrink-0" />
            <span className="truncate">From URL</span>
          </button>
          <button
            onClick={() => {
              setMode('manual');
              setStep('entry');
            }}
            className={`flex items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors min-h-[46px] ${
              mode === 'manual'
                ? 'bg-[#221902] border-[#c99600] text-[#f5b800]'
                : 'bg-[#0a0a0c] border-[#26262a] text-zinc-200 hover:border-zinc-500'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span className="truncate">Manual</span>
          </button>
          <button
            onClick={() => {
              setMode('notion');
              setStep('entry');
            }}
            className={`flex items-center justify-center gap-1.5 py-3 px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors min-h-[46px] ${
              mode === 'notion'
                ? 'bg-[#221902] border-[#c99600] text-[#f5b800]'
                : 'bg-[#0a0a0c] border-[#26262a] text-zinc-200 hover:border-zinc-500'
            }`}
          >
            <Package className="w-4 h-4 shrink-0" />
            <span className="truncate">Bulk / ZIP</span>
          </button>
        </div>

        {/* BULK / ZIP & NOTION IMPORT MODE */}
        {mode === 'notion' ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#121214] border border-[#26262a]">
              <button
                type="button"
                onClick={() => setBulkSource('zip')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  bulkSource === 'zip'
                    ? 'bg-[#f5b800] text-black'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                ZIP / EPUB / TXT
              </button>
              <button
                type="button"
                onClick={() => setBulkSource('notion')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  bulkSource === 'notion'
                    ? 'bg-[#f5b800] text-black'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <FolderArchive className="w-3.5 h-3.5" />
                Notion Export
              </button>
            </div>
            {bulkSource === 'zip' ? (
              <BulkZipImportPanel
                folders={folders}
                existingStories={existingStories}
                onCreateFolder={onCreateFolder}
                onFinishImport={onFinishBulkImport}
                onOpenLibrary={onOpenLibrary}
                onNotify={onNotify}
              />
            ) : (
              <NotionImportPanel
                folders={folders}
                existingStories={existingStories}
                onCreateFolder={onCreateFolder}
                onFinishImport={onFinishBulkImport}
                onOpenLibrary={onOpenLibrary}
                onNotify={onNotify}
              />
            )}
          </div>
        ) : mode === 'url' ? (
          <div className="space-y-5 animate-fade-in">
            <div className="text-center mb-6">
              <div className="w-12 h-12 rounded-2xl bg-[#1a1506] border border-[#f5b800]/30 flex items-center justify-center mx-auto mb-3">
                <Link2 className="w-6 h-6 text-[#f5b800]" />
              </div>
              <h1 className="text-2xl font-bold text-white">Import From URL</h1>
              <p className="text-sm text-zinc-400 mt-1 flex items-center justify-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-amber-400" />
                Requires internet — fetches clean readable text locally
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-semibold text-zinc-200">Article or Story URL</label>
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/story..."
                className="w-full h-12 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={fetchFullStory}
                  onChange={(e) => setFetchFullStory(e.target.checked)}
                  className="w-4 h-4 accent-[#f5b800] rounded"
                />
                <span>Auto-fetch all pages for multi-page stories & forums (up to 50 pages)</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={fetchAsOriginal}
                  onChange={(e) => setFetchAsOriginal(e.target.checked)}
                  className="w-4 h-4 accent-[#f5b800] rounded"
                />
                <span>
                  Save fetched text as <strong className="text-[#f5b800]">Original Text</strong> (keep main box for my translation)
                </span>
              </label>
            </div>

            <button
              onClick={handleFetchUrl}
              disabled={!urlInput.trim() || fetchingUrl}
              className="w-full h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 transition-opacity"
            >
              {fetchingUrl ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
              {fetchingUrl ? 'Fetching Full Story...' : 'Fetch & Review'}
            </button>

            {urlError && (
              <div className="p-4 rounded-xl bg-[#251212] border border-red-500/40 text-xs text-red-200 leading-relaxed space-y-2">
                <p>{urlError}</p>
                {!showPasteFallback && (
                  <button
                    type="button"
                    onClick={() => setShowPasteFallback(true)}
                    className="text-[#f5b800] font-semibold underline"
                  >
                    Open Paste HTML / Text Helper
                  </button>
                )}
              </div>
            )}

            {showPasteFallback && (
              <div className="p-4 rounded-2xl bg-[#121214] border border-[#c99600]/50 space-y-3 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#f5b800]">Paste Page Text or HTML</span>
                  <button
                    type="button"
                    onClick={() => setShowPasteFallback(false)}
                    className="text-xs text-zinc-400 hover:text-white"
                  >
                    Hide
                  </button>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Cloudflare-protected sites block cloud server IPs, so the fastest reliable workaround is grabbing the page from your own browser using any of these options:
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handlePasteFromClipboard}
                    className="h-10 rounded-xl bg-[#221902] border border-[#c99600]/70 text-[#f5b800] font-semibold text-xs flex items-center justify-center gap-1.5"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    Paste Clipboard
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyBookmarklet}
                    className="h-10 rounded-xl bg-[#1a1a1e] border border-[#323238] text-zinc-200 font-semibold text-xs flex items-center justify-center gap-1.5 hover:border-[#f5b800]/60"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Clipper
                  </button>
                </div>
                <textarea
                  value={pastedRaw}
                  onChange={(e) => setPastedRaw(e.target.value)}
                  placeholder="Or paste copied page text / HTML here..."
                  rows={5}
                  className="w-full bg-[#1a1a1e] border border-[#2c2c31] rounded-xl p-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
                />
                <button
                  type="button"
                  onClick={handleExtractFromPasted}
                  disabled={!pastedRaw.trim()}
                  className="w-full h-11 rounded-xl bg-[#f5b800] text-black font-bold text-xs disabled:opacity-40"
                >
                  Extract Clean Story
                </button>
              </div>
            )}

            <div className="pt-4 border-t border-[#1f1f23] space-y-2.5">
              <button
                type="button"
                onClick={() => setShowPasteFallback((v) => !v)}
                className="w-full py-2.5 text-xs font-medium text-zinc-400 hover:text-[#f5b800] transition-colors"
              >
                {showPasteFallback ? 'Hide Browser Clip / Paste Helper' : 'Site blocking fetch (403)? Use Browser Clip or Paste'}
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-5 px-4 rounded-2xl border border-dashed border-[#34343a] bg-[#0e0e10] hover:border-[#f5b800]/60 transition-colors flex flex-col items-center gap-2 text-zinc-300"
              >
                <Upload className="w-5 h-5 text-[#f5b800]" />
                <span className="text-sm font-semibold">Import HTML, TXT, MD, or JSON files</span>
                <span className="text-xs text-zinc-500">Download any page in Chrome & drop the .html file here</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".html,.htm,.txt,.md,.markdown,.json"
                multiple
                className="hidden"
                onChange={(e) => handleFileImport(e.target.files)}
              />
            </div>
          </div>
        ) : step === 'entry' ? (
          /* MANUAL ENTRY matching Screenshot 2 */
          <div className="space-y-4 animate-fade-in">
            <div className="text-center mb-5">
              <div className="w-12 h-12 rounded-2xl bg-[#1a1506] border border-[#f5b800]/30 flex items-center justify-center mx-auto mb-3">
                <PenLine className="w-6 h-6 text-[#f5b800]" />
              </div>
              <h1 className="text-2xl font-bold text-white">Manual Entry</h1>
              <p className="text-sm text-zinc-400 mt-1">Write or paste your story manually</p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-semibold text-zinc-100">
                Title <span className="text-zinc-500 font-normal text-xs">(optional)</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Story title..."
                className="w-full h-12 bg-[#1c1c20] border border-[#2b2b30] rounded-xl px-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-semibold text-zinc-100">Author</label>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="Author name..."
                className="w-full h-12 bg-[#1c1c20] border border-[#2b2b30] rounded-xl px-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-semibold text-zinc-100">
                Source URL <span className="text-zinc-500 font-normal text-xs">(optional)</span>
              </label>
              <input
                type="url"
                value={urlInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setUrlInput(val);
                }}
                placeholder="https://example.com/original-novel-or-chapter..."
                className="w-full h-12 bg-[#1c1c20] border border-[#2b2b30] rounded-xl px-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-sm font-semibold text-zinc-100">
                  Story Content <span className="text-[#f5b800]">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-xs font-medium text-[#f5b800] hover:underline flex items-center gap-1"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import file
                </button>
              </div>
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write or paste your story here..."
                rows={9}
                className="w-full bg-[#1c1c20] border border-[#2b2b30] rounded-xl p-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800] leading-relaxed resize-y"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.markdown,.json"
                multiple
                className="hidden"
                onChange={(e) => handleFileImport(e.target.files)}
              />
              <div className="flex items-center justify-between text-xs text-zinc-400 tabular-nums pt-0.5">
                <span>Word count: {wordCount.toLocaleString()}</span>
                {content.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      const res = cleanStoryText(content);
                      setContent(res.cleaned);
                      onNotify(`Cleaned text (removed ${res.removedChars} chars).`, 'info');
                    }}
                    className="inline-flex items-center gap-1 text-[#f5b800] hover:underline"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Clean paste
                  </button>
                )}
              </div>
            </div>

            {/* Optional Original / Raw Text (Chinese, Japanese, Korean, Arabic, etc.) */}
            <div className="rounded-2xl bg-[#111114] border border-[#27272e] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowOriginalBox((v) => !v)}
                className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left hover:bg-white/[0.03] transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Languages className="w-4 h-4 text-[#f5b800] shrink-0" />
                  <span className="text-sm font-semibold text-zinc-100 truncate">
                    Original Text{' '}
                    <span className="text-zinc-500 font-normal text-xs">(Chinese / Raw — optional)</span>
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {originalContent.trim() && (
                    <span className="px-2 py-0.5 rounded-full bg-[#221902] border border-[#c99600]/60 text-[10px] font-bold text-[#f5b800] tabular-nums">
                      {originalContent.trim().length.toLocaleString()} chars
                    </span>
                  )}
                  {showOriginalBox ? (
                    <ChevronUp className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-zinc-400" />
                  )}
                </div>
              </button>

              {showOriginalBox && (
                <div className="px-4 pb-4 pt-1 space-y-2.5 border-t border-[#222228]">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <select
                      value={originalLanguage}
                      onChange={(e) => setOriginalLanguage(e.target.value)}
                      className="h-9 bg-[#1c1c20] border border-[#2e2e36] rounded-lg px-2.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                    >
                      <option value="">Auto-detect language</option>
                      <option value="中文">中文 (Chinese)</option>
                      <option value="日本語">日本語 (Japanese)</option>
                      <option value="한국어">한국어 (Korean)</option>
                      <option value="العربية">العربية (Arabic)</option>
                      <option value="English">English</option>
                      <option value="Raw">Raw / Original</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => originalFileInputRef.current?.click()}
                      className="text-xs font-medium text-[#f5b800] hover:underline inline-flex items-center gap-1"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import raw file
                    </button>
                    <input
                      ref={originalFileInputRef}
                      type="file"
                      accept=".txt,.md,.markdown,.html,.htm"
                      className="hidden"
                      onChange={(e) => handleOriginalFileImport(e.target.files)}
                    />
                  </div>
                  <textarea
                    value={originalContent}
                    onChange={(e) => setOriginalContent(e.target.value)}
                    placeholder="Paste the original Chinese / untranslated raw text here. Your main Story Content box above stays as the primary story in your Library, and a button inside the reader lets you view this anytime."
                    rows={6}
                    className="w-full bg-[#1c1c20] border border-[#2b2b30] rounded-xl p-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800] leading-relaxed resize-y"
                  />
                  <div className="flex items-center justify-between text-xs text-zinc-400 tabular-nums">
                    <span>Characters: {originalContent.trim().length.toLocaleString()}</span>
                    {originalContent.trim() && (
                      <button
                        type="button"
                        onClick={() => setOriginalContent('')}
                        className="text-red-300 hover:text-red-200 text-xs font-medium"
                      >
                        Clear raw text
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 space-y-2.5">
              <button
                onClick={() => setStep('review')}
                disabled={!content.trim()}
                className={`w-full h-12 rounded-xl font-bold text-sm transition-colors ${
                  content.trim()
                    ? 'bg-[#f5b800] text-black hover:bg-[#facc15]'
                    : 'bg-[#7d620b] text-black/80 cursor-not-allowed'
                }`}
              >
                Continue to Review
              </button>
              {content.trim() && (
                <button
                  onClick={() => handleSave(true)}
                  disabled={saving}
                  className="w-full h-11 rounded-xl bg-[#141416] border border-[#2c2c31] text-zinc-200 font-semibold text-sm hover:border-[#f5b800]/50 transition-colors"
                >
                  {saving ? 'Saving...' : 'Instant Save & Open Reader'}
                </button>
              )}
            </div>
          </div>
        ) : (
          /* OPTIONAL REVIEW STEP */
          <div className="space-y-5 animate-fade-in">
            <button
              onClick={() => setStep('entry')}
              className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-[#f5b800]"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Entry
            </button>

            <div>
              <h2 className="text-xl font-bold text-white">Review & Optional Metadata</h2>
              <p className="text-xs text-zinc-400 mt-1">
                Everything here is optional — you can save immediately or organize later.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[#121214] border border-[#26262a] space-y-1.5">
              <div className="text-base font-bold text-white">
                {title.trim() || inferTitleFromText(content)}
              </div>
              <div className="text-xs text-zinc-400 tabular-nums">
                {author.trim() || 'Unknown author'} · {wordCount.toLocaleString()} words
              </div>
              {(urlInput.trim() || sourceUrls.length > 0 || originalContent.trim()) && (
                <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
                  {(urlInput.trim() || sourceUrls.length > 0) && (
                    <span className="px-2 py-0.5 rounded-full bg-zinc-800 border border-zinc-700 text-zinc-200 inline-flex items-center gap-1 max-w-full truncate">
                      <Link2 className="w-3 h-3 text-[#f5b800] shrink-0" />
                      <span className="truncate">{urlInput.trim() || sourceUrls[0]}</span>
                    </span>
                  )}
                  {originalContent.trim() && (
                    <span className="px-2 py-0.5 rounded-full bg-[#221902] border border-[#c99600]/60 text-[#f5b800] inline-flex items-center gap-1 tabular-nums">
                      <Languages className="w-3 h-3 shrink-0" />
                      {originalLanguage || 'Original'}: {originalContent.trim().length.toLocaleString()} chars
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                Folder
              </label>
              <select
                value={folderId || ''}
                onChange={(e) => setFolderId(e.target.value || null)}
                className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-[#f5b800]"
              >
                <option value="">No Folder (Root)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                Tags (comma separated)
              </label>
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="historical, letter, 19th-century..."
                className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3.5 py-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800] block">
                Genres & Themes
              </label>
              <div className="flex flex-wrap gap-2">
                {(taggingProfile?.canonicalGenres?.length
                  ? taggingProfile.canonicalGenres
                  : DEFAULT_CANONICAL_GENRES
                ).map((g) => {
                  const active = selectedGenres.includes(g);
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() =>
                        setSelectedGenres((prev) =>
                          prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]
                        )
                      }
                      className={`px-3 py-1.5 rounded-full border text-xs font-medium ${
                        active
                          ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                          : 'bg-[#17171a] border-[#2e2e33] text-zinc-300'
                      }`}
                    >
                      {g}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                  Ending Type
                </label>
                <select
                  value={endingType || ''}
                  onChange={(e) => setEndingType((e.target.value || null) as EndingType | null)}
                  className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#f5b800]"
                >
                  <option value="">Unspecified</option>
                  {(taggingProfile?.canonicalEndings?.length
                    ? taggingProfile.canonicalEndings
                    : DEFAULT_CANONICAL_ENDINGS
                  ).map((raw) => {
                    const id = endingValueToId(raw) || raw;
                    return (
                      <option key={id} value={id}>
                        {endingDisplayLabel(raw)}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-[#f5b800]">
                  Intensity
                </label>
                <select
                  value={intensity || ''}
                  onChange={(e) => setIntensity((e.target.value || null) as IntensityLevel | null)}
                  className="w-full bg-[#18181b] border border-[#2c2c31] rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#f5b800]"
                >
                  <option value="">Unspecified</option>
                  {(taggingProfile?.canonicalIntensities?.length
                    ? taggingProfile.canonicalIntensities
                    : DEFAULT_CANONICAL_INTENSITIES
                  ).map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => handleSave(false)}
                disabled={saving}
                className="flex-1 h-12 rounded-xl bg-[#18181b] border border-[#2c2c31] text-white font-semibold text-sm hover:border-[#f5b800]/50"
              >
                Save to Library
              </button>
              <button
                onClick={() => handleSave(true)}
                disabled={saving}
                className="flex-1 h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm flex items-center justify-center gap-1.5 hover:bg-[#facc15]"
              >
                <Check className="w-4 h-4" />
                Save & Read
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
