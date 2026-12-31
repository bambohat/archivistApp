import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '6mb' }));

// SSRF safety guard for URL import and user-supplied AI endpoints
function isPrivateOrDisallowedUrl(rawUrl: string, allowLocalOllama = false): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    const host = u.hostname.toLowerCase();
    if (allowLocalOllama && (host === 'localhost' || host === '127.0.0.1')) return false;
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function htmlFragmentToParagraphs(fragment: string): string {
  const cleaned = fragment
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|button|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|blockquote|section|article)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeHtmlEntities(cleaned)
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractAttribute(tag: string, attrName: string): string | null {
  const rx = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(rx);
  if (!m) return null;
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function extractStoryFromHtml(html: string): { title: string; author: string; text: string; isForum: boolean } {
  const ogTitleMatch = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i);
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const authorMeta = html.match(/name=["']author["'][^>]*content=["']([^"']+)["']/i);

  const rawTitle = decodeHtmlEntities(
    (h1Match?.[1]?.replace(/<[^>]+>/g, '') || ogTitleMatch?.[1] || titleMatch?.[1] || '')
      .replace(/\s+/g, ' ')
      .trim()
  );
  let author = decodeHtmlEntities((authorMeta?.[1] || '').replace(/\s+/g, ' ').trim());

  // 1. Multi-post forum extraction (Invision IPS, XenForo, phpBB, vBulletin, Discourse)
  const forumPostContainers: string[] = [];
  const commentRoleMatches = Array.from(
    html.matchAll(/<div[^>]*data-role=["']commentContent["'][^>]*>([\s\S]*?)<\/div>\s*(?:<ul|<div[^>]*class=["'][^"']*(?:ipsItemControls|cPost_controls|ipsComment_controls|ipsPad))/gi)
  );
  if (commentRoleMatches.length > 0) {
    for (const m of commentRoleMatches) forumPostContainers.push(m[1]);
  }

  // Fallback for IPS / XenForo / generic <article> lists (collect ALL articles, not just #1!)
  if (forumPostContainers.length === 0) {
    const allArticles = Array.from(html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)).map((m) => m[1]);
    if (allArticles.length > 1) {
      if (!author) {
        const opAuthor = allArticles[0].match(/class=["'][^"']*(?:author|username|ipsType_break)[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|span|h3)>/i);
        if (opAuthor?.[1]) author = stripTags(opAuthor[1]).slice(0, 60);
      }
      for (const art of allArticles) {
        // Prefer inner comment/post rich-text block to drop avatars, dates, and "Quote" buttons
        const inner =
          art.match(/data-role=["']commentContent["'][^>]*>([\s\S]*?)<\/div>/i) ||
          art.match(/class=["'][^"']*(?:ipsType_richText|bbWrapper|post_body|postbody|cooked|message-content)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
        if (inner?.[1]) {
          forumPostContainers.push(inner[1]);
        } else {
          // Strip common post metadata headers/controls inside article
          const cleanedArt = art
            .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
            .replace(/<ul[^>]*class=["'][^"']*(?:ipsComment_controls|cPost_controls|ipsItemControls)[^"']*["'][\s\S]*?<\/ul>/gi, ' ');
          forumPostContainers.push(cleanedArt);
        }
      }
    }
  }

  if (forumPostContainers.length > 0) {
    const postTexts = forumPostContainers
      .map((frag) => htmlFragmentToParagraphs(frag))
      .filter((txt) => txt.length > 0);
    // For multi-post forum threads, keep all substantial story posts (skip tiny "thanks!" / "?" replies)
    const substantial = postTexts.filter((txt) => txt.length >= 240);
    const chosen = substantial.length > 0 ? substantial : postTexts;
    if (chosen.length > 0) {
      return {
        title: rawTitle,
        author,
        text: chosen.join('\n\n***\n\n'),
        isForum: true,
      };
    }
  }

  // 2. Single-story article/prose container extraction
  const candidatePatterns = [
    /<div[^>]*class=["'][^"']*(?:aa_ht|story-body|b-story-body-x|chapter-content|entry-content|post-content|article-body)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<article\b[^>]*>([\s\S]*?)<\/article>/i,
    /<main\b[^>]*>([\s\S]*?)<\/main>/i,
  ];

  for (const rx of candidatePatterns) {
    const m = html.match(rx);
    if (m?.[1]) {
      const candidateText = htmlFragmentToParagraphs(m[1]);
      if (candidateText.length >= 280) {
        return { title: rawTitle, author, text: candidateText, isForum: false };
      }
    }
  }

  // 3. Fallback: extract all meaningful <p> blocks inside body
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = (bodyMatch?.[1] || html).replace(
    /<(script|style|noscript|svg|nav|header|footer|aside|form)[^>]*>[\s\S]*?<\/\1>/gi,
    ' '
  );
  const pMatches = Array.from(bodyHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi))
    .map((m) => htmlFragmentToParagraphs(m[1]))
    .filter((p) => p.length > 20);

  if (pMatches.length >= 3) {
    return { title: rawTitle, author, text: pMatches.join('\n\n'), isForum: false };
  }

  return { title: rawTitle, author, text: htmlFragmentToParagraphs(bodyHtml), isForum: false };
}

function getCanonicalThreadBase(urlObj: URL): string {
  // Normalize IPS/XenForo/WordPress pagination segments to compare same thread/story
  const combined = decodeURIComponent(urlObj.pathname + (urlObj.search.startsWith('?/') ? urlObj.search : ''));
  return combined
    .replace(/\/page[\/-]\d+\/?/gi, '/')
    .replace(/\/p\d+\/?$/gi, '/')
    .replace(/[?&]page=\d+/gi, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function getCurrentPageNumber(urlObj: URL): number {
  const qPage = urlObj.searchParams.get('page');
  if (qPage && /^\d+$/.test(qPage)) return Number(qPage);
  const raw = decodeURIComponent(urlObj.pathname + urlObj.search);
  const pathMatch =
    raw.match(/\/page[\/-](\d+)/i) ||
    raw.match(/[?&]page=(\d+)/i) ||
    raw.match(/\/p(\d+)\/?$/i);
  return pathMatch ? Number(pathMatch[1]) : 1;
}

function findNextPageUrl(html: string, currentUrl: string, visited: Set<string>): string | null {
  let current: URL;
  try {
    current = new URL(currentUrl);
  } catch {
    return null;
  }
  const currentPageNum = getCurrentPageNumber(current);
  const currentBase = getCanonicalThreadBase(current);
  const candidates: Array<{ href: string; priority: number }> = [];

  // 1. <link ... rel="next" ...> (attribute-order independent)
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = extractAttribute(tag, 'rel');
    if (rel && /\bnext\b/i.test(rel)) {
      const href = extractAttribute(tag, 'href');
      if (href) candidates.push({ href, priority: 100 });
    }
  }

  // 2. Scan <li> pagination wrappers like Invision IPS <li class="ipsPagination_next">
  for (const m of html.matchAll(/<li\b[^>]*class=["'][^"']*ipsPagination_next[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi)) {
    // Skip disabled next button on last page
    if (/ipsPagination_inactive|disabled/i.test(m[0])) continue;
    const aTag = m[1].match(/<a\b[^>]*>/i);
    const href = aTag ? extractAttribute(aTag[0], 'href') : null;
    if (href) candidates.push({ href, priority: 95 });
  }

  // 3. Scan all <a> tags for rel="next", next-page class/aria, text "Next", or exact page N+1
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1];
    const inner = stripTags(m[2]);
    const href = extractAttribute(`<a ${attrs}>`, 'href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) continue;

    const rel = extractAttribute(`<a ${attrs}>`, 'rel') || '';
    const cls = extractAttribute(`<a ${attrs}>`, 'class') || '';
    const aria = extractAttribute(`<a ${attrs}>`, 'aria-label') || '';
    const dataPage = extractAttribute(`<a ${attrs}>`, 'data-page');

    if (/\bnext\b/i.test(rel) && !/inactive|disabled/i.test(cls)) {
      candidates.push({ href, priority: 90 });
    } else if (/pageNav-jump--next|pagination-next|next-page/i.test(cls) && !/inactive|disabled/i.test(cls)) {
      candidates.push({ href, priority: 85 });
    } else if (/^(?:next(?:\s*page)?|next\s*[›»]|›|»|下一页|التالي)$/i.test(inner) && !/inactive|disabled/i.test(cls)) {
      candidates.push({ href, priority: 80 });
    } else if (/next\s*page/i.test(aria) && !/inactive|disabled/i.test(cls)) {
      candidates.push({ href, priority: 75 });
    } else if (dataPage && Number(dataPage) === currentPageNum + 1) {
      candidates.push({ href, priority: 70 });
    } else if (inner === String(currentPageNum + 1)) {
      candidates.push({ href, priority: 60 });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);

  for (const cand of candidates) {
    try {
      const resolved = new URL(cand.href, currentUrl);
      resolved.hash = '';
      if (resolved.origin !== current.origin) continue;
      if (isPrivateOrDisallowedUrl(resolved.toString(), false)) continue;

      const resolvedStr = resolved.toString();
      if (visited.has(resolvedStr)) continue;

      const candBase = getCanonicalThreadBase(resolved);
      const candPage = getCurrentPageNumber(resolved);

      // Ensure we stay on the SAME thread/story and advance forward
      const sameThread =
        candBase === currentBase ||
        candBase.startsWith(currentBase) ||
        currentBase.startsWith(candBase);

      if (sameThread && (candPage > currentPageNum || cand.priority >= 85)) {
        return resolvedStr;
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchHtmlWithBrowserHeaders(url: string): Promise<{ ok: boolean; status: number; contentType: string; body: string }> {
  const origin = new URL(url).origin;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
        'Accept-Language': 'en-US,en;q=0.9,ar;q=0.8,zh-CN;q=0.7',
        'Cache-Control': 'no-cache',
        Referer: `${origin}/`,
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'same-origin',
        'Upgrade-Insecure-Requests': '1',
      },
    });
    const contentType = response.headers.get('content-type') || '';
    const body = response.ok ? (await response.text()).slice(0, 2_000_000) : '';
    return { ok: response.ok, status: response.status, contentType, body };
  } finally {
    clearTimeout(timer);
  }
}

// Explicit user-action URL fetcher (supports multi-page full stories)
app.post('/api/fetch-url', async (req, res) => {
  const rawUrl = String(req.body?.url || '').trim();
  const fetchFullStory = req.body?.fullStory !== false;
  if (!rawUrl || isPrivateOrDisallowedUrl(rawUrl, false)) {
    return res.status(400).json({ error: 'Please provide a valid public HTTP or HTTPS URL.' });
  }

  try {
    const maxPages = fetchFullStory ? 50 : 1;
    const visited = new Set<string>();
    const pagesText: string[] = [];
    let finalTitle = '';
    let finalAuthor = '';
    let isForumThread = false;
    let nextUrl: string | null = rawUrl;

    while (nextUrl && visited.size < maxPages) {
      visited.add(nextUrl);
      const result = await fetchHtmlWithBrowserHeaders(nextUrl);

      if (!result.ok) {
        // If we already fetched earlier pages, return what we gathered so far
        if (pagesText.length > 0) break;

        if (result.status === 403 || result.status === 503 || result.status === 429) {
          return res.status(502).json({
            blocked: true,
            status: result.status,
            error: `This site blocked server fetching (HTTP ${result.status} / bot protection). Open the story in Chrome, select all or copy the page text/HTML, and paste it below to import the full story cleanly.`,
          });
        }
        return res.status(502).json({ error: `Remote server returned HTTP ${result.status}.` });
      }

      if (result.contentType.includes('text/plain')) {
        pagesText.push(result.body.trim());
        break;
      }

      const parsed = extractStoryFromHtml(result.body);
      if (!finalTitle && parsed.title) finalTitle = parsed.title;
      if (!finalAuthor && parsed.author) finalAuthor = parsed.author;
      if (parsed.isForum) isForumThread = true;
      if (parsed.text) pagesText.push(parsed.text);

      if (!fetchFullStory) break;
      const upcoming = findNextPageUrl(result.body, nextUrl, visited);
      nextUrl = upcoming;
      if (nextUrl) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    const combined =
      pagesText.length > 1
        ? pagesText
            .map((txt, idx) => `${isForumThread ? `Page ${idx + 1}` : `Chapter ${idx + 1}`}\n\n${txt}`)
            .join('\n\n')
        : pagesText[0] || '';

    if (!combined.trim()) {
      return res.status(502).json({
        blocked: true,
        error: 'No readable story text was found on that page. Try pasting the page text or HTML below.',
      });
    }

    return res.json({
      title: finalTitle,
      author: finalAuthor,
      text: combined,
      pagesFetched: pagesText.length,
      sourceUrl: rawUrl,
    });
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch the requested URL.',
    });
  }
});

function normalizeOpenAIEndpoint(baseUrl: string, isOllama: boolean): string {
  const fallback = isOllama ? 'http://localhost:11434/v1' : 'https://nano-gpt.com/api/v1';
  let base = (baseUrl || fallback).trim().replace(/\/+$/, '');
  base = base.replace(/\/chat\/completions$/i, '');
  return `${base}/chat/completions`;
}

function stripThinkingBlocks(raw: string): string {
  // Remove complete <think>...</think> or <reasoning>...</reasoning> blocks from reasoning models (DeepSeek, Qwen, etc.)
  let cleaned = raw
    .replace(/<(think|reasoning|thought)>[\s\S]*?<\/\1>/gi, '')
    .trim();
  // If a reasoning block was cut off before closing tag and nothing precedes it, strip the tag marker only
  const unclosedIdx = cleaned.search(/<(think|reasoning|thought)>/i);
  if (unclosedIdx > 0) {
    cleaned = cleaned.slice(0, unclosedIdx).trim();
  }
  return cleaned;
}

function extractOpenAIContent(json: unknown): string {
  const record = json as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
        reasoning_content?: string;
        reasoning?: string;
      };
      text?: string;
      finish_reason?: string;
    }>;
    output_text?: string;
  };
  const choice = record?.choices?.[0];
  const rawContent = choice?.message?.content;

  if (typeof rawContent === 'string' && rawContent.trim()) {
    return rawContent;
  }
  if (Array.isArray(rawContent)) {
    const joined = rawContent
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    if (joined) return joined;
  }
  if (typeof choice?.text === 'string' && choice.text.trim()) {
    return choice.text;
  }
  if (typeof record?.output_text === 'string' && record.output_text.trim()) {
    return record.output_text;
  }
  const reasoning = choice?.message?.reasoning_content || choice?.message?.reasoning || '';
  if (typeof reasoning === 'string' && reasoning.trim()) {
    return reasoning;
  }
  return '';
}

function combineSignals(external?: AbortSignal, timeoutMs = 75000): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) {
      controller.abort();
    } else {
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onExternalAbort);
    },
  };
}

function friendlyUpstreamError(status: number, bodyText: string, providerLabel: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed?.error === 'string') detail = parsed.error;
    else if (typeof parsed?.error?.message === 'string') detail = parsed.error.message;
    else if (typeof parsed?.message === 'string') detail = parsed.message;
  } catch {
    detail = bodyText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  detail = detail.slice(0, 220);

  if (status === 401 || status === 403) {
    return `${providerLabel} rejected your API key (HTTP ${status}).${detail ? ` ${detail}` : ''}`;
  }
  if (status === 404) {
    return `${providerLabel} endpoint or model was not found (HTTP 404). Check your Base URL and model name.${detail ? ` ${detail}` : ''}`;
  }
  if (status === 429) {
    return `${providerLabel} rate limit reached (HTTP 429). Wait a moment and try again.${detail ? ` ${detail}` : ''}`;
  }
  return `${providerLabel} HTTP ${status}${detail ? `: ${detail}` : ''}`;
}

// Helper: Call user-configured AI provider (in-memory only, never logged or stored)
async function callConfiguredProvider(params: {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  timeoutMs?: number;
  externalSignal?: AbortSignal;
  jsonMode?: boolean;
  temperature?: number;
}): Promise<string> {
  const {
    provider,
    baseUrl,
    apiKey,
    model,
    systemPrompt,
    userPrompt,
    maxTokens = 2500,
    timeoutMs = 75000,
    externalSignal,
    jsonMode = false,
    temperature = 0.3,
  } = params;

  // Google Gemini (supports user key OR server GEMINI_API_KEY env var when chosen with blank key)
  if (provider === 'gemini') {
    const key = apiKey.trim() || process.env.GEMINI_API_KEY || '';
    if (!key) throw new Error('Gemini API key is required. Configure one in Settings.');
    const ai = new GoogleGenAI({ apiKey: key });
    const response = await Promise.race([
      ai.models.generateContent({
        model: model || 'gemini-2.5-flash',
        contents: `${systemPrompt}\n\n${userPrompt}`,
        config: {
          temperature,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      }),
      new Promise<never>((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s.`)),
          timeoutMs
        );
        if (externalSignal) {
          externalSignal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new Error('Request cancelled.'));
            },
            { once: true }
          );
        }
      }),
    ]);
    return response.text || '';
  }

  // Anthropic Messages API
  if (provider === 'anthropic') {
    const base = (baseUrl || 'https://api.anthropic.com/v1').trim().replace(/\/+$/, '').replace(/\/messages$/i, '');
    const endpoint = `${base}/messages`;
    if (isPrivateOrDisallowedUrl(endpoint, false)) throw new Error('Invalid Anthropic base URL.');
    if (!apiKey.trim()) throw new Error('Anthropic API key is required.');

    const { signal, cleanup, didTimeout } = combineSignals(externalSignal, timeoutMs);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey.trim(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: model || 'claude-3-5-sonnet-20241022',
          max_tokens: maxTokens,
          temperature,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
      });
      const txt = await resp.text();
      if (!resp.ok) {
        throw new Error(friendlyUpstreamError(resp.status, txt, 'Anthropic'));
      }
      const json = JSON.parse(txt) as { content?: Array<{ text?: string }> };
      return json.content?.map((c) => c.text || '').join('') || '';
    } catch (err) {
      if (didTimeout()) {
        throw new Error(`Anthropic timed out after ${Math.round(timeoutMs / 1000)}s. Try a faster model or retry.`);
      }
      if (externalSignal?.aborted) throw new Error('Request cancelled.');
      throw err;
    } finally {
      cleanup();
    }
  }

  // OpenAI Compatible (NanoGPT, OpenRouter, etc.) or Ollama
  const isOllama = provider === 'ollama';
  const endpoint = normalizeOpenAIEndpoint(baseUrl, isOllama);
  if (isPrivateOrDisallowedUrl(endpoint, isOllama)) {
    throw new Error('Base URL is not allowed. Use a public https:// endpoint (or localhost for Ollama).');
  }
  if (!isOllama && !apiKey.trim()) {
    throw new Error('API key is missing. Add your API key in Settings and click Save API Settings.');
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

  const { signal, cleanup, didTimeout } = combineSignals(externalSignal, timeoutMs);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify({
        model: (model || 'gpt-4o-mini').trim(),
        temperature,
        max_tokens: maxTokens,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    const rawText = await resp.text();
    if (!resp.ok) {
      throw new Error(friendlyUpstreamError(resp.status, rawText, isOllama ? 'Ollama' : 'AI Provider'));
    }

    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      throw new Error(
        `Provider returned an unexpected non-JSON response (${rawText.slice(0, 120).replace(/\s+/g, ' ')}). Check your Base URL.`
      );
    }
    const content = extractOpenAIContent(json);
    if (!content.trim()) {
      const finishReason = (json as { choices?: Array<{ finish_reason?: string }> })?.choices?.[0]?.finish_reason;
      if (finishReason === 'length') {
        throw new Error(
          'The model ran out of output tokens before replying (common with reasoning models). Try again or pick a non-reasoning flash model.'
        );
      }
      throw new Error('The AI provider returned an empty response. Check your selected model name in Settings.');
    }
    return content;
  } catch (err) {
    if (didTimeout()) {
      throw new Error(
        `Provider timed out after ${Math.round(timeoutMs / 1000)}s. The model may be slow or overloaded—try again or switch models.`
      );
    }
    if (externalSignal?.aborted) throw new Error('Request cancelled.');
    throw err;
  } finally {
    cleanup();
  }
}

function extractJSON(raw: string): Record<string, unknown> {
  const withoutThinking = stripThinkingBlocks(raw);
  const trimmed = withoutThinking.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as Record<string, unknown>;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        // Fallback: try raw string in case thinking strip accidentally trimmed JSON
      }
    }
    const rawStart = raw.indexOf('{');
    const rawEnd = raw.lastIndexOf('}');
    if (rawStart !== -1 && rawEnd > rawStart) {
      try {
        return JSON.parse(raw.slice(rawStart, rawEnd + 1)) as Record<string, unknown>;
      } catch {
        // fall through
      }
    }
    throw new Error('AI response did not contain valid JSON. Try regenerating or switching models.');
  }
}

function normalizeStoryIntelResult(raw: Record<string, unknown>) {
  const validEndings = new Set(['permanent', 'free', 'hea', 'bad_end', 'death', 'open']);
  const validIntensities = new Set(['Mild', 'Medium', 'Intense']);
  const validIcons = new Set(['crown', 'villain', 'person', 'mentor', 'rebel', 'detective']);

  const vc = (raw.vibeCheck && typeof raw.vibeCheck === 'object' ? raw.vibeCheck : {}) as Record<string, unknown>;
  const endingRaw = String(vc.endingType || 'open').toLowerCase();
  const endingType = validEndings.has(endingRaw) ? endingRaw : 'open';
  const intensityRaw = String(vc.intensity || 'Medium');
  const intensity = validIntensities.has(intensityRaw) ? intensityRaw : 'Medium';

  const timeline = Array.isArray(raw.timeline)
    ? raw.timeline
        .filter((ev) => ev && typeof ev === 'object')
        .map((ev, idx) => {
          const obj = ev as Record<string, unknown>;
          return {
            order: Number(obj.order) || idx + 1,
            title: String(obj.title || `Event ${idx + 1}`),
            description: String(obj.description || ''),
            chapterTitle: obj.chapterTitle ? String(obj.chapterTitle) : undefined,
          };
        })
    : [];

  const characters = Array.isArray(raw.characters)
    ? raw.characters
        .filter((c) => c && typeof c === 'object')
        .map((c) => {
          const obj = c as Record<string, unknown>;
          const iconRaw = String(obj.icon || 'person').toLowerCase();
          return {
            name: String(obj.name || 'Unknown'),
            role: String(obj.role || 'Character'),
            description: String(obj.description || ''),
            icon: validIcons.has(iconRaw) ? iconRaw : 'person',
          };
        })
    : [];

  const relationships = Array.isArray(raw.relationships)
    ? raw.relationships
        .filter((r) => r && typeof r === 'object')
        .map((r) => {
          const obj = r as Record<string, unknown>;
          return {
            pair: String(obj.pair || ''),
            dynamic: String(obj.dynamic || ''),
            notes: String(obj.notes || ''),
          };
        })
        .filter((r) => r.pair)
    : [];

  const themes = Array.isArray(raw.themes) ? raw.themes.map((t) => String(t)).filter(Boolean) : [];
  const openThreads = Array.isArray(raw.openThreads)
    ? raw.openThreads.map((t) => String(t)).filter(Boolean)
    : [];

  return {
    vibeCheck: {
      endingType,
      endingLabel: String(vc.endingLabel || endingType),
      intensity,
      mood: String(vc.mood || ''),
      spoiler: String(vc.spoiler || 'No spoiler generated.'),
    },
    summary: String(raw.summary || 'No summary generated.'),
    timeline,
    characters,
    relationships,
    themes,
    openThreads,
  };
}

function attachRequestAbort(req: express.Request, res: express.Response): AbortController {
  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });
  return ac;
}

// Explicit user-action connection test
app.post('/api/ai/test', async (req, res) => {
  const { provider = 'openai-compatible', baseUrl = '', apiKey = '', model = '' } = req.body || {};
  const ac = attachRequestAbort(req, res);
  const t0 = Date.now();
  try {
    const output = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      systemPrompt: 'Reply strictly with JSON: {"ok":true}',
      userPrompt: 'Ping',
      maxTokens: 256,
      timeoutMs: 25000,
      externalSignal: ac.signal,
      jsonMode: true,
    });
    return res.json({
      ok: true,
      latencyMs: Date.now() - t0,
      model: model || 'default',
      preview: stripThinkingBlocks(output).slice(0, 80),
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection failed.',
    });
  }
});

// Explicit user-action chapter batch digest (fast, plain-text notes so long novels never time out)
app.post('/api/ai/story-intel-batch', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    title = 'Untitled',
    batchLabel = 'Chapters',
    chapters = [],
  } = req.body || {};

  if (!Array.isArray(chapters) || chapters.length === 0) {
    return res.status(400).json({ error: 'No chapters supplied for digest.' });
  }

  const ac = attachRequestAbort(req, res);
  try {
    const batchText = chapters
      .map(
        (ch: { title?: string; content?: string }, idx: number) =>
          `--- ${ch.title || `Chapter ${idx + 1}`} ---\n${String(ch.content || '').slice(0, 12000)}`
      )
      .join('\n\n')
      .slice(0, 26000);

    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      systemPrompt:
        'You are a literary archivist creating compact reading notes. Summarize the key events, characters introduced or developed, tone/mood shifts, and unresolved threads in concise bullet points (under 220 words total). No preamble.',
      userPrompt: `Story: ${title}\nSection: ${batchLabel}\n\n${batchText}`,
      maxTokens: 1200,
      timeoutMs: 65000,
      externalSignal: ac.signal,
    });

    const digest = stripThinkingBlocks(raw).slice(0, 2200);
    return res.json({ digest, batchLabel });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Batch digest failed.',
    });
  }
});

// Explicit user-action Story Intel generator (accepts either short chapters OR pre-digested batch notes)
app.post('/api/ai/story-intel', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    title = 'Untitled',
    chapters = [],
    digests = [],
    totalChapters,
  } = req.body || {};

  const hasDigests = Array.isArray(digests) && digests.length > 0;
  const hasChapters = Array.isArray(chapters) && chapters.length > 0;

  if (!hasDigests && !hasChapters) {
    return res.status(400).json({ error: 'No story content supplied.' });
  }

  const ac = attachRequestAbort(req, res);
  const promptVersion = 'v1.1';
  const systemPrompt = `You are a literary archivist analyzing a text for a personal offline library.
Return ONLY strict valid JSON with this exact schema (no markdown fences, no commentary):
{
  "vibeCheck": {
    "endingType": "permanent" | "free" | "hea" | "bad_end" | "death" | "open",
    "endingLabel": "Open",
    "intensity": "Mild" | "Medium" | "Intense",
    "mood": "short phrase describing tone",
    "spoiler": "concise ending spoiler (1-2 sentences)"
  },
  "summary": "comprehensive full story summary (1-2 paragraphs)",
  "timeline": [
    { "order": 1, "title": "Short event title", "description": "1-2 sentences", "chapterTitle": "Chapter title" }
  ],
  "characters": [
    { "name": "Character Name", "role": "Short role label", "description": "1-2 sentences", "icon": "crown" | "villain" | "person" | "mentor" | "rebel" | "detective" }
  ],
  "relationships": [
    { "pair": "Name A & Name B", "dynamic": "short label", "notes": "1 sentence" }
  ],
  "themes": ["theme 1", "theme 2"],
  "openThreads": ["unresolved plot thread 1"]
}`;

  try {
    let sourceMaterial = '';
    const chaptersProcessed = Number(totalChapters) || (hasChapters ? chapters.length : digests.length);

    if (hasDigests) {
      sourceMaterial = `Story Title: ${title}\nTotal Chapters: ${chaptersProcessed}\n\nSequential Section Digests:\n${digests
        .map((d: { label?: string; digest?: string }, i: number) => `### ${d.label || `Part ${i + 1}`}\n${String(d.digest || '')}`)
        .join('\n\n')}`.slice(0, 34000);
    } else {
      sourceMaterial = `Story Title: ${title}\nTotal Chapters: ${chaptersProcessed}\n\n${chapters
        .map(
          (ch: { title?: string; content?: string }, i: number) =>
            `--- ${ch.title || `Chapter ${i + 1}`} ---\n${String(ch.content || '').slice(0, 12000)}`
        )
        .join('\n\n')}`.slice(0, 30000);
    }

    const rawResult = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      systemPrompt,
      userPrompt: `Analyze the following text and respond in the same language as the story where natural (keep JSON keys in English):\n\n${sourceMaterial}`,
      maxTokens: 3500,
      timeoutMs: 90000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = normalizeStoryIntelResult(extractJSON(rawResult));
    return res.json({
      provider,
      model: model || (provider === 'gemini' ? 'gemini-2.5-flash' : 'default'),
      promptVersion,
      chaptersProcessed,
      generatedAt: Date.now(),
      structured: parsed,
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Story Intel generation failed.',
    });
  }
});

// Explicit user-action query expansion (bridges abstract themes/tropes/vague memories to concrete scene language)
app.post('/api/ai/expand-query', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    query = '',
  } = req.body || {};

  const trimmedQuery = String(query || '').trim();
  if (!trimmedQuery) {
    return res.status(400).json({ error: 'Query is required.' });
  }

  const ac = attachRequestAbort(req, res);
  try {
    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      systemPrompt: `You are a search query expander for a personal fiction archive.
A user remembers a story vaguely by theme, trope, dynamic, scene, or outcome. Fiction prose rarely uses abstract labels—it shows concrete actions, body language, feelings, and dialogue.
Convert the user's description into:
1. "expandedQueries": 4 short concrete scene descriptions (each 1 sentence) of how that exact dynamic/scene/outcome might actually be written in fiction (use varied phrasings, synonyms, physical/emotional cues).
2. "keywords": 8-14 concrete words/stems likely to appear inside the actual story text (e.g., actions, objects, emotions, roles, body parts, verbs—NOT generic filler like "story", "main", "character").
3. "intent": 1 concise phrase describing what to look for.
Match the language of the query (English/Arabic/Chinese). Return ONLY valid JSON:
{"intent":"...","expandedQueries":["..."],"keywords":["..."]}`,
      userPrompt: `User search description: "${trimmedQuery}"`,
      maxTokens: 900,
      timeoutMs: 40000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(raw);
    const expandedQueries = Array.isArray(parsed.expandedQueries)
      ? parsed.expandedQueries.map((q) => String(q).trim()).filter(Boolean).slice(0, 5)
      : [];
    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k) => String(k).trim()).filter((k) => k.length >= 2).slice(0, 16)
      : [];

    return res.json({
      intent: String(parsed.intent || trimmedQuery).slice(0, 180),
      expandedQueries,
      keywords,
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Query expansion failed.',
    });
  }
});

// Explicit user-action multi-passage story-level semantic judge & reranker
app.post('/api/ai/rerank', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    query = '',
    intent = '',
    candidates = [],
  } = req.body || {};

  const trimmedQuery = String(query || '').trim();
  if (!trimmedQuery || !Array.isArray(candidates) || candidates.length === 0) {
    return res.status(400).json({ error: 'Query and candidate passages are required.' });
  }

  const ac = attachRequestAbort(req, res);
  try {
    const safeCandidates = candidates.slice(0, 12).map(
      (
        c: {
          storyId?: string;
          title?: string;
          tags?: string[];
          storyIntel?: string;
          chapterTitle?: string;
          snippet?: string;
          passages?: Array<{ chapterIndex?: number; chapterTitle?: string; text?: string }>;
        },
        i: number
      ) => {
        const passageList =
          Array.isArray(c.passages) && c.passages.length > 0
            ? c.passages.slice(0, 4).map((p) => ({
                chapterIndex: Number(p.chapterIndex) || 0,
                chapterTitle: String(p.chapterTitle || 'Section').slice(0, 80),
                text: String(p.text || '').slice(0, 520),
              }))
            : [
                {
                  chapterIndex: 0,
                  chapterTitle: String(c.chapterTitle || 'Section').slice(0, 80),
                  text: String(c.snippet || '').slice(0, 800),
                },
              ];

        return {
          idx: i + 1,
          storyId: String(c.storyId || ''),
          title: String(c.title || 'Untitled').slice(0, 120),
          tags: Array.isArray(c.tags) ? c.tags.slice(0, 8).map(String) : [],
          storyIntel: String(c.storyIntel || '').slice(0, 900),
          passages: passageList,
        };
      }
    );

    const formatted = safeCandidates
      .map((c) => {
        const meta = `[${c.idx}] id="${c.storyId}" | Title: ${c.title}${c.tags.length ? ` | Tags: ${c.tags.join(', ')}` : ''}`;
        const intelBlock = c.storyIntel ? `\nStory Intel Summary: ${c.storyIntel}` : '';
        const excerpts = c.passages
          .map((p, pi) => `  - Passage ${pi + 1} (${p.chapterTitle}): ${p.text}`)
          .join('\n');
        return `${meta}${intelBlock}\nExcerpts:\n${excerpts}`;
      })
      .join('\n\n====================\n\n');

    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      systemPrompt: `You are an expert literary librarian and semantic relevance judge for a personal fiction archive.
A user is searching by vague memory, theme, trope, character dynamic, subtext, or ending/outcome.
CRITICAL RULES:
- Fiction RARELY states abstract labels verbatim (e.g., a story about a "masochistic man worshipping a woman" might show him kneeling, serving, obsessing over her feet, craving her approval, feeling humiliated/thrilled, or submitting quietly—without ever writing the words "masochistic" or "worship").
- Judge EACH candidate story holistically across its title, tags, Story Intel summary, and ALL provided excerpts. Look for IMPLIED dynamics, paraphrases, emotional subtext, and thematic match.
- Do NOT require literal keywords from the user query!
- Score 0-100:
  - 75-100: Strong thematic/scene/dynamic match (match=true)
  - 45-74: Likely / meaningful partial match (match=true)
  - 25-44: Weak/tangential possibility (match=false)
  - 0-24: Clearly unrelated story (match=false)
- Pick bestPassageIndex (1-based index of the most relevant excerpt).
Return ONLY strict valid JSON:
{"rankings":[{"storyId":"...","score":0,"match":false,"bestPassageIndex":1,"reason":"clear 1-sentence explanation of why this story fits or does not fit"}]}`,
      userPrompt: `User is looking for:\n"${trimmedQuery}"${intent ? `\nInterpreted intent: ${intent}` : ''}\n\nCandidate Stories:\n${formatted}`,
      maxTokens: 2000,
      timeoutMs: 70000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(raw);
    const list = Array.isArray(parsed.rankings) ? parsed.rankings : [];
    const rankings = list
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r) => ({
        storyId: String(r.storyId || ''),
        score: Math.max(0, Math.min(100, Number(r.score) || 0)),
        match: Boolean(r.match),
        bestPassageIndex: Math.max(1, Number(r.bestPassageIndex) || 1),
        reason: String(r.reason || '').slice(0, 260),
      }))
      .filter((r) => r.storyId);

    return res.json({ rankings });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'AI reranking failed.',
    });
  }
});

// Helper: finish a preview cleanly on a complete sentence (never cut off mid-thought with "...")
function serverCleanCompletePreview(raw: string, maxChars = 160): string {
  let s = String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^["']|["']$/g, '')
    .trim();
  if (!s) return '';

  // Remove broken trailing connectors or ellipses produced by chatty models
  s = s
    .replace(/\s*(?:[—–\-]+\s*and|,\s*and|\band|\bbut|\bwhile|\bwith|\bto|\bof|\bthe|\ba)?\s*(?:\.\.\.|…)+\s*$/i, '')
    .trim();

  if (s.length <= maxChars) {
    if (!/[.!?؟。！]$/.test(s)) s += '.';
    return s;
  }

  const slice = s.slice(0, maxChars);
  const lastEnd = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
    slice.lastIndexOf('。'),
    slice.lastIndexOf('؟ ')
  );
  if (lastEnd >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, lastEnd + 1).trim();
  }
  const lastPause = Math.max(slice.lastIndexOf('; '), slice.lastIndexOf(', '), slice.lastIndexOf(' '));
  let trimmed = (lastPause > 40 ? slice.slice(0, lastPause) : slice).replace(/[\s,;:—–\-]+$/, '').trim();
  if (!/[.!?؟。！]$/.test(trimmed)) trimmed += '.';
  return trimmed;
}

// Explicit user-action deterministic AI Auto-Tagger (Tags + Short Preview + Genres + Intensity + Ending Type in ONE call)
app.post('/api/ai/autotag', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    title = '',
    author = '',
    opening = '',
    middle = '',
    later = '',
    ending = '',
    existingTags = [],
    wantTags = true,
    wantPreview = true,
    wantGenres = true,
    wantIntensity = true,
    wantEnding = true,
    taggingProfile = null,
  } = req.body || {};

  const sampleParts: string[] = [];
  if (opening) sampleParts.push(`[OPENING]\n${String(opening).slice(0, 2400)}`);
  if (middle) sampleParts.push(`[MIDDLE]\n${String(middle).slice(0, 1800)}`);
  if (later) sampleParts.push(`[LATER SCENE]\n${String(later).slice(0, 1500)}`);
  if (ending && wantEnding) sampleParts.push(`[ENDING — USE ONLY TO DETERMINE endingType, NEVER SPOIL THIS IN preview]\n${String(ending).slice(0, 1800)}`);
  const combinedSample = sampleParts.join('\n\n').trim();

  if (!combinedSample) {
    return res.status(400).json({ error: 'Story text sample is required.' });
  }

  const prof = taggingProfile && typeof taggingProfile === 'object' ? (taggingProfile as Record<string, unknown>) : {};
  const strictMode = typeof prof.strictMode === 'boolean' ? prof.strictMode : false;
  const strictGenres = typeof prof.strictGenres === 'boolean' ? prof.strictGenres : true;
  const strictIntensity = typeof prof.strictIntensity === 'boolean' ? prof.strictIntensity : true;
  const strictEnding = typeof prof.strictEnding === 'boolean' ? prof.strictEnding : true;
  const minTags = Math.max(1, Math.min(10, Number(prof.minTags) || 4));
  const maxTags = Math.max(minTags, Math.min(12, Number(prof.maxTags) || 7));
  const maxGenres = Math.max(1, Math.min(5, Number(prof.maxGenres) || 2));
  const previewMaxChars = Math.max(85, Math.min(220, Number(prof.previewMaxChars) || 145));
  const temperature =
    typeof prof.temperature === 'number' && Number.isFinite(prof.temperature)
      ? Math.max(0, Math.min(1, prof.temperature))
      : 0;
  const cleanList = (arr: unknown, limit = 220): string[] =>
    Array.isArray(arr)
      ? arr.map((t) => String(t || '').trim()).filter((t) => t.length >= 2 && t.length <= 40).slice(0, limit)
      : [];

  const canonicalTags = cleanList(prof.canonicalTags, 220);
  const canonicalGenres = cleanList(prof.canonicalGenres, 80);
  const canonicalIntensities = cleanList(prof.canonicalIntensities, 20);
  const canonicalEndings = cleanList(prof.canonicalEndings, 25);

  const customPrompt = String(prof.customPrompt || '').trim().slice(0, 1800);
  const previewStylePrompt = String(prof.previewStylePrompt || '').trim().slice(0, 600);
  const rawAliases =
    prof.aliases && typeof prof.aliases === 'object' && !Array.isArray(prof.aliases)
      ? (prof.aliases as Record<string, unknown>)
      : {};
  const aliasMap = new Map<string, string>();
  for (const [k, v] of Object.entries(rawAliases)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const ck = String(k || '').trim().toLowerCase();
    const cv = String(v || '').trim();
    if (ck && cv) aliasMap.set(ck, cv);
  }
  const defaultBanned = [
    'erotica', 'story', 'stories', 'adult', 'fiction', 'nsfw', 'mature',
    'good', 'interesting', 'short', 'long', 'chapter', 'part', 'text',
    'book', 'novel', 'tale', 'explicit', 'sex', 'sexy', 'hot', 'spicy',
  ];
  const bannedTags = new Set(
    (Array.isArray(prof.bannedTags) ? prof.bannedTags : defaultBanned)
      .map((t) => String(t || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const canonicalLowerMap = new Map<string, string>();
  for (const c of canonicalTags) canonicalLowerMap.set(c.toLowerCase(), c);

  const readDefMap = (raw: unknown, maxEntries = 200): Map<string, string> => {
    const out = new Map<string, string>();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    let count = 0;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (count >= maxEntries) break;
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const ck = String(k || '').trim().slice(0, 80);
      const cv = String(v || '').trim().slice(0, 280);
      if (ck && cv) {
        out.set(ck.toLowerCase(), cv);
        count++;
      }
    }
    return out;
  };

  const endingDefMap = readDefMap(prof.endingDefinitions, 60);
  const intensityDefMap = readDefMap(prof.intensityDefinitions, 30);
  const genreDefMap = readDefMap(prof.genreDefinitions, 80);
  const tagDefMap = readDefMap(prof.tagDefinitions, 220);

  const formatDefinedList = (items: string[], defs: Map<string, string>): string => {
    const lines: string[] = [];
    for (const item of items) {
      const def = defs.get(item.toLowerCase());
      if (def) lines.push(`  - "${item}": ${def}`);
    }
    return lines.join('\n');
  };

  const tagDefsBlock = formatDefinedList(canonicalTags, tagDefMap);
  const genreDefsBlock = formatDefinedList(canonicalGenres, genreDefMap);
  const intensityDefsBlock = formatDefinedList(canonicalIntensities, intensityDefMap);
  const endingDefsBlock = formatDefinedList(canonicalEndings, endingDefMap);

  const vocabRule =
    canonicalTags.length > 0
      ? strictMode
        ? `Pick tags EXCLUSIVELY from this exact approved list (copy spelling verbatim, do NOT invent new tags):\n${canonicalTags.join(', ')}`
        : `STRONGLY prefer exact tag names from this approved list (only invent a concise 1-3 word Title Case tag if an unmistakable central trope is missing):\n${canonicalTags.join(', ')}`
      : 'Keep each tag concise (1-3 words, Title Case), specific to adult fiction tropes, kinks, power dynamics, pairing, and roles.';

  const genresRule =
    canonicalGenres.length > 0
      ? strictGenres
        ? `Pick 1 to ${maxGenres} items for "genres" EXCLUSIVELY from: ${canonicalGenres.join(', ')}`
        : `Pick 1 to ${maxGenres} concise "genres", strongly preferring: ${canonicalGenres.join(', ')}`
      : `Pick 1 to ${maxGenres} concise genre/theme labels.`;

  const intensityRule =
    canonicalIntensities.length > 0
      ? strictIntensity
        ? `Pick ONE exact value for "intensity" EXCLUSIVELY from: ${canonicalIntensities.join(', ')}`
        : `Pick ONE concise value for "intensity", preferring: ${canonicalIntensities.join(', ')}`
      : `Pick ONE value for "intensity": Mild, Medium, or Intense.`;

  const endingRule =
    canonicalEndings.length > 0
      ? strictEnding
        ? `Pick ONE exact value for "endingType" EXCLUSIVELY from: ${canonicalEndings.join(', ')}`
        : `Pick ONE concise value for "endingType", preferring: ${canonicalEndings.join(', ')}`
      : `Pick ONE value for "endingType": Permanent, Free, HEA, Bad End, Death, or Open.`;

  const ac = attachRequestAbort(req, res);
  try {
    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature,
      systemPrompt: `You are a deterministic, precise archivist cataloging a private adult fiction and erotica library.
Be completely consistent across every story — NO random or filler tags, NO passing one-line mentions.
Always follow the USER'S EXACT DEFINITIONS below for what each label means in this archive.

RULES FOR "tags" (return ${minTags} to ${maxTags} tags if wantTags is true):
- Tag ONLY the central, unmistakable erotica tropes, kinks, fetishes, power dynamics, pairing, and roles genuinely central to the excerpts.
- Do NOT guess or hallucinate kinks not shown in the text.
- ${vocabRule}${tagDefsBlock ? `\n- EXACT TAG MEANINGS (follow strictly):\n${tagDefsBlock}` : ''}
- BANNED TAGS (never output): ${Array.from(bannedTags).slice(0, 40).join(', ')}.

RULES FOR "preview" (if wantPreview is true):
- ${previewStylePrompt || 'Write ONE short, complete, punchy spoiler-free sentence telling the entire premise: who the leads are, the setting/situation, and the main kink or dynamic.'}
- Hard length cap: STRICTLY ${previewMaxChars} characters or fewer so it NEVER gets truncated on a mobile card.
- MUST be a complete finished sentence ending with a period. NEVER use "...", "…", or cliffhanger dashes like "—and...".
- ZERO ending spoilers: NEVER reveal anything from the [ENDING] excerpt inside "preview".
- Match the language of the story (English, Arabic, or Chinese).

RULES FOR "genres" (if wantGenres is true):
- ${genresRule}${genreDefsBlock ? `\n- EXACT GENRE MEANINGS (follow strictly):\n${genreDefsBlock}` : ''}

RULES FOR "intensity" (if wantIntensity is true):
- ${intensityRule}${intensityDefsBlock ? `\n- EXACT INTENSITY MEANINGS (follow strictly):\n${intensityDefsBlock}` : ''}

RULES FOR "endingType" (if wantEnding is true, read the [ENDING] excerpt carefully):
- ${endingRule}${endingDefsBlock ? `\n- EXACT ENDING MEANINGS (follow strictly — do NOT guess randomly or default to "Open" unless it truly matches):\n${endingDefsBlock}` : ''}

${customPrompt ? `USER MASTER INSTRUCTIONS (HIGHEST PRIORITY):\n${customPrompt}\n` : ''}
Return ONLY strict valid JSON:
{"tags":["..."],"preview":"...","genres":["..."],"intensity":"...","endingType":"..."}`,
      userPrompt: `Title: ${String(title || 'Untitled').slice(0, 160)}
Author: ${String(author || 'Unknown').slice(0, 100)}
Existing tags: ${Array.isArray(existingTags) ? existingTags.slice(0, 15).join(', ') : 'None'}
wantTags: ${Boolean(wantTags)}
wantPreview: ${Boolean(wantPreview)}
wantGenres: ${Boolean(wantGenres)}
wantIntensity: ${Boolean(wantIntensity)}
wantEnding: ${Boolean(wantEnding)}

${combinedSample}`,
      maxTokens: 650,
      timeoutMs: 45000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(raw);

    // Helper for strict/flexible single-value canonical resolution
    const resolveFromList = (val: unknown, list: string[], strict: boolean): string | null => {
      const cleaned = String(val || '').trim().replace(/\s+/g, ' ');
      if (!cleaned) return null;
      const low = cleaned.toLowerCase();
      const norm = low.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
      for (const item of list) {
        const il = item.toLowerCase();
        const inorm = il.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
        if (il === low || inorm === norm) return item;
      }
      return strict && list.length > 0 ? null : cleaned.slice(0, 32);
    };

    // Deterministic canonicalization for tags
    const finalTags: string[] = [];
    const seen = new Set<string>();
    const rawTagsList = Array.isArray(parsed.tags) ? parsed.tags : [];
    for (const item of rawTagsList) {
      let tag = String(item || '').trim().replace(/^#+/, '').replace(/\s+/g, ' ');
      if (tag.length < 2 || tag.length > 40) continue;
      let low = tag.toLowerCase();
      if (bannedTags.has(low)) continue;
      if (aliasMap.has(low)) {
        tag = aliasMap.get(low)!;
        low = tag.toLowerCase();
        if (bannedTags.has(low)) continue;
      }
      if (canonicalLowerMap.has(low)) {
        tag = canonicalLowerMap.get(low)!;
      } else if (strictMode && canonicalTags.length > 0) {
        const norm = low.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
        let matched: string | null = null;
        for (const c of canonicalTags) {
          const cl = c.toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
          if (cl === norm || cl === `${norm}s` || `${cl}s` === norm) {
            matched = c;
            break;
          }
        }
        if (!matched) continue;
        tag = matched;
      }
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      finalTags.push(tag);
      if (finalTags.length >= maxTags) break;
    }

    const preview = wantPreview
      ? serverCleanCompletePreview(String(parsed.preview || ''), previewMaxChars + 18)
      : '';

    const finalGenres: string[] = [];
    if (wantGenres && Array.isArray(parsed.genres)) {
      const gSeen = new Set<string>();
      for (const g of parsed.genres) {
        const resolved = resolveFromList(g, canonicalGenres, strictGenres);
        if (!resolved) continue;
        const gk = resolved.toLowerCase();
        if (gSeen.has(gk)) continue;
        gSeen.add(gk);
        finalGenres.push(resolved);
        if (finalGenres.length >= maxGenres) break;
      }
    }

    const intensity = wantIntensity
      ? resolveFromList(parsed.intensity, canonicalIntensities, strictIntensity)
      : null;

    const endingIdByLabel: Record<string, string> = {
      permanent: 'permanent',
      free: 'free',
      hea: 'hea',
      'bad end': 'bad_end',
      bad_end: 'bad_end',
      'bad ending': 'bad_end',
      death: 'death',
      open: 'open',
      'open ending': 'open',
    };
    let endingType: string | null = null;
    if (wantEnding) {
      const rawEnd = resolveFromList(parsed.endingType, canonicalEndings, strictEnding);
      if (rawEnd) {
        endingType = endingIdByLabel[rawEnd.toLowerCase()] || rawEnd;
      }
    }

    return res.json({ tags: finalTags, preview, genres: finalGenres, intensity, endingType });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Auto-tagging failed.',
    });
  }
});

// Explicit user-action batch AI Fingerprinter for deep sequel/chapter discovery across huge libraries
app.post('/api/ai/series-fingerprint', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    stories = [],
  } = req.body || {};

  if (!Array.isArray(stories) || stories.length === 0) {
    return res.status(400).json({ error: 'Stories batch is required.' });
  }

  const batch = stories.slice(0, 12).map((s: Record<string, unknown>, i: number) => ({
    idx: i + 1,
    id: String(s.id || ''),
    title: String(s.title || 'Untitled').slice(0, 130),
    author: String(s.author || '').slice(0, 70),
    preview: String(s.preview || '').slice(0, 180),
    opening: String(s.opening || '').slice(0, 950),
    ending: String(s.ending || '').slice(0, 850),
  })).filter((s) => s.id);

  if (batch.length === 0) {
    return res.status(400).json({ error: 'No valid story entries supplied.' });
  }

  const formatted = batch
    .map(
      (s) =>
        `[${s.idx}] id="${s.id}" | Title: ${s.title}${s.author ? ` | Author: ${s.author}` : ''}${s.preview ? `\nSummary: ${s.preview}` : ''}\nOPENING: ${s.opening}\nENDING: ${s.ending}`
    )
    .join('\n\n---\n\n');

  const ac = attachRequestAbort(req, res);
  try {
    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature: 0,
      systemPrompt: `You extract compact narrative fingerprints so a library scanner can later find hidden sequels, chapters, and multi-part stories EVEN when titles have NO "Part 1 / Part 2" indicators.
For EACH story in the batch, return:
- "id": exact id string copied verbatim
- "characters": up to 6 distinct named characters/nicknames (proper nouns only, NO generic roles like "Mom" unless it's the only identifier)
- "setting": concise 2-5 word main setting (e.g. "Law firm office", "Blackwood boarding school")
- "plotHook": 1 crisp sentence describing the ongoing scenario/conflict
- "endsOpen": true if the ending leaves the plot unresolved/mid-arc/open for continuation
- "startsAsContinuation": true if the opening jumps into an ongoing relationship/event/recap implying a previous chapter
- "linkClues": up to 4 distinctive rare nouns, fictional names, objects, clubs, places, or rules (e.g. "The Pen", "Room 402", "Mistress Claire's contract")

Return ONLY strict valid JSON:
{"fingerprints":[{"id":"...","characters":["..."],"setting":"...","plotHook":"...","endsOpen":false,"startsAsContinuation":false,"linkClues":["..."]}]}`,
      userPrompt: `Extract fingerprints for all ${batch.length} stories:\n\n${formatted}`,
      maxTokens: 2200,
      timeoutMs: 75000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(raw);
    const list = Array.isArray(parsed.fingerprints) ? parsed.fingerprints : [];
    const now = Date.now();
    const fingerprints = list
      .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object' && f.id))
      .map((f) => ({
        id: String(f.id),
        characters: Array.isArray(f.characters)
          ? f.characters.map((c) => String(c || '').trim()).filter((c) => c.length >= 2 && c.length <= 40).slice(0, 6)
          : [],
        setting: String(f.setting || '').trim().slice(0, 80),
        plotHook: String(f.plotHook || '').trim().slice(0, 220),
        endsOpen: Boolean(f.endsOpen),
        startsAsContinuation: Boolean(f.startsAsContinuation),
        linkClues: Array.isArray(f.linkClues)
          ? f.linkClues.map((c) => String(c || '').trim()).filter((c) => c.length >= 2 && c.length <= 50).slice(0, 4)
          : [],
        fingerprintedAt: now,
      }));

    return res.json({ fingerprints });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Story fingerprinting failed.',
    });
  }
});

// Explicit user-action deep AI batch series/sequel discovery (reads a cluster of stories together)
app.post('/api/ai/discover-series', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    stories = [],
  } = req.body || {};

  if (!Array.isArray(stories) || stories.length < 2) {
    return res.status(400).json({ error: 'At least 2 stories are required.' });
  }

  const dossiers = stories
    .slice(0, 24)
    .map((s: Record<string, unknown>, i: number) => ({
      idx: i + 1,
      id: String(s.id || ''),
      title: String(s.title || 'Untitled').slice(0, 140),
      author: String(s.author || '').slice(0, 80),
      url: String(s.url || '').slice(0, 120),
      characters: Array.isArray(s.characters) ? s.characters.slice(0, 6).map(String) : [],
      setting: String(s.setting || '').slice(0, 80),
      plotHook: String(s.plotHook || '').slice(0, 200),
      linkClues: Array.isArray(s.linkClues) ? s.linkClues.slice(0, 4).map(String) : [],
      endsOpen: Boolean(s.endsOpen),
      startsAsContinuation: Boolean(s.startsAsContinuation),
      opening: String(s.opening || '').slice(0, 480),
      ending: String(s.ending || '').slice(0, 480),
    }))
    .filter((s) => s.id);

  const validIds = new Set(dossiers.map((d) => d.id));
  const formatted = dossiers
    .map((d) => {
      const meta = [
        `[${d.idx}] id="${d.id}"`,
        `Title: ${d.title}`,
        d.author ? `Author: ${d.author}` : '',
        d.url ? `URL: ${d.url}` : '',
        d.characters.length ? `Characters: ${d.characters.join(', ')}` : '',
        d.setting ? `Setting: ${d.setting}` : '',
        d.linkClues.length ? `Clues: ${d.linkClues.join(', ')}` : '',
        d.endsOpen ? 'EndsOpen: YES' : '',
        d.startsAsContinuation ? 'StartsAsContinuation: YES' : '',
      ]
        .filter(Boolean)
        .join(' | ');
      const hook = d.plotHook ? `\nHook: ${d.plotHook}` : '';
      return `${meta}${hook}\nOpening: ${d.opening}\nEnding: ${d.ending}`;
    })
    .join('\n\n====================\n\n');

  const ac = attachRequestAbort(req, res);
  try {
    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature: 0,
      systemPrompt: `You are an expert literary detective scanning a personal fiction archive to discover HIDDEN multi-part stories, sequels, chapters, and alternate-POV continuations — EVEN when titles have NO "Part 1 / Part 2 / Chapter" numbers and even if authors are missing or formatted differently.

CRITICAL ACCURACY RULES:
- ONLY group stories together if they genuinely belong to the SAME continuous story world/plot (same specific protagonists + ongoing events, direct ending->opening pickup, shared unique fictional object/location/contract, or alternate POV of the exact same events).
- DO NOT group unrelated stories just because they share the same kink, fetish, trope, or generic name (like two unrelated stories both having a character named "Sarah" or "Emma").
- If unsure, OMIT the group rather than creating a false link!
- Order every group's members in exact chronological reading order (1, 2, 3...).
- Confidence 0-100: only include groups with confidence >= 72.
- Give each group a clean, descriptive "seriesTitle" and a concise 1-sentence "reason" explaining the concrete evidence (e.g., "Both follow Maya and Derek after the hotel contract; B opens the morning after A's ending").

Return ONLY strict valid JSON:
{"groups":[{"seriesTitle":"...","confidence":92,"reason":"...","members":[{"storyId":"...","order":1,"label":"Part 1"}]}]}`,
      userPrompt: `Analyze these ${dossiers.length} stories together and group ONLY genuine multi-part / sequel / chapter chains:\n\n${formatted}`,
      maxTokens: 2000,
      timeoutMs: 80000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(raw);
    const rawGroups = Array.isArray(parsed.groups) ? parsed.groups : [];
    const groups = rawGroups
      .filter((g): g is Record<string, unknown> => Boolean(g && typeof g === 'object'))
      .map((g) => {
        const confidence = Math.max(0, Math.min(100, Number(g.confidence) || 0));
        const seenMember = new Set<string>();
        const members = (Array.isArray(g.members) ? g.members : [])
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m, idx) => ({
            storyId: String(m.storyId || ''),
            order: Number(m.order) || idx + 1,
            label: String(m.label || `Part ${idx + 1}`).trim().slice(0, 28),
          }))
          .filter((m) => validIds.has(m.storyId) && !seenMember.has(m.storyId) && (seenMember.add(m.storyId), true))
          .sort((a, b) => a.order - b.order);

        return {
          seriesTitle: String(g.seriesTitle || 'Untitled Series').trim().slice(0, 120),
          confidence,
          reason: String(g.reason || '').trim().slice(0, 260),
          members,
        };
      })
      .filter((g) => g.confidence >= 72 && g.members.length >= 2);

    return res.json({ groups });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Series discovery failed.',
    });
  }
});

// Explicit user-action series continuation verifier (checks whether Story B directly continues Story A)
app.post('/api/ai/verify-series', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    storyA = {},
    storyB = {},
  } = req.body || {};

  if (!storyA?.title || !storyB?.title) {
    return res.status(400).json({ error: 'Both storyA and storyB are required.' });
  }

  const ac = attachRequestAbort(req, res);
  try {
    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature: 0,
      systemPrompt: `You determine with HIGH PRECISION whether Story B is a direct sequel or next part of Story A in a fiction archive.
Only answer true if BOTH stories clearly share the same specific characters, ongoing plot, or setting continuity.
If they merely share a trope/kink or are unrelated, answer false.
Also specify which story comes first ("A_FIRST" or "B_FIRST" or "UNKNOWN") and a short seriesTitle if connected.
Return ONLY valid JSON:
{"sameSeries":true,"confidence":90,"order":"A_FIRST","seriesTitle":"...","reason":"..."}`,
      userPrompt: `STORY A:
Title: ${String(storyA.title || '').slice(0, 140)}
Author: ${String(storyA.author || 'Unknown').slice(0, 80)}
Opening: ${String(storyA.opening || '').slice(0, 700)}
Ending: ${String(storyA.ending || '').slice(0, 900)}

STORY B:
Title: ${String(storyB.title || '').slice(0, 140)}
Author: ${String(storyB.author || 'Unknown').slice(0, 80)}
Opening: ${String(storyB.opening || '').slice(0, 900)}
Ending: ${String(storyB.ending || '').slice(0, 700)}`,
      maxTokens: 350,
      timeoutMs: 30000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(raw);
    const confidence = Math.max(0, Math.min(100, Number(parsed.confidence) || 0));
    const orderRaw = String(parsed.order || 'UNKNOWN').toUpperCase();
    const order = orderRaw === 'A_FIRST' || orderRaw === 'B_FIRST' ? orderRaw : 'UNKNOWN';
    return res.json({
      sameSeries: Boolean(parsed.sameSeries) && confidence >= 75,
      confidence,
      order,
      seriesTitle: String(parsed.seriesTitle || '').trim().slice(0, 120),
      reason: String(parsed.reason || '').trim().slice(0, 200),
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Series verification failed.',
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`The Archivist server running on http://localhost:${PORT}`);
  });
}

startServer();
