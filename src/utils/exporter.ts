import JSZip from 'jszip';
import type { Folder, Story, StoryIntelAnalysis } from '../types/archive';
import { archivistDB } from '../db/database';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'untitled';
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildFolderPath(folderId: string | null, folderMap: Map<string, Folder>): string {
  const parts: string[] = [];
  let cur = folderId ? folderMap.get(folderId) : undefined;
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    parts.unshift(sanitizeFilename(cur.name));
    cur = cur.parentId ? folderMap.get(cur.parentId) : undefined;
  }
  return parts.join('/');
}

export async function exportStandardJSON(): Promise<void> {
  const data = await archivistDB.exportFullArchiveObject();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload(blob, `the-archivist-backup-${stamp}.json`);
}

export async function exportPlainTextUTF8(): Promise<void> {
  const data = await archivistDB.exportFullArchiveObject();
  const lines: string[] = [];
  for (const s of data.stories) {
    lines.push('========================================');
    lines.push(`TITLE: ${s.title}`);
    if (s.author) lines.push(`AUTHOR: ${s.author}`);
    if (s.tags.length) lines.push(`TAGS: ${s.tags.join(', ')}`);
    lines.push(`UUID: ${s.id}`);
    lines.push('========================================\n');
    lines.push(s.content);
    lines.push('\n\n');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload(blob, `the-archivist-export-${stamp}.txt`);
}

export async function exportObsidianVaultZip(): Promise<void> {
  const data = await archivistDB.exportFullArchiveObject();
  const zip = new JSZip();
  const folderMap = new Map<string, Folder>(data.folders.map((f) => [f.id, f]));
  const analysisByStory = new Map<string, StoryIntelAnalysis[]>();
  for (const a of data.analyses) {
    const arr = analysisByStory.get(a.storyId) || [];
    arr.push(a);
    analysisByStory.set(a.storyId, arr);
  }

  for (const s of data.stories) {
    const folderPath = buildFolderPath(s.folderId, folderMap);
    const filename = `${sanitizeFilename(s.title)}.md`;
    const fullPath = folderPath ? `${folderPath}/${filename}` : filename;

    const yaml = [
      '---',
      `id: "${s.id}"`,
      `title: "${s.title.replace(/"/g, '\\"')}"`,
      s.author ? `author: "${s.author.replace(/"/g, '\\"')}"` : null,
      `word_count: ${s.wordCount}`,
      s.endingType ? `ending: "${s.endingType}"` : null,
      s.readingStatus ? `status: "${s.readingStatus}"` : null,
      `favorite: ${s.favorite}`,
      s.tags.length ? `tags:\n${s.tags.map((t) => `  - "${t.replace(/"/g, '\\"')}"`).join('\n')}` : null,
      s.genres.length ? `genres:\n${s.genres.map((g) => `  - "${g.replace(/"/g, '\\"')}"`).join('\n')}` : null,
      s.sourceUrls.length ? `sources:\n${s.sourceUrls.map((u) => `  - "${u}"`).join('\n')}` : null,
      `created_at: "${new Date(s.createdAt).toISOString()}"`,
      '---',
      '',
    ]
      .filter((line): line is string => line !== null)
      .join('\n');

    const latestIntel = (analysisByStory.get(s.id) || []).sort((a, b) => b.version - a.version)[0];
    let intelMd = '';
    if (latestIntel) {
      intelMd = `\n\n---\n\n## Story Intel (v${latestIntel.version} — ${latestIntel.model})\n\n` +
        `### Summary\n${latestIntel.structured.summary}\n\n` +
        `### Ending & Mood\n- Ending: ${latestIntel.structured.vibeCheck.endingLabel}\n- Mood: ${latestIntel.structured.vibeCheck.mood}\n\n` +
        `### Timeline\n${latestIntel.structured.timeline.map((t) => `${t.order}. **${t.title}** — ${t.description}`).join('\n')}\n\n` +
        `### Characters\n${latestIntel.structured.characters.map((c) => `- **${c.name}** (${c.role}): ${c.description}`).join('\n')}\n`;
    }

    zip.file(fullPath, `${yaml}# ${s.title}\n\n${s.content}${intelMd}`);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload(blob, `the-archivist-obsidian-${stamp}.zip`);
}

export async function exportOfflineWebsiteHTML(): Promise<void> {
  const data = await archivistDB.exportFullArchiveObject();
  const safeData = JSON.stringify({
    stories: data.stories.map((s: Story) => ({
      id: s.id,
      title: s.title,
      author: s.author,
      tags: s.tags,
      genres: s.genres,
      endingType: s.endingType,
      wordCount: s.wordCount,
      content: s.content,
    })),
    exportedAt: data.exportedAt,
  }).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>The Archivist — Offline Export</title>
<style>
  body { margin: 0; background: #000; color: #f4f4f5; font-family: system-ui, -apple-system, sans-serif; }
  header { position: sticky; top: 0; background: #0a0a0c; border-bottom: 1px solid #27272a; padding: 14px 20px; display: flex; gap: 12px; align-items: center; }
  h1 { font-size: 18px; color: #f5b800; margin: 0; white-space: nowrap; }
  input { flex: 1; background: #18181b; border: 1px solid #27272a; color: #f4f4f5; padding: 9px 12px; border-radius: 10px; font-size: 14px; }
  main { max-width: 900px; margin: 0 auto; padding: 20px; display: grid; gap: 14px; }
  .card { background: #121214; border: 1px solid #27272a; border-radius: 14px; padding: 16px; cursor: pointer; }
  .card:hover { border-color: #f5b80066; }
  .meta { font-size: 12px; color: #a1a1aa; margin-top: 6px; }
  .reader { display: none; white-space: pre-wrap; line-height: 1.75; font-family: Georgia, serif; font-size: 18px; background: #121214; border: 1px solid #27272a; border-radius: 14px; padding: 24px; }
  button { background: #f5b800; color: #000; border: none; padding: 8px 14px; border-radius: 8px; font-weight: 600; cursor: pointer; }
</style>
</head>
<body>
<header>
  <h1>The Archivist</h1>
  <input id="q" placeholder="Filter stories..." />
</header>
<main>
  <div id="list"></div>
  <article id="reader" class="reader"></article>
</main>
<script>
const ARCHIVE = ${safeData};
const listEl = document.getElementById('list');
const readerEl = document.getElementById('reader');
const qEl = document.getElementById('q');
function render(filter) {
  readerEl.style.display = 'none';
  listEl.style.display = 'grid';
  listEl.style.gap = '12px';
  const f = (filter || '').toLowerCase();
  const rows = ARCHIVE.stories.filter(s => !f || (s.title + ' ' + s.author + ' ' + s.tags.join(' ') + ' ' + s.content).toLowerCase().includes(f));
  listEl.innerHTML = rows.map(s => '<div class="card" data-id="' + s.id + '"><div style="font-weight:700;font-size:17px">' + s.title.replace(/</g,'&lt;') + '</div><div class="meta">' + (s.author || 'Unknown') + ' · ' + s.wordCount + ' words' + (s.tags.length ? ' · ' + s.tags.join(', ') : '') + '</div></div>').join('') || '<p style="color:#71717a">No matching entries.</p>';
  listEl.querySelectorAll('.card').forEach(el => {
    el.onclick = () => {
      const s = ARCHIVE.stories.find(x => x.id === el.dataset.id);
      if (!s) return;
      listEl.style.display = 'none';
      readerEl.style.display = 'block';
      readerEl.innerHTML = '<button id="back">Back to Library</button><h2 style="margin:18px 0 6px">' + s.title.replace(/</g,'&lt;') + '</h2><div class="meta" style="margin-bottom:20px">' + (s.author || '') + '</div>' + s.content.replace(/</g,'&lt;');
      document.getElementById('back').onclick = () => render(qEl.value);
    };
  });
}
qEl.oninput = () => render(qEl.value);
render('');
</script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload(blob, `the-archivist-offline-${stamp}.html`);
}

export async function exportSingleStoryMarkdown(story: Story, latestAnalysis?: StoryIntelAnalysis): Promise<void> {
  let content = `# ${escapeHtml(story.title)}\n`;
  if (story.author) content += `*${story.author}*\n\n`;
  if (story.sourceUrls?.length) {
    content += `Sources:\n${story.sourceUrls.map((u) => `- ${u}`).join('\n')}\n\n`;
  }
  content += `\n${story.content}\n`;
  if (story.originalContent?.trim()) {
    const langLabel = story.originalLanguage ? ` (${story.originalLanguage})` : '';
    content += `\n---\n\n## Original Text${langLabel}\n\n${story.originalContent}\n`;
  }
  if (latestAnalysis) {
    content += `\n---\n\n## Story Intel\n${latestAnalysis.structured.summary}\n`;
  }
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, `${sanitizeFilename(story.title)}.md`);
}
