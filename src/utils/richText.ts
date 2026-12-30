// Safe rich-text HTML sanitization, image compression, and plain-text conversion utilities.
// All untrusted or stored HTML MUST pass through sanitizeRichHtml before rendering.

const ALLOWED_TAGS = new Set([
  'P', 'DIV', 'BR', 'HR',
  'H1', 'H2', 'H3', 'H4',
  'STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE', 'DEL', 'SUB', 'SUP', 'MARK',
  'SPAN', 'FONT',
  'BLOCKQUOTE', 'PRE', 'CODE',
  'UL', 'OL', 'LI',
  'A',
  'FIGURE', 'FIGCAPTION', 'IMG',
]);

const DROP_ENTIRELY_TAGS = new Set([
  'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'APPLET', 'SVG', 'MATH',
  'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'OPTION', 'LINK', 'META', 'BASE', 'TEMPLATE',
]);

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-zA-Z]{3,20})$/;
const SAFE_WIDTH_RE = /^(?:\d{1,3}%|\d{2,4}px|auto)$/;
const SAFE_ALIGN_VALUES = new Set(['left', 'center', 'right', 'justify']);
const SAFE_DATA_ALIGN = new Set(['left', 'center', 'right']);
const SAFE_DATA_WIDTH = new Set(['sm', 'md', 'lg', 'full']);

export function isSafeImageSrc(raw: string): boolean {
  const src = raw.trim();
  if (!src) return false;
  if (SAFE_DATA_IMAGE_RE.test(src)) return true;
  try {
    const u = new URL(src);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeLinkHref(raw: string): boolean {
  const href = raw.trim();
  if (!href) return false;
  try {
    const u = new URL(href);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export function isSafeColorValue(raw: string): boolean {
  const v = raw.trim();
  if (!v || v.length > 40) return false;
  if (/url\(|expression|javascript|;|\\/i.test(v)) return false;
  return SAFE_COLOR_RE.test(v);
}

function sanitizeInlineStyle(styleText: string, tag: string): string {
  const safeParts: string[] = [];
  const declarations = styleText.split(';');
  for (const decl of declarations) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (!val || /url\(|expression|javascript|import|\\/i.test(val)) continue;

    if (prop === 'color' || prop === 'background-color') {
      if (isSafeColorValue(val)) safeParts.push(`${prop}: ${val}`);
    } else if (prop === 'text-align' && SAFE_ALIGN_VALUES.has(val.toLowerCase())) {
      safeParts.push(`text-align: ${val.toLowerCase()}`);
    } else if (prop === 'font-weight' && /^(?:bold|normal|[1-9]00)$/.test(val)) {
      safeParts.push(`font-weight: ${val}`);
    } else if (prop === 'font-style' && /^(?:italic|normal)$/.test(val)) {
      safeParts.push(`font-style: ${val}`);
    } else if (
      prop === 'text-decoration' &&
      /^(?:none|underline|line-through|underline line-through|line-through underline)$/.test(val.toLowerCase())
    ) {
      safeParts.push(`text-decoration: ${val.toLowerCase()}`);
    } else if ((prop === 'width' || prop === 'max-width') && (tag === 'IMG' || tag === 'FIGURE')) {
      if (SAFE_WIDTH_RE.test(val)) safeParts.push(`${prop}: ${val}`);
    } else if (prop === 'font-size' && /^(?:1[0-9]|2[0-9]|3[0-6])px$/.test(val)) {
      safeParts.push(`font-size: ${val}`);
    }
  }
  return safeParts.join('; ');
}

function sanitizeElement(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return doc.createTextNode(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }

  const el = node as Element;
  const tag = el.tagName.toUpperCase();

  if (DROP_ENTIRELY_TAGS.has(tag)) {
    return null;
  }

  // Unwrap disallowed structural tags while keeping safe child text
  if (!ALLOWED_TAGS.has(tag)) {
    const frag = doc.createDocumentFragment();
    el.childNodes.forEach((child) => {
      const cleaned = sanitizeElement(child, doc);
      if (cleaned) frag.appendChild(cleaned);
    });
    return frag;
  }

  // Convert deprecated <font> cleanly into <span>
  const outTag = tag === 'FONT' ? 'SPAN' : tag;
  const outEl = doc.createElement(outTag.toLowerCase());

  // Preserve safe styling
  const rawStyle = el.getAttribute('style') || '';
  const extraStyles: string[] = [];
  if (tag === 'FONT') {
    const c = el.getAttribute('color');
    if (c && isSafeColorValue(c)) extraStyles.push(`color: ${c}`);
  }
  const mergedStyle = sanitizeInlineStyle([rawStyle, ...extraStyles].filter(Boolean).join('; '), outTag);
  if (mergedStyle) {
    outEl.setAttribute('style', mergedStyle);
  }

  if (outTag === 'A') {
    const href = el.getAttribute('href') || '';
    if (isSafeLinkHref(href)) {
      outEl.setAttribute('href', href.trim());
      outEl.setAttribute('target', '_blank');
      outEl.setAttribute('rel', 'noopener noreferrer');
    }
  }

  if (outTag === 'IMG') {
    const src = el.getAttribute('src') || '';
    if (!isSafeImageSrc(src)) return null;
    outEl.setAttribute('src', src.trim());
    const alt = (el.getAttribute('alt') || '').slice(0, 200);
    outEl.setAttribute('alt', alt);
    outEl.setAttribute('loading', 'lazy');
    const dataAlign = (el.getAttribute('data-align') || '').toLowerCase();
    if (SAFE_DATA_ALIGN.has(dataAlign)) outEl.setAttribute('data-align', dataAlign);
    const dataWidth = (el.getAttribute('data-width') || '').toLowerCase();
    if (SAFE_DATA_WIDTH.has(dataWidth)) outEl.setAttribute('data-width', dataWidth);
    return outEl;
  }

  if (outTag === 'FIGURE') {
    const dataAlign = (el.getAttribute('data-align') || 'center').toLowerCase();
    outEl.setAttribute('data-align', SAFE_DATA_ALIGN.has(dataAlign) ? dataAlign : 'center');
    const dataWidth = (el.getAttribute('data-width') || 'lg').toLowerCase();
    outEl.setAttribute('data-width', SAFE_DATA_WIDTH.has(dataWidth) ? dataWidth : 'lg');
    outEl.className = 'archivist-figure';
  }

  if (outTag === 'HR' || outTag === 'BR') {
    return outEl;
  }

  el.childNodes.forEach((child) => {
    const cleaned = sanitizeElement(child, doc);
    if (cleaned) outEl.appendChild(cleaned);
  });

  return outEl;
}

export function sanitizeRichHtml(rawHtml: string): string {
  if (!rawHtml || !rawHtml.trim()) return '';
  if (typeof DOMParser === 'undefined') {
    // Non-DOM fallback: strip tags safely
    return escapeHtml(rawHtml.replace(/<[^>]*>/g, ''));
  }
  const parser = new DOMParser();
  const parsed = parser.parseFromString(`<div>${rawHtml}</div>`, 'text/html');
  const root = parsed.body.firstChild;
  if (!root) return '';

  const outDoc = document.implementation.createHTMLDocument('');
  const container = outDoc.createElement('div');
  root.childNodes.forEach((child) => {
    const cleaned = sanitizeElement(child, outDoc);
    if (cleaned) container.appendChild(cleaned);
  });
  return container.innerHTML;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function plainTextToRichHtml(text: string): string {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '<p><br></p>';

  const blocks = normalized.split(/\n{2,}/);
  const htmlParts: string[] = [];

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    // Preserve markdown headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch && !trimmed.includes('\n')) {
      const level = headingMatch[1].length;
      htmlParts.push(`<h${level}>${escapeHtml(headingMatch[2])}</h${level}>`);
      continue;
    }

    // Preserve standalone markdown images with safe URLs
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch && isSafeImageSrc(imgMatch[2])) {
      const alt = escapeHtml(imgMatch[1]);
      const src = escapeHtml(imgMatch[2].trim());
      htmlParts.push(
        `<figure class="archivist-figure" data-align="center" data-width="lg"><img src="${src}" alt="${alt}" loading="lazy" />${
          alt ? `<figcaption>${alt}</figcaption>` : ''
        }</figure>`
      );
      continue;
    }

    // Preserve horizontal rules
    if (/^[-*_]{3,}$/.test(trimmed)) {
      htmlParts.push('<hr />');
      continue;
    }

    // Preserve paragraphs with single line breaks
    const lines = trimmed.split('\n').map((l) => escapeHtml(l));
    htmlParts.push(`<p>${lines.join('<br />')}</p>`);
  }

  return htmlParts.join('');
}

export function richHtmlToPlainText(rawHtml: string): string {
  if (!rawHtml || !rawHtml.trim()) return '';
  if (typeof DOMParser === 'undefined') {
    return rawHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${rawHtml}</div>`, 'text/html');
  const root = doc.body.firstChild;
  if (!root) return '';

  // Remove script/style/img nodes so base64 payloads never enter search text or word count
  const toRemove = doc.querySelectorAll('script, style, iframe, img, svg');
  toRemove.forEach((n) => n.remove());

  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent || '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = (node as Element).tagName.toUpperCase();
    if (tag === 'BR') {
      parts.push('\n');
      return;
    }
    if (tag === 'HR') {
      parts.push('\n\n---\n\n');
      return;
    }
    const isBlock = /^(P|DIV|H1|H2|H3|H4|LI|BLOCKQUOTE|PRE|FIGURE|FIGCAPTION)$/.test(tag);
    if (tag === 'LI') parts.push('• ');
    node.childNodes.forEach(walk);
    if (isBlock) parts.push('\n\n');
  };

  walk(root);
  return parts
    .join('')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractInlineImages(rawHtml?: string): string[] {
  if (!rawHtml || !rawHtml.trim()) return [];
  const results: string[] = [];
  const seen = new Set<string>();

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(`<div>${rawHtml}</div>`, 'text/html');
    doc.querySelectorAll('img').forEach((img) => {
      const src = (img.getAttribute('src') || '').trim();
      if (src && isSafeImageSrc(src) && !seen.has(src)) {
        seen.add(src);
        results.push(src);
      }
    });
    return results;
  }

  const rx = /<img[^>]+src=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(rawHtml)) !== null) {
    const src = m[1].trim();
    if (src && isSafeImageSrc(src) && !seen.has(src)) {
      seen.add(src);
      results.push(src);
    }
  }
  return results;
}

export function extractFirstImage(richHtml?: string, plainContent?: string): string | undefined {
  const inline = extractInlineImages(richHtml);
  if (inline.length > 0) return inline[0];

  if (plainContent) {
    const mdImg = plainContent.match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
    if (mdImg && isSafeImageSrc(mdImg[1])) return mdImg[1].trim();
  }
  return undefined;
}

const FAST_IMG_SRC_RE = /<img[^>]+src=["']([^"']+)["']/i;
const FAST_MD_IMG_RE = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i;

export function getStoryDisplayImage(story: { coverImage?: string; firstImage?: string; richContent?: string; content?: string }): string | undefined {
  if (story.coverImage && isSafeImageSrc(story.coverImage)) return story.coverImage;
  if (story.firstImage && isSafeImageSrc(story.firstImage)) return story.firstImage;
  // Fast fallback only if firstImage wasn't pre-cached on the story record
  if (story.firstImage === undefined) {
    if (story.richContent) {
      const m = FAST_IMG_SRC_RE.exec(story.richContent);
      if (m && isSafeImageSrc(m[1])) return m[1].trim();
    }
    if (story.content) {
      const mdImg = FAST_MD_IMG_RE.exec(story.content);
      if (mdImg && isSafeImageSrc(mdImg[1])) return mdImg[1].trim();
    }
  }
  return undefined;
}

export async function compressImageFile(
  file: File,
  maxDimension = 1000,
  quality = 0.82
): Promise<string> {
  const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  if (!allowedTypes.has(file.type)) {
    throw new Error('Please select a PNG, JPG, WebP, or GIF image (SVG is blocked for safety).');
  }

  // Keep small animated GIFs intact as-is up to 1.5 MB
  if (file.type === 'image/gif' && file.size <= 1_500_000) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode image.'));
    el.src = dataUrl;
  });

  let { width, height } = img;
  if (width > maxDimension || height > maxDimension) {
    const scale = maxDimension / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, width, height);

  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) return webp;
  return canvas.toDataURL('image/jpeg', quality);
}

export function buildFigureHtml(
  src: string,
  options?: { alt?: string; caption?: string; width?: 'sm' | 'md' | 'lg' | 'full'; align?: 'left' | 'center' | 'right' }
): string {
  const safeSrc = src.trim();
  if (!isSafeImageSrc(safeSrc)) return '';
  const width = options?.width || 'lg';
  const align = options?.align || 'center';
  const alt = escapeHtml(options?.alt || options?.caption || 'Story illustration');
  const caption = options?.caption?.trim() ? `<figcaption>${escapeHtml(options.caption.trim())}</figcaption>` : '';
  return `<figure class="archivist-figure" data-align="${align}" data-width="${width}"><img src="${escapeHtml(safeSrc)}" alt="${alt}" loading="lazy" />${caption}</figure>`;
}
