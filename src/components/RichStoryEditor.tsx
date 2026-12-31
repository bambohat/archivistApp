import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Heading1,
  Heading2,
  Heading3,
  Pilcrow,
  Quote,
  List,
  ListOrdered,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Highlighter,
  Palette,
  ImagePlus,
  Link2,
  Code,
  Minus,
  Undo2,
  Redo2,
  RemoveFormatting,
  FileCode2,
  Eye,
  Trash2,
  Image as ImageIcon,
  Upload,
  X,
} from 'lucide-react';
import {
  buildFigureHtml,
  compressImageFile,
  isSafeColorValue,
  isSafeImageSrc,
  isSafeLinkHref,
  sanitizeRichHtml,
} from '../utils/richText';
import { ConfirmDialog } from './ConfirmDialog';

interface RichStoryEditorProps {
  initialHtml: string;
  onChange: (sanitizedHtml: string) => void;
  onSetAsCover?: (src: string) => void;
  onNotify?: (text: string, kind: 'success' | 'error' | 'info') => void;
}

const TEXT_COLORS = [
  { label: 'Default', value: '#e4e4e7' },
  { label: 'Gold', value: '#facc15' },
  { label: 'Amber', value: '#fb923c' },
  { label: 'Crimson', value: '#f87171' },
  { label: 'Rose', value: '#f472b6' },
  { label: 'Violet', value: '#c084fc' },
  { label: 'Sky', value: '#38bdf8' },
  { label: 'Emerald', value: '#34d399' },
  { label: 'Muted', value: '#a1a1aa' },
  { label: 'White', value: '#ffffff' },
];

const HIGHLIGHT_COLORS = [
  { label: 'None', value: 'transparent' },
  { label: 'Gold Glow', value: 'rgba(245, 184, 0, 0.30)' },
  { label: 'Amber', value: 'rgba(251, 146, 60, 0.30)' },
  { label: 'Rose', value: 'rgba(244, 114, 182, 0.28)' },
  { label: 'Emerald', value: 'rgba(52, 211, 153, 0.26)' },
  { label: 'Sky', value: 'rgba(56, 189, 248, 0.26)' },
  { label: 'Violet', value: 'rgba(192, 132, 252, 0.26)' },
  { label: 'Slate', value: 'rgba(148, 163, 184, 0.28)' },
];

type ImageWidth = 'sm' | 'md' | 'lg' | 'full';
type ImageAlign = 'left' | 'center' | 'right';

export const RichStoryEditor: React.FC<RichStoryEditorProps> = ({
  initialHtml,
  onChange,
  onSetAsCover,
  onNotify,
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [sourceMode, setSourceMode] = useState(false);
  const [sourceDraft, setSourceDraft] = useState(initialHtml);

  const [openMenu, setOpenMenu] = useState<null | 'color' | 'highlight' | 'link' | 'image'>(null);
  const [customColor, setCustomColor] = useState('#facc15');
  const [linkUrl, setLinkUrl] = useState('https://');

  // Insert Image dialog state
  const [imgTab, setImgTab] = useState<'upload' | 'url'>('upload');
  const [imgUrl, setImgUrl] = useState('');
  const [imgCaption, setImgCaption] = useState('');
  const [imgWidth, setImgWidth] = useState<ImageWidth>('lg');
  const [imgAlign, setImgAlign] = useState<ImageAlign>('center');
  const [imgBusy, setImgBusy] = useState(false);

  // Selected inline figure control state
  const selectedFigureRef = useRef<HTMLElement | null>(null);
  const [selectedImage, setSelectedImage] = useState<{
    src: string;
    width: ImageWidth;
    align: ImageAlign;
    caption: string;
  } | null>(null);
  const [confirmRemoveImage, setConfirmRemoveImage] = useState(false);

  // Sync editor DOM when initialHtml changes externally (e.g., switching chapter or Clean Text)
  const lastAppliedRef = useRef<string>(initialHtml);
  useEffect(() => {
    const safe = sanitizeRichHtml(initialHtml);
    if (editorRef.current && safe !== lastAppliedRef.current) {
      editorRef.current.innerHTML = safe || '<p><br></p>';
      lastAppliedRef.current = safe;
    }
    setSourceDraft(safe);
  }, [initialHtml]);

  // Initial mount populate
  useEffect(() => {
    if (editorRef.current) {
      const safe = sanitizeRichHtml(initialHtml);
      editorRef.current.innerHTML = safe || '<p><br></p>';
      lastAppliedRef.current = safe;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emitChange = () => {
    if (!editorRef.current) return;
    const raw = editorRef.current.innerHTML;
    const clean = sanitizeRichHtml(raw);
    lastAppliedRef.current = clean;
    setSourceDraft(clean);
    onChange(clean);
  };

  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const restoreSelection = () => {
    const range = savedRangeRef.current;
    if (!range) {
      editorRef.current?.focus();
      return;
    }
    const sel = window.getSelection();
    if (!sel) return;
    sel.removeAllRanges();
    sel.addRange(range);
    editorRef.current?.focus();
  };

  const exec = (cmd: string, value?: string) => {
    if (sourceMode) return;
    restoreSelection();
    try {
      document.execCommand(cmd, false, value);
    } catch {
      // ignore unsupported commands
    }
    emitChange();
  };

  const applyHeading = (tag: 'P' | 'H1' | 'H2' | 'H3' | 'BLOCKQUOTE' | 'PRE') => {
    exec('formatBlock', `<${tag}>`);
  };

  const applyTextColor = (color: string) => {
    if (!isSafeColorValue(color)) return;
    exec('foreColor', color);
    setOpenMenu(null);
  };

  const applyHighlightColor = (color: string) => {
    if (color !== 'transparent' && !isSafeColorValue(color)) return;
    restoreSelection();
    try {
      document.execCommand('hiliteColor', false, color);
    } catch {
      document.execCommand('backColor', false, color);
    }
    emitChange();
    setOpenMenu(null);
  };

  const handleInsertLink = () => {
    const url = linkUrl.trim();
    if (!isSafeLinkHref(url)) {
      onNotify?.('Please enter a valid http://, https://, or mailto: URL.', 'error');
      return;
    }
    exec('createLink', url);
    setOpenMenu(null);
    setLinkUrl('https://');
  };

  const insertHtmlAtCursor = (html: string) => {
    restoreSelection();
    try {
      const ok = document.execCommand('insertHTML', false, `${html}<p><br></p>`);
      if (!ok && editorRef.current) {
        editorRef.current.insertAdjacentHTML('beforeend', `${html}<p><br></p>`);
      }
    } catch {
      if (editorRef.current) {
        editorRef.current.insertAdjacentHTML('beforeend', `${html}<p><br></p>`);
      }
    }
    emitChange();
  };

  const handleInsertImageUrl = () => {
    const src = imgUrl.trim();
    if (!isSafeImageSrc(src)) {
      onNotify?.('Enter a valid https:// or http:// image URL.', 'error');
      return;
    }
    const figHtml = buildFigureHtml(src, {
      caption: imgCaption,
      width: imgWidth,
      align: imgAlign,
    });
    if (figHtml) {
      insertHtmlAtCursor(figHtml);
      setOpenMenu(null);
      setImgUrl('');
      setImgCaption('');
      onNotify?.('Inline image inserted.', 'success');
    }
  };

  const handleUploadImageFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setImgBusy(true);
    try {
      const compressed = await compressImageFile(file, 1000, 0.82);
      const figHtml = buildFigureHtml(compressed, {
        caption: imgCaption,
        width: imgWidth,
        align: imgAlign,
      });
      if (figHtml) {
        insertHtmlAtCursor(figHtml);
        setOpenMenu(null);
        setImgCaption('');
        onNotify?.('Image compressed & inserted (works offline).', 'success');
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to insert image.', 'error');
    } finally {
      setImgBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const clearSelectedFigureHighlight = () => {
    editorRef.current
      ?.querySelectorAll('.archivist-fig-selected')
      .forEach((n) => n.classList.remove('archivist-fig-selected'));
    selectedFigureRef.current = null;
    setSelectedImage(null);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const imgEl = target.closest('img') as HTMLImageElement | null;
    if (!imgEl || !editorRef.current?.contains(imgEl)) {
      clearSelectedFigureHighlight();
      return;
    }

    e.preventDefault();
    editorRef.current
      ?.querySelectorAll('.archivist-fig-selected')
      .forEach((n) => n.classList.remove('archivist-fig-selected'));

    const figure = (imgEl.closest('figure') as HTMLElement | null) || imgEl;
    figure.classList.add('archivist-fig-selected');
    selectedFigureRef.current = figure;

    const widthAttr = (figure.getAttribute('data-width') || 'lg') as ImageWidth;
    const alignAttr = (figure.getAttribute('data-align') || 'center') as ImageAlign;
    const captionEl = figure.querySelector('figcaption');

    setSelectedImage({
      src: imgEl.getAttribute('src') || '',
      width: ['sm', 'md', 'lg', 'full'].includes(widthAttr) ? widthAttr : 'lg',
      align: ['left', 'center', 'right'].includes(alignAttr) ? alignAttr : 'center',
      caption: captionEl?.textContent || '',
    });
  };

  const updateSelectedFigure = (patch: Partial<{ width: ImageWidth; align: ImageAlign; caption: string }>) => {
    const el = selectedFigureRef.current;
    if (!el || !selectedImage) return;

    // Ensure bare <img> is wrapped in <figure> for consistent alignment & caption controls
    let fig = el;
    if (el.tagName.toUpperCase() === 'IMG') {
      const wrapper = document.createElement('figure');
      wrapper.className = 'archivist-figure archivist-fig-selected';
      wrapper.setAttribute('data-width', selectedImage.width);
      wrapper.setAttribute('data-align', selectedImage.align);
      el.classList.remove('archivist-fig-selected');
      el.parentNode?.insertBefore(wrapper, el);
      wrapper.appendChild(el);
      selectedFigureRef.current = wrapper;
      fig = wrapper;
    }

    const next = { ...selectedImage, ...patch };
    fig.classList.add('archivist-figure');
    fig.setAttribute('data-width', next.width);
    fig.setAttribute('data-align', next.align);

    if (patch.caption !== undefined) {
      let cap = fig.querySelector('figcaption');
      if (patch.caption.trim()) {
        if (!cap) {
          cap = document.createElement('figcaption');
          fig.appendChild(cap);
        }
        cap.textContent = patch.caption;
      } else if (cap) {
        cap.remove();
      }
    }

    setSelectedImage(next);
    emitChange();
  };

  const removeSelectedFigure = () => {
    selectedFigureRef.current?.remove();
    selectedFigureRef.current = null;
    setSelectedImage(null);
    emitChange();
    onNotify?.('Image removed.', 'info');
  };

  const toggleSourceMode = () => {
    if (sourceMode) {
      const clean = sanitizeRichHtml(sourceDraft);
      setSourceMode(false);
      setTimeout(() => {
        if (editorRef.current) editorRef.current.innerHTML = clean || '<p><br></p>';
        lastAppliedRef.current = clean;
        onChange(clean);
      }, 0);
    } else {
      clearSelectedFigureHighlight();
      if (editorRef.current) {
        setSourceDraft(sanitizeRichHtml(editorRef.current.innerHTML));
      }
      setOpenMenu(null);
      setSourceMode(true);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLDivElement>) => {
    // Allow pasting image files directly from clipboard (compressed offline!)
    const items = Array.from(e.clipboardData.items || []);
    const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        try {
          const compressed = await compressImageFile(file, 1000, 0.82);
          insertHtmlAtCursor(buildFigureHtml(compressed, { width: 'lg', align: 'center' }));
          onNotify?.('Pasted image compressed & added.', 'success');
        } catch (err) {
          onNotify?.(err instanceof Error ? err.message : 'Unable to paste image.', 'error');
        }
        return;
      }
    }

    // Sanitize pasted HTML so unsafe markup never enters the editor
    const pastedHtml = e.clipboardData.getData('text/html');
    if (pastedHtml) {
      e.preventDefault();
      const safe = sanitizeRichHtml(pastedHtml);
      document.execCommand('insertHTML', false, safe);
      emitChange();
    }
  };

  const toolBtn =
    'h-8 min-w-[32px] px-2 rounded-lg text-zinc-200 hover:text-[#f5b800] hover:bg-[#221902] flex items-center justify-center transition-colors disabled:opacity-35 shrink-0';

  return (
    <div className="flex flex-col gap-2.5 flex-1 min-h-0">
      {/* Toolbar */}
      <div className="rounded-2xl bg-[#121215] border border-[#2a2a31] p-2 space-y-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          {/* Headings & Blocks */}
          <button type="button" title="Normal paragraph" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => applyHeading('P')} className={toolBtn} disabled={sourceMode}>
            <Pilcrow className="w-4 h-4" />
          </button>
          <button type="button" title="Heading 1" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => applyHeading('H1')} className={toolBtn} disabled={sourceMode}>
            <Heading1 className="w-4 h-4" />
          </button>
          <button type="button" title="Heading 2" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => applyHeading('H2')} className={toolBtn} disabled={sourceMode}>
            <Heading2 className="w-4 h-4" />
          </button>
          <button type="button" title="Heading 3" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => applyHeading('H3')} className={toolBtn} disabled={sourceMode}>
            <Heading3 className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-[#2a2a31] mx-0.5" />

          {/* Inline Styles */}
          <button type="button" title="Bold (Ctrl+B)" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('bold')} className={toolBtn} disabled={sourceMode}>
            <Bold className="w-4 h-4" />
          </button>
          <button type="button" title="Italic (Ctrl+I)" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('italic')} className={toolBtn} disabled={sourceMode}>
            <Italic className="w-4 h-4" />
          </button>
          <button type="button" title="Underline (Ctrl+U)" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('underline')} className={toolBtn} disabled={sourceMode}>
            <Underline className="w-4 h-4" />
          </button>
          <button type="button" title="Strikethrough" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('strikeThrough')} className={toolBtn} disabled={sourceMode}>
            <Strikethrough className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-[#2a2a31] mx-0.5" />

          {/* Colors & Highlight */}
          <button
            type="button"
            title="Text Color"
            disabled={sourceMode}
            onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
            onClick={() => setOpenMenu((m) => (m === 'color' ? null : 'color'))}
            className={`${toolBtn} ${openMenu === 'color' ? 'bg-[#221902] text-[#f5b800]' : ''}`}
          >
            <Palette className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="Highlight Color"
            disabled={sourceMode}
            onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
            onClick={() => setOpenMenu((m) => (m === 'highlight' ? null : 'highlight'))}
            className={`${toolBtn} ${openMenu === 'highlight' ? 'bg-[#221902] text-[#f5b800]' : ''}`}
          >
            <Highlighter className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-[#2a2a31] mx-0.5" />

          {/* Alignment */}
          <button type="button" title="Align Left" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('justifyLeft')} className={toolBtn} disabled={sourceMode}>
            <AlignLeft className="w-4 h-4" />
          </button>
          <button type="button" title="Align Center" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('justifyCenter')} className={toolBtn} disabled={sourceMode}>
            <AlignCenter className="w-4 h-4" />
          </button>
          <button type="button" title="Align Right" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('justifyRight')} className={toolBtn} disabled={sourceMode}>
            <AlignRight className="w-4 h-4" />
          </button>
          <button type="button" title="Justify" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('justifyFull')} className={toolBtn} disabled={sourceMode}>
            <AlignJustify className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-[#2a2a31] mx-0.5" />

          {/* Lists, Quote, Code, HR */}
          <button type="button" title="Bullet List" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('insertUnorderedList')} className={toolBtn} disabled={sourceMode}>
            <List className="w-4 h-4" />
          </button>
          <button type="button" title="Numbered List" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('insertOrderedList')} className={toolBtn} disabled={sourceMode}>
            <ListOrdered className="w-4 h-4" />
          </button>
          <button type="button" title="Blockquote" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => applyHeading('BLOCKQUOTE')} className={toolBtn} disabled={sourceMode}>
            <Quote className="w-4 h-4" />
          </button>
          <button type="button" title="Code Block" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => applyHeading('PRE')} className={toolBtn} disabled={sourceMode}>
            <Code className="w-4 h-4" />
          </button>
          <button type="button" title="Horizontal Divider" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('insertHorizontalRule')} className={toolBtn} disabled={sourceMode}>
            <Minus className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-[#2a2a31] mx-0.5" />

          {/* Link & Inline Image */}
          <button
            type="button"
            title="Insert Link"
            disabled={sourceMode}
            onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
            onClick={() => setOpenMenu((m) => (m === 'link' ? null : 'link'))}
            className={`${toolBtn} ${openMenu === 'link' ? 'bg-[#221902] text-[#f5b800]' : ''}`}
          >
            <Link2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="Insert Inline Image"
            disabled={sourceMode}
            onMouseDown={(e) => { e.preventDefault(); saveSelection(); }}
            onClick={() => setOpenMenu((m) => (m === 'image' ? null : 'image'))}
            className={`h-8 px-2.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition-colors shrink-0 ${
              openMenu === 'image'
                ? 'bg-[#f5b800] border-[#f5b800] text-black'
                : 'bg-[#221902] border-[#c99600]/60 text-[#f5b800] hover:bg-[#2c2103]'
            }`}
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>Image</span>
          </button>

          <span className="w-px h-5 bg-[#2a2a31] mx-0.5" />

          {/* Undo, Redo, Clear, Source Toggle */}
          <button type="button" title="Undo" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('undo')} className={toolBtn} disabled={sourceMode}>
            <Undo2 className="w-4 h-4" />
          </button>
          <button type="button" title="Redo" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('redo')} className={toolBtn} disabled={sourceMode}>
            <Redo2 className="w-4 h-4" />
          </button>
          <button type="button" title="Clear Formatting" onMouseDown={(e) => { e.preventDefault(); saveSelection(); }} onClick={() => exec('removeFormat')} className={toolBtn} disabled={sourceMode}>
            <RemoveFormatting className="w-4 h-4" />
          </button>

          <button
            type="button"
            title={sourceMode ? 'Switch to Visual Editor' : 'Switch to HTML Source'}
            onClick={toggleSourceMode}
            className={`ml-auto h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 border transition-colors shrink-0 ${
              sourceMode
                ? 'bg-[#f5b800] border-[#f5b800] text-black'
                : 'bg-[#1a1a1f] border-[#2e2e36] text-zinc-300 hover:border-[#f5b800]'
            }`}
          >
            {sourceMode ? <Eye className="w-3.5 h-3.5" /> : <FileCode2 className="w-3.5 h-3.5" />}
            <span>{sourceMode ? 'Visual' : 'HTML'}</span>
          </button>
        </div>

        {/* Text Color Picker Panel */}
        {openMenu === 'color' && (
          <div className="pt-2 border-t border-[#24242b] flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-zinc-400 mr-1">Text Color:</span>
            {TEXT_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                title={c.label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextColor(c.value)}
                className="w-6 h-6 rounded-full border border-white/25 hover:scale-110 transition-transform"
                style={{ backgroundColor: c.value }}
              />
            ))}
            <div className="flex items-center gap-1.5 ml-auto">
              <input
                type="color"
                value={customColor}
                onChange={(e) => setCustomColor(e.target.value)}
                className="w-7 h-7 rounded bg-transparent cursor-pointer border-0"
              />
              <button
                type="button"
                onClick={() => applyTextColor(customColor)}
                className="px-2.5 py-1 rounded-lg bg-[#f5b800] text-black text-[11px] font-bold"
              >
                Apply
              </button>
            </div>
          </div>
        )}

        {/* Highlight Color Picker Panel */}
        {openMenu === 'highlight' && (
          <div className="pt-2 border-t border-[#24242b] flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-zinc-400 mr-1">Highlight:</span>
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.label}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyHighlightColor(c.value)}
                className="px-2.5 py-1 rounded-lg border border-[#303038] text-[11px] font-medium text-zinc-100 hover:border-[#f5b800]"
                style={{ backgroundColor: c.value === 'transparent' ? '#18181b' : c.value }}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}

        {/* Link Insert Panel */}
        {openMenu === 'link' && (
          <div className="pt-2 border-t border-[#24242b] flex gap-2">
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleInsertLink())}
              placeholder="https://example.com"
              className="flex-1 h-9 bg-[#1a1a1f] border border-[#2f2f37] rounded-lg px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
            />
            <button
              type="button"
              onClick={handleInsertLink}
              className="px-3.5 h-9 rounded-lg bg-[#f5b800] text-black text-xs font-bold"
            >
              Insert
            </button>
            <button
              type="button"
              onClick={() => setOpenMenu(null)}
              className="px-2 text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Smart Insert Inline Image Panel */}
        {openMenu === 'image' && (
          <div className="pt-2.5 border-t border-[#24242b] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setImgTab('upload')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold border ${
                    imgTab === 'upload'
                      ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                      : 'bg-[#1a1a1f] border-[#2f2f37] text-zinc-400'
                  }`}
                >
                  Upload Device Image
                </button>
                <button
                  type="button"
                  onClick={() => setImgTab('url')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold border ${
                    imgTab === 'url'
                      ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                      : 'bg-[#1a1a1f] border-[#2f2f37] text-zinc-400'
                  }`}
                >
                  Image URL
                </button>
              </div>
              <button
                type="button"
                onClick={() => setOpenMenu(null)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={imgCaption}
                onChange={(e) => setImgCaption(e.target.value)}
                placeholder="Optional caption..."
                className="sm:col-span-1 h-9 bg-[#1a1a1f] border border-[#2f2f37] rounded-lg px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
              />
              <div className="flex items-center gap-1">
                {(['sm', 'md', 'lg', 'full'] as ImageWidth[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setImgWidth(w)}
                    className={`flex-1 h-9 rounded-lg text-[11px] font-semibold uppercase border ${
                      imgWidth === w
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1a1a1f] border-[#2f2f37] text-zinc-400'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                {(['left', 'center', 'right'] as ImageAlign[]).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setImgAlign(a)}
                    className={`flex-1 h-9 rounded-lg text-[11px] font-semibold capitalize border ${
                      imgAlign === a
                        ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                        : 'bg-[#1a1a1f] border-[#2f2f37] text-zinc-400'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>

            {imgTab === 'upload' ? (
              <div>
                <button
                  type="button"
                  disabled={imgBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-10 rounded-xl bg-[#f5b800] text-black text-xs font-bold flex items-center justify-center gap-2 hover:bg-[#facc15] disabled:opacity-50"
                >
                  <Upload className="w-4 h-4" />
                  {imgBusy ? 'Compressing & inserting...' : 'Choose Image (PNG, JPG, WebP, GIF)'}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => handleUploadImageFile(e.target.files)}
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  Auto-resized & compressed offline right inside your story. You can also paste screenshots directly.
                </p>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  type="url"
                  value={imgUrl}
                  onChange={(e) => setImgUrl(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleInsertImageUrl())}
                  placeholder="https://example.com/scene.jpg"
                  className="flex-1 h-9 bg-[#1a1a1f] border border-[#2f2f37] rounded-lg px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
                />
                <button
                  type="button"
                  onClick={handleInsertImageUrl}
                  className="px-4 h-9 rounded-lg bg-[#f5b800] text-black text-xs font-bold"
                >
                  Insert
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Selected Inline Image Smart Control Bar */}
      {!sourceMode && selectedImage && (
        <div className="rounded-xl bg-[#1d1706] border border-[#c99600]/70 p-2.5 flex flex-wrap items-center gap-2 text-xs animate-fade-in shrink-0">
          <span className="text-[#f5b800] font-bold flex items-center gap-1">
            <ImageIcon className="w-3.5 h-3.5" /> Image:
          </span>

          <div className="flex items-center gap-1">
            {(['sm', 'md', 'lg', 'full'] as ImageWidth[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => updateSelectedFigure({ width: w })}
                className={`px-2 py-1 rounded-md text-[10px] font-bold uppercase border ${
                  selectedImage.width === w
                    ? 'bg-[#f5b800] border-[#f5b800] text-black'
                    : 'bg-black/40 border-[#c99600]/40 text-zinc-200'
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {(['left', 'center', 'right'] as ImageAlign[]).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => updateSelectedFigure({ align: a })}
                className={`px-2 py-1 rounded-md text-[10px] font-bold capitalize border ${
                  selectedImage.align === a
                    ? 'bg-[#f5b800] border-[#f5b800] text-black'
                    : 'bg-black/40 border-[#c99600]/40 text-zinc-200'
                }`}
              >
                {a}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={selectedImage.caption}
            onChange={(e) => updateSelectedFigure({ caption: e.target.value })}
            placeholder="Caption..."
            className="flex-1 min-w-[120px] h-7 bg-black/50 border border-[#c99600]/40 rounded-md px-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#f5b800]"
          />

          {onSetAsCover && selectedImage.src && (
            <button
              type="button"
              onClick={() => {
                onSetAsCover(selectedImage.src);
                onNotify?.('Updated story avatar/cover image.', 'success');
              }}
              className="px-2.5 py-1 rounded-md bg-[#2a2104] border border-[#f5b800]/60 text-[#f5b800] font-semibold hover:bg-[#3a2d05]"
            >
              Set as Cover
            </button>
          )}

          <button
            type="button"
            onClick={() => setConfirmRemoveImage(true)}
            className="p-1.5 rounded-md bg-red-950/60 border border-red-500/40 text-red-300 hover:bg-red-900/70"
            title="Remove image"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={clearSelectedFigureHighlight}
            className="p-1 text-zinc-400 hover:text-white"
            title="Done editing image"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Editor Canvas / HTML Source View */}
      {sourceMode ? (
        <textarea
          value={sourceDraft}
          onChange={(e) => {
            setSourceDraft(e.target.value);
            onChange(sanitizeRichHtml(e.target.value));
          }}
          className="flex-1 min-h-[55vh] w-full bg-[#0e0e11] border border-[#2c2c31] rounded-2xl p-4 text-xs text-zinc-100 font-mono leading-relaxed focus:outline-none focus:border-[#f5b800] resize-y"
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={emitChange}
          onBlur={saveSelection}
          onKeyUp={saveSelection}
          onMouseUp={saveSelection}
          onPaste={handlePaste}
          onClick={handleCanvasClick}
          data-placeholder="Write or paste your story here. Select text to format, or click Image to add illustrations..."
          className="archivist-prose archivist-editor-canvas flex-1 min-h-[55vh] w-full bg-[#141417] border border-[#2c2c31] rounded-2xl p-5 sm:p-6 text-[16px] text-zinc-100 leading-relaxed focus:outline-none focus:border-[#f5b800] overflow-y-auto"
        />
      )}
      <p className="text-[11px] text-zinc-500">
        Tip: Tap any inline image inside the editor to resize, align, add a caption, set it as the story cover, or delete it.
      </p>

      <ConfirmDialog
        open={confirmRemoveImage}
        title="Remove inline image?"
        message="Remove this image from the story text? You can still cancel editing before saving."
        confirmLabel="Remove Image"
        tone="danger"
        onConfirm={() => {
          setConfirmRemoveImage(false);
          removeSelectedFigure();
        }}
        onCancel={() => setConfirmRemoveImage(false)}
      />
    </div>
  );
};
