// Smart Notion Markdown & CSV Export Importer
// Supports: Notion .zip exports (including nested Part-N.zip), extracted folders (webkitdirectory),
// or multi-selected .md / .csv / image files.
// Runs 100% locally in the browser with strict HTML/URL/image sanitization.

import JSZip from 'jszip';
import type { EndingType, IntensityLevel, ReadingStatus, Story } from '../types/archive';
import {
  compressImageFile,
  escapeHtml,
  isSafeImageSrc,
  isSafeLinkHref,
  richHtmlToPlainText,
  sanitizeRichHtml,
} from './richText';
import { countWords } from './textTools';

export type NotionFieldTarget =
  | 'title'
  | 'author'
  | 'tags'
  | 'genres'
  | 'tone'
  | 'warnings'
  | 'readingStatus'
  | 'favorite'
  | 'endingType'
  | 'intensity'
  | 'sourceUrls'
  | 'folder'
  | 'coverImage'
  | 'customMetadata'
  | 'ignore';

export interface NotionFieldOption {
  value: NotionFieldTarget;
  label: string;
}

export const NOTION_FIELD_OPTIONS: NotionFieldOption[] = [
  { value: 'title', label: 'Story Title' },
  { value: 'author', label: 'Author' },
  { value: 'tags', label: 'Tags (comma/list)' },
  { value: 'genres', label: 'Genres' },
  { value: 'tone', label: 'Tone / Mood' },
  { value: 'warnings', label: 'Content Warnings' },
  { value: 'readingStatus', label: 'Reading Status' },
  { value: 'favorite', label: 'Favorite (Yes/No)' },
  { value: 'endingType', label: 'Ending Type' },
  { value: 'intensity', label: 'Intensity / Heat' },
  { value: 'sourceUrls', label: 'Source URL / Link' },
  { value: 'folder', label: 'Folder / Collection' },
  { value: 'coverImage', label: 'Cover / Avatar Image' },
  { value: 'customMetadata', label: 'Extra Metadata (keep)' },
  { value: 'ignore', label: 'Ignore column' },
];

export interface ParsedCsvRow {
  sourceCsv: string;
  values: Record<string, string>;
  normalizedTitle: string;
  notionId: string | null;
}

export interface VirtualAsset {
  path: string; // normalized forward-slash lowercase path
  originalPath: string;
  name: string;
  mimeType: string;
  getBlob: () => Promise<Blob>;
  sizeHint: number;
}

export interface ScannedNotionDoc {
  path: string;
  originalPath: string;
  fileName: string;
  folderPath: string;
  cleanTitle: string;
  notionId: string | null;
  rawMarkdown: string;
  bodyMarkdown: string;
  inlineProps: Record<string, string>;
  wordCount: number;
  isIndexStub: boolean;
  localImageRefs: string[];
  matchedCsvRow: ParsedCsvRow | null;
  matchMethod: 'id' | 'exact' | 'prefix' | 'none';
}

export interface NotionScanResult {
  sourceLabel: string;
  detectedDatabaseName: string;
  csvHeaders: string[];
  csvRows: ParsedCsvRow[];
  csvFilesUsed: string[];
  csvFilesSkipped: string[];
  docs: ScannedNotionDoc[];
  skippedStubs: number;
  imageAssetsCount: number;
  assetsByPath: Map<string, VirtualAsset>;
  assetsByName: Map<string, VirtualAsset[]>;
  suggestedMapping: Record<string, NotionFieldTarget>;
  unmatchedCsvRows: ParsedCsvRow[];
  duplicateCountHint: number;
}

export interface PreparedNotionStory {
  title: string;
  author: string;
  content: string;
  richContent?: string;
  coverImage?: string;
  tags: string[];
  genres: string[];
  tone: string;
  warnings: string[];
  readingStatus: ReadingStatus;
  favorite: boolean;
  endingType: EndingType | null;
  intensity: IntensityLevel | null;
  sourceUrls: string[];
  folderName?: string;
  customMetadata: Record<string, string>;
  embeddedImagesCount: number;
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_TOTAL_TEXT_BYTES = 120 * 1024 * 1024;
const MAX_SINGLE_TEXT_BYTES = 10 * 1024 * 1024;
const MAX_SINGLE_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_IMAGES_PER_STORY = 30;
const ALLOWED_IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function mimeFromName(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return (m && IMAGE_MIME_BY_EXT[m[1]]) || '';
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
}

export function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Extracts Notion's trailing 32-char hex page ID (or hyphenated UUID) if present. */
export function extractNotionId(nameOrPath: string): string | null {
  const base = nameOrPath
    .replace(/\.(md|markdown|csv)$/i, '')
    .replace(/_all$/i, '')
    .trim();
  const hexMatch = base.match(/(?:^|[\s_-])([0-9a-f]{32})$/i);
  if (hexMatch) return hexMatch[1].toLowerCase();
  const uuidMatch = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if (uuidMatch) return uuidMatch[1].replace(/-/g, '').toLowerCase();
  return null;
}

/** Strips Notion's trailing 32-char hex ID and file extension for a clean human title. */
export function stripNotionId(raw: string): string {
  let s = safeDecodeUri(raw)
    .replace(/\.(md|markdown|csv)$/i, '')
    .replace(/_all$/i, '')
    .trim();
  s = s.replace(/(?:^|[\s_-])[0-9a-f]{32}$/i, '').trim();
  s = s.replace(/(?:^|[\s_-])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, '').trim();
  return s.replace(/\s{2,}/g, ' ').trim();
}

export function normalizeLookupKey(text: string): string {
  return stripNotionId(text)
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** RFC-4180 compliant CSV parser handling BOM, quoted commas, escaped quotes, and multiline cells. */
export function parseCsv(rawText: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = rawText.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) matrix.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) matrix.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) matrix.push(row);

  if (matrix.length === 0) return { headers: [], rows: [] };

  const headers = matrix[0].map((h, idx) => h.trim() || `Column ${idx + 1}`);
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const obj: Record<string, string> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (UNSAFE_KEYS.has(key)) continue;
      const val = (cells[c] ?? '').trim();
      obj[key] = val;
      if (val) hasValue = true;
    }
    if (hasValue) rows.push(obj);
  }
  return { headers, rows };
}

/** Splits Notion's inline `# Title` + `Key: Value` property block from the actual story body. */
export function parseNotionMarkdownPage(rawMarkdown: string): {
  headingTitle: string;
  inlineProps: Record<string, string>;
  bodyMarkdown: string;
} {
  const normalized = rawMarkdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  let i = 0;

  while (i < lines.length && lines[i].trim() === '') i++;

  let headingTitle = '';
  if (i < lines.length && /^#\s+/.test(lines[i])) {
    headingTitle = lines[i].replace(/^#\s+/, '').trim();
    i++;
  }

  while (i < lines.length && lines[i].trim() === '') i++;

  // Notion exports database page properties as `Property Name: value` lines directly under `# Title`
  const inlineProps: Record<string, string> = {};
  let propCount = 0;
  let cursor = i;
  while (cursor < lines.length && propCount < 25) {
    const line = lines[cursor];
    if (line.trim() === '') {
      // Blank line ends the property header block once we've read at least 1 property
      if (propCount > 0) {
        cursor++;
        break;
      }
      cursor++;
      continue;
    }
    const propMatch = line.match(/^([A-Za-z0-9 _\-/&()]{2,36}):\s+(.+)$/);
    if (!propMatch) break;
    const key = propMatch[1].trim();
    const val = propMatch[2].trim();
    // Avoid mistaking normal dialogue ("John: Hello there") for Notion metadata unless it looks like metadata
    const lowerKey = key.toLowerCase();
    const likelyProp = /^(author|writer|creator|tags?|genres?|status|read|reading status|rating|score|url|link|source|website|created|updated|date|last edited|favorite|favourite|ending|tone|mood|warning|warnings|cw|tw|series|collection|folder|category|categories|word count|words|intensity|heat|spice|type|language|notes?|summary|description|tropes?|kinks?|fetishes?|characters?|paring|pairing|fandom|site|origin)$/.test(
      lowerKey
    );
    if (!likelyProp && propCount === 0) break;
    if (!likelyProp && val.length > 160) break;
    if (!UNSAFE_KEYS.has(key)) {
      inlineProps[key] = val;
      propCount++;
    }
    cursor++;
  }

  const bodyStart = propCount > 0 ? cursor : i;
  const bodyMarkdown = lines.slice(bodyStart).join('\n').trim();
  return { headingTitle, inlineProps, bodyMarkdown };
}

function detectIsIndexStub(bodyMarkdown: string, fileSizeBytes: number): boolean {
  const trimmed = bodyMarkdown.trim();
  if (!trimmed) return true;
  // Strip markdown links like [Erotica Database](Erotica%20Database%202c6022b4c9.csv)
  const withoutLinks = trimmed
    .replace(/\[[^\]]+\]\([^)]+\.(?:md|csv|markdown)\)/gi, '')
    .replace(/^#+\s+.*$/gm, '')
    .replace(/[\s\-_*|]+/g, '');
  if (withoutLinks.length === 0) return true;
  // Very short stub referencing another Notion .md / .csv file
  if (fileSizeBytes <= 320 && /\.(?:csv|md)\)/i.test(trimmed) && countWords(withoutLinks) < 12) {
    return true;
  }
  return false;
}

function extractLocalImageRefs(markdown: string): string[] {
  const refs: string[] = [];
  const rx = /!\[[^\]]*\]\(([^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(markdown)) !== null) {
    const raw = m[1].trim().replace(/^<|>$/g, '');
    if (!raw || /^https?:\/\//i.test(raw) || /^data:/i.test(raw)) continue;
    refs.push(raw);
  }
  return refs;
}

export function guessColumnMapping(headers: string[]): Record<string, NotionFieldTarget> {
  const map: Record<string, NotionFieldTarget> = {};
  let titleAssigned = false;

  for (const h of headers) {
    const low = h.trim().toLowerCase();
    if (!titleAssigned && /^(name|title|story|story title|page|book|entry)$/.test(low)) {
      map[h] = 'title';
      titleAssigned = true;
    } else if (/^(author|writer|creator|by|pen name)$/.test(low)) {
      map[h] = 'author';
    } else if (/(^|\s)(tags?|keywords?|labels?|tropes?|kinks?|fetish(?:es)?|themes?|categories|category)(\s|$)/.test(low)) {
      map[h] = 'tags';
    } else if (/(^|\s)(genres?)(\s|$)/.test(low)) {
      map[h] = 'genres';
    } else if (/(^|\s)(tone|mood|vibe)(\s|$)/.test(low)) {
      map[h] = 'tone';
    } else if (/(^|\s)(warnings?|cw|tw|triggers?)(\s|$)/.test(low)) {
      map[h] = 'warnings';
    } else if (/(^|\s)(reading status|status|progress|read state)(\s|$)/.test(low) || low === 'read') {
      map[h] = 'readingStatus';
    } else if (/(^|\s)(favorite|favourite|fav|starred|liked|bookmark(?:ed)?)(\s|$)/.test(low)) {
      map[h] = 'favorite';
    } else if (/(^|\s)(ending|ending type)(\s|$)/.test(low)) {
      map[h] = 'endingType';
    } else if (/(^|\s)(intensity|heat|spice|explicitness)(\s|$)/.test(low)) {
      map[h] = 'intensity';
    } else if (/(^|\s)(url|link|source|source url|website|original|web)(\s|$)/.test(low)) {
      map[h] = 'sourceUrls';
    } else if (/(^|\s)(folder|collection|series|group|shelf|notebook|database)(\s|$)/.test(low)) {
      map[h] = 'folder';
    } else if (/(^|\s)(cover|avatar|thumbnail|image|poster)(\s|$)/.test(low)) {
      map[h] = 'coverImage';
    } else {
      map[h] = 'customMetadata';
    }
  }

  // Fallback: first column in Notion exports is almost always the page Title
  if (!titleAssigned && headers.length > 0) {
    map[headers[0]] = 'title';
  }
  return map;
}

function getRowTitle(row: Record<string, string>, headers: string[]): string {
  const titleHeader =
    headers.find((h) => /^(name|title|story|story title|page)$/i.test(h.trim())) || headers[0];
  return (titleHeader ? row[titleHeader] : '') || '';
}

function splitListValue(raw: string): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[,;\n|]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function parseFavoriteValue(raw: string): boolean {
  const low = raw.trim().toLowerCase();
  return /^(yes|true|1|y|fav|favorite|favourite|starred|★|⭐|✓|✔|❤️|❤|♥)$/.test(low);
}

function parseReadingStatus(raw: string): ReadingStatus | undefined {
  const low = raw.trim().toLowerCase();
  if (!low) return undefined;
  if (/^(completed?|done|finished|read|yes|true|✓|✔)$/.test(low)) return 'completed';
  if (/(progress|reading|started|current|half|wip|pause)/.test(low)) return 'in_progress';
  if (/(unread|to read|plan|new|no|false|queue|later|want)/.test(low)) return 'unread';
  return undefined;
}

function parseEndingType(raw: string): EndingType | null {
  const low = raw.trim().toLowerCase();
  if (!low) return null;
  if (/(perm|forever|trapped|eternal|never)/.test(low)) return 'permanent';
  if (/(free|escape|released|surviv)/.test(low)) return 'free';
  if (/(hea|happy|happily|sweet|good end)/.test(low)) return 'hea';
  if (/(bad|tragic|dark|grim|bitter)/.test(low)) return 'bad_end';
  if (/(death|dead|died|kill)/.test(low)) return 'death';
  if (/(open|cliff|unknown|ambig)/.test(low)) return 'open';
  return null;
}

function parseIntensity(raw: string): IntensityLevel | null {
  const low = raw.trim().toLowerCase();
  if (!low) return null;
  if (/(intense|high|extreme|hardcore|heavy|5\/5|5|4\/5|explicit)/.test(low)) return 'Intense';
  if (/(medium|mid|mod|3\/5|3)/.test(low)) return 'Medium';
  if (/(mild|light|soft|low|1\/5|2\/5|1|2)/.test(low)) return 'Mild';
  return null;
}

function resolveLocalAsset(
  ref: string,
  docFolderPath: string,
  assetsByPath: Map<string, VirtualAsset>,
  assetsByName: Map<string, VirtualAsset[]>
): VirtualAsset | null {
  const decoded = normalizePath(safeDecodeUri(ref.split('?')[0].split('#')[0]));
  if (!decoded) return null;

  const baseDir = docFolderPath ? docFolderPath.split('/').filter(Boolean) : [];
  const parts = decoded.split('/').filter(Boolean);
  const resolvedParts = [...baseDir];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') resolvedParts.pop();
    else resolvedParts.push(part);
  }
  const relCandidate = resolvedParts.join('/').toLowerCase();

  if (assetsByPath.has(relCandidate)) return assetsByPath.get(relCandidate)!;
  if (assetsByPath.has(decoded.toLowerCase())) return assetsByPath.get(decoded.toLowerCase())!;

  // Fallback: match by trailing path segments
  for (const [k, asset] of assetsByPath.entries()) {
    if (k.endsWith('/' + decoded.toLowerCase())) return asset;
  }

  // Fallback: match by file basename
  const baseName = decoded.split('/').pop()?.toLowerCase() || '';
  if (baseName) {
    const candidates = assetsByName.get(baseName);
    if (candidates && candidates.length === 1) return candidates[0];
    if (candidates && candidates.length > 1) {
      const sameFolder = candidates.find((c) => c.path.startsWith(docFolderPath.toLowerCase()));
      return sameFolder || candidates[0];
    }
  }
  return null;
}

function renderInlineMarkdown(text: string): string {
  // Escape HTML first so raw unsafe markup inside Markdown can never execute
  let s = escapeHtml(text);

  // Preserve safe inline links [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, rawUrl: string) => {
    const unescaped = rawUrl.replace(/&amp;/g, '&');
    if (isSafeLinkHref(unescaped)) {
      return `<a href="${escapeHtml(unescaped)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
    return label;
  });

  // Inline code
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold + italic
  s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  // Bold
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  // Italic
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  // Strikethrough
  s = s.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  return s;
}

/** Converts Notion Markdown to safe sanitized Rich HTML while embedding matched local images offline. */
export async function convertNotionMarkdownToRichHtml(
  markdown: string,
  options: {
    docFolderPath: string;
    assetsByPath: Map<string, VirtualAsset>;
    assetsByName: Map<string, VirtualAsset[]>;
    embedImages: boolean;
  }
): Promise<{ richHtml: string; plainText: string; embeddedImagesCount: number; firstImage?: string }> {
  const normalized = markdown.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { richHtml: '', plainText: '', embeddedImagesCount: 0 };
  }

  const imageMap = new Map<string, string>();
  let embeddedImagesCount = 0;
  let firstImage: string | undefined;

  if (options.embedImages) {
    const rx = /!\[([^\]]*)\]\(([^)]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(normalized)) !== null && embeddedImagesCount < MAX_IMAGES_PER_STORY) {
      const rawRef = m[2].trim().replace(/^<|>$/g, '');
      if (imageMap.has(rawRef)) continue;

      if (/^https?:\/\//i.test(rawRef) && isSafeImageSrc(rawRef)) {
        imageMap.set(rawRef, rawRef);
        if (!firstImage) firstImage = rawRef;
        embeddedImagesCount++;
        continue;
      }
      if (/^data:/i.test(rawRef)) continue;

      const asset = resolveLocalAsset(rawRef, options.docFolderPath, options.assetsByPath, options.assetsByName);
      if (!asset || asset.sizeHint > MAX_SINGLE_IMAGE_BYTES) continue;
      try {
        const rawBlob = await asset.getBlob();
        const mime = asset.mimeType || mimeFromName(asset.name);
        if (!mime) continue; // Blocks SVG and unknown binaries
        const file = new File([rawBlob], asset.name, { type: mime });
        const compressed = await compressImageFile(file, 960, 0.8);
        if (isSafeImageSrc(compressed)) {
          imageMap.set(rawRef, compressed);
          if (!firstImage) firstImage = compressed;
          embeddedImagesCount++;
        }
      } catch {
        // Skip unreadable image without failing the story import
      }
    }
  }

  const lines = normalized.split('\n');
  const htmlParts: string[] = [];
  let inCodeBlock = false;
  let codeBuffer: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let paraBuffer: string[] = [];

  const flushParagraph = () => {
    if (paraBuffer.length === 0) return;
    htmlParts.push(`<p>${paraBuffer.map(renderInlineMarkdown).join('<br />')}</p>`);
    paraBuffer = [];
  };

  const closeList = () => {
    if (!listType) return;
    htmlParts.push(`</${listType}>`);
    listType = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      flushParagraph();
      closeList();
      if (inCodeBlock) {
        htmlParts.push(`<pre><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
        codeBuffer = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(rawLine);
      continue;
    }

    if (!trimmed) {
      flushParagraph();
      closeList();
      continue;
    }

    // Standalone image line
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      flushParagraph();
      closeList();
      const alt = imgMatch[1].trim();
      const rawRef = imgMatch[2].trim().replace(/^<|>$/g, '');
      const resolvedSrc =
        imageMap.get(rawRef) || (isSafeImageSrc(rawRef) ? rawRef : undefined);
      if (resolvedSrc) {
        const safeAlt = escapeHtml(alt || 'Story image');
        htmlParts.push(
          `<figure class="archivist-figure" data-align="center" data-width="lg"><img src="${escapeHtml(resolvedSrc)}" alt="${safeAlt}" loading="lazy" />${
            alt ? `<figcaption>${escapeHtml(alt)}</figcaption>` : ''
          }</figure>`
        );
      }
      continue;
    }

    // Divider
    if (/^[-*_]{3,}$/.test(trimmed)) {
      flushParagraph();
      closeList();
      htmlParts.push('<hr />');
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      closeList();
      const level = Math.min(3, headingMatch[1].length);
      htmlParts.push(`<h${level}>${renderInlineMarkdown(headingMatch[2])}</h${level}>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      flushParagraph();
      closeList();
      htmlParts.push(`<blockquote>${renderInlineMarkdown(trimmed.replace(/^>\s?/, ''))}</blockquote>`);
      continue;
    }

    // Unordered list
    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      flushParagraph();
      if (listType !== 'ul') {
        closeList();
        htmlParts.push('<ul>');
        listType = 'ul';
      }
      htmlParts.push(`<li>${renderInlineMarkdown(ulMatch[1])}</li>`);
      continue;
    }

    // Ordered list
    const olMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      flushParagraph();
      if (listType !== 'ol') {
        closeList();
        htmlParts.push('<ol>');
        listType = 'ol';
      }
      htmlParts.push(`<li>${renderInlineMarkdown(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    paraBuffer.push(trimmed);
  }

  if (inCodeBlock && codeBuffer.length > 0) {
    htmlParts.push(`<pre><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
  }
  flushParagraph();
  closeList();

  const sanitized = sanitizeRichHtml(htmlParts.join(''));
  const plainText = richHtmlToPlainText(sanitized);
  return { richHtml: sanitized, plainText, embeddedImagesCount, firstImage };
}

function detectDatabaseName(
  csvPaths: string[],
  docPaths: string[]
): string {
  for (const cp of csvPaths) {
    const file = cp.split('/').pop() || '';
    const cleaned = stripNotionId(file);
    if (cleaned) return cleaned;
  }
  const folderCounts = new Map<string, number>();
  for (const dp of docPaths) {
    const parts = dp.split('/').filter(Boolean);
    if (parts.length >= 2) {
      // Check parent directory above individual story folders
      const parent = parts[parts.length - 3] || parts[parts.length - 2];
      if (parent && !/^Export-[0-9a-f-]+/i.test(parent)) {
        folderCounts.set(parent, (folderCounts.get(parent) || 0) + 1);
      }
    }
  }
  let best = 'Notion Import';
  let bestCount = 0;
  folderCounts.forEach((cnt, name) => {
    if (cnt > bestCount) {
      bestCount = cnt;
      best = stripNotionId(name) || name;
    }
  });
  return best;
}

function buildScanResult(params: {
  sourceLabel: string;
  csvEntries: Array<{ path: string; text: string }>;
  mdEntries: Array<{ path: string; text: string; sizeBytes: number }>;
  assets: VirtualAsset[];
  existingStories: Story[];
}): NotionScanResult {
  const { sourceLabel, csvEntries, mdEntries, assets, existingStories } = params;

  // Prefer `*_all.csv` over regular `.csv` in the same folder (exact Notion export behavior!)
  const allCsvBases = new Set<string>();
  for (const entry of csvEntries) {
    if (/_all\.csv$/i.test(entry.path)) {
      allCsvBases.add(entry.path.replace(/_all\.csv$/i, '.csv').toLowerCase());
    }
  }

  const csvFilesUsed: string[] = [];
  const csvFilesSkipped: string[] = [];
  const headerSet = new Set<string>();
  const csvRows: ParsedCsvRow[] = [];

  for (const entry of csvEntries) {
    const lower = entry.path.toLowerCase();
    if (!/_all\.csv$/i.test(entry.path) && allCsvBases.has(lower)) {
      csvFilesSkipped.push(entry.path);
      continue;
    }
    const parsed = parseCsv(entry.text);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      csvFilesSkipped.push(entry.path);
      continue;
    }
    csvFilesUsed.push(entry.path);
    parsed.headers.forEach((h) => headerSet.add(h));
    for (const r of parsed.rows) {
      const rowTitle = getRowTitle(r, parsed.headers);
      csvRows.push({
        sourceCsv: entry.path,
        values: r,
        normalizedTitle: normalizeLookupKey(rowTitle),
        notionId: extractNotionId(rowTitle) || null,
      });
    }
  }

  const csvHeaders = Array.from(headerSet);
  const suggestedMapping = guessColumnMapping(csvHeaders);

  // Build quick lookup tables for CSV rows
  const rowById = new Map<string, ParsedCsvRow>();
  const rowByNorm = new Map<string, ParsedCsvRow>();
  for (const row of csvRows) {
    if (row.notionId && !rowById.has(row.notionId)) rowById.set(row.notionId, row);
    if (row.normalizedTitle && !rowByNorm.has(row.normalizedTitle)) {
      rowByNorm.set(row.normalizedTitle, row);
    }
  }

  // Index image assets
  const assetsByPath = new Map<string, VirtualAsset>();
  const assetsByName = new Map<string, VirtualAsset[]>();
  for (const a of assets) {
    assetsByPath.set(a.path, a);
    const key = a.name.toLowerCase();
    const list = assetsByName.get(key) || [];
    list.push(a);
    assetsByName.set(key, list);
  }

  const usedCsvRows = new Set<ParsedCsvRow>();
  const docs: ScannedNotionDoc[] = [];
  let skippedStubs = 0;

  for (const entry of mdEntries) {
    const cleanPath = normalizePath(entry.path);
    const parts = cleanPath.split('/').filter(Boolean);
    const fileName = parts.pop() || cleanPath;
    const folderPath = parts.join('/');

    const { headingTitle, inlineProps, bodyMarkdown } = parseNotionMarkdownPage(entry.text);
    const isStub = detectIsIndexStub(bodyMarkdown, entry.sizeBytes);
    if (isStub) {
      skippedStubs++;
      continue;
    }

    const notionId = extractNotionId(fileName) || extractNotionId(parts[parts.length - 1] || '');
    const cleanTitle = stripNotionId(headingTitle || fileName) || 'Untitled Story';
    const normDocTitle = normalizeLookupKey(cleanTitle);
    const normFileTitle = normalizeLookupKey(fileName);

    let matchedRow: ParsedCsvRow | null = null;
    let matchMethod: ScannedNotionDoc['matchMethod'] = 'none';

    if (notionId && rowById.has(notionId)) {
      matchedRow = rowById.get(notionId)!;
      matchMethod = 'id';
    } else if (normDocTitle && rowByNorm.has(normDocTitle)) {
      matchedRow = rowByNorm.get(normDocTitle)!;
      matchMethod = 'exact';
    } else if (normFileTitle && rowByNorm.has(normFileTitle)) {
      matchedRow = rowByNorm.get(normFileTitle)!;
      matchMethod = 'exact';
    } else {
      // Prefix fallback for Notion's truncated long folder/file names (~50 chars)
      const needle = normFileTitle || normDocTitle;
      if (needle.length >= 12) {
        const hit = csvRows.find(
          (r) =>
            !usedCsvRows.has(r) &&
            r.normalizedTitle.length >= 12 &&
            (r.normalizedTitle.startsWith(needle.slice(0, 28)) ||
              needle.startsWith(r.normalizedTitle.slice(0, 28)))
        );
        if (hit) {
          matchedRow = hit;
          matchMethod = 'prefix';
        }
      }
    }

    if (matchedRow) usedCsvRows.add(matchedRow);

    docs.push({
      path: cleanPath,
      originalPath: entry.path,
      fileName,
      folderPath,
      cleanTitle,
      notionId,
      rawMarkdown: entry.text,
      bodyMarkdown,
      inlineProps,
      wordCount: countWords(bodyMarkdown),
      isIndexStub: false,
      localImageRefs: extractLocalImageRefs(bodyMarkdown),
      matchedCsvRow: matchedRow,
      matchMethod,
    });
  }

  // Sort alphabetically by cleanTitle for a neat preview
  docs.sort((a, b) => a.cleanTitle.localeCompare(b.cleanTitle));

  const unmatchedCsvRows = csvRows.filter((r) => !usedCsvRows.has(r));

  // Duplicate detection hint against existing library
  const existingKeys = new Set(existingStories.map((s) => normalizeLookupKey(s.title)));
  const duplicateCountHint = docs.filter((d) => existingKeys.has(normalizeLookupKey(d.cleanTitle))).length;

  return {
    sourceLabel,
    detectedDatabaseName: detectDatabaseName(
      csvFilesUsed.length ? csvFilesUsed : csvEntries.map((c) => c.path),
      docs.map((d) => d.path)
    ),
    csvHeaders,
    csvRows,
    csvFilesUsed,
    csvFilesSkipped,
    docs,
    skippedStubs,
    imageAssetsCount: assets.length,
    assetsByPath,
    assetsByName,
    suggestedMapping,
    unmatchedCsvRows,
    duplicateCountHint,
  };
}

/** Recursively unpacks a Notion export .zip file (including nested Part-N.zip archives). */
async function collectFromZip(
  zipData: ArrayBuffer | Blob | Uint8Array,
  prefix: string,
  csvEntries: Array<{ path: string; text: string }>,
  mdEntries: Array<{ path: string; text: string; sizeBytes: number }>,
  assets: VirtualAsset[],
  tracker: { totalTextBytes: number; depth: number }
): Promise<void> {
  if (tracker.depth > 3) return;
  const zip = await JSZip.loadAsync(zipData);
  const entries = Object.values(zip.files);

  for (const file of entries) {
    if (file.dir) continue;
    const rawName = normalizePath(file.name);
    if (!rawName || rawName.startsWith('__MACOSX/') || rawName.endsWith('.DS_Store')) continue;
    const fullPath = prefix ? `${prefix}/${rawName}` : rawName;
    const lower = rawName.toLowerCase();

    if (lower.endsWith('.zip') && tracker.depth < 3) {
      tracker.depth++;
      const nestedBuf = await file.async('arraybuffer');
      await collectFromZip(
        nestedBuf,
        fullPath.replace(/\.zip$/i, ''),
        csvEntries,
        mdEntries,
        assets,
        tracker
      );
      tracker.depth--;
      continue;
    }

    if (lower.endsWith('.csv') || lower.endsWith('.md') || lower.endsWith('.markdown')) {
      if (tracker.totalTextBytes >= MAX_TOTAL_TEXT_BYTES) continue;
      const text = await file.async('string');
      if (text.length > MAX_SINGLE_TEXT_BYTES) continue;
      tracker.totalTextBytes += text.length;
      if (lower.endsWith('.csv')) {
        csvEntries.push({ path: fullPath, text });
      } else {
        mdEntries.push({ path: fullPath, text, sizeBytes: text.length });
      }
      continue;
    }

    if (ALLOWED_IMAGE_EXT.test(lower)) {
      const mimeType = mimeFromName(rawName);
      if (!mimeType) continue;
      const baseName = rawName.split('/').pop() || rawName;
      assets.push({
        path: fullPath.toLowerCase(),
        originalPath: fullPath,
        name: baseName,
        mimeType,
        sizeHint: 0,
        getBlob: () => file.async('blob'),
      });
    }
  }
}

export async function scanNotionZip(
  zipFile: File,
  existingStories: Story[]
): Promise<NotionScanResult> {
  const csvEntries: Array<{ path: string; text: string }> = [];
  const mdEntries: Array<{ path: string; text: string; sizeBytes: number }> = [];
  const assets: VirtualAsset[] = [];
  await collectFromZip(zipFile, '', csvEntries, mdEntries, assets, {
    totalTextBytes: 0,
    depth: 0,
  });
  return buildScanResult({
    sourceLabel: zipFile.name,
    csvEntries,
    mdEntries,
    assets,
    existingStories,
  });
}

export async function scanNotionFiles(
  fileList: FileList | File[],
  existingStories: Story[]
): Promise<NotionScanResult> {
  const files = Array.from(fileList);
  const csvEntries: Array<{ path: string; text: string }> = [];
  const mdEntries: Array<{ path: string; text: string; sizeBytes: number }> = [];
  const assets: VirtualAsset[] = [];
  let totalTextBytes = 0;

  // If the user selected a single .zip via the general picker, route directly to scanNotionZip
  if (files.length === 1 && files[0].name.toLowerCase().endsWith('.zip')) {
    return scanNotionZip(files[0], existingStories);
  }

  for (const file of files) {
    const rel = normalizePath((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name);
    const lower = rel.toLowerCase();
    if (lower.startsWith('__macosx/') || lower.endsWith('.ds_store')) continue;

    if (lower.endsWith('.zip')) {
      await collectFromZip(file, rel.replace(/\.zip$/i, ''), csvEntries, mdEntries, assets, {
        totalTextBytes,
        depth: 0,
      });
      continue;
    }

    if (lower.endsWith('.csv') || lower.endsWith('.md') || lower.endsWith('.markdown')) {
      if (totalTextBytes >= MAX_TOTAL_TEXT_BYTES || file.size > MAX_SINGLE_TEXT_BYTES) continue;
      const text = await file.text();
      totalTextBytes += text.length;
      if (lower.endsWith('.csv')) {
        csvEntries.push({ path: rel, text });
      } else {
        mdEntries.push({ path: rel, text, sizeBytes: file.size });
      }
      continue;
    }

    if (ALLOWED_IMAGE_EXT.test(lower)) {
      const mimeType = file.type || mimeFromName(file.name);
      if (!mimeType || !/^image\/(png|jpeg|webp|gif)$/i.test(mimeType)) continue;
      assets.push({
        path: rel.toLowerCase(),
        originalPath: rel,
        name: file.name,
        mimeType,
        sizeHint: file.size,
        getBlob: async () => file,
      });
    }
  }

  const label = files.length === 1 ? files[0].name : `${files.length} selected files`;
  return buildScanResult({
    sourceLabel: label,
    csvEntries,
    mdEntries,
    assets,
    existingStories,
  });
}

function applyPropertyValues(
  target: {
    title: string;
    author: string;
    tags: Set<string>;
    genres: Set<string>;
    tone: string;
    warnings: Set<string>;
    readingStatus: ReadingStatus;
    favorite: boolean;
    endingType: EndingType | null;
    intensity: IntensityLevel | null;
    sourceUrls: Set<string>;
    folderName?: string;
    coverRef?: string;
    customMetadata: Record<string, string>;
  },
  columnName: string,
  value: string,
  fieldTarget: NotionFieldTarget
): void {
  const v = value.trim();
  if (!v || fieldTarget === 'ignore') return;

  switch (fieldTarget) {
    case 'title':
      if (!target.title) target.title = v;
      break;
    case 'author':
      if (!target.author) target.author = v;
      break;
    case 'tags':
      splitListValue(v).forEach((t) => target.tags.add(t));
      break;
    case 'genres':
      splitListValue(v).forEach((g) => target.genres.add(g));
      break;
    case 'tone':
      if (!target.tone) target.tone = v;
      break;
    case 'warnings':
      splitListValue(v).forEach((w) => target.warnings.add(w));
      break;
    case 'readingStatus': {
      const parsed = parseReadingStatus(v);
      if (parsed) target.readingStatus = parsed;
      break;
    }
    case 'favorite':
      if (parseFavoriteValue(v)) target.favorite = true;
      break;
    case 'endingType': {
      const parsed = parseEndingType(v);
      if (parsed) target.endingType = parsed;
      break;
    }
    case 'intensity': {
      const parsed = parseIntensity(v);
      if (parsed) target.intensity = parsed;
      else if (!UNSAFE_KEYS.has(columnName)) target.customMetadata[columnName] = v;
      break;
    }
    case 'sourceUrls': {
      const urls = v.match(/https?:\/\/[^\s,;]+/gi) || [];
      urls.forEach((u) => {
        if (isSafeLinkHref(u)) target.sourceUrls.add(u);
      });
      break;
    }
    case 'folder':
      if (!target.folderName) target.folderName = v.split(/[,;]/)[0].trim();
      break;
    case 'coverImage':
      if (!target.coverRef) target.coverRef = v;
      break;
    case 'customMetadata':
      if (!UNSAFE_KEYS.has(columnName) && v.length <= 500) {
        target.customMetadata[columnName] = v;
      }
      break;
  }
}

export async function prepareStoryFromNotionDoc(
  doc: ScannedNotionDoc,
  scan: NotionScanResult,
  mapping: Record<string, NotionFieldTarget>,
  options: { embedImages: boolean; richFormatting: boolean; saveExtraMeta: boolean }
): Promise<PreparedNotionStory> {
  const acc = {
    title: '',
    author: '',
    tags: new Set<string>(),
    genres: new Set<string>(),
    tone: '',
    warnings: new Set<string>(),
    readingStatus: 'unread' as ReadingStatus,
    favorite: false,
    endingType: null as EndingType | null,
    intensity: null as IntensityLevel | null,
    sourceUrls: new Set<string>(),
    folderName: undefined as string | undefined,
    coverRef: undefined as string | undefined,
    customMetadata: Object.create(null) as Record<string, string>,
  };

  // 1. Apply CSV row properties (authoritative)
  if (doc.matchedCsvRow) {
    for (const [col, val] of Object.entries(doc.matchedCsvRow.values)) {
      if (!val) continue;
      const target = mapping[col] || 'customMetadata';
      if (target === 'customMetadata' && !options.saveExtraMeta) continue;
      applyPropertyValues(acc, col, val, target);
    }
  }

  // 2. Fill gaps from Notion inline `Property: Value` header lines inside the .md file
  const inlineMapping = guessColumnMapping(Object.keys(doc.inlineProps));
  for (const [col, val] of Object.entries(doc.inlineProps)) {
    const target = mapping[col] || inlineMapping[col] || 'customMetadata';
    if (target === 'customMetadata' && !options.saveExtraMeta) continue;
    applyPropertyValues(acc, col, val, target);
  }

  // 3. Convert body Markdown → Rich HTML + embedded offline images (or clean plain text)
  let richContent: string | undefined;
  let plainText = doc.bodyMarkdown;
  let embeddedImagesCount = 0;
  let firstImage: string | undefined;

  if (options.richFormatting || options.embedImages) {
    const converted = await convertNotionMarkdownToRichHtml(doc.bodyMarkdown, {
      docFolderPath: doc.folderPath,
      assetsByPath: scan.assetsByPath,
      assetsByName: scan.assetsByName,
      embedImages: options.embedImages,
    });
    if (options.richFormatting && converted.richHtml) {
      richContent = converted.richHtml;
    }
    plainText = converted.plainText || doc.bodyMarkdown;
    embeddedImagesCount = converted.embeddedImagesCount;
    firstImage = converted.firstImage;
  }

  // 4. Resolve optional custom cover image from CSV property
  let coverImage: string | undefined;
  if (acc.coverRef) {
    if (isSafeImageSrc(acc.coverRef)) {
      coverImage = acc.coverRef.trim();
    } else {
      const asset = resolveLocalAsset(
        acc.coverRef,
        doc.folderPath,
        scan.assetsByPath,
        scan.assetsByName
      );
      if (asset && asset.sizeHint <= MAX_SINGLE_IMAGE_BYTES && asset.mimeType) {
        try {
          const blob = await asset.getBlob();
          const compressed = await compressImageFile(new File([blob], asset.name, { type: asset.mimeType }), 800, 0.8);
          if (isSafeImageSrc(compressed)) coverImage = compressed;
        } catch {
          // ignore
        }
      }
    }
  }

  // Plain object clone so JSON/IndexedDB serialization stays crisp
  const cleanMeta: Record<string, string> = {};
  for (const k of Object.keys(acc.customMetadata)) {
    if (!UNSAFE_KEYS.has(k)) cleanMeta[k] = acc.customMetadata[k];
  }

  return {
    title: (acc.title || doc.cleanTitle || 'Untitled Story').trim(),
    author: acc.author.trim(),
    content: plainText.trim() || doc.cleanTitle,
    richContent,
    coverImage: coverImage || (options.embedImages ? undefined : firstImage),
    tags: Array.from(acc.tags),
    genres: Array.from(acc.genres),
    tone: acc.tone,
    warnings: Array.from(acc.warnings),
    readingStatus: acc.readingStatus,
    favorite: acc.favorite,
    endingType: acc.endingType,
    intensity: acc.intensity,
    sourceUrls: Array.from(acc.sourceUrls),
    folderName: acc.folderName,
    customMetadata: cleanMeta,
    embeddedImagesCount,
  };
}

export function prepareStoryFromCsvOnlyRow(
  row: ParsedCsvRow,
  mapping: Record<string, NotionFieldTarget>,
  saveExtraMeta: boolean
): PreparedNotionStory {
  const acc = {
    title: '',
    author: '',
    tags: new Set<string>(),
    genres: new Set<string>(),
    tone: '',
    warnings: new Set<string>(),
    readingStatus: 'unread' as ReadingStatus,
    favorite: false,
    endingType: null as EndingType | null,
    intensity: null as IntensityLevel | null,
    sourceUrls: new Set<string>(),
    folderName: undefined as string | undefined,
    coverRef: undefined as string | undefined,
    customMetadata: Object.create(null) as Record<string, string>,
  };

  for (const [col, val] of Object.entries(row.values)) {
    if (!val) continue;
    const target = mapping[col] || 'customMetadata';
    if (target === 'customMetadata' && !saveExtraMeta) continue;
    applyPropertyValues(acc, col, val, target);
  }

  const cleanMeta: Record<string, string> = {};
  for (const k of Object.keys(acc.customMetadata)) {
    if (!UNSAFE_KEYS.has(k)) cleanMeta[k] = acc.customMetadata[k];
  }

  const title = (acc.title || stripNotionId(row.normalizedTitle) || 'Untitled Entry').trim();
  const metaSummary = Object.entries(cleanMeta)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');

  return {
    title,
    author: acc.author.trim(),
    content: metaSummary || title,
    tags: Array.from(acc.tags),
    genres: Array.from(acc.genres),
    tone: acc.tone,
    warnings: Array.from(acc.warnings),
    readingStatus: acc.readingStatus,
    favorite: acc.favorite,
    endingType: acc.endingType,
    intensity: acc.intensity,
    sourceUrls: Array.from(acc.sourceUrls),
    folderName: acc.folderName,
    customMetadata: cleanMeta,
    embeddedImagesCount: 0,
  };
}
