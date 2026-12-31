// Universal Bulk ZIP & Multi-Format Story Importer
// Supports: .zip (including nested .zip), .epub (full chapters + metadata + cover/inline images),
// .txt, .md/.markdown, .html/.htm (Literotica & web pages), .rtf, and .json.
// Runs 100% locally in the browser with strict HTML/URL/image sanitization & zip-bomb guards.

import JSZip from 'jszip';
import {
  compressImageFile,
  escapeHtml,
  isSafeImageSrc,
  plainTextToRichHtml,
  richHtmlToPlainText,
  sanitizeRichHtml,
} from './richText';
import { convertNotionMarkdownToRichHtml, type VirtualAsset } from './notionImporter';
import { cleanStoryText, countWords, inferTitleFromText } from './textTools';

export type BulkFormat = 'epub' | 'txt' | 'md' | 'html' | 'rtf' | 'json';

export interface ScannedBulkEntry {
  id: string;
  path: string;
  name: string;
  format: BulkFormat;
  folderName: string;
  sizeHint: number;
  readText: () => Promise<string>;
  readBuffer: () => Promise<ArrayBuffer>;
}

export interface BulkScanResult {
  sourceLabel: string;
  entries: ScannedBulkEntry[];
  formatCounts: Record<BulkFormat, number>;
  assetsByPath: Map<string, VirtualAsset>;
  assetsByName: Map<string, VirtualAsset[]>;
  ignoredCount: number;
}

export interface PreparedBulkStory {
  title: string;
  author: string;
  content: string;
  richContent?: string;
  coverImage?: string;
  chapters?: Array<{ title: string; content: string; richContent?: string }>;
  tags: string[];
  genres: string[];
  sourceUrls: string[];
  folderName?: string;
  excerptOverride?: string;
  embeddedImagesCount: number;
}

const MAX_ENTRIES = 1500;
const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;
const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
}

function detectFormat(name: string): BulkFormat | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.epub')) return 'epub';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.rtf')) return 'rtf';
  if (lower.endsWith('.json')) return 'json';
  return null;
}

function cleanFileTitle(name: string): string {
  return name
    .replace(/\.(epub|txt|md|markdown|html|htm|rtf|json)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function resolveRelativePath(baseDir: string, target: string): string {
  const cleanTarget = target.split('#')[0].split('?')[0];
  let decoded = cleanTarget;
  try {
    decoded = decodeURIComponent(cleanTarget);
  } catch {
    // keep raw
  }
  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const targetParts = normPath(decoded).split('/').filter(Boolean);
  const out = [...baseParts];
  for (const part of targetParts) {
    if (part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** Lightweight safe RTF -> plain text converter */
export function rtfToPlainText(rawRtf: string): string {
  let s = rawRtf;
  // Remove header/ignored destination groups safely
  s = s.replace(/\{\\\*(?:[^{}]|\{[^{}]*\})*\}/g, '');
  s = s.replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object)(?:[^{}]|\{[^{}]*\})*\}/g, '');
  // Convert paragraph/line breaks
  s = s.replace(/\\(?:par|line)\b\s?/g, '\n');
  s = s.replace(/\\tab\b\s?/g, '\t');
  // Decode hex escapes \'hh
  s = s.replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex: string) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  // Decode unicode escapes \uN?
  s = s.replace(/\\u(-?\d+)\??/g, (_m, num: string) => {
    const code = parseInt(num, 10);
    return String.fromCharCode(code < 0 ? code + 65536 : code);
  });
  // Strip remaining control words & braces
  s = s.replace(/\\[a-zA-Z]+-?\d*\s?/g, '');
  s = s.replace(/[{}]/g, '');
  s = s.replace(/\\([\\{}])/g, '$1');
  return cleanStoryText(s).cleaned;
}

/** Extracts clean story title, author, canonical URL, and body HTML/text from saved HTML pages (incl. Literotica). */
export function parseHtmlStory(rawHtml: string, fallbackTitle: string): {
  title: string;
  author: string;
  sourceUrl?: string;
  richHtml: string;
  plainText: string;
} {
  if (typeof DOMParser === 'undefined') {
    const plain = cleanStoryText(rawHtml.replace(/<[^>]+>/g, ' ')).cleaned;
    return { title: fallbackTitle || inferTitleFromText(plain), author: '', richHtml: '', plainText: plain };
  }
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const title =
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('h1')?.textContent?.trim() ||
    doc.title?.trim() ||
    fallbackTitle;
  const author =
    doc.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('.b-story-user-y, [rel="author"], .author-name, .story-author')?.textContent?.trim() ||
    '';
  const canonical =
    doc.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() ||
    doc.querySelector('meta[property="og:url"]')?.getAttribute('content')?.trim() ||
    '';
  const sourceUrl = canonical && /^https?:\/\//i.test(canonical) ? canonical : undefined;

  doc
    .querySelectorAll('script,style,noscript,nav,header,footer,aside,form,iframe,svg,button,input,select')
    .forEach((el) => el.remove());

  const main =
    doc.querySelector(
      '.aa_ht, .b-story-body-x, .story-body, article, main, .entry-content, .post-content'
    ) || doc.body;

  const rawBodyHtml = main ? main.innerHTML : '';
  const sanitized = sanitizeRichHtml(rawBodyHtml);
  const plainText = cleanStoryText(richHtmlToPlainText(sanitized)).cleaned;

  return {
    title: cleanFileTitle(title || fallbackTitle || inferTitleFromText(plainText)),
    author: author.slice(0, 100),
    sourceUrl,
    richHtml: sanitized,
    plainText,
  };
}

/** Full client-side EPUB parser extracting metadata, cover image, chapters, and inline images. */
export async function parseEpubBuffer(
  buffer: ArrayBuffer,
  fallbackTitle: string
): Promise<PreparedBulkStory> {
  const zip = await JSZip.loadAsync(buffer);
  const fileLookup = new Map<string, JSZip.JSZipObject>();
  Object.keys(zip.files).forEach((k) => {
    fileLookup.set(normPath(k).toLowerCase(), zip.files[k]);
  });

  const getEntry = (p: string): JSZip.JSZipObject | undefined =>
    fileLookup.get(normPath(p).toLowerCase());

  // 1. Read META-INF/container.xml to locate the OPF package file
  const containerFile = getEntry('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('Invalid EPUB: missing container.xml');
  }
  const parser = new DOMParser();
  const containerXml = parser.parseFromString(await containerFile.async('string'), 'application/xml');
  const rootfileEl = containerXml.querySelector('rootfile');
  const opfPath = normPath(rootfileEl?.getAttribute('full-path') || '');
  if (!opfPath) throw new Error('Invalid EPUB: missing OPF path');
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const opfFile = getEntry(opfPath);
  if (!opfFile) throw new Error('Invalid EPUB: missing OPF file');

  const opfXml = parser.parseFromString(await opfFile.async('string'), 'application/xml');

  const firstText = (selector: string): string => {
    const el = opfXml.querySelector(selector);
    return el?.textContent?.trim() || '';
  };

  const title = firstText('title') || fallbackTitle || 'Untitled EPUB';
  const author = firstText('creator');
  const description = firstText('description').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const tags = Array.from(
    new Set(
      Array.from(opfXml.querySelectorAll('subject'))
        .map((el) => el.textContent?.trim() || '')
        .filter((t) => t.length >= 2 && t.length <= 40)
    )
  ).slice(0, 12);

  // 2. Build manifest map
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  opfXml.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    if (!id || !href) return;
    manifest.set(id, {
      href,
      mediaType: item.getAttribute('media-type') || '',
      properties: item.getAttribute('properties') || '',
    });
  });

  // Helper to safely compress an EPUB image entry
  let embeddedImagesCount = 0;
  const imgCache = new Map<string, string>();
  const loadEpubImage = async (resolvedPath: string, maxDim = 900): Promise<string | undefined> => {
    const key = resolvedPath.toLowerCase();
    if (imgCache.has(key)) return imgCache.get(key);
    const entry = getEntry(resolvedPath);
    if (!entry) return undefined;
    const extMatch = resolvedPath.toLowerCase().match(/\.([a-z0-9]+)$/);
    const mime = (extMatch && IMAGE_MIME[extMatch[1]]) || '';
    if (!mime) return undefined; // Blocks SVG!
    try {
      const blob = await entry.async('blob');
      if (blob.size > 12 * 1024 * 1024) return undefined;
      const file = new File([blob], resolvedPath.split('/').pop() || 'img', { type: mime });
      const dataUrl = await compressImageFile(file, maxDim, 0.8);
      if (isSafeImageSrc(dataUrl)) {
        imgCache.set(key, dataUrl);
        return dataUrl;
      }
    } catch {
      // skip bad image
    }
    return undefined;
  };

  // 3. Locate cover image (EPUB 3 properties="cover-image" OR EPUB 2 <meta name="cover" content="id">)
  let coverImage: string | undefined;
  const coverMetaId = opfXml.querySelector('meta[name="cover"]')?.getAttribute('content') || '';
  const coverItem =
    (coverMetaId ? manifest.get(coverMetaId) : undefined) ||
    Array.from(manifest.values()).find((m) => m.properties.includes('cover-image'));
  if (coverItem && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(coverItem.mediaType)) {
    const coverPath = resolveRelativePath(opfDir, coverItem.href);
    coverImage = await loadEpubImage(coverPath, 800);
  }

  // 4. Parse spine items in reading order
  const spineIds = Array.from(opfXml.querySelectorAll('spine > itemref'))
    .map((el) => el.getAttribute('idref') || '')
    .filter(Boolean);

  const chapters: Array<{ title: string; content: string; richContent?: string }> = [];

  for (const idref of spineIds) {
    const item = manifest.get(idref);
    if (!item) continue;
    if (!/html|xml/i.test(item.mediaType) && !/\.(x?html?|xml)$/i.test(item.href)) continue;

    const chapPath = resolveRelativePath(opfDir, item.href);
    const chapFile = getEntry(chapPath);
    if (!chapFile) continue;
    const chapDir = chapPath.includes('/') ? chapPath.slice(0, chapPath.lastIndexOf('/')) : '';

    const rawXhtml = await chapFile.async('string');
    const doc = parser.parseFromString(rawXhtml, 'text/html');
    doc.querySelectorAll('script,style,nav,noscript,svg').forEach((el) => el.remove());

    // Resolve inline images inside this chapter (cap total embedded per EPUB at 30)
    const imgs = Array.from(doc.querySelectorAll('img'));
    for (const imgEl of imgs) {
      const src = imgEl.getAttribute('src') || '';
      if (!src) {
        imgEl.remove();
        continue;
      }
      if (/^https?:\/\//i.test(src) && isSafeImageSrc(src)) continue;
      if (embeddedImagesCount >= 30) {
        imgEl.remove();
        continue;
      }
      const imgPath = resolveRelativePath(chapDir, src);
      const dataUrl = await loadEpubImage(imgPath, 900);
      if (dataUrl) {
        imgEl.setAttribute('src', dataUrl);
        embeddedImagesCount++;
      } else {
        imgEl.remove();
      }
    }

    const heading =
      doc.querySelector('h1, h2, h3')?.textContent?.trim() ||
      doc.title?.trim() ||
      '';
    const bodyHtml = sanitizeRichHtml(doc.body?.innerHTML || '');
    const plain = cleanStoryText(richHtmlToPlainText(bodyHtml)).cleaned;

    // Skip near-empty TOC/copyright stub pages when book already has real text
    if (countWords(plain) < 8 && !/<img/i.test(bodyHtml)) continue;

    chapters.push({
      title: heading && heading.length <= 90 ? heading : `Chapter ${chapters.length + 1}`,
      content: plain,
      richContent: bodyHtml || undefined,
    });
  }

  if (chapters.length === 0) {
    throw new Error('EPUB contained no readable text chapters.');
  }

  const combinedPlain = chapters
    .map((c) => (chapters.length > 1 ? `${c.title}\n\n${c.content}` : c.content))
    .join('\n\n');

  return {
    title,
    author,
    content: combinedPlain,
    richContent: chapters.length === 1 ? chapters[0].richContent : undefined,
    coverImage,
    chapters: chapters.length > 1 ? chapters : undefined,
    tags,
    genres: [],
    sourceUrls: [],
    excerptOverride: description ? description.slice(0, 240) : undefined,
    embeddedImagesCount,
  };
}

async function collectBulkZip(
  zipData: ArrayBuffer | Blob | Uint8Array,
  prefix: string,
  entries: ScannedBulkEntry[],
  assets: VirtualAsset[],
  tracker: { ignored: number; depth: number }
): Promise<void> {
  if (tracker.depth > 3 || entries.length >= MAX_ENTRIES) return;
  const zip = await JSZip.loadAsync(zipData);

  for (const file of Object.values(zip.files)) {
    if (file.dir) continue;
    const rawName = normPath(file.name);
    if (!rawName || rawName.startsWith('__MACOSX/') || rawName.endsWith('.DS_Store')) continue;
    const fullPath = prefix ? `${prefix}/${rawName}` : rawName;
    const baseName = rawName.split('/').pop() || rawName;
    const parts = fullPath.split('/').filter(Boolean);
    const folderName = parts.length >= 2 ? parts[parts.length - 2] : '';
    const lower = rawName.toLowerCase();

    if (lower.endsWith('.zip') && tracker.depth < 3) {
      tracker.depth++;
      const nestedBuf = await file.async('arraybuffer');
      await collectBulkZip(nestedBuf, fullPath.replace(/\.zip$/i, ''), entries, assets, tracker);
      tracker.depth--;
      continue;
    }

    const fmt = detectFormat(lower);
    if (fmt && entries.length < MAX_ENTRIES) {
      entries.push({
        id: `${fullPath}:${entries.length}`,
        path: fullPath,
        name: baseName,
        format: fmt,
        folderName,
        sizeHint: 0,
        readText: () => file.async('string'),
        readBuffer: () => file.async('arraybuffer'),
      });
      continue;
    }

    if (ALLOWED_IMG_EXT.test(lower)) {
      const extMatch = lower.match(/\.([a-z0-9]+)$/);
      const mimeType = (extMatch && IMAGE_MIME[extMatch[1]]) || '';
      if (mimeType) {
        assets.push({
          path: fullPath.toLowerCase(),
          originalPath: fullPath,
          name: baseName,
          mimeType,
          sizeHint: 0,
          getBlob: () => file.async('blob'),
        });
      }
      continue;
    }

    tracker.ignored++;
  }
}

export async function scanBulkFiles(fileList: FileList | File[]): Promise<BulkScanResult> {
  const files = Array.from(fileList);
  const entries: ScannedBulkEntry[] = [];
  const assets: VirtualAsset[] = [];
  const tracker = { ignored: 0, depth: 0 };

  for (const file of files) {
    if (entries.length >= MAX_ENTRIES) break;
    const rel = normPath((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name);
    const lower = rel.toLowerCase();
    if (lower.startsWith('__macosx/') || lower.endsWith('.ds_store')) continue;

    if (lower.endsWith('.zip')) {
      await collectBulkZip(file, rel.replace(/\.zip$/i, ''), entries, assets, tracker);
      continue;
    }

    const fmt = detectFormat(lower);
    if (fmt && file.size <= MAX_SINGLE_FILE_BYTES) {
      const parts = rel.split('/').filter(Boolean);
      entries.push({
        id: `${rel}:${entries.length}`,
        path: rel,
        name: file.name,
        format: fmt,
        folderName: parts.length >= 2 ? parts[parts.length - 2] : '',
        sizeHint: file.size,
        readText: () => file.text(),
        readBuffer: () => file.arrayBuffer(),
      });
      continue;
    }

    if (ALLOWED_IMG_EXT.test(lower)) {
      const extMatch = lower.match(/\.([a-z0-9]+)$/);
      const mimeType = file.type || (extMatch && IMAGE_MIME[extMatch[1]]) || '';
      if (mimeType && /^image\/(png|jpeg|webp|gif)$/i.test(mimeType)) {
        assets.push({
          path: rel.toLowerCase(),
          originalPath: rel,
          name: file.name,
          mimeType,
          sizeHint: file.size,
          getBlob: async () => file,
        });
      }
      continue;
    }

    tracker.ignored++;
  }

  const formatCounts: Record<BulkFormat, number> = {
    epub: 0, txt: 0, md: 0, html: 0, rtf: 0, json: 0,
  };
  entries.forEach((e) => {
    formatCounts[e.format]++;
  });

  const assetsByPath = new Map<string, VirtualAsset>();
  const assetsByName = new Map<string, VirtualAsset[]>();
  for (const a of assets) {
    assetsByPath.set(a.path, a);
    const k = a.name.toLowerCase();
    const list = assetsByName.get(k) || [];
    list.push(a);
    assetsByName.set(k, list);
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  return {
    sourceLabel: files.length === 1 ? files[0].name : `${files.length} selected files`,
    entries,
    formatCounts,
    assetsByPath,
    assetsByName,
    ignoredCount: tracker.ignored,
  };
}

export async function prepareBulkEntry(
  entry: ScannedBulkEntry,
  scan: BulkScanResult,
  options: { preserveFormatting: boolean; embedImages: boolean }
): Promise<PreparedBulkStory[]> {
  const fallbackTitle = cleanFileTitle(entry.name) || 'Untitled Story';
  const docFolderPath = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';

  if (entry.format === 'epub') {
    const buf = await entry.readBuffer();
    const parsed = await parseEpubBuffer(buf, fallbackTitle);
    return [{ ...parsed, folderName: entry.folderName || undefined }];
  }

  const rawText = await entry.readText();
  if (rawText.length > MAX_SINGLE_FILE_BYTES) {
    throw new Error('File too large.');
  }

  if (entry.format === 'json') {
    const parsed = JSON.parse(rawText);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.stories)
      ? parsed.stories
      : [parsed];
    const out: PreparedBulkStory[] = [];
    for (const item of list) {
      if (item && typeof item.content === 'string' && item.content.trim()) {
        out.push({
          title: String(item.title || fallbackTitle).trim(),
          author: String(item.author || '').trim(),
          content: item.content,
          richContent:
            options.preserveFormatting && typeof item.richContent === 'string'
              ? sanitizeRichHtml(item.richContent)
              : undefined,
          coverImage:
            typeof item.coverImage === 'string' && isSafeImageSrc(item.coverImage)
              ? item.coverImage
              : undefined,
          tags: Array.isArray(item.tags) ? item.tags.map(String).filter(Boolean) : [],
          genres: Array.isArray(item.genres) ? item.genres.map(String).filter(Boolean) : [],
          sourceUrls: Array.isArray(item.sourceUrls) ? item.sourceUrls.map(String).filter(Boolean) : [],
          folderName: entry.folderName || undefined,
          embeddedImagesCount: 0,
        });
      }
    }
    return out;
  }

  if (entry.format === 'html') {
    const parsed = parseHtmlStory(rawText, fallbackTitle);
    if (!parsed.plainText.trim()) throw new Error('HTML file contained no readable text.');
    return [
      {
        title: parsed.title || fallbackTitle,
        author: parsed.author,
        content: parsed.plainText,
        richContent: options.preserveFormatting ? parsed.richHtml : undefined,
        tags: [],
        genres: [],
        sourceUrls: parsed.sourceUrl ? [parsed.sourceUrl] : [],
        folderName: entry.folderName || undefined,
        embeddedImagesCount: 0,
      },
    ];
  }

  if (entry.format === 'md') {
    if (options.preserveFormatting || options.embedImages) {
      const converted = await convertNotionMarkdownToRichHtml(rawText, {
        docFolderPath,
        assetsByPath: scan.assetsByPath,
        assetsByName: scan.assetsByName,
        embedImages: options.embedImages,
      });
      const plain = converted.plainText.trim() || cleanStoryText(rawText).cleaned;
      return [
        {
          title: fallbackTitle,
          author: '',
          content: plain,
          richContent: options.preserveFormatting ? converted.richHtml : undefined,
          tags: [],
          genres: [],
          sourceUrls: [],
          folderName: entry.folderName || undefined,
          embeddedImagesCount: converted.embeddedImagesCount,
        },
      ];
    }
    return [
      {
        title: fallbackTitle,
        author: '',
        content: cleanStoryText(rawText).cleaned,
        tags: [],
        genres: [],
        sourceUrls: [],
        folderName: entry.folderName || undefined,
        embeddedImagesCount: 0,
      },
    ];
  }

  if (entry.format === 'rtf') {
    const plain = rtfToPlainText(rawText);
    if (!plain.trim()) throw new Error('RTF file contained no readable text.');
    return [
      {
        title: fallbackTitle,
        author: '',
        content: plain,
        tags: [],
        genres: [],
        sourceUrls: [],
        folderName: entry.folderName || undefined,
        embeddedImagesCount: 0,
      },
    ];
  }

  // .txt fallback
  const cleaned = cleanStoryText(rawText).cleaned;
  if (!cleaned.trim()) throw new Error('Text file is empty.');
  const richContent = options.preserveFormatting && cleaned.length < 400_000 ? sanitizeRichHtml(plainTextToRichHtml(cleaned)) : undefined;
  return [
    {
      title: fallbackTitle || inferTitleFromText(cleaned),
      author: '',
      content: cleaned,
      richContent: richContent || (options.preserveFormatting ? `<p>${escapeHtml(cleaned)}</p>` : undefined),
      tags: [],
      genres: [],
      sourceUrls: [],
      folderName: entry.folderName || undefined,
      embeddedImagesCount: 0,
    },
  ];
}
