import type { EndingType, Story, StoryIntelAnalysis } from '../types/archive';

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback fast 64-bit style hex hash when subtle crypto is unavailable
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function detectLanguage(text: string): 'en' | 'ar' | 'zh' | 'mixed' {
  const sample = text.slice(0, 4000);
  const arCount = (sample.match(/[\u0600-\u06FF]/g) || []).length;
  const zhCount = (sample.match(/[\u4E00-\u9FFF]/g) || []).length;
  const enCount = (sample.match(/[A-Za-z]/g) || []).length;
  const total = arCount + zhCount + enCount || 1;
  const arRatio = arCount / total;
  const zhRatio = zhCount / total;
  const enRatio = enCount / total;
  if (arRatio > 0.5) return 'ar';
  if (zhRatio > 0.35) return 'zh';
  if (enRatio > 0.65) return 'en';
  if (arRatio > 0.2 || zhRatio > 0.15) return 'mixed';
  return 'en';
}

export function isMostlyRTL(text: string): boolean {
  const sample = text.slice(0, 600);
  const rtlChars = (sample.match(/[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/g) || []).length;
  const latinChars = (sample.match(/[A-Za-z]/g) || []).length;
  return rtlChars > latinChars && rtlChars > 4;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Count CJK characters individually and space-delimited words for Latin/Arabic
  const cjk = (trimmed.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/g) || []).length;
  const withoutCjk = trimmed.replace(/[\u4E00-\u9FFF\u3400-\u4DBF]/g, ' ');
  const words = withoutCjk.split(/\s+/).filter((w) => w.length > 0).length;
  return cjk + words;
}

export function makeExcerpt(text: string, maxLen = 190): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trimEnd() + '...';
}

export function inferTitleFromText(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .find((l) => l.length > 0);
  if (!firstLine) return 'Untitled Entry';
  return firstLine.length > 72 ? firstLine.slice(0, 69).trimEnd() + '...' : firstLine;
}

export interface CleanTextResult {
  cleaned: string;
  removedLines: number;
  removedChars: number;
  fixesApplied: string[];
}

export function cleanStoryText(input: string): CleanTextResult {
  const fixes = new Set<string>();
  const originalLines = input.replace(/\r\n/g, '\n').split('\n');
  let removedLines = 0;

  const adPatterns = [
    /^\s*(advertisement|sponsored|subscribe to our newsletter|follow us on|share this story)\s*$/i,
    /^\s*(cookie policy|privacy policy|terms of service|accept all cookies)\s*$/i,
    /^\s*(click here to|try the free|models online now|live cams)\b/i,
    /https?:\/\/\S*(utm_|ref=|tracking|doubleclick|googlesyndication)\S*/i,
    /^\s*(previous chapter|next chapter|table of contents|back to top)\s*$/i,
    /^\s*[-_=*]{5,}\s*$/,
  ];

  const seenBannerLines = new Map<string, number>();
  const filtered: string[] = [];

  for (const rawLine of originalLines) {
    let line = rawLine.replace(/\u00a0/g, ' ').replace(/[ \t]+$/g, '');

    if (adPatterns.some((rx) => rx.test(line))) {
      removedLines++;
      fixes.add('Removed ad banners and navigation noise');
      continue;
    }

    // Strip inline tracking query parameters from URLs
    if (/https?:\/\/\S+\?(?:[^\s]*utm_)/i.test(line)) {
      line = line.replace(/([?&])(utm_[^=&\s]+=[^&\s]*&?)/gi, '');
      line = line.replace(/[?&]+(\s|$)/g, '$1');
      fixes.add('Cleaned URL tracking parameters');
    }

    // Normalize smart quotes & stray control chars
    const normalized = line
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u200B-\u200D\uFEFF]/g, '');
    if (normalized !== line) {
      line = normalized;
      fixes.add('Normalized typography quotes & invisible characters');
    }

    // Deduplicate repeated short header lines (>2 occurrences)
    const trimmed = line.trim();
    if (trimmed.length > 0 && trimmed.length < 48) {
      const count = (seenBannerLines.get(trimmed) || 0) + 1;
      seenBannerLines.set(trimmed, count);
      if (count >= 3 && !/^(chapter|\*{3}|—)/i.test(trimmed)) {
        removedLines++;
        fixes.add('Removed repeated boilerplate headers');
        continue;
      }
    }

    // Collapse multiple spaces inside prose
    const spaced = line.replace(/  +/g, ' ');
    if (spaced !== line && line.trim().length > 0) {
      line = spaced;
      fixes.add('Collapsed excessive inline whitespace');
    }

    filtered.push(line);
  }

  // Collapse 3+ consecutive blank lines into 2
  let joined = filtered.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (joined.length < input.replace(/\r\n/g, '\n').trim().length) {
    if (!fixes.size) fixes.add('Trimmed excessive blank lines');
  }

  // Unwrap hard-broken mid-sentence newlines (only when line doesn't end with punctuation and next starts lowercase)
  const beforeUnwrap = joined;
  joined = joined.replace(/([a-zA-Z,;])\n([a-z])/g, '$1 $2');
  if (joined !== beforeUnwrap) {
    fixes.add('Repaired hard-wrapped mid-sentence lines');
  }

  const removedChars = Math.max(0, input.length - joined.length);
  return {
    cleaned: joined,
    removedLines,
    removedChars,
    fixesApplied: Array.from(fixes),
  };
}

export interface RawChapterSplit {
  title: string;
  content: string;
}

export function splitIntoChapters(content: string): RawChapterSplit[] {
  const normalized = content.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [{ title: 'Chapter 1', content: '' }];

  const headingRegex = /^(?:#{1,3}\s+|)(Chapter\s+\d+[^\n]*|CHAPTER\s+[IVXLC\d]+[^\n]*|Part\s+\d+[^\n]*|Prologue[^\n]*|Epilogue[^\n]*|الفصل\s+[\u0660-\u0669\d]+[^\n]*|第[一二三四五六七八九十百千万\d]+[章节回][^\n]*)$/gm;

  const matches: Array<{ index: number; title: string; end: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = headingRegex.exec(normalized)) !== null) {
    matches.push({
      index: match.index,
      title: match[1].trim(),
      end: match.index + match[0].length,
    });
  }

  if (matches.length <= 1) {
    // Check explicit scene-break marker "=== Chapter ==="
    const dividerParts = normalized.split(/\n\s*===\s*\n/).map((p) => p.trim()).filter(Boolean);
    if (dividerParts.length > 1) {
      return dividerParts.map((part, idx) => ({
        title: `Chapter ${idx + 1}`,
        content: part,
      }));
    }
    return [{ title: matches[0]?.title || 'Full Text', content: normalized }];
  }

  const chapters: RawChapterSplit[] = [];
  if (matches[0].index > 80) {
    const preamble = normalized.slice(0, matches[0].index).trim();
    if (preamble) chapters.push({ title: 'Opening', content: preamble });
  }

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].end;
    const end = i + 1 < matches.length ? matches[i + 1].index : normalized.length;
    const body = normalized.slice(start, end).trim();
    chapters.push({
      title: matches[i].title,
      content: body || normalized.slice(matches[i].index, end).trim(),
    });
  }

  return chapters;
}

export function formatWordCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 10_000) return `${(count / 1_000).toFixed(1)}k`;
  return count.toLocaleString();
}

export function formatDateShort(ts: number): string {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function createSeedData(): {
  folders: Array<{ id: string; name: string; parentId: string | null }>;
  stories: Array<{
    id: string;
    title: string;
    author: string;
    content: string;
    tags: string[];
    genres: string[];
    tone: string;
    warnings: string[];
    endingType: EndingType;
    intensity: 'Mild' | 'Medium' | 'Intense';
    favorite: boolean;
    folderId: string | null;
    sourceUrls: string[];
  }>;
  analyses: Array<Omit<StoryIntelAnalysis, 'id' | 'sourceHash'>>;
} {
  const folderClassicsId = 'seed-folder-historical';
  const folderWorldId = 'seed-folder-world-lit';
  const folderArabicId = 'seed-folder-arabic';
  const folderEastAsiaId = 'seed-folder-chinese';

  const sourGrapesContent = `Chapter 1: The Arrival

In the scorching heatwave of 1765 in southwest France, dust hung motionless above the limestone terraces of Chateau la Feete. Twelve vineyard workers stood in the hard dirt beside the dry oak pressing troughs, their sleeves knotted above elbows stained purple from the late summer harvest.

At the front stood Corrine du Corbieres, forewoman for six harvests and keeper of the valley ledgers. She squinted toward the cypress lane where a single horse-drawn cart crept upward from the parish square, carrying a driver appointed by the Social Charter Committee.

"Halt the work," Corrine murmured. Nobody argued. Eleven pairs of hands lowered baskets into the shade, arms folded across worn linen aprons as the wheels ground over gravel.

Chapter 2: The Confrontation

When the cart stopped, Gilles de Bergerac descended with theatrical reluctance. Even stripped of his magistrate's sash, he wore indigo silk and buckled shoes ill-suited to red vineyard clay. A cord bound his wrists loosely in front of him—more symbol than restraint, yet enough to draw hushed murmurs from the stone wall.

"The committee promised a hearing," Gilles called out, lifting his chin toward the sunlit terrace. "Not a chorus of field grievances."

Corrine stepped forward with a bundle of wax-sealed payroll sheets. Every unpaid autumn, every altered bushel weight, every winter levy drawn from empty granaries sat recorded inside those folded pages. Around her, the twelve grape crushers neither shouted nor retreated. They simply watched, waiting for the arithmetic of years to speak before the sun dropped behind the ridges.`;

  const arabicContent = `الفصل الأول: مكتبة الممر القديم

في ليلة هادئة من ليالي القاهرة، كان ياسين يجلس في زاوية ضيقة من مكتبة الممر القديم، محاطاً برفوف خشبية تحمل دفاتر مخطوطة ورسائل لم تُفتح منذ عقود. كانت رائحة الورق المعتق تمتزج برائحة القهوة المرة بينما كان يقلب أوراق مذكرات تعود إلى عام ١٩٤٨.

بين صفحات دفتر أزرق صغير، وجد ياسين رسالة مطوية بعناية تحمل ختماً شمعياً مكسوراً وعنواناً مبهماً: "إلى من يعثر على المفتاح النحاسي في برج الساعة."

الفصل الثاني: الخريطة المخفية

توقف ياسين أمام النافذة المطلة على الميدان، يراقب انعكاس المصابيح الصفراء على الحجر الرطب. لم تكن الرسالة مجرد ذكرى عابرة، بل كانت تضم رسماً دقيقاً لثلاثة ممرات متقاطعة أسفل السوق القديم. أدرك في تلك اللحظة أن الأرشيف الذي ورثه عن جده لم يكن مجرد مجموعة كتب، بل خريطة تنتظر من يعيد قراءتها بعين جديدة.`;

  const chineseContent = `第一章：夜班列车

凌晨两点，穿越大山的长途夜班列车缓缓停靠在一座没有标识的旧站台上。林知远合上手中的笔记本，透过起雾的车窗望向昏黄的站灯。站台尽头的木质信箱上，积着一层薄薄的秋霜。

列车员低声提醒他只停留三分钟。林知远却注意到石柱上贴着一张褪色的便条，上面写着父亲熟悉的行书：“若再次经过七号支线，请在站长室取走那本未寄出的航海日志。”

第二章：未寄出的日志

推开站长室虚掩的木门，旧钟摆依然有节奏地摇晃着。桌上安静地放着一册深褐色布面日志，夹页里留着一张手绘的潮汐图和一枚生锈的指南针。当汽笛在山谷间再次回响时，林知远把日志收入帆布包，转身踏上归途，心中明白这段跨越二十年的寻迹才刚刚开始。`;

  return {
    folders: [
      { id: folderClassicsId, name: 'Historical Fiction', parentId: null },
      { id: folderWorldId, name: 'World Literature', parentId: null },
      { id: folderArabicId, name: 'Arabic Archive', parentId: folderWorldId },
      { id: folderEastAsiaId, name: 'Chinese Stories', parentId: folderWorldId },
    ],
    stories: [
      {
        id: 'seed-story-sour-grapes',
        title: 'Sour Grapes',
        author: 'Archival Collection',
        content: sourGrapesContent,
        tags: ['1765', 'France', 'Vineyard', 'Justice'],
        genres: ['Historical', 'Drama'],
        tone: 'Suspenseful',
        warnings: [],
        endingType: 'open',
        intensity: 'Medium',
        favorite: false,
        folderId: folderClassicsId,
        sourceUrls: ['https://archive.example.org/historical/sour-grapes'],
      },
      {
        id: 'seed-story-cairo-archive',
        title: 'مكتبة الممر القديم',
        author: 'ياسين المنصوري',
        content: arabicContent,
        tags: ['القاهرة', 'رسالة', 'مخطوطات', 'mystery', 'letter'],
        genres: ['Mystery', 'Literary'],
        tone: 'Atmospheric',
        warnings: [],
        endingType: 'open',
        intensity: 'Mild',
        favorite: true,
        folderId: folderArabicId,
        sourceUrls: [],
      },
      {
        id: 'seed-story-night-train',
        title: '夜班列车 · Night Train',
        author: '林知远',
        content: chineseContent,
        tags: ['列车', '日志', 'train', 'journal', 'mystery'],
        genres: ['Mystery', 'Drama'],
        tone: 'Reflective',
        warnings: [],
        endingType: 'free',
        intensity: 'Mild',
        favorite: false,
        folderId: folderEastAsiaId,
        sourceUrls: [],
      },
    ],
    analyses: [
      {
        storyId: 'seed-story-sour-grapes',
        version: 1,
        provider: 'Sample Archive',
        model: 'offline-seed',
        promptVersion: 'v1.0',
        chaptersProcessed: 2,
        generatedAt: Date.now() - 86_400_000,
        structured: {
          vibeCheck: {
            endingType: 'open',
            endingLabel: 'Open',
            intensity: 'Medium',
            mood: 'Tense, simmering, poised for reckoning',
            spoiler:
              'Corrine presents verified payroll ledgers documenting years of withheld wages and altered bushel weights, shifting moral and legal leverage entirely to the workers while leaving the committee sentence unresolved.',
          },
          summary:
            'Set in 1765 southwest France during a sweltering heatwave, the story depicts a tense confrontation between a group of twelve vineyard workers and their aristocratic employer, Gilles de Bergerac. Led by Corrine du Corbieres, the workers halt their grape-pressing labor to confront the man legally found to have wronged them, creating a charged atmosphere of accountability and unresolved justice.',
          timeline: [
            {
              order: 1,
              title: 'The Arrival',
              description:
                'On a scorching afternoon in 1765, Corrine du Corbieres spots a horse-drawn cart climbing the lane toward the vineyard.',
              chapterTitle: 'Chapter 1: The Arrival',
            },
            {
              order: 2,
              title: 'The Labor Halt',
              description:
                'Corrine signals the eleven other workers to set down their harvest baskets beside the oak pressing troughs.',
              chapterTitle: 'Chapter 1: The Arrival',
            },
            {
              order: 3,
              title: 'The Collective Stance',
              description:
                'Standing together in worn linen aprons with folded arms, the twelve form a unified and silent reception.',
              chapterTitle: 'Chapter 1: The Arrival',
            },
            {
              order: 4,
              title: 'The Aristocrat Steps Down',
              description:
                'A driver appointed by the Social Charter Committee halts the cart, and Gilles descends in indigo silk with bound wrists.',
              chapterTitle: 'Chapter 2: The Confrontation',
            },
            {
              order: 5,
              title: 'The Ledgers Produced',
              description:
                'Corrine brings forward wax-sealed payroll sheets documenting altered weights and unpaid harvests as the sun dips behind the ridges.',
              chapterTitle: 'Chapter 2: The Confrontation',
            },
          ],
          characters: [
            {
              name: 'Corrine du Corbieres',
              role: 'The Leader',
              description:
                'A seasoned forewoman and keeper of the valley ledgers who anchors the collective stand with quiet precision.',
              icon: 'crown',
            },
            {
              name: 'Gilles de Bergerac',
              role: 'The Corrupt Aristocrat',
              description:
                'Owner of Chateau la Feete, marked by ornate attire and defensive arrogance as he faces the consequences of years of manipulation.',
              icon: 'villain',
            },
            {
              name: 'The Twelve Grape Crushers',
              role: 'The Collective',
              description:
                'Hard-working vineyard laborers standing shoulder-to-shoulder as witnesses to both past wrongs and impending reckoning.',
              icon: 'person',
            },
          ],
          relationships: [
            {
              pair: 'Corrine du Corbieres & Gilles de Bergerac',
              dynamic: 'Record-keeper vs. authority',
              notes: 'Calm documentary evidence directly undercuts aristocratic bluster.',
            },
            {
              pair: 'Corrine & The Vineyard Workers',
              dynamic: 'Earned solidarity',
              notes: 'No one questions her call to halt the harvest.',
            },
          ],
          themes: ['Accountability', 'Collective solidarity', 'Memory preserved in ledgers', 'Class tension'],
          openThreads: [
            'What verdict will the Social Charter Committee issue after reviewing the sealed payroll sheets?',
            'Will the estate remain under worker stewardship during the autumn harvest?',
          ],
        },
      },
    ],
  };
}
