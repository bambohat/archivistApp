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

app.use(express.json({ limit: '50mb' }));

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
  // Only fall back to reasoning content if it actually contains a JSON object;
  // otherwise returning plain thoughts hides token exhaustion as "invalid JSON".
  if (typeof reasoning === 'string' && reasoning.includes('{') && reasoning.includes('}')) {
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
    maxTokens = 4096,
    timeoutMs = 180000,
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
    const buildBody = (includeResponseFormat: boolean) =>
      JSON.stringify({
        model: (model || 'gpt-4o-mini').trim(),
        temperature,
        max_tokens: maxTokens,
        stream: false,
        ...(includeResponseFormat ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      });

    let resp = await fetch(endpoint, {
      method: 'POST',
      signal,
      headers,
      body: buildBody(jsonMode && !isOllama),
    });
    let rawText = await resp.text();

    // Some OpenAI-compatible models/providers reject response_format with HTTP 400; retry cleanly without it
    if (
      !resp.ok &&
      jsonMode &&
      !isOllama &&
      resp.status === 400 &&
      /response_format|json_object|unsupported|not supported|invalid.*format/i.test(rawText)
    ) {
      resp = await fetch(endpoint, {
        method: 'POST',
        signal,
        headers,
        body: buildBody(false),
      });
      rawText = await resp.text();
    }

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

function repairLooseJson(input: string): string {
  // Replace raw unescaped control chars/newlines inside JSON strings & trailing commas
  let out = input
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');

  // Escape literal newlines/tabs inside quoted strings
  let inStr = false;
  let escaped = false;
  let rebuilt = '';
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (escaped) {
      rebuilt += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      rebuilt += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      rebuilt += ch;
      continue;
    }
    if (inStr && (ch === '\n' || ch === '\r')) {
      rebuilt += ' ';
      continue;
    }
    if (inStr && ch === '\t') {
      rebuilt += ' ';
      continue;
    }
    rebuilt += ch;
  }
  return rebuilt;
}

function tryParseObject(text: string): Record<string, unknown> | null {
  const attempts = [text, repairLooseJson(text)];
  for (const cand of attempts) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next
    }
  }
  return null;
}

function extractJSON(raw: string): Record<string, unknown> {
  const withoutThinking = stripThinkingBlocks(raw);
  const trimmed = withoutThinking.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced ? fenced[1].trim() : '', trimmed, raw.trim()].filter(Boolean);

  for (const candidate of candidates) {
    const direct = tryParseObject(candidate);
    if (direct) return direct;

    // Try extracting the outermost {...} object
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      const sliced = tryParseObject(candidate.slice(start, end + 1));
      if (sliced) return sliced;
    }

    // Try scanning from the last '{' backwards in case model wrote prose containing braces before JSON
    if (end !== -1) {
      let searchFrom = end;
      let tries = 0;
      while (tries < 6) {
        const prevOpen = candidate.lastIndexOf('{', searchFrom - 1);
        if (prevOpen === -1) break;
        const attempt = tryParseObject(candidate.slice(prevOpen, end + 1));
        if (attempt) return attempt;
        searchFrom = prevOpen;
        tries++;
      }
    }

    // Last resort: auto-close a slightly truncated JSON object (missing closing quote/bracket/brace)
    if (start !== -1 && (end === -1 || end < start)) {
      const tail = repairLooseJson(candidate.slice(start)).replace(/,\s*$/, '');
      const closes = ['"}', '"]}', '}', ']}'];
      for (const suffix of closes) {
        const closed = tryParseObject(tail + suffix);
        if (closed) return closed;
      }
    }
  }

  const snippet = (withoutThinking || raw)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  throw new Error(
    snippet
      ? `AI did not return valid JSON (got: "${snippet}${snippet.length >= 140 ? '…' : ''}").`
      : 'AI response was empty (no JSON returned). Try a non-reasoning model or increase output limit.'
  );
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
          `--- ${ch.title || `Chapter ${idx + 1}`} ---\n${String(ch.content || '').slice(0, 200000)}`
      )
      .join('\n\n')
      .slice(0, 400000);

    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      systemPrompt:
        'You are a literary archivist creating detailed reading notes. Summarize the key events, characters introduced or developed, tone/mood shifts, and unresolved threads in clear bullet points. No preamble.',
      userPrompt: `Story: ${title}\nSection: ${batchLabel}\n\n${batchText}`,
      maxTokens: 6000,
      timeoutMs: 180000,
      externalSignal: ac.signal,
    });

    const digest = stripThinkingBlocks(raw).slice(0, 12000);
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
        .join('\n\n')}`.slice(0, 450000);
    } else {
      sourceMaterial = `Story Title: ${title}\nTotal Chapters: ${chaptersProcessed}\n\n${chapters
        .map(
          (ch: { title?: string; content?: string }, i: number) =>
            `--- ${ch.title || `Chapter ${i + 1}`} ---\n${String(ch.content || '').slice(0, 200000)}`
        )
        .join('\n\n')}`.slice(0, 450000);
    }

    const rawResult = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      systemPrompt,
      userPrompt: `Analyze the following text and respond in the same language as the story where natural (keep JSON keys in English):\n\n${sourceMaterial}`,
      maxTokens: 12000,
      timeoutMs: 210000,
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
      maxTokens: 3000,
      timeoutMs: 90000,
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
    const safeCandidates = candidates.slice(0, 20).map(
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
            ? c.passages.slice(0, 6).map((p) => ({
                chapterIndex: Number(p.chapterIndex) || 0,
                chapterTitle: String(p.chapterTitle || 'Section').slice(0, 120),
                text: String(p.text || '').slice(0, 1600),
              }))
            : [
                {
                  chapterIndex: 0,
                  chapterTitle: String(c.chapterTitle || 'Section').slice(0, 120),
                  text: String(c.snippet || '').slice(0, 2000),
                },
              ];

        return {
          idx: i + 1,
          storyId: String(c.storyId || ''),
          title: String(c.title || 'Untitled').slice(0, 160),
          tags: Array.isArray(c.tags) ? c.tags.slice(0, 12).map(String) : [],
          storyIntel: String(c.storyIntel || '').slice(0, 3000),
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
      maxTokens: 4096,
      timeoutMs: 120000,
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
    fullText = '',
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
  if (typeof fullText === 'string' && fullText.trim()) {
    sampleParts.push(
      `[FULL STORY${wantEnding ? ' — use the ending ONLY to determine endingType, NEVER spoil the ending in preview' : ''}]\n${fullText.trim().slice(0, 450000)}`
    );
  } else {
    if (opening) sampleParts.push(`[OPENING]\n${String(opening).slice(0, 150000)}`);
    if (middle) sampleParts.push(`[MIDDLE]\n${String(middle).slice(0, 120000)}`);
    if (later) sampleParts.push(`[LATER SCENE]\n${String(later).slice(0, 100000)}`);
    if (ending && wantEnding) sampleParts.push(`[ENDING — USE ONLY TO DETERMINE endingType, NEVER SPOIL THIS IN preview]\n${String(ending).slice(0, 120000)}`);
  }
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

  const customPrompt = String(prof.customPrompt || '').trim().slice(0, 8000);
  const previewStylePrompt = String(prof.previewStylePrompt || '').trim().slice(0, 2000);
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

  const systemPrompt = `You are a deterministic, precise archivist cataloging a private adult fiction and erotica library.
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
Return ONLY strict valid JSON (no commentary, no markdown fences, no trailing commas):
{"tags":["..."],"preview":"...","genres":["..."],"intensity":"...","endingType":"..."}`;

  const userPrompt = `Title: ${String(title || 'Untitled').slice(0, 240)}
Author: ${String(author || 'Unknown').slice(0, 160)}
Existing tags: ${Array.isArray(existingTags) ? existingTags.slice(0, 40).join(', ') : 'None'}
wantTags: ${Boolean(wantTags)}
wantPreview: ${Boolean(wantPreview)}
wantGenres: ${Boolean(wantGenres)}
wantIntensity: ${Boolean(wantIntensity)}
wantEnding: ${Boolean(wantEnding)}

${combinedSample}`;

  const ac = attachRequestAbort(req, res);
  try {
    let parsed: Record<string, unknown> | null = null;
    let lastParseErr: Error | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await callConfiguredProvider({
        provider,
        baseUrl,
        apiKey,
        model,
        temperature: attempt === 0 ? temperature : 0,
        systemPrompt:
          attempt === 0
            ? systemPrompt
            : `${systemPrompt}\n\nIMPORTANT: Your previous reply was not valid JSON. Output ONLY a single raw JSON object starting with { and ending with }.`,
        userPrompt,
        maxTokens: attempt === 0 ? 4096 : 6144,
        timeoutMs: 180000,
        externalSignal: ac.signal,
        jsonMode: true,
      });

      try {
        parsed = extractJSON(raw);
        break;
      } catch (parseErr) {
        lastParseErr = parseErr instanceof Error ? parseErr : new Error('Invalid JSON');
        if (ac.signal.aborted || attempt === 1) throw lastParseErr;
      }
    }

    if (!parsed) throw lastParseErr || new Error('AI response did not contain valid JSON.');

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

// Surgical targeted tag/genre/intensity/ending delta scanner (never touches unrelated metadata)
app.post('/api/ai/targeted-tags', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    title = '',
    author = '',
    fullText = '',
    opening = '',
    middle = '',
    later = '',
    ending = '',
    addTargets = {},
    verifyRemoveTargets = {},
    definitions = {},
    customInstructions = '',
    existingTags = [],
    existingGenres = [],
    existingIntensity = null,
    existingEnding = null,
    temperature = 0,
  } = req.body || {};

  const cleanTargetList = (arr: unknown, limit = 120): string[] => {
    if (!Array.isArray(arr)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of arr) {
      const s = String(raw || '').trim().replace(/^#+/, '').replace(/\s+/g, ' ');
      if (!s || s.length > 60) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= limit) break;
    }
    return out;
  };

  const addObj = addTargets && typeof addTargets === 'object' ? (addTargets as Record<string, unknown>) : {};
  const remObj =
    verifyRemoveTargets && typeof verifyRemoveTargets === 'object'
      ? (verifyRemoveTargets as Record<string, unknown>)
      : {};
  const defObj = definitions && typeof definitions === 'object' ? (definitions as Record<string, unknown>) : {};

  const addTagsList = cleanTargetList(addObj.tags, 120);
  const addGenresList = cleanTargetList(addObj.genres, 60);
  const addIntensitiesList = cleanTargetList(addObj.intensities, 20);
  const addEndingsList = cleanTargetList(addObj.endings, 20);

  const remTagsList = cleanTargetList(remObj.tags, 120);
  const remGenresList = cleanTargetList(remObj.genres, 60);
  const remIntensitiesList = cleanTargetList(remObj.intensities, 20);
  const remEndingsList = cleanTargetList(remObj.endings, 20);

  const hasAnyAdd =
    addTagsList.length > 0 ||
    addGenresList.length > 0 ||
    addIntensitiesList.length > 0 ||
    addEndingsList.length > 0;
  const hasAnyRem =
    remTagsList.length > 0 ||
    remGenresList.length > 0 ||
    remIntensitiesList.length > 0 ||
    remEndingsList.length > 0;

  if (!hasAnyAdd && !hasAnyRem) {
    return res.status(400).json({ error: 'At least one target tag, genre, intensity, or ending is required.' });
  }

  const sampleParts: string[] = [];
  if (typeof fullText === 'string' && fullText.trim()) {
    sampleParts.push(`[FULL STORY]\n${fullText.trim().slice(0, 450000)}`);
  } else {
    if (opening) sampleParts.push(`[OPENING]\n${String(opening).slice(0, 150000)}`);
    if (middle) sampleParts.push(`[MIDDLE]\n${String(middle).slice(0, 120000)}`);
    if (later) sampleParts.push(`[LATER SCENE]\n${String(later).slice(0, 100000)}`);
    if (ending) sampleParts.push(`[ENDING]\n${String(ending).slice(0, 120000)}`);
  }
  const combinedSample = sampleParts.join('\n\n').trim();
  if (!combinedSample) {
    return res.status(400).json({ error: 'Story text is required.' });
  }

  const readDefs = (raw: unknown): Map<string, string> => {
    const map = new Map<string, string>();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return map;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const key = String(k || '').trim().toLowerCase();
      const val = String(v || '').trim().slice(0, 400);
      if (key && val) map.set(key, val);
    }
    return map;
  };

  const tagDefs = readDefs(defObj.tags);
  const genreDefs = readDefs(defObj.genres);
  const intensityDefs = readDefs(defObj.intensities);
  const endingDefs = readDefs(defObj.endings);

  const formatBulletList = (items: string[], defs: Map<string, string>) =>
    items
      .map((item) => {
        const d = defs.get(item.toLowerCase());
        return d ? `- "${item}": ${d}` : `- "${item}"`;
      })
      .join('\n');

  const safeTemp =
    typeof temperature === 'number' && Number.isFinite(temperature)
      ? Math.max(0, Math.min(1, temperature))
      : 0;

  const extraInstructions = String(customInstructions || '').trim().slice(0, 4000);

  const sections: string[] = [];
  if (addTagsList.length > 0) {
    sections.push(
      `CANDIDATE TAGS TO ADD (include in "addTags" ONLY those that genuinely and clearly appear as a real element/fetish/trope/act/dynamic in the story — copy spelling verbatim):\n${formatBulletList(addTagsList, tagDefs)}`
    );
  }
  if (addGenresList.length > 0) {
    sections.push(
      `CANDIDATE GENRES TO ADD (include in "addGenres" ONLY those that truly fit — copy spelling verbatim):\n${formatBulletList(addGenresList, genreDefs)}`
    );
  }
  if (addIntensitiesList.length > 0) {
    sections.push(
      `CANDIDATE INTENSITY TO SET (pick AT MOST ONE exact value for "addIntensity" if it clearly fits the story, otherwise null):\n${formatBulletList(addIntensitiesList, intensityDefs)}`
    );
  }
  if (addEndingsList.length > 0) {
    sections.push(
      `CANDIDATE ENDING TYPE TO SET (read the ending carefully; pick AT MOST ONE exact value for "addEnding" if it clearly matches the actual ending, otherwise null):\n${formatBulletList(addEndingsList, endingDefs)}`
    );
  }
  if (remTagsList.length > 0) {
    sections.push(
      `TAGS TO AUDIT FOR REMOVAL (currently on this story; include in "removeTags" ONLY those that do NOT genuinely belong in this story — keep any that truly apply!):\n${formatBulletList(remTagsList, tagDefs)}`
    );
  }
  if (remGenresList.length > 0) {
    sections.push(
      `GENRES TO AUDIT FOR REMOVAL (currently on this story; include in "removeGenres" ONLY those that do NOT truly fit):\n${formatBulletList(remGenresList, genreDefs)}`
    );
  }
  if (remIntensitiesList.length > 0) {
    sections.push(
      `CURRENT INTENSITY TO AUDIT (current="${String(existingIntensity || '')}"; set "clearIntensity": true ONLY if it does NOT accurately describe this story's intensity):\n${formatBulletList(remIntensitiesList, intensityDefs)}`
    );
  }
  if (remEndingsList.length > 0) {
    sections.push(
      `CURRENT ENDING TYPE TO AUDIT (current="${String(existingEnding || '')}"; set "clearEnding": true ONLY if it does NOT match how this story actually ends):\n${formatBulletList(remEndingsList, endingDefs)}`
    );
  }

  const systemPrompt = `You are a surgical, deterministic archivist auditing a private adult fiction library for a SPECIFIC checklist of labels.
DO NOT invent, rename, re-tag, or modify anything outside the exact lists provided below.
Be completely accurate and honest — do NOT hallucinate missing tropes, and do NOT skip a trope that genuinely happens in the story (even if spelled differently in prose, e.g. synonyms or explicit descriptions of the act).
Ignore passing one-word jokes; match when the act, dynamic, fetish, genre, intensity, or ending genuinely occurs in the story.

${sections.join('\n\n')}

${extraInstructions ? `USER EXTRA RULES (HIGH PRIORITY):\n${extraInstructions}\n` : ''}
Return ONLY strict valid JSON (no markdown fences, no commentary):
{"addTags":[],"addGenres":[],"addIntensity":null,"addEnding":null,"removeTags":[],"removeGenres":[],"clearIntensity":false,"clearEnding":false}`;

  const userPrompt = `Title: ${String(title || 'Untitled').slice(0, 240)}
Author: ${String(author || 'Unknown').slice(0, 160)}
Current tags (for context only — do NOT repeat them in addTags): ${Array.isArray(existingTags) ? existingTags.slice(0, 50).join(', ') : 'None'}
Current genres: ${Array.isArray(existingGenres) ? existingGenres.slice(0, 20).join(', ') : 'None'}
Current intensity: ${existingIntensity || 'None'}
Current ending: ${existingEnding || 'None'}

${combinedSample}`;

  // Strict allowlist resolver so the AI can NEVER add/remove anything outside user's requested list
  const resolveAllowlistArray = (raw: unknown, allowlist: string[]): string[] => {
    if (!Array.isArray(raw) || allowlist.length === 0) return [];
    const lookup = new Map<string, string>();
    const normLookup = new Map<string, string>();
    for (const item of allowlist) {
      const low = item.toLowerCase();
      lookup.set(low, item);
      normLookup.set(low.replace(/[-_]/g, ' ').replace(/\s+/g, ' '), item);
    }
    const out: string[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
      const s = String(entry || '').trim().replace(/^#+/, '').replace(/\s+/g, ' ');
      if (!s) continue;
      const low = s.toLowerCase();
      const norm = low.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
      const matched =
        lookup.get(low) ||
        normLookup.get(norm) ||
        normLookup.get(norm.replace(/s$/, '')) ||
        normLookup.get(`${norm}s`);
      if (matched && !seen.has(matched.toLowerCase())) {
        seen.add(matched.toLowerCase());
        out.push(matched);
      }
    }
    return out;
  };

  const resolveAllowlistSingle = (raw: unknown, allowlist: string[]): string | null => {
    if (!raw || allowlist.length === 0) return null;
    const arr = resolveAllowlistArray([raw], allowlist);
    return arr[0] || null;
  };

  const ac = attachRequestAbort(req, res);
  try {
    let parsed: Record<string, unknown> | null = null;
    let lastParseErr: Error | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await callConfiguredProvider({
        provider,
        baseUrl,
        apiKey,
        model,
        temperature: attempt === 0 ? safeTemp : 0,
        systemPrompt:
          attempt === 0
            ? systemPrompt
            : `${systemPrompt}\n\nIMPORTANT: Your previous reply was not valid JSON. Output ONLY a single raw JSON object starting with { and ending with }.`,
        userPrompt,
        maxTokens: attempt === 0 ? 2048 : 3072,
        timeoutMs: 180000,
        externalSignal: ac.signal,
        jsonMode: true,
      });

      try {
        parsed = extractJSON(raw);
        break;
      } catch (parseErr) {
        lastParseErr = parseErr instanceof Error ? parseErr : new Error('Invalid JSON');
        if (ac.signal.aborted || attempt === 1) throw lastParseErr;
      }
    }

    if (!parsed) throw lastParseErr || new Error('AI response did not contain valid JSON.');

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

    const rawAddEnding = resolveAllowlistSingle(parsed.addEnding, addEndingsList);
    const addEnding = rawAddEnding ? endingIdByLabel[rawAddEnding.toLowerCase()] || rawAddEnding : null;

    return res.json({
      addTags: resolveAllowlistArray(parsed.addTags, addTagsList),
      addGenres: resolveAllowlistArray(parsed.addGenres, addGenresList),
      addIntensity: resolveAllowlistSingle(parsed.addIntensity, addIntensitiesList),
      addEnding,
      removeTags: resolveAllowlistArray(parsed.removeTags, remTagsList),
      removeGenres: resolveAllowlistArray(parsed.removeGenres, remGenresList),
      clearIntensity: remIntensitiesList.length > 0 ? Boolean(parsed.clearIntensity) : false,
      clearEnding: remEndingsList.length > 0 ? Boolean(parsed.clearEnding) : false,
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Targeted scan failed.',
    });
  }
});

// ============================================================================
// SERVER-SIDE BACKGROUND JOB RUNNER (Bulk Auto-Tag & Targeted Add/Rem)
// Keeps scanning in Node.js even if the mobile screen locks or app closes.
// ============================================================================
type BgJobKind = 'autotag' | 'targeted';
type BgJobStatus = 'uploading' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error';

interface BgJobQueueItem {
  storyId: string;
  title: string;
  author: string;
  payload: Record<string, unknown>;
}

interface BgJobResultItem {
  seq: number;
  storyId: string;
  title: string;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
  finishedAt: number;
}

interface BgJob {
  id: string;
  kind: BgJobKind;
  label: string;
  status: BgJobStatus;
  aiConfig: {
    provider: string;
    baseUrl: string;
    apiKey: string;
    model: string;
  };
  sharedConfig: Record<string, unknown>;
  concurrency: number;
  totalExpected: number;
  enqueuedCount: number;
  uploadComplete: boolean;
  queue: BgJobQueueItem[];
  activeControllers: Map<string, { title: string; ac: AbortController }>;
  workersRunning: number;
  results: BgJobResultItem[];
  doneCount: number;
  okCount: number;
  errorCount: number;
  consecutiveErrors: number;
  lastError: string | null;
  autoPausedReason: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  meta: Record<string, unknown>;
}

const bgJobs = new Map<string, BgJob>();

function pruneOldBgJobs() {
  const now = Date.now();
  const finished: BgJob[] = [];
  for (const job of bgJobs.values()) {
    if (job.status === 'completed' || job.status === 'cancelled' || job.status === 'error') {
      finished.push(job);
    }
  }
  finished.sort((a, b) => (b.finishedAt || b.updatedAt) - (a.finishedAt || a.updatedAt));
  for (let i = 0; i < finished.length; i++) {
    const j = finished[i];
    if (i >= 10 || (i >= 4 && now - (j.finishedAt || j.updatedAt) > 6 * 3600 * 1000)) {
      bgJobs.delete(j.id);
    }
  }
}

function summarizeBgJob(job: BgJob) {
  return {
    id: job.id,
    kind: job.kind,
    label: job.label,
    status: job.status,
    concurrency: job.concurrency,
    totalExpected: Math.max(job.totalExpected, job.enqueuedCount),
    enqueuedCount: job.enqueuedCount,
    remainingCount: job.queue.length + job.activeControllers.size,
    uploadComplete: job.uploadComplete,
    doneCount: job.doneCount,
    okCount: job.okCount,
    errorCount: job.errorCount,
    currentTitles: Array.from(job.activeControllers.values()).map((x) => x.title),
    lastError: job.lastError,
    autoPausedReason: job.autoPausedReason,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
    resultCount: job.results.length,
    meta: job.meta,
  };
}

function finalizeJobIfDone(job: BgJob) {
  if (job.status === 'cancelled' || job.status === 'paused') return;
  if (job.uploadComplete && job.queue.length === 0 && job.activeControllers.size === 0) {
    job.status = 'completed';
    job.finishedAt = Date.now();
    job.updatedAt = job.finishedAt;
    job.aiConfig.apiKey = '';
    job.queue = [];
    pruneOldBgJobs();
  }
}

async function runBgJobItem(job: BgJob, item: BgJobQueueItem) {
  const ac = new AbortController();
  job.activeControllers.set(item.storyId, { title: item.title, ac });
  job.updatedAt = Date.now();

  const endpoint = job.kind === 'autotag' ? '/api/ai/autotag' : '/api/ai/targeted-tags';
  const bodyObj = {
    ...job.sharedConfig,
    ...item.payload,
    provider: job.aiConfig.provider,
    baseUrl: job.aiConfig.baseUrl,
    apiKey: job.aiConfig.apiKey,
    model: job.aiConfig.model,
    title: item.title,
    author: item.author,
  };
  const bodyJson = JSON.stringify(bodyObj);

  let ok = false;
  let data: Record<string, unknown> | undefined;
  let errMsg: string | undefined;

  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (job.status !== 'running' && job.status !== 'uploading') {
        // Paused or cancelled mid-flight: re-queue if paused so nothing is lost
        if (job.status === 'paused') {
          job.queue.unshift(item);
        }
        return;
      }

      try {
        const resp = await fetch(`http://127.0.0.1:${PORT}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ac.signal,
          body: bodyJson,
        });
        const rawText = await resp.text();
        let parsed: Record<string, unknown> = {};
        try {
          parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
        } catch {
          throw new Error(
            resp.ok
              ? 'Server returned an unexpected non-JSON response.'
              : `HTTP ${resp.status}: ${rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || 'Request failed.'}`
          );
        }

        if (!resp.ok) {
          const msg = String(parsed.error || `AI request failed (HTTP ${resp.status}).`);
          const transient = resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504;
          if (transient && attempt === 0 && (job.status === 'running' || job.status === 'uploading')) {
            await new Promise((r) => setTimeout(r, resp.status === 429 ? 2500 : 1200));
            continue;
          }
          throw new Error(msg);
        }

        ok = true;
        data = parsed;
        break;
      } catch (err) {
        if (ac.signal.aborted) {
          if ((job.status as BgJobStatus) === 'paused') {
            job.queue.unshift(item);
          }
          return;
        }
        const msg = err instanceof Error ? err.message : 'Request failed.';
        if (attempt === 0 && /fetch|network|reset|timeout|ECONNRESET|ETIMEDOUT/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        errMsg = msg;
        break;
      }
    }

    if (job.status === 'cancelled') return;

    const now = Date.now();
    const seq = job.results.length;
    job.results.push({
      seq,
      storyId: item.storyId,
      title: item.title,
      ok,
      ...(ok && data ? { data } : {}),
      ...(!ok && errMsg ? { error: errMsg } : {}),
      finishedAt: now,
    });
    job.doneCount++;
    job.updatedAt = now;

    if (ok) {
      job.okCount++;
      job.consecutiveErrors = 0;
    } else {
      job.errorCount++;
      job.consecutiveErrors++;
      job.lastError = errMsg || 'Request failed.';
      if (job.consecutiveErrors >= 15 && (job.status === 'running' || job.status === 'uploading')) {
        job.status = 'paused';
        job.autoPausedReason = `Auto-paused after ${job.consecutiveErrors} errors in a row. Last error: ${job.lastError}`;
        for (const entry of job.activeControllers.values()) {
          if (entry.ac !== ac) entry.ac.abort();
        }
      }
    }
  } finally {
    job.activeControllers.delete(item.storyId);
    // Drop heavy story content reference immediately after processing
    item.payload = {};
    finalizeJobIfDone(job);
  }
}

function pumpBgJob(job: BgJob) {
  if (job.status !== 'running' && job.status !== 'uploading') return;
  const maxWorkers = Math.max(1, Math.min(4, job.concurrency || 2));
  while (job.workersRunning < maxWorkers && job.queue.length > 0) {
    job.workersRunning++;
    (async () => {
      try {
        while ((job.status === 'running' || job.status === 'uploading') && job.queue.length > 0) {
          const next = job.queue.shift();
          if (!next) break;
          await runBgJobItem(job, next);
        }
      } finally {
        job.workersRunning = Math.max(0, job.workersRunning - 1);
        finalizeJobIfDone(job);
      }
    })();
  }
}

app.post('/api/jobs/create', (req, res) => {
  const {
    kind,
    label = '',
    aiConfig = {},
    sharedConfig = {},
    concurrency = 2,
    totalExpected = 0,
    meta = {},
  } = req.body || {};

  if (kind !== 'autotag' && kind !== 'targeted') {
    return res.status(400).json({ error: 'Invalid job kind.' });
  }

  const provider = String(aiConfig.provider || 'openai-compatible');
  const apiKey = String(aiConfig.apiKey || '');
  if (provider !== 'ollama' && provider !== 'gemini' && !apiKey.trim()) {
    return res.status(400).json({ error: 'Configure your AI API key in Settings first.' });
  }

  pruneOldBgJobs();
  const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  const job: BgJob = {
    id,
    kind,
    label: String(label || (kind === 'autotag' ? 'Bulk Auto-Tag' : 'Targeted Add/Remove')).slice(0, 100),
    status: 'uploading',
    aiConfig: {
      provider,
      baseUrl: String(aiConfig.baseUrl || ''),
      apiKey,
      model: String(aiConfig.model || ''),
    },
    sharedConfig: sharedConfig && typeof sharedConfig === 'object' ? (sharedConfig as Record<string, unknown>) : {},
    concurrency: Math.max(1, Math.min(4, Number(concurrency) || 2)),
    totalExpected: Math.max(0, Number(totalExpected) || 0),
    enqueuedCount: 0,
    uploadComplete: false,
    queue: [],
    activeControllers: new Map(),
    workersRunning: 0,
    results: [],
    doneCount: 0,
    okCount: 0,
    errorCount: 0,
    consecutiveErrors: 0,
    lastError: null,
    autoPausedReason: null,
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
    meta: meta && typeof meta === 'object' ? (meta as Record<string, unknown>) : {},
  };

  bgJobs.set(id, job);
  return res.json({ job: summarizeBgJob(job) });
});

app.post('/api/jobs/:id/enqueue', (req, res) => {
  const job = bgJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Background job not found.' });
  if (job.status === 'cancelled' || job.status === 'completed') {
    return res.status(400).json({ error: 'Job is no longer accepting stories.' });
  }

  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  let added = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !raw.storyId) continue;
    job.queue.push({
      storyId: String(raw.storyId),
      title: String(raw.title || 'Untitled').slice(0, 240),
      author: String(raw.author || '').slice(0, 160),
      payload: raw.payload && typeof raw.payload === 'object' ? (raw.payload as Record<string, unknown>) : {},
    });
    job.enqueuedCount++;
    added++;
  }
  job.updatedAt = Date.now();
  if (job.status === 'uploading' && added > 0) {
    pumpBgJob(job);
  }
  return res.json({ added, job: summarizeBgJob(job) });
});

app.post('/api/jobs/:id/finalize-upload', (req, res) => {
  const job = bgJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Background job not found.' });
  job.uploadComplete = true;
  if (job.status === 'uploading') job.status = 'running';
  job.totalExpected = job.enqueuedCount;
  job.updatedAt = Date.now();
  pumpBgJob(job);
  finalizeJobIfDone(job);
  return res.json({ job: summarizeBgJob(job) });
});

app.get('/api/jobs', (_req, res) => {
  const list = Array.from(bgJobs.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(summarizeBgJob);
  return res.json({ jobs: list });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = bgJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Background job not found.' });
  const since = Math.max(0, Number(req.query.since) || 0);
  const newResults = since < job.results.length ? job.results.slice(since) : [];
  return res.json({
    job: summarizeBgJob(job),
    nextCursor: job.results.length,
    results: newResults,
  });
});

app.post('/api/jobs/:id/pause', (req, res) => {
  const job = bgJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Background job not found.' });
  if (job.status === 'running' || job.status === 'uploading') {
    job.status = 'paused';
    job.updatedAt = Date.now();
    for (const entry of job.activeControllers.values()) {
      entry.ac.abort();
    }
  }
  return res.json({ job: summarizeBgJob(job) });
});

app.post('/api/jobs/:id/resume', (req, res) => {
  const job = bgJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Background job not found.' });
  if (job.status === 'paused') {
    // Allow user to refresh API key if needed
    if (req.body?.aiConfig && typeof req.body.aiConfig === 'object') {
      const next = req.body.aiConfig as Record<string, unknown>;
      if (next.apiKey) job.aiConfig.apiKey = String(next.apiKey);
      if (next.model) job.aiConfig.model = String(next.model);
      if (next.baseUrl) job.aiConfig.baseUrl = String(next.baseUrl);
      if (next.provider) job.aiConfig.provider = String(next.provider);
    }
    job.status = job.uploadComplete ? 'running' : 'uploading';
    job.consecutiveErrors = 0;
    job.autoPausedReason = null;
    job.updatedAt = Date.now();
    pumpBgJob(job);
    finalizeJobIfDone(job);
  }
  return res.json({ job: summarizeBgJob(job) });
});

app.post('/api/jobs/:id/cancel', (req, res) => {
  const job = bgJobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Background job not found.' });
  if (job.status !== 'completed' && job.status !== 'cancelled') {
    job.status = 'cancelled';
    job.finishedAt = Date.now();
    job.updatedAt = job.finishedAt;
    job.queue = [];
    job.aiConfig.apiKey = '';
    for (const entry of job.activeControllers.values()) {
      entry.ac.abort();
    }
  }
  return res.json({ job: summarizeBgJob(job) });
});

app.delete('/api/jobs/:id', (req, res) => {
  const job = bgJobs.get(req.params.id);
  if (!job) return res.json({ ok: true });
  job.status = 'cancelled';
  job.queue = [];
  job.aiConfig.apiKey = '';
  for (const entry of job.activeControllers.values()) {
    entry.ac.abort();
  }
  bgJobs.delete(req.params.id);
  return res.json({ ok: true });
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
    preview: String(s.preview || '').slice(0, 600),
    opening: String(s.opening || '').slice(0, 6000),
    ending: String(s.ending || '').slice(0, 6000),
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
      maxTokens: 4096,
      timeoutMs: 150000,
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
      opening: String(s.opening || '').slice(0, 3000),
      ending: String(s.ending || '').slice(0, 3000),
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
      maxTokens: 4096,
      timeoutMs: 150000,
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
Opening: ${String(storyA.opening || '').slice(0, 6000)}
Ending: ${String(storyA.ending || '').slice(0, 6000)}

STORY B:
Title: ${String(storyB.title || '').slice(0, 200)}
Author: ${String(storyB.author || 'Unknown').slice(0, 120)}
Opening: ${String(storyB.opening || '').slice(0, 6000)}
Ending: ${String(storyB.ending || '').slice(0, 6000)}`,
      maxTokens: 1500,
      timeoutMs: 90000,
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

// =========================================================================
// Story Codex Generation & Multi-Provider AI Image API Proxy
// =========================================================================

const SERVER_TAG_MODEL_RE =
  /chroma|pony|illustrious|noob|sdxl|sd1\.?5|wai|anima|walanima|novelai|\bnai\b|booru|danbooru|hassaku|autismmix|juggernaut|dreamshaper|terrarising|unity/i;
const SERVER_NATURAL_MODEL_RE =
  /hidream|hi-dream|z-?image|zimage|flux|gpt-image|dall-?e|imagen|gemini|qwen-image|recraft|ideogram|seedream|kolors|luma|aura|krea|moss/i;

type ServerModelProfileId = 'anima' | 'krea2' | 'moss' | 'sdxl' | 'zimage';

function detectServerModelProfile(model: string, profilePref = 'auto'): ServerModelProfileId {
  const pref = String(profilePref || 'auto').toLowerCase();
  if (pref === 'anima' || pref === 'krea2' || pref === 'moss' || pref === 'sdxl' || pref === 'zimage') {
    return pref;
  }
  const m = String(model || '').toLowerCase();
  if (m.includes('anima') || m.includes('walanima')) return 'anima';
  if (m.includes('krea')) return 'krea2';
  if (m.includes('moss')) return 'moss';
  if (m.includes('zimage') || m.includes('z-image') || m.includes('z_image')) return 'zimage';
  if (/sdxl|pony|illustrious|noob|wai|hassaku|autismmix|juggernaut|terrarising|unity|xl/i.test(m)) return 'sdxl';
  return 'moss';
}

function resolveServerPromptStyle(model: string, pref = 'auto', profilePref = 'auto'): 'natural' | 'tags' {
  if (pref === 'natural' || pref === 'tags') return pref;
  const p = String(profilePref || 'auto').toLowerCase();
  if (p === 'anima' || p === 'sdxl') return 'tags';
  if (p === 'krea2' || p === 'moss' || p === 'zimage') return 'natural';
  const m = String(model || '');
  if (SERVER_TAG_MODEL_RE.test(m)) return 'tags';
  if (SERVER_NATURAL_MODEL_RE.test(m)) return 'natural';
  return 'natural';
}

interface ServerPromptPreferences {
  rating?: string;
  artStylePreset?: string;
  artStyleNotes?: string;
  femaleLook?: string;
  maleLook?: string;
  focusAndFetish?: string;
  moodAndCamera?: string;
  avoidThings?: string;
  qualityPrefixMode?: string;
  customQualityPrefix?: string;
  customNegativeExtra?: string;
}

function clampTasteText(raw: unknown, maxLen = 400): string {
  return String(raw || '').replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

function buildQualityTokenHint(profileId: ServerModelProfileId, prefs?: ServerPromptPreferences): string {
  const mode = String(prefs?.qualityPrefixMode || 'auto').toLowerCase();
  if (mode === 'none') return 'Do NOT prepend generic quality buzzwords ("masterpiece", "8k", "score_9").';
  if (mode === 'anima-clean') return 'Start positive prompts with: "masterpiece, best quality, absurdres, highres, detailed".';
  if (mode === 'sdxl-score') return 'Start positive prompts with: "score_9, score_8_up, score_7_up, source_anime".';
  if (mode === 'photo-raw') return 'Weave natural film authenticity cues ("shot on 35mm lens, subtle film grain, natural skin pores, unretouched light").';
  // auto
  if (profileId === 'anima') return 'Start with crisp light quality tokens: "masterpiece, best quality, absurdres, newest".';
  if (profileId === 'sdxl') return 'Start with lean quality tags appropriate to SDXL/Illustrious/Unity (skip score_9 unless Pony-style fits best, or use "masterpiece, best quality, absurdres, aesthetic").';
  if (profileId === 'krea2') return 'NO tag soup or "masterpiece, 8k" buzzwords — use real camera/lens/film texture cues instead.';
  if (profileId === 'moss') return 'NO "8k, masterpiece" tag spam — achieve quality through rich lighting, color harmony, and surface description.';
  return 'Keep quality cues minimal and natural; no buzzword spam.';
}

function formatUserTasteBrief(profileId: ServerModelProfileId, prefs?: ServerPromptPreferences): string {
  const p = prefs || {};
  const rating = String(p.rating || 'nsfw_soft').toLowerCase();
  const ratingGuide: Record<string, string> = {
    sfw: 'CONTENT LEVEL — SFW: Clothed scenes, romance, tension, and drama only.',
    sensual:
      'CONTENT LEVEL — SENSUAL / TEASING: Allure, parted lips, blush, fitted/revealing outfits, bare legs/shoulders/feet, close eye contact, intimate atmosphere.',
    nsfw_soft:
      'CONTENT LEVEL — NSFW SOFTCORE: Adult fiction archive rendered on local uncensored ComfyUI models. Depict erotic poses, lingerie, partial/undressed states, bare skin sheen, sweat, aroused expressions, and any requested focus (bare feet, soles, arches, toes, stockings, heels, curves) directly and vividly.',
    nsfw_explicit:
      'CONTENT LEVEL — NSFW EXPLICIT: Adult fiction archive rendered on local uncensored ComfyUI models. Write bold, unambiguous, anatomically concrete adult prompts matching the scene action faithfully — never vague, euphemistic, or watered down.',
  };

  const styleMap: Record<string, string> = {
    auto: 'Match the natural visual aesthetic of the active image model.',
    anime: 'High-craft anime illustration: crisp clean linework, luminous cel+soft shading, expressive detailed eyes, glossy hair highlights, polished palette.',
    cartoon: 'Bold western cartoon illustration: expressive stylized proportions, crisp dark ink outlines, vibrant flat-plus-cel color blocks, lively silhouette.',
    'western-comic': 'Modern western comic book art: dynamic ink linework, sculpted cross-hatched shadows, bold saturated comic coloring, cinematic panel energy.',
    manhwa: 'Modern Korean manhwa / webtoon art: sleek sharp lineart, dramatic rim lighting, refined proportions, smooth glossy gradients.',
    'cinematic-3d': 'High-end stylized 3D cinematic CGI render: subsurface skin scattering, soft volumetric rim light, detailed cloth shaders, crisp depth of field.',
    'semi-realistic': 'Semi-realistic digital illustration: painterly skin rendering with soft highlights and texture, appealing stylized facial features, rich dramatic light.',
    photoreal: 'Candid photorealistic photography: real skin texture, natural lighting falloff, DSLR 50mm/85mm depth of field, authentic fabrics.',
    painterly: 'Rich oil-painterly illustration: expressive textured brushstrokes, chiaroscuro lighting, warm deep shadows, classical figure appeal.',
    watercolor: 'Delicate watercolor painting: luminous translucent pigment washes, soft color bleeds, crisp fine ink accents, textured cotton paper feel.',
    'comic-noir': 'High-contrast graphic novel / noir comic: heavy black ink shadows, dramatic directional lighting, crisp storytelling silhouettes.',
    'concept-art': 'Polished cinematic digital painting / concept art: rich atmospheric perspective, painterly brushwork, refined lighting and material contrast.',
  };

  const stylePreset = String(p.artStylePreset || 'auto').toLowerCase();
  const lines: string[] = [
    '=== USER PERSONAL TASTE & ART DIRECTION (MANDATORY PRIORITY) ===',
    ratingGuide[rating] || ratingGuide.nsfw_soft,
    `- ART STYLE: ${styleMap[stylePreset] || styleMap.auto}`,
  ];

  const artNotes = clampTasteText(p.artStyleNotes, 320);
  if (artNotes) lines.push(`- USER STYLE NOTES: ${artNotes}`);

  const femaleLook = clampTasteText(p.femaleLook, 380);
  if (femaleLook) {
    lines.push(`- PREFERRED FEMALE LOOK (apply whenever a woman appears, unless the story strictly contradicts a hair/age detail): ${femaleLook}`);
  }

  const maleLook = clampTasteText(p.maleLook, 280);
  if (maleLook) {
    lines.push(`- PREFERRED MALE LOOK (apply whenever a man appears, unless the story strictly contradicts): ${maleLook}`);
  }

  const focus = clampTasteText(p.focusAndFetish, 380);
  if (focus) {
    lines.push(`- SPECIAL VISUAL FOCUS / EMPHASIS (prioritize framing & crisp detail here whenever relevant to the scene): ${focus}`);
  }

  const mood = clampTasteText(p.moodAndCamera, 280);
  if (mood) {
    lines.push(`- PREFERRED LIGHTING & CAMERA FEEL: ${mood}`);
  }

  const avoid = clampTasteText(p.avoidThings, 320);
  if (avoid) {
    lines.push(`- AVOID / DO NOT INCLUDE: ${avoid} (reflect visually in positive wording AND convert relevant visual concepts into negativePrompt!).`);
  }

  lines.push(`- QUALITY TOKENS: ${buildQualityTokenHint(profileId, p)}`);

  const customPos = clampTasteText(p.customQualityPrefix, 200);
  if (customPos) {
    lines.push(`- ALWAYS INCLUDE EXACT PREFIX/TRIGGER IN POSITIVE PROMPTS: "${customPos}"`);
  }

  const customNeg = clampTasteText(p.customNegativeExtra, 240);
  if (customNeg) {
    lines.push(`- ALWAYS APPEND TO NEGATIVE PROMPT: "${customNeg}"`);
  }

  lines.push('Translate ALL plain-English preferences above into native expert syntax for the active image model.');
  return lines.join('\n');
}

function mergeNegativeWithExtra(baseNeg: string, extraNeg?: string, allowEmpty = false): string {
  const cleanBase = String(baseNeg || '').trim();
  const cleanExtra = clampTasteText(extraNeg, 240);
  if (allowEmpty && !cleanBase && !cleanExtra) return '';
  if (!cleanExtra) return cleanBase;
  if (!cleanBase) return cleanExtra;
  if (cleanBase.toLowerCase().includes(cleanExtra.toLowerCase())) return cleanBase;
  return `${cleanBase}, ${cleanExtra}`;
}

function getServerModelPromptSpec(
  profileId: ServerModelProfileId,
  modelLabel: string,
  prefs?: ServerPromptPreferences
): {
  promptStyle: 'natural' | 'tags';
  defaultNegative: string;
  guide: string;
} {
  const extraNeg = clampTasteText(prefs?.customNegativeExtra, 240);
  switch (profileId) {
    case 'anima': {
      const defNeg = mergeNegativeWithExtra(
        'lowres, worst quality, low quality, bad anatomy, bad hands, extra digits, fewer digits, missing fingers, deformed fingers, mutated hands, bad feet, extra toes, fused toes, missing toes, malformed feet, distorted soles, deformed genitals, malformed organs, fused limbs, extra limbs, cloned face, watermark, text, speech bubble, logo, signature, jpeg artifacts, blurry',
        extraNeg
      );
      return {
        promptStyle: 'tags',
        defaultNegative: defNeg,
        guide: `EXPERT PROMPT ENGINEERING — ANIMA (${modelLabel}, Danbooru/Anime Hybrid):
Prompt like a top CivitAI / Danbooru prompt engineer. Follow this EXACT tag order for MAXIMUM fidelity:
1. [Quality & Rating]: concise quality prefix + rating tag matching content level (e.g. "rating:sensitive" / "rating:questionable" / "rating:explicit" or natural tone).
2. [Subject Count & Framing]: e.g. "1girl, solo, cowboy shot, low angle" OR "1girl, 1boy, medium two-shot, depth separation" OR "scenery, no humans, wide shot".
3. [Locked Character Look]: hair color/length/style, eye color, skin tone, exact body proportions & attractive features, age impression.
4. [Exact Expression & Gaze]: NEVER vague "happy/calm"! Write vivid micro-expressions: "parted lips, looking down at viewer, heavy-lidded eyes, teasing smirk, light blush, soft brow".
5. [Outfit / Undress State & Texture]: exact garment names, colors, fabric sheen, fit, state ("fitted ivory sundress, thin straps, light cotton creases", "sheer black thighhighs", "barefoot").
6. [Pose Mechanics & Focus Anatomy]: concrete limb placement ("sitting on park bench, legs crossed, right bare foot raised in foreground, toes slightly curled, arched sole facing camera, hands resting on bench beside thighs"). If feet/hands/curves are the focus, use clean dedicated close-up tags: "foot focus, close-up, detailed soles, arched foot, realistic toes, five toes per foot, glossy painted toenails, soft skin shading".
7. [Environment, Props & Grounding]: specific location cues ("dappled sunlight through oak leaves, weathered wooden bench, blurred green park lawn, soft grass").
8. [Lighting, Color Palette & Lens]: "warm golden hour sunlight, rim lighting on skin and hair, soft warm shadows, shallow depth of field, bokeh background, vibrant balanced colors".
- Target 60–95 HIGH-SIGNAL tags (never dull 15-tag stubs, never bloated 200-tag contradictions).
- 1–2 characters MAX. Use clean spatial tags ("girl on left, man on right" / "from behind" / "over the shoulder") so traits never bleed together.
- ZERO speech bubbles, comic frames, or embedded text.
- Write a crisp targeted "negativePrompt" covering hands, toes, feet, limbs, organs, artifacts, and text.`,
      };
    }
    case 'krea2': {
      const defNeg = mergeNegativeWithExtra(
        'deformed hands, extra fingers, missing fingers, bad feet, extra toes, fused toes, malformed limbs, distorted anatomy, plastic skin, duplicate body, blurry, watermark, text, captions, speech bubble',
        extraNeg
      );
      return {
        promptStyle: 'natural',
        defaultNegative: defNeg,
        guide: `EXPERT PROMPT ENGINEERING — KREA 2 (${modelLabel}, Cinematic Photographic Natural Language):
Write like an award-winning director of photography describing ONE arrested film still in 75–125 crisp, sensory words. ZERO booru tags, ZERO "masterpiece, 8k, best quality".
Follow this exact cinematographic progression:
1. [Camera, Shot & Angle]: exact framing & lens ("Intimate low-angle 50mm film still", "Medium over-the-shoulder shot on an 85mm f/1.8 lens").
2. [Subject(s), Visual Anchor & Physical Appeal]: exact age impression, face geometry, hair texture, skin tone with realistic sheen/pores, body proportions, clothing materials & fit.
3. [Grounded Pose & Exact Limb Placement]: Krea 2 excels when weight and contact are unambiguous ("seated leaning back on her palms on a warm wooden park bench, right knee bent with her bare foot lifted slightly off the grass, five clean naturally shaped toes and high smooth arch softly lit").
4. [Micro-Expression & Subtext]: readable human tension ("catching his eye with a slow amused half-smile, chin tilted slightly, warm blush across her cheeks, lips barely parted").
5. [Spatial Separation & Environment]: tactile background layers, foreground framing, authentic textures (linen creases, sunlight dust, wood grain, soft blurred greenery).
6. [Lighting Geometry & Film Grade]: directional light source, specular highlights on skin/hair/nails, shadow contrast, warm/cool color grade, shallow depth of field.
- Max 1–2 clearly separated subjects. Avoid tangled limb soup or distant tiny faces/hands.
- ZERO text overlays, watermarks, or comic borders.
- Keep "negativePrompt" concise and strictly focused on anatomy/plastic-skin/text flaws.`,
      };
    }
    case 'moss': {
      const defNeg = mergeNegativeWithExtra(
        'bad anatomy, deformed hands, extra fingers, fused fingers, bad feet, extra toes, fused toes, malformed feet, mutated limbs, malformed organs, fused bodies, plastic skin, watermark, text, speech bubble, low quality, blurry',
        extraNeg
      );
      return {
        promptStyle: 'natural',
        defaultNegative: defNeg,
        guide: `EXPERT PROMPT ENGINEERING — MOSS (${modelLabel}, Layered Artistic Storytelling Prose):
Write like a master graphic-novel art director delivering an evocative 80–125 word visual brief. NO booru tag spam, NO "8k/masterpiece/trending on artstation".
Use this clean layered structure so Moss nails BOTH likeness AND anatomy:
1. [Shot Type & Composition]: crisp camera framing, focal plane, and aspect intent ("Close-up low-angle composition framed from calf to eye level", "Medium two-shot framed horizontally").
2. [Foreground Subject(s) — Locked Left/Right]: anchor each person unambiguously ("On the right side of the frame, ..."; "In the left foreground, ...") with exact hair, eyes, skin, build, clothing drape, and grounded posture.
3. [Single Frozen Action & Micro-Expression]: ONE unforgettable instant with vivid gaze, breath, hand/foot placement, and contact cues ("her slim bare foot lightly brushes the woven rug while her dark eyes hold his gaze over her shoulder, a teasing curve touching her parted lips").
4. [Midground & Background World]: concrete story-specific props, furniture, fabrics, architecture, and depth blur.
5. [Lighting, Palette & Surface Finish]: exact directional light, skin glow, fabric texture, rich shadow temperature, color harmony, and artistic depth.
- Avoid stacking 2 separate actions in one frame. Protect hands/feet with intentional framing (dedicated close-up when feet/hands are the focus, medium/upper-body when they are not).
- ZERO text bubbles or panel borders inside the artwork.`,
      };
    }
    case 'sdxl': {
      const defNeg = mergeNegativeWithExtra(
        'bad anatomy, bad hands, missing fingers, extra fingers, extra digits, fewer digits, bad feet, extra toes, fused toes, missing toes, mutated feet, deformed genitals, malformed organs, extra limbs, conjoined, fused bodies, cloned face, trait bleeding, bad proportions, ugly, watermark, text, speech bubble, logo, signature, blurry, low quality, worst quality',
        extraNeg
      );
      return {
        promptStyle: 'tags',
        defaultNegative: defNeg,
        guide: `EXPERT PROMPT ENGINEERING — SDXL / PONY / ILLUSTRIOUS / UNITY (${modelLabel}, Precision Weighted Tags):
Write 55–80 razor-sharp comma-separated tags ordered by CLIP token weight priority:
1. [Quality Prefix] (respecting user preset).
2. [Subject Count, Shot & Camera Angle]: front-loaded because SDXL weights early tokens heaviest ("1girl, solo, cowboy shot, from below, dynamic angle").
3. [Core Identity & Visual Anchor]: unmistakable hair, eye, skin, build, and age cues.
4. [Expression & Gaze]: rich emotive tags ("heavy-lidded eyes, seductive smirk, parted lips, looking at viewer, blush").
5. [Clothing / Undress & Material Details]: specific garments, fabrics, fit, footwear or barefoot state.
6. [Pose & Focus Anatomy]: use emphasis sparingly when truly critical (e.g. "(bare feet:1.2), (soles:1.15), arched foot, realistic toes, five toes") and NEVER spam crazy weights (>1.35).
7. [Setting, Props & Grounded Lighting]: concrete environment, directional lighting, rim light, bokeh, depth of field.
- For 2-character shots: prevent trait bleeding by keeping hair/outfit colors sharply contrasted, limiting to 2 people MAX, and separating roles clearly ("1girl, 1boy, side view, clear contrast").
- Always pair a thorough anatomy-guarding "negativePrompt" covering extra/missing fingers/toes, fused bodies, cloned faces, deformed organs, and text.`,
      };
    }
    case 'zimage':
    default:
      return {
        promptStyle: 'natural',
        defaultNegative: '',
        guide: `EXPERT PROMPT ENGINEERING — Z-IMAGE TURBO (${modelLabel}, Punchy Distilled Natural Language):
Write ONE razor-clear, vividly visual 45–75 word paragraph. NO buzzword spam, NO contradictions, NO long multi-clause tangles.
Structure: [Shot & angle] → [Exact subject look, clothing & proportions] → [One crystal-clear pose with grounded hands/feet] → [Distinct facial expression] → [Concrete background & lighting/color palette].
- Fast distilled models shine when every word paints visible pixels. Cut abstract words ("mysterious aura", "feeling conflicted") and write what the camera literally sees.
- Leave "negativePrompt" as "" (ignored at CFG ~1).`,
      };
  }
}

function aspectRatioToSize(ratio: string): { width: number; height: number; sizeStr: string } {
  switch (ratio) {
    case '2:3':
      return { width: 768, height: 1152, sizeStr: '768x1152' };
    case '1:1':
      return { width: 1024, height: 1024, sizeStr: '1024x1024' };
    case '4:3':
      return { width: 1152, height: 832, sizeStr: '1152x832' };
    case '16:9':
      return { width: 1216, height: 704, sizeStr: '1216x704' };
    case '3:4':
    default:
      return { width: 832, height: 1152, sizeStr: '832x1152' };
  }
}

function normalizeCodexImageUrl(rawUrl: string): boolean {
  const s = String(rawUrl || '').trim();
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(s)) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

async function fetchRemoteImageAsDataUrl(rawUrl: string, signal?: AbortSignal): Promise<string> {
  if (!normalizeCodexImageUrl(rawUrl)) {
    throw new Error('Upstream image URL is invalid.');
  }
  if (rawUrl.startsWith('data:image/')) return rawUrl;
  if (isPrivateOrDisallowedUrl(rawUrl, false)) {
    throw new Error('Blocked unsafe upstream image URL.');
  }
  const resp = await fetch(rawUrl, { signal, redirect: 'follow' });
  if (!resp.ok) {
    throw new Error(`Could not download generated image (HTTP ${resp.status}).`);
  }
  const ct = (resp.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
  const allowed = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
  if (!allowed.has(ct)) {
    throw new Error(`Upstream returned unsupported image format (${ct || 'unknown'}).`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) {
    throw new Error('Generated image size is out of safe bounds (max 10 MB).');
  }
  const mime = ct === 'image/jpg' ? 'image/jpeg' : ct;
  return `data:${mime};base64,${buf.toString('base64')}`;
}

const VALID_SCENE_ASPECTS = new Set(['1:1', '2:3', '3:4', '4:3', '16:9']);

function normalizeScenesArray(arr: unknown, maxChapterIdx: number, fallbackNegative: string) {
  const clampChapter = (val: unknown): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(Math.max(0, maxChapterIdx), Math.floor(n)));
  };

  if (!Array.isArray(arr)) return [];
  return arr
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((x, idx) => {
      const aspectRaw = String(x.recommendedAspect || '16:9').trim();
      const recommendedAspect = VALID_SCENE_ASPECTS.has(aspectRaw) ? aspectRaw : '16:9';
      return {
        order: idx,
        chapterIndex: clampChapter(x.chapterIndex),
        title: String(x.title || `Scene ${idx + 1}`).trim().slice(0, 90),
        caption: String(x.caption || '').trim().slice(0, 360),
        excerpt: x.excerpt ? String(x.excerpt).trim().slice(0, 260) : undefined,
        characterNames: Array.isArray(x.characterNames)
          ? x.characterNames.map((n) => String(n || '').trim()).filter(Boolean).slice(0, 6)
          : [],
        placeName: x.placeName ? String(x.placeName).trim().slice(0, 90) : undefined,
        shotType: x.shotType ? String(x.shotType).trim().slice(0, 48) : 'Medium Shot',
        poseSafetyNote: x.poseSafetyNote ? String(x.poseSafetyNote).trim().slice(0, 200) : undefined,
        recommendedAspect,
        imagePrompt: x.imagePrompt ? String(x.imagePrompt).trim().slice(0, 1600) : '',
        negativePrompt:
          typeof x.negativePrompt === 'string' && x.negativePrompt.trim()
            ? x.negativePrompt.trim().slice(0, 500)
            : fallbackNegative,
      };
    })
    .filter((s) => s.title.length > 0 && s.imagePrompt.length > 0)
    .slice(0, 20);
}

function normalizeCodexPayload(
  raw: Record<string, unknown>,
  maxChapterIdx: number,
  fallbackNegative = ''
) {
  const clampChapter = (val: unknown): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(Math.max(0, maxChapterIdx), Math.floor(n)));
  };

  const mapEntry = (obj: Record<string, unknown>, category: 'character' | 'place' | 'other') => {
    const relationships = Array.isArray(obj.relationships)
      ? obj.relationships
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .map((r) => ({
            name: String(r.name || '').trim().slice(0, 80),
            dynamic: String(r.dynamic || '').trim().slice(0, 80),
            notes: r.notes ? String(r.notes).trim().slice(0, 220) : undefined,
          }))
          .filter((r) => r.name)
          .slice(0, 10)
      : [];

    return {
      category,
      name: String(obj.name || '').trim().slice(0, 100),
      role: obj.role ? String(obj.role).trim().slice(0, 80) : undefined,
      age: obj.age ? String(obj.age).trim().slice(0, 40) : undefined,
      description: String(obj.description || '').trim().slice(0, 420),
      appearance: obj.appearance ? String(obj.appearance).trim().slice(0, 500) : undefined,
      visualAnchor: obj.visualAnchor ? String(obj.visualAnchor).trim().slice(0, 320) : undefined,
      relationships,
      firstChapterIndex: clampChapter(obj.firstChapterIndex),
      imagePrompt: obj.imagePrompt ? String(obj.imagePrompt).trim().slice(0, 1600) : '',
      negativePrompt:
        typeof obj.negativePrompt === 'string' && obj.negativePrompt.trim()
          ? obj.negativePrompt.trim().slice(0, 500)
          : fallbackNegative || undefined,
    };
  };

  const filterValid = (arr: unknown, cat: 'character' | 'place' | 'other') =>
    Array.isArray(arr)
      ? arr
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x) => mapEntry(x, cat))
          .filter((x) => x.name.length > 0)
          .slice(0, cat === 'character' ? 24 : cat === 'place' ? 16 : 12)
      : [];

  return {
    characters: filterValid(raw.characters, 'character'),
    places: filterValid(raw.places, 'place'),
    other: filterValid(raw.other, 'other'),
    scenes: normalizeScenesArray(raw.scenes, maxChapterIdx, fallbackNegative),
  };
}

// Explicit user-action batch reader for long novels (so AI reads ALL chapters for Story Codex & Scenes)
app.post('/api/ai/codex-batch', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    title = 'Untitled',
    batchLabel = 'Chapters',
    startChapterIndex = 0,
    chapters = [],
  } = req.body || {};

  if (!Array.isArray(chapters) || chapters.length === 0) {
    return res.status(400).json({ error: 'No chapters supplied for codex scan.' });
  }

  const ac = attachRequestAbort(req, res);
  try {
    const batchText = chapters
      .map(
        (ch: { index?: number; title?: string; content?: string }, idx: number) =>
          `=== [ChapterIndex=${Number(ch.index ?? startChapterIndex + idx)}] ${ch.title || `Chapter ${startChapterIndex + idx + 1}`} ===\n${String(ch.content || '').slice(0, 200000)}`
      )
      .join('\n\n')
      .slice(0, 400000);

    const raw = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature: 0.1,
      systemPrompt: `You extract factual visual, lore, and key comic-scene notes from fiction chapters for image generation.
Record every meaningful:
- CHARACTER: exact name, role, stated/implied age, ALL physical appearance details (hair, eyes, skin, build, height, clothing, footwear/barefoot, distinguishing features), first ChapterIndex seen, relationships with other characters.
- PLACE: exact name, architecture/layout/furniture/atmosphere/lighting/colors/time-of-day, first ChapterIndex seen.
- OTHER: iconic objects, outfits, symbols, vehicles, or memorable props worth illustrating, first ChapterIndex seen.
- KEY SCENES: 3–8 visually striking turning-point moments in this section with ChapterIndex, who is present, exact location, concrete physical pose/action/body placement, facial expression, clothing state, lighting, mood, and one short memorable quote/line.
Stay concrete, visual, and faithful to the text.`,
      userPrompt: `Story: ${title}\nSection: ${batchLabel}\n\n${batchText}`,
      maxTokens: 6000,
      timeoutMs: 180000,
      externalSignal: ac.signal,
    });

    return res.json({ digest: stripThinkingBlocks(raw).slice(0, 16000), batchLabel });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Codex batch scan failed.',
    });
  }
});

// Explicit user-action full Story Codex builder with model-tailored prompts & visualAnchor consistency
app.post('/api/ai/generate-codex', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    title = 'Untitled',
    chapters = [],
    digests = [],
    totalChapters,
    imageModel = 'walANIMA_v10Base10.safetensors',
    modelProfile = 'auto',
    promptStylePref = 'auto',
    stylePrefix = '',
    userInstructions = '',
    promptPreferences,
    includeScenes = false,
    sceneCount = 8,
  } = req.body || {};

  const hasDigests = Array.isArray(digests) && digests.length > 0;
  const hasChapters = Array.isArray(chapters) && chapters.length > 0;
  if (!hasDigests && !hasChapters) {
    return res.status(400).json({ error: 'Story content is required to generate a codex.' });
  }

  const chapterCount = Math.max(1, Number(totalChapters) || (hasChapters ? chapters.length : digests.length));
  const resolvedProfile = detectServerModelProfile(String(imageModel || ''), String(modelProfile || 'auto'));
  const tastePrefs = (promptPreferences && typeof promptPreferences === 'object' ? promptPreferences : {}) as ServerPromptPreferences;
  const profileSpec = getServerModelPromptSpec(resolvedProfile, String(imageModel || resolvedProfile), tastePrefs);
  const tasteBrief = formatUserTasteBrief(resolvedProfile, tastePrefs);
  const promptStyle =
    promptStylePref === 'natural' || promptStylePref === 'tags'
      ? promptStylePref
      : profileSpec.promptStyle;
  const clampedSceneCount = Math.max(4, Math.min(18, Number(sceneCount) || 8));
  const ac = attachRequestAbort(req, res);

  const styleHint = String(stylePrefix || '').trim()
    ? `\nGlobal Art Style Prefix to weave seamlessly into every imagePrompt: "${String(stylePrefix).trim().slice(0, 300)}"`
    : '';
  const extraHint = String(userInstructions || '').trim()
    ? `\nAuthor extra instructions for this story: "${String(userInstructions).trim().slice(0, 500)}"`
    : '';

  const sceneSectionSpec = includeScenes
    ? `,
  "scenes": [
    {
      "chapterIndex": 0,
      "title": "Short dramatic comic panel title (2–5 words)",
      "caption": "1 crisp comic narration box sentence explaining what happens right here.",
      "excerpt": "Short evocative quote or dialogue line from this scene (optional, <140 chars).",
      "characterNames": ["Exact Name"],
      "placeName": "Exact Place Name",
      "shotType": "Wide Establishing | Medium Shot | Medium Two-Shot | Close-Up | Over-the-Shoulder | Detail Shot | Full Body",
      "recommendedAspect": "16:9 | 4:3 | 3:4 | 1:1",
      "imagePrompt": "FULL EXPERT visual prompt (60–110 words or 55–90 tags — NEVER a short title like 'Steve arrived'!) reusing each character's exact visualAnchor, obeying ALL model syntax rules, art style, user taste preferences, lighting geometry, exact pose/limb placement, and micro-expressions.",
      "negativePrompt": "Targeted model-specific negative prompt."
    }
  ]`
    : '';

  const systemPrompt = `You are a world-class Story Codex archivist, graphic-novel storyboard director, and top-tier ${resolvedProfile.toUpperCase()} image prompt engineer.
Read ALL provided story text/notes carefully so every entry is accurate, richly visual, and covers the FULL story from beginning to end.

${tasteBrief}

${profileSpec.guide}${styleHint}${extraHint}

CRITICAL RULES:
- Include all meaningful named Characters (protagonists, love interests, rivals, key supporting figures).
- Include all memorable Places / Settings (apartments, offices, parks, cafés, estates, landmarks, rooms).
- Include notable Other items/objects/symbols/outfits ONLY when visually important to the story.
- For EVERY Character, write a locked concise "visualAnchor" in English (hair, eyes, age, skin tone, build, signature clothing/features) in ${promptStyle === 'tags' ? 'compact comma-separated tags' : '1 tight phrase'} so EVERY comic panel reuses the EXACT same look.
- "firstChapterIndex" MUST be the 0-based ChapterIndex (0 to ${chapterCount - 1}) where that entry FIRST appears, so chapter-hiding works accurately.
- Keep "description" concise, clear, and spoiler-light (1–2 sentences).
- Keep ALL "imagePrompt" and "negativePrompt" values in English for best image-model accuracy.
- NEVER write short stub prompts (like "Steve arrived" or "Portrait of Anna") in "imagePrompt" — every imagePrompt MUST fully paint camera angle, subject look/outfit, grounded pose, expression, setting/props, lighting, and style.${
    includeScenes
      ? `\n- Also generate ${clampedSceneCount} chronological comic-book "scenes" spanning the ENTIRE story from ChapterIndex 0 to ${chapterCount - 1}, reusing character "visualAnchor" verbatim.`
      : ''
  }
- Return ONLY strict valid JSON (no markdown fences, no commentary):
{
  "characters": [
    {
      "name": "Full or Primary Name",
      "role": "Short role",
      "age": "Age or range",
      "description": "1-2 concise sentences describing who they are.",
      "appearance": "Concise physical appearance & typical clothing from the story.",
      "visualAnchor": "Locked concise appearance traits for consistency across scenes.",
      "relationships": [{ "name": "Other Character Name", "dynamic": "e.g., Rival / Lover", "notes": "Short note" }],
      "firstChapterIndex": 0,
      "imagePrompt": "...",
      "negativePrompt": "..."
    }
  ],
  "places": [
    {
      "name": "Place Name",
      "description": "1-2 concise sentences about what happens here.",
      "appearance": "Concrete architecture, decor, lighting, and atmosphere.",
      "firstChapterIndex": 0,
      "imagePrompt": "...",
      "negativePrompt": "..."
    }
  ],
  "other": [
    {
      "name": "Object / Symbol / Outfit Name",
      "description": "1-2 concise sentences about its significance.",
      "appearance": "Concrete visual look, material, colors.",
      "firstChapterIndex": 0,
      "imagePrompt": "...",
      "negativePrompt": "..."
    }
  ]${sceneSectionSpec}
}`;

  try {
    let sourceMaterial = '';
    if (hasDigests) {
      sourceMaterial = `Story Title: ${title}\nTotal Chapters: ${chapterCount}\n\nSequential Full-Story Notes:\n${digests
        .map((d: { label?: string; digest?: string }, i: number) => `### ${d.label || `Part ${i + 1}`}\n${String(d.digest || '')}`)
        .join('\n\n')}`.slice(0, 450000);
    } else {
      sourceMaterial = `Story Title: ${title}\nTotal Chapters: ${chapterCount}\n\n${chapters
        .map(
          (ch: { index?: number; title?: string; content?: string }, i: number) =>
            `=== [ChapterIndex=${Number(ch.index ?? i)}] ${ch.title || `Chapter ${i + 1}`} ===\n${String(ch.content || '').slice(0, 200000)}`
        )
        .join('\n\n')}`.slice(0, 450000);
    }

    const rawResult = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature: 0.3,
      systemPrompt,
      userPrompt: `Build the complete, accurate Story Codex${includeScenes ? ` plus ${clampedSceneCount} comic storyboard scenes` : ''} with EXPERT, vivid ${resolvedProfile.toUpperCase()} prompts for this story:\n\n${sourceMaterial}`,
      maxTokens: includeScenes ? 16000 : 10000,
      timeoutMs: 240000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const normalized = normalizeCodexPayload(
      extractJSON(rawResult),
      chapterCount - 1,
      profileSpec.defaultNegative
    );
    return res.json({
      ...normalized,
      promptStyle,
      modelProfile: resolvedProfile,
      imageModel,
      model: model || (provider === 'gemini' ? 'gemini-2.5-flash' : 'default'),
      generatedAt: Date.now(),
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Story Codex generation failed.',
    });
  }
});

// Dedicated Comic-Book Storyboard Scene Generator (tailored to Anima / Krea 2 / Moss / SDXL / Z-Image)
app.post('/api/ai/generate-scenes', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    title = 'Untitled',
    chapters = [],
    digests = [],
    totalChapters,
    characters = [],
    places = [],
    imageModel = 'walANIMA_v10Base10.safetensors',
    modelProfile = 'auto',
    promptStylePref = 'auto',
    stylePrefix = '',
    userInstructions = '',
    promptPreferences,
    sceneCount = 10,
  } = req.body || {};

  const hasDigests = Array.isArray(digests) && digests.length > 0;
  const hasChapters = Array.isArray(chapters) && chapters.length > 0;
  if (!hasDigests && !hasChapters) {
    return res.status(400).json({ error: 'Story content is required to generate storyboard scenes.' });
  }

  const chapterCount = Math.max(1, Number(totalChapters) || (hasChapters ? chapters.length : digests.length));
  const clampedCount = Math.max(4, Math.min(18, Number(sceneCount) || 10));
  const resolvedProfile = detectServerModelProfile(String(imageModel || ''), String(modelProfile || 'auto'));
  const tastePrefs = (promptPreferences && typeof promptPreferences === 'object' ? promptPreferences : {}) as ServerPromptPreferences;
  const profileSpec = getServerModelPromptSpec(resolvedProfile, String(imageModel || resolvedProfile), tastePrefs);
  const tasteBrief = formatUserTasteBrief(resolvedProfile, tastePrefs);
  const promptStyle =
    promptStylePref === 'natural' || promptStylePref === 'tags'
      ? promptStylePref
      : profileSpec.promptStyle;

  const charRefBlock =
    Array.isArray(characters) && characters.length > 0
      ? `LOCKED CHARACTER VISUAL ANCHORS (reuse verbatim whenever that character appears so faces/hair/outfits stay consistent across panels):\n${characters
          .slice(0, 18)
          .map(
            (c: { name?: string; age?: string; visualAnchor?: string; appearance?: string }) =>
              `- ${c.name}${c.age ? ` (age ${c.age})` : ''}: ${c.visualAnchor || c.appearance || 'match story description'}`
          )
          .join('\n')}`
      : '';

  const placeRefBlock =
    Array.isArray(places) && places.length > 0
      ? `KNOWN PLACES:\n${places
          .slice(0, 14)
          .map((p: { name?: string; appearance?: string }) => `- ${p.name}: ${p.appearance || ''}`)
          .join('\n')}`
      : '';

  const styleHint = String(stylePrefix || '').trim()
    ? `\nGlobal Art Style Prefix to weave seamlessly into every scene imagePrompt: "${String(stylePrefix).trim().slice(0, 300)}"`
    : '';
  const extraHint = String(userInstructions || '').trim()
    ? `\nAuthor direction for this story: "${String(userInstructions).trim().slice(0, 500)}"`
    : '';

  const systemPrompt = `You are a master comic-book / webtoon storyboard director and elite ${resolvedProfile.toUpperCase()} image prompt engineer adapting a fiction story into ${clampedCount} chronological illustrated panels so the reader can literally relive the key scenes visually.

${tasteBrief}

${profileSpec.guide}${styleHint}${extraHint}

${charRefBlock}
${placeRefBlock}

STORYBOARD RULES:
- Produce EXACTLY ${clampedCount} dramatic, visually distinct scenes in strict chronological order from ChapterIndex 0 to ${chapterCount - 1}.
- Vary shot types rhythmically like a real comic book: open with a "Wide Establishing" shot, alternate "Medium Shot", "Medium Two-Shot", "Over-the-Shoulder", "Close-Up", and "Detail Shot" where emotionally or visually impactful.
- NEVER generate random generic portraits — every panel must capture a SPECIFIC moment happening in the story.
- CRITICAL: NEVER put a short summary or event label like "Steve arrived" or "They talk at the park" in "imagePrompt"! Put the short narration sentence in "caption". Put the FULL, rich, concrete camera prompt (60–115 words for natural-language models, 55–95 high-signal comma tags for Anima/SDXL) in "imagePrompt", specifying: camera angle/lens, exact character look/hair/body/clothing, concrete grounded pose & limb placement, micro-expression & gaze, setting/props, directional lighting, palette, and art style.
- Give each panel a crisp comic narration "caption" (1 sentence, third-person graphic-novel feel) and an optional short "excerpt" (real quote or memorable spoken line from the scene).
- Choose "recommendedAspect" smartly: "16:9" for wide cinematic rooms/landscapes, "4:3" for medium two-shots, "3:4" for close-up emotional or vertical character panels, "1:1" for balanced detail shots.
- Keep ALL "imagePrompt" and "negativePrompt" fields strictly in English with ZERO speech bubbles, text, or comic borders inside the generated image.
- Return ONLY strict valid JSON:
{
  "scenes": [
    {
      "chapterIndex": 0,
      "title": "Short dramatic title (2–5 words)",
      "caption": "Graphic-novel narration line describing this exact moment.",
      "excerpt": "Optional short dialogue/quote line from the story.",
      "characterNames": ["Exact Name"],
      "placeName": "Exact Place Name",
      "shotType": "Wide Establishing | Medium Shot | Medium Two-Shot | Close-Up | Over-the-Shoulder | Detail Shot | Full Body",
      "recommendedAspect": "16:9 | 4:3 | 3:4 | 1:1",
      "imagePrompt": "FULL detailed model-native image prompt (NEVER a short title/summary!).",
      "negativePrompt": "..."
    }
  ]
}`;

  const ac = attachRequestAbort(req, res);
  try {
    let sourceMaterial = '';
    if (hasDigests) {
      sourceMaterial = `Story Title: ${title}\nTotal Chapters: ${chapterCount}\n\nSequential Full-Story Notes:\n${digests
        .map((d: { label?: string; digest?: string }, i: number) => `### ${d.label || `Part ${i + 1}`}\n${String(d.digest || '')}`)
        .join('\n\n')}`.slice(0, 450000);
    } else {
      sourceMaterial = `Story Title: ${title}\nTotal Chapters: ${chapterCount}\n\n${chapters
        .map(
          (ch: { index?: number; title?: string; content?: string }, i: number) =>
            `=== [ChapterIndex=${Number(ch.index ?? i)}] ${ch.title || `Chapter ${i + 1}`} ===\n${String(ch.content || '').slice(0, 200000)}`
        )
        .join('\n\n')}`.slice(0, 450000);
    }

    const rawResult = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature: 0.25,
      systemPrompt,
      userPrompt: `Adapt this story into ${clampedCount} chronological comic-book storyboard panels. Make EVERY single "imagePrompt" rich, vivid, concrete, and strictly formatted for ${resolvedProfile.toUpperCase()}:\n\n${sourceMaterial}`,
      maxTokens: 16000,
      timeoutMs: 240000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(rawResult) as Record<string, unknown>;
    let scenes = normalizeScenesArray(
      parsed.scenes ?? parsed.panels ?? parsed,
      chapterCount - 1,
      profileSpec.defaultNegative
    );

    // Automatic prompt-detail gate: expand any weak/short stub imagePrompt (like "Steve arrived") using the real story context!
    const weakIndexes = scenes
      .map((s, idx) => {
        const wc = s.imagePrompt.split(/\s+/).filter(Boolean).length;
        return s.imagePrompt.length < 110 || wc < 18 ? idx : -1;
      })
      .filter((idx) => idx >= 0);

    if (weakIndexes.length > 0 && !ac.signal.aborted) {
      try {
        const repairPayload = weakIndexes.map((idx) => {
          const s = scenes[idx];
          return {
            index: idx,
            chapterIndex: s.chapterIndex,
            title: s.title,
            caption: s.caption,
            excerpt: s.excerpt || '',
            shotType: s.shotType || 'Medium Shot',
            characterNames: s.characterNames,
            placeName: s.placeName || '',
            weakPrompt: s.imagePrompt,
          };
        });
        const repairRaw = await callConfiguredProvider({
          provider,
          baseUrl,
          apiKey,
          model,
          temperature: 0.3,
          systemPrompt: `You are an elite ${resolvedProfile.toUpperCase()} image prompt engineer fixing weak/short comic panel prompts.
${tasteBrief}
${profileSpec.guide}${styleHint}
${charRefBlock}
${placeRefBlock}
For EVERY panel listed, rewrite its "imagePrompt" into a FULL, concrete, vivid ${promptStyle === 'tags' ? '60-90 tag' : '75-120 word'} English prompt based strictly on the scene caption, characters, place, and story context. ZERO short summaries!
Return ONLY strict JSON: { "repaired": [ { "index": 0, "imagePrompt": "...", "negativePrompt": "..." } ] }`,
          userPrompt: `Story context:\n${sourceMaterial.slice(0, 200000)}\n\nPanels needing full expert prompts:\n${JSON.stringify(repairPayload)}`,
          maxTokens: 10000,
          timeoutMs: 180000,
          externalSignal: ac.signal,
          jsonMode: true,
        });
        const repParsed = extractJSON(repairRaw) as {
          repaired?: Array<{ index?: number; imagePrompt?: string; negativePrompt?: string }>;
        };
        if (Array.isArray(repParsed.repaired)) {
          scenes = scenes.map((s, idx) => {
            const fix = repParsed.repaired?.find((r) => Number(r.index) === idx);
            if (!fix?.imagePrompt || String(fix.imagePrompt).trim().length <= s.imagePrompt.length) return s;
            return {
              ...s,
              imagePrompt: String(fix.imagePrompt).trim().slice(0, 1600),
              negativePrompt:
                typeof fix.negativePrompt === 'string' && fix.negativePrompt.trim()
                  ? fix.negativePrompt.trim().slice(0, 500)
                  : s.negativePrompt,
            };
          });
        }
      } catch {
        // Keep original scenes if optional repair pass times out
      }
    }

    return res.json({
      scenes,
      promptStyle,
      modelProfile: resolvedProfile,
      imageModel,
      generatedAt: Date.now(),
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Storyboard scene generation failed.',
    });
  }
});

// One-tap Expert Prompt Rewriter / Upgrader for ANY Codex card or Comic Scene
app.post('/api/ai/rewrite-prompt', async (req, res) => {
  const {
    provider = 'openai-compatible',
    baseUrl = '',
    apiKey = '',
    model = '',
    targetType = 'entry',
    category = 'character',
    name = '',
    description = '',
    appearance = '',
    visualAnchor = '',
    currentPrompt = '',
    currentNegative = '',
    userTweak = '',
    storyTitle = '',
    imageModel = 'walANIMA_v10Base10.safetensors',
    modelProfile = 'auto',
    promptStylePref = 'auto',
    stylePrefix = '',
    promptPreferences,
  } = req.body || {};

  const resolvedProfile = detectServerModelProfile(String(imageModel || ''), String(modelProfile || 'auto'));
  const tastePrefs = (promptPreferences && typeof promptPreferences === 'object' ? promptPreferences : {}) as ServerPromptPreferences;
  const profileSpec = getServerModelPromptSpec(resolvedProfile, String(imageModel || resolvedProfile), tastePrefs);
  const tasteBrief = formatUserTasteBrief(resolvedProfile, tastePrefs);
  const promptStyle =
    promptStylePref === 'natural' || promptStylePref === 'tags'
      ? promptStylePref
      : profileSpec.promptStyle;

  const styleHint = String(stylePrefix || '').trim()
    ? `\nGlobal Art Style Prefix to weave seamlessly: "${String(stylePrefix).trim().slice(0, 300)}"`
    : '';
  const tweakHint = String(userTweak || '').trim()
    ? `\nONE-LINE USER TWEAK (apply this exact request strongly!): "${String(userTweak).trim().slice(0, 400)}"`
    : '';

  const ac = attachRequestAbort(req, res);
  try {
    const rawResult = await callConfiguredProvider({
      provider,
      baseUrl,
      apiKey,
      model,
      temperature: 0.35,
      systemPrompt: `You are an elite ${resolvedProfile.toUpperCase()} image prompt engineer helping a reader who is NOT good at writing prompts.
Your job: transform weak, plain, or outdated character/place/scene notes into ONE extraordinarily sharp, vivid, anatomically clean, model-native image prompt + negative prompt that faithfully obeys the user's personal taste preferences.

${tasteBrief}

${profileSpec.guide}${styleHint}${tweakHint}

Return ONLY strict valid JSON (no markdown fences):
{
  "imagePrompt": "Upgraded expert ${promptStyle === 'tags' ? 'tag-based' : 'natural-language'} prompt in English, zero speech bubbles/text.",
  "negativePrompt": "Targeted negative prompt in English (${resolvedProfile === 'zimage' ? 'empty string ""' : 'anatomy + user avoid list'}).",
  "whyItWorks": "1 short plain-English sentence (under 20 words) summarizing what you improved."
}`,
      userPrompt: `Story: ${String(storyTitle || 'Untitled').slice(0, 240)}
Target: ${targetType === 'scene' ? 'Comic Scene Panel' : `Codex ${String(category || 'character')}`}
Title/Name: ${String(name || '').slice(0, 200)}
Description / Action: ${String(description || '').slice(0, 4000)}
Appearance / Setting: ${String(appearance || '').slice(0, 4000)}
Locked Visual Anchor: ${String(visualAnchor || '').slice(0, 2000)}
Current Weak Prompt: ${String(currentPrompt || '').slice(0, 4000)}
Current Negative: ${String(currentNegative || '').slice(0, 2000)}

Upgrade this into an expert ${resolvedProfile.toUpperCase()} prompt right now.`,
      maxTokens: 4000,
      timeoutMs: 90000,
      externalSignal: ac.signal,
      jsonMode: true,
    });

    const parsed = extractJSON(rawResult) as Record<string, unknown>;
    const upgradedPrompt = String(parsed.imagePrompt || '').trim().slice(0, 1600);
    if (!upgradedPrompt) {
      return res.status(400).json({ error: 'Model returned an empty upgraded prompt. Try again.' });
    }
    const rawNeg = typeof parsed.negativePrompt === 'string' ? parsed.negativePrompt.trim() : '';
    const finalNeg =
      resolvedProfile === 'zimage'
        ? ''
        : mergeNegativeWithExtra(rawNeg || profileSpec.defaultNegative, tastePrefs.customNegativeExtra);

    return res.json({
      imagePrompt: upgradedPrompt,
      negativePrompt: finalNeg.slice(0, 700),
      whyItWorks: String(parsed.whyItWorks || 'Upgraded framing, lighting, and taste details.').trim().slice(0, 180),
      modelProfile: resolvedProfile,
      promptStyle,
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Prompt upgrade failed.',
    });
  }
});

// Shared helper invoked by /api/ai/generate-image and /api/ai/test-image
async function runImageGeneration(params: {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  promptStyle?: string;
  signal: AbortSignal;
}): Promise<{ imageDataUrl: string; revisedPrompt?: string; model: string; promptStyle: 'natural' | 'tags' }> {
  const {
    provider = 'nanogpt',
    baseUrl = '',
    apiKey = '',
    model = 'z-image-turbo',
    prompt = '',
    negativePrompt = '',
    aspectRatio = '3:4',
    promptStyle = 'auto',
    signal,
  } = params;

  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error('Image prompt is required.');

  const effectiveStyle = resolveServerPromptStyle(String(model), String(promptStyle));
  const dims = aspectRatioToSize(String(aspectRatio));

  // 1. Google Gemini / Imagen
  if (provider === 'gemini') {
    const key = String(apiKey || '').trim() || process.env.GEMINI_API_KEY || '';
    if (!key) throw new Error('Gemini API key is required. Configure it in Settings.');
    const ai = new GoogleGenAI({ apiKey: key });
    const chosenModel = String(model || 'gemini-2.5-flash-image').trim();

    if (/^imagen/i.test(chosenModel)) {
      const resp = await ai.models.generateImages({
        model: chosenModel,
        prompt: cleanPrompt,
        config: {
          numberOfImages: 1,
          aspectRatio: (['1:1', '3:4', '4:3', '9:16', '16:9'].includes(aspectRatio)
            ? aspectRatio
            : '3:4') as '1:1' | '3:4' | '4:3' | '9:16' | '16:9',
          outputMimeType: 'image/jpeg',
        },
      });
      const b64 = resp.generatedImages?.[0]?.image?.imageBytes;
      if (!b64) throw new Error('Imagen returned no image data.');
      return {
        imageDataUrl: `data:image/jpeg;base64,${b64}`,
        model: chosenModel,
        promptStyle: effectiveStyle,
      };
    }

    const resp = await ai.models.generateContent({
      model: chosenModel,
      contents: cleanPrompt,
      config: { responseModalities: ['IMAGE', 'TEXT'] },
    });
    const parts = resp.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find((p) => p.inlineData?.data && p.inlineData?.mimeType?.startsWith('image/'));
    if (!imgPart?.inlineData?.data) {
      throw new Error('Gemini returned no image. Try selecting gemini-2.5-flash-image or imagen-3.0-generate-002.');
    }
    const mime = imgPart.inlineData.mimeType || 'image/png';
    return {
      imageDataUrl: `data:${mime};base64,${imgPart.inlineData.data}`,
      model: chosenModel,
      promptStyle: effectiveStyle,
    };
  }

  // 2. Hugging Face Inference Router
  if (provider === 'huggingface') {
    const key = String(apiKey || '').trim();
    if (!key) throw new Error('Hugging Face API token is required in Settings.');
    const base = (String(baseUrl || '').trim() || 'https://router.huggingface.co/hf-inference/models').replace(/\/+$/, '');
    const cleanModel = String(model || 'Tongyi-MAI/Z-Image-Turbo').trim().replace(/^\/+/, '');
    const endpoint = `${base}/${cleanModel}`;
    if (isPrivateOrDisallowedUrl(endpoint, false)) {
      throw new Error('Invalid Hugging Face base URL.');
    }

    const payload: Record<string, unknown> = {
      inputs: cleanPrompt,
      parameters: {
        width: dims.width,
        height: dims.height,
        ...(negativePrompt ? { negative_prompt: String(negativePrompt).trim() } : {}),
      },
    };

    const resp = await fetch(endpoint, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Accept: 'image/png,image/jpeg,image/webp,application/json',
      },
      body: JSON.stringify(payload),
    });

    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok) {
      const errTxt = await resp.text();
      throw new Error(friendlyUpstreamError(resp.status, errTxt, 'Hugging Face'));
    }
    if (ct.startsWith('image/') && !ct.includes('svg')) {
      const buf = Buffer.from(await resp.arrayBuffer());
      const mime = ct.split(';')[0].trim();
      return {
        imageDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        model: cleanModel,
        promptStyle: effectiveStyle,
      };
    }
    const jsonText = await resp.text();
    throw new Error(`Hugging Face returned unexpected format (${ct}): ${jsonText.slice(0, 140)}`);
  }

  // 3. NanoGPT / OpenAI-Compatible / Together / Custom `/images/generations`
  const defaultBase =
    provider === 'together'
      ? 'https://api.together.xyz/v1'
      : provider === 'openai-compatible'
        ? 'https://api.openai.com/v1'
        : 'https://nano-gpt.com/api/v1';

  const base = (String(baseUrl || '').trim() || defaultBase).replace(/\/+$/, '');
  const isCustom = provider === 'custom';
  const endpoint = base.endsWith('/images/generations')
    ? base
    : `${base.replace(/\/chat\/completions$/i, '')}/images/generations`;

  if (isPrivateOrDisallowedUrl(endpoint, isCustom)) {
    throw new Error('Image API Base URL is not allowed. Use a public https:// endpoint.');
  }

  const key = String(apiKey || '').trim();
  if (!key && !isCustom) {
    throw new Error('Image API key is missing. Configure it in Settings (or toggle "Reuse Text AI API Key").');
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;

  const tryBodies: Array<Record<string, unknown>> = [
    {
      model: String(model || 'z-image-turbo').trim(),
      prompt: cleanPrompt,
      size: dims.sizeStr,
      n: 1,
      response_format: 'b64_json',
      ...(negativePrompt && effectiveStyle === 'tags' ? { negative_prompt: String(negativePrompt).trim() } : {}),
    },
    {
      model: String(model || 'z-image-turbo').trim(),
      prompt: cleanPrompt,
      size: dims.sizeStr,
      n: 1,
    },
    {
      model: String(model || 'z-image-turbo').trim(),
      prompt: cleanPrompt,
    },
  ];

  let lastStatus = 400;
  let lastErrorBody = '';
  let parsedJson: Record<string, unknown> | null = null;

  for (let attempt = 0; attempt < tryBodies.length; attempt++) {
    const resp = await fetch(endpoint, {
      method: 'POST',
      signal,
      headers,
      body: JSON.stringify(tryBodies[attempt]),
    });
    const rawTxt = await resp.text();
    if (resp.ok) {
      try {
        parsedJson = JSON.parse(rawTxt) as Record<string, unknown>;
        break;
      } catch {
        throw new Error(`Image provider returned non-JSON response: ${rawTxt.slice(0, 120)}`);
      }
    }
    lastStatus = resp.status;
    lastErrorBody = rawTxt;
    if (resp.status !== 400 && resp.status !== 422) break;
  }

  if (!parsedJson) {
    throw new Error(friendlyUpstreamError(lastStatus, lastErrorBody, 'Image API'));
  }

  const dataArr = Array.isArray(parsedJson.data) ? (parsedJson.data as Array<Record<string, unknown>>) : [];
  const imagesArr = Array.isArray(parsedJson.images) ? (parsedJson.images as Array<Record<string, unknown> | string>) : [];
  const outputArr = Array.isArray(parsedJson.output) ? (parsedJson.output as Array<string>) : [];

  const firstData = dataArr[0] || {};
  let b64 = typeof firstData.b64_json === 'string' ? firstData.b64_json : '';
  let url = typeof firstData.url === 'string' ? firstData.url : '';
  const revisedPrompt = typeof firstData.revised_prompt === 'string' ? firstData.revised_prompt : undefined;

  if (!b64 && !url && imagesArr.length > 0) {
    const firstImg = imagesArr[0];
    if (typeof firstImg === 'string') {
      if (firstImg.startsWith('http') || firstImg.startsWith('data:image/')) url = firstImg;
      else b64 = firstImg;
    } else if (firstImg && typeof firstImg === 'object') {
      if (typeof firstImg.url === 'string') url = firstImg.url;
      if (typeof firstImg.b64_json === 'string') b64 = firstImg.b64_json;
    }
  }
  if (!b64 && !url && typeof outputArr[0] === 'string') {
    url = outputArr[0];
  }

  let imageDataUrl = '';
  if (b64) {
    if (b64.length > 14 * 1024 * 1024) {
      throw new Error('Generated image payload exceeded safe size limit.');
    }
    if (b64.startsWith('data:image/')) {
      imageDataUrl = b64;
    } else {
      const mime = b64.startsWith('/9j/')
        ? 'image/jpeg'
        : b64.startsWith('UklGR')
          ? 'image/webp'
          : b64.startsWith('R0lGOD')
            ? 'image/gif'
            : 'image/png';
      imageDataUrl = `data:${mime};base64,${b64}`;
    }
  } else if (url) {
    imageDataUrl = await fetchRemoteImageAsDataUrl(url, signal);
  } else {
    throw new Error('Image API succeeded but returned no image data. Check the selected model name.');
  }

  return {
    imageDataUrl,
    revisedPrompt,
    model: String(model),
    promptStyle: effectiveStyle,
  };
}

// Explicit user-action AI Image Generation proxy (Chroma, Z-Image Turbo, HiDream, FLUX, Gemini, HF, OpenAI-compatible)
app.post('/api/ai/generate-image', async (req, res) => {
  const {
    provider = 'nanogpt',
    baseUrl = '',
    apiKey = '',
    model = 'z-image-turbo',
    prompt = '',
    negativePrompt = '',
    aspectRatio = '3:4',
    promptStyle = 'auto',
  } = req.body || {};

  const ac = attachRequestAbort(req, res);
  const { signal, cleanup, didTimeout } = combineSignals(ac.signal, 110000);

  try {
    const result = await runImageGeneration({
      provider,
      baseUrl,
      apiKey,
      model,
      prompt,
      negativePrompt,
      aspectRatio,
      promptStyle,
      signal,
    });
    return res.json(result);
  } catch (err) {
    if (res.headersSent) return;
    if (didTimeout()) {
      return res.status(408).json({
        error: 'Image generation timed out. Try a faster model like Z-Image Turbo or FLUX Schnell.',
      });
    }
    if (ac.signal.aborted) {
      return res.status(499).json({ error: 'Image generation cancelled.' });
    }
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Image generation failed.',
    });
  } finally {
    cleanup();
  }
});

// Explicit user-action quick test for Image API
app.post('/api/ai/test-image', async (req, res) => {
  const t0 = Date.now();
  const {
    provider = 'nanogpt',
    baseUrl = '',
    apiKey = '',
    model = 'z-image-turbo',
    promptStyle = 'auto',
  } = req.body || {};

  const style = resolveServerPromptStyle(String(model), String(promptStyle));
  const testPrompt =
    style === 'tags'
      ? 'scenery, no humans, antique golden lantern on wooden desk, warm candlelight, dark background, cinematic lighting, detailed'
      : 'A single antique brass lantern glowing warmly on a dark wooden desk inside a quiet library, soft golden light, atmospheric moody photography.';

  const ac = attachRequestAbort(req, res);
  const { signal, cleanup, didTimeout } = combineSignals(ac.signal, 75000);
  try {
    const result = await runImageGeneration({
      provider,
      baseUrl,
      apiKey,
      model,
      prompt: testPrompt,
      aspectRatio: '1:1',
      promptStyle: style,
      signal,
    });
    return res.json({
      ok: true,
      latencyMs: Date.now() - t0,
      model: result.model,
      promptStyle: result.promptStyle,
      previewDataUrl: result.imageDataUrl,
    });
  } catch (err) {
    if (res.headersSent) return;
    return res.status(400).json({
      ok: false,
      error: didTimeout()
        ? 'Image API test timed out.'
        : err instanceof Error
          ? err.message
          : 'Image API test failed.',
    });
  } finally {
    cleanup();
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
