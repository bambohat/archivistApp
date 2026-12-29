// Multilingual tokenizer, Boolean/Exact-Phrase parser, scene chunker, and fallback lexical vector engine
// Primary semantic search uses Xenova/paraphrase-multilingual-MiniLM-L12-v2 (384-dim) in a Web Worker.
// Supports English, Arabic (with diacritic/alef/ya folding), and Chinese (CJK bigrams + unigrams).

export const VECTOR_DIM = 256;
export const NEURAL_MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export const NEURAL_DIM = 384;

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g;

export function normalizeMultilingual(text: string): string {
  return text
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

const STOP_WORDS = new Set([
  // Common English function words
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one',
  'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how', 'man', 'new', 'now', 'old', 'see',
  'two', 'way', 'who', 'did', 'its', 'let', 'put', 'say', 'she', 'too', 'use', 'with', 'that',
  'this', 'from', 'have', 'they', 'will', 'what', 'when', 'where', 'which', 'their', 'there',
  'been', 'were', 'into', 'than', 'then', 'them', 'some', 'would', 'could', 'about', 'after',
  'before', 'during', 'while', 'because', 'through', 'under', 'over', 'onto', 'upon', 'also',
  'just', 'like', 'very', 'really', 'only', 'even', 'still', 'back', 'here', 'these', 'those',
  'your', 'yours', 'ours', 'theirs', 'hers', 'mine', 'myself', 'himself', 'herself', 'itself',
  'being', 'having', 'does', 'done', 'should', 'shall', 'might', 'must', 'both', 'each', 'such',
  'more', 'most', 'other', 'others', 'another', 'much', 'many', 'well', 'again', 'against',
  'between', 'among', 'without', 'within', 'along', 'around', 'toward', 'towards', 'until',
  'since', 'though', 'although', 'unless', 'whether', 'while', 'whose', 'whom', 'somebody',
  'someone', 'something', 'anything', 'anyone', 'nothing', 'everything', 'everyone', 'always',
  'never', 'often', 'sometimes', 'already', 'maybe', 'probably', 'actually', 'almost',
  'gets', 'getting', 'got', 'make', 'makes', 'made', 'making', 'take', 'takes', 'took', 'taken',
  'give', 'gives', 'gave', 'given', 'tell', 'tells', 'told', 'goes', 'went', 'gone', 'going',
  'come', 'comes', 'came', 'coming', 'find', 'finds', 'found', 'finding', 'look', 'looks', 'looked',
  'want', 'wants', 'wanted', 'need', 'needs', 'needed', 'know', 'knows', 'knew', 'think', 'thinks',
  'feel', 'feels', 'felt', 'seem', 'seems', 'seemed', 'become', 'becomes', 'became', 'kept', 'keep',
  'turn', 'turns', 'turned', 'start', 'starts', 'started', 'begin', 'begins', 'began', 'end', 'ends',
  'ended', 'happens', 'happened', 'happen', 'happening', 'said', 'says', 'asked', 'ask',
  // Narrative query filler words (so "a story where the main character..." focuses on the actual scene!)
  'story', 'stories', 'tale', 'novel', 'book', 'fic', 'fanfic', 'chapter', 'chapters', 'part',
  'scene', 'scenes', 'plot', 'arc', 'ending', 'outcome', 'summary', 'read', 'reading', 'remember',
  'main', 'character', 'characters', 'protagonist', 'hero', 'heroine', 'person', 'people', 'someone',
  'guy', 'girl', 'woman', 'boy', 'female', 'male', 'mc', 'pov', 'one', 'thing', 'things', 'way',
  'place', 'time', 'moment', 'kind', 'type', 'sort', 'lot', 'bit',
  // Arabic stop words
  'من', 'في', 'على', 'إلى', 'الى', 'عن', 'مع', 'هذا', 'هذه', 'كان', 'التي', 'الذي', 'او', 'أو',
  'ما', 'لا', 'لم', 'لن', 'ان', 'أن', 'إن', 'قد', 'بين', 'بعد', 'قبل', 'حتى', 'قصة', 'قصه', 'شخصية',
  'شخصيه', 'البطل', 'بطل', 'فصل', 'رواية', 'روايه', 'مشهد', 'نهاية', 'نهايه', 'حيث', 'اللي', 'يكون',
  // Chinese stop words
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很',
  '到', '说', '要', '去', '故事', '主角', '章节', '里面', '其中', '关于', '一个', '他们', '她们', '自己',
]);

// Minimal cross-lingual fallback hints (only used when the neural model has not been downloaded yet)
const CONCEPT_GROUPS: string[][] = [
  ['letter', 'note', 'message', 'mail', 'wax', 'sealed', 'رساله', 'رسالة', 'خطاب', '便条', '信箱', '信', '日志'],
  ['archive', 'library', 'book', 'ledger', 'journal', 'diary', 'manuscript', 'مكتبه', 'دفتر', 'مخطوطات', 'ارشيف', '日志', '笔记本', '书'],
  ['train', 'station', 'journey', 'cart', 'carriage', 'travel', 'road', 'arrival', 'قطار', 'رحله', 'محطه', '列车', '站台', '归途', '旅途'],
  ['justice', 'trial', 'law', 'court', 'committee', 'verdict', 'guilty', 'unpaid', 'wronged', 'عداله', 'قانون', 'حكم', '公平', '审判'],
  ['worker', 'labor', 'harvest', 'vineyard', 'grape', 'estate', 'aristocrat', 'noble', 'employer', 'class', 'عامل', 'عمل', 'مزرعه', '工人'],
  ['mystery', 'secret', 'hidden', 'clue', 'map', 'key', 'compass', 'shadow', 'لغز', 'سر', 'مخفي', 'خريطه', 'مفتاح', '秘密', '指南针', '谜'],
  ['night', 'dark', 'evening', 'midnight', 'fog', 'lamp', 'shadow', 'ليل', 'ليله', 'ظلام', '夜班', '凌晨', '雾', '昏黄'],
  ['family', 'father', 'mother', 'grandfather', 'heritage', 'memory', 'past', 'جد', 'اب', 'عائله', 'ذكري', '父亲', '二十年', '记忆'],
  ['confrontation', 'conflict', 'stand', 'protest', 'resentment', 'resistance', 'silence', 'صراع', 'مواجهه', 'مقاومه', '冲突', '对峙'],
  ['heat', 'summer', 'sun', 'scorching', 'dust', 'autumn', 'frost', 'صيف', 'شمس', 'حراره', '秋霜', '夏天'],
];

const TERM_TO_CONCEPTS = new Map<string, number[]>();
CONCEPT_GROUPS.forEach((group, cid) => {
  for (const term of group) {
    const norm = normalizeMultilingual(term);
    const list = TERM_TO_CONCEPTS.get(norm) || [];
    list.push(cid);
    TERM_TO_CONCEPTS.set(norm, list);
  }
});

export function stemEnglish(raw: string): string {
  if (!/^[a-z]{4,}$/.test(raw)) return raw;
  return raw.replace(/(ingly|edly|ment|ness|tion|sion|ing|ers|ies|ied|ed|es|s)$/, (m) =>
    m === 'ies' || m === 'ied' ? 'y' : ''
  );
}

export function tokenizeMultilingual(text: string): string[] {
  const norm = normalizeMultilingual(text);
  const tokens: string[] = [];

  const wordMatches = norm.match(/[a-z0-9\u0600-\u06FF]+/g) || [];
  for (const raw of wordMatches) {
    if (raw.length < 2) continue;
    if (STOP_WORDS.has(raw)) continue;
    tokens.push(raw);
    if (/^[a-z]{5,}$/.test(raw)) {
      const stemmed = stemEnglish(raw);
      if (stemmed.length >= 3 && stemmed !== raw && !STOP_WORDS.has(stemmed)) {
        tokens.push(stemmed);
      }
    }
  }

  const cjkBlocks = norm.match(/[\u4E00-\u9FFF\u3400-\u4DBF]+/g) || [];
  for (const block of cjkBlocks) {
    for (let i = 0; i < block.length; i++) {
      const uni = block[i];
      if (!STOP_WORDS.has(uni)) tokens.push(uni);
      if (i + 1 < block.length) {
        const bi = block.slice(i, i + 2);
        if (!STOP_WORDS.has(bi)) tokens.push(bi);
      }
    }
  }

  return tokens;
}

/** Extracts meaningful content words (unique, de-stopped) for snippet focus & lexical scoring */
export function extractQueryKeywords(query: string): string[] {
  const norm = normalizeMultilingual(query);
  const out = new Set<string>();
  const words = norm.match(/[a-z0-9\u0600-\u06FF]+/g) || [];
  for (const w of words) {
    if (w.length < 2 || STOP_WORDS.has(w)) continue;
    out.add(w);
  }
  const cjkBlocks = norm.match(/[\u4E00-\u9FFF\u3400-\u4DBF]+/g) || [];
  for (const block of cjkBlocks) {
    for (let i = 0; i < block.length; i++) {
      if (i + 1 < block.length) {
        const bi = block.slice(i, i + 2);
        if (!STOP_WORDS.has(bi)) out.add(bi);
      }
    }
    if (block.length === 1 && !STOP_WORDS.has(block)) out.add(block);
  }
  return Array.from(out);
}

function fnv1aHash(str: string, seed = 0): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function embedTextLocal(text: string): Float32Array {
  const vec = new Float32Array(VECTOR_DIM);
  const tokens = tokenizeMultilingual(text);
  if (tokens.length === 0) return vec;

  const tf = new Map<string, number>();
  for (const tok of tokens) {
    tf.set(tok, (tf.get(tok) || 0) + 1);
  }

  tf.forEach((count, tok) => {
    const weight = 1 + Math.log(count);
    const idx1 = fnv1aHash(tok, 17) % VECTOR_DIM;
    const sign1 = fnv1aHash(tok, 53) & 1 ? 1 : -1;
    vec[idx1] += sign1 * weight;

    if (tok.length >= 4 && /^[a-z\u0600-\u06FF]+$/.test(tok)) {
      for (let i = 0; i <= Math.min(tok.length - 3, 6); i++) {
        const tri = tok.slice(i, i + 3);
        const ti = fnv1aHash(tri, 97) % VECTOR_DIM;
        const ts = fnv1aHash(tri, 131) & 1 ? 1 : -1;
        vec[ti] += ts * weight * 0.3;
      }
    }

    const concepts = TERM_TO_CONCEPTS.get(tok);
    if (concepts) {
      for (const cid of concepts) {
        const ci = (cid * 19 + 11) % VECTOR_DIM;
        vec[ci] += weight * 2.0;
        const ci2 = (cid * 41 + 7) % VECTOR_DIM;
        vec[ci2] -= weight * 1.2;
      }
    }
  });

  let normSq = 0;
  for (let i = 0; i < VECTOR_DIM; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i++) vec[i] /= norm;
  }
  return vec;
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

export interface SceneChunk {
  text: string;
  chapterIndex: number;
  chapterTitle: string;
  source: 'chapter' | 'intel';
}

/**
 * Paragraph/sentence-aware scene chunker covering ALL chapters (no 40-chunk cap!)
 * plus optional Story Intel summary/timeline/characters chunks for outcome queries.
 */
export function splitIntoSceneChunks(
  chapters: Array<{ index: number; title: string; content: string }>,
  storyMeta: { title: string; tags?: string[]; genres?: string[]; tone?: string },
  intelTexts: string[] = [],
  targetChars = 650,
  overlapChars = 110,
  maxChunks = 600
): SceneChunk[] {
  const chunks: SceneChunk[] = [];

  // 1. Index saved Story Intel first (outcomes, plot twists, character arcs, themes!)
  for (const intel of intelTexts) {
    const cleanIntel = intel.replace(/\s+/g, ' ').trim();
    if (!cleanIntel) continue;
    let start = 0;
    while (start < cleanIntel.length && chunks.length < maxChunks) {
      const end = Math.min(cleanIntel.length, start + targetChars);
      chunks.push({
        text: `${storyMeta.title} — Story Summary: ${cleanIntel.slice(start, end).trim()}`,
        chapterIndex: 0,
        chapterTitle: 'Story Intel',
        source: 'intel',
      });
      if (end >= cleanIntel.length) break;
      start = Math.max(start + 1, end - overlapChars);
    }
  }

  // 2. Index every chapter paragraph-by-paragraph so scenes stay cohesive
  for (const ch of chapters) {
    if (chunks.length >= maxChunks) break;
    const rawParas = ch.content
      .split(/\n{2,}/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter((p) => p.length > 0);

    let buffer = '';
    const flushBuffer = () => {
      const trimmed = buffer.trim();
      if (trimmed.length >= 25 && chunks.length < maxChunks) {
        chunks.push({
          text: trimmed,
          chapterIndex: ch.index,
          chapterTitle: ch.title || `Chapter ${ch.index + 1}`,
          source: 'chapter',
        });
      }
    };

    for (const para of rawParas) {
      if (chunks.length >= maxChunks) break;

      if (para.length > targetChars * 1.4) {
        // Long paragraph: flush existing buffer then slice with overlap at word boundaries
        if (buffer.trim()) {
          flushBuffer();
          buffer = '';
        }
        let pos = 0;
        while (pos < para.length && chunks.length < maxChunks) {
          let end = Math.min(para.length, pos + targetChars);
          if (end < para.length) {
            const space = para.lastIndexOf(' ', end);
            if (space > pos + targetChars * 0.65) end = space;
          }
          chunks.push({
            text: para.slice(pos, end).trim(),
            chapterIndex: ch.index,
            chapterTitle: ch.title || `Chapter ${ch.index + 1}`,
            source: 'chapter',
          });
          if (end >= para.length) break;
          pos = Math.max(pos + 1, end - overlapChars);
        }
        continue;
      }

      if (buffer && buffer.length + para.length + 1 > targetChars) {
        flushBuffer();
        const tail = buffer.length > overlapChars ? buffer.slice(-overlapChars) : '';
        const spaceIdx = tail.indexOf(' ');
        const overlap = spaceIdx !== -1 ? tail.slice(spaceIdx + 1) : tail;
        buffer = overlap ? `${overlap} ${para}` : para;
      } else {
        buffer = buffer ? `${buffer} ${para}` : para;
      }
    }

    if (buffer.trim() && chunks.length < maxChunks) {
      flushBuffer();
    }
  }

  // Ensure even very short stories have at least one chunk
  if (chunks.length === 0 && storyMeta.title) {
    const metaLine = [storyMeta.title, ...(storyMeta.tags || []), ...(storyMeta.genres || []), storyMeta.tone || '']
      .filter(Boolean)
      .join('. ');
    if (metaLine) {
      chunks.push({
        text: metaLine,
        chapterIndex: 0,
        chapterTitle: 'Chapter 1',
        source: 'chapter',
      });
    }
  }

  return chunks;
}

export function chunkTextForEmbedding(text: string, chunkChars = 650, overlap = 110): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkChars) return [cleaned];
  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length && chunks.length < 600) {
    const end = Math.min(cleaned.length, start + chunkChars);
    chunks.push(cleaned.slice(start, end));
    if (end >= cleaned.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

// =========================================================================
// Boolean / Exact Phrase Parser & Evaluator
// Supports: "exact phrase", AND, OR, NOT, (, ), implicit AND
// =========================================================================

type BoolToken =
  | { type: 'AND' | 'OR' | 'NOT' | 'LPAREN' | 'RPAREN' }
  | { type: 'PHRASE' | 'TERM'; value: string };

type BoolNode =
  | { kind: 'term'; value: string; phrase: boolean }
  | { kind: 'not'; child: BoolNode }
  | { kind: 'and'; left: BoolNode; right: BoolNode }
  | { kind: 'or'; left: BoolNode; right: BoolNode };

export interface ParsedBooleanQuery {
  ast: BoolNode | null;
  positiveTerms: string[];
  error?: string;
}

function lexBooleanQuery(input: string): BoolToken[] {
  const tokens: BoolToken[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN' });
      i++;
      continue;
    }
    if (ch === '"') {
      i++;
      let phrase = '';
      while (i < input.length && input[i] !== '"') {
        phrase += input[i++];
      }
      if (i < input.length && input[i] === '"') i++;
      if (phrase.trim()) {
        tokens.push({ type: 'PHRASE', value: phrase.trim() });
      }
      continue;
    }
    let word = '';
    while (i < input.length && !/[\s()"]/.test(input[i])) {
      word += input[i++];
    }
    const upper = word.toUpperCase();
    if (upper === 'AND' || word === '&&') tokens.push({ type: 'AND' });
    else if (upper === 'OR' || word === '||') tokens.push({ type: 'OR' });
    else if (upper === 'NOT' || word === '!') tokens.push({ type: 'NOT' });
    else if (word.trim()) tokens.push({ type: 'TERM', value: word.trim() });
  }
  return tokens;
}

export function parseBooleanQuery(raw: string): ParsedBooleanQuery {
  const trimmed = raw.trim();
  if (!trimmed) return { ast: null, positiveTerms: [] };

  const tokens = lexBooleanQuery(trimmed);
  if (tokens.length === 0) return { ast: null, positiveTerms: [] };

  let pos = 0;
  const positiveTerms: string[] = [];

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr(): BoolNode {
    let left = parseAnd();
    while (peek()?.type === 'OR') {
      consume();
      if (!peek()) break;
      const right = parseAnd();
      left = { kind: 'or', left, right };
    }
    return left;
  }

  function parseAnd(): BoolNode {
    let left = parseNot();
    while (peek()) {
      const next = peek()!;
      if (next.type === 'AND') {
        consume();
        if (!peek()) break;
        const right = parseNot();
        left = { kind: 'and', left, right };
      } else if (
        next.type === 'TERM' ||
        next.type === 'PHRASE' ||
        next.type === 'NOT' ||
        next.type === 'LPAREN'
      ) {
        // Implicit AND
        const right = parseNot();
        left = { kind: 'and', left, right };
      } else {
        break;
      }
    }
    return left;
  }

  function parseNot(negated = false): BoolNode {
    if (peek()?.type === 'NOT') {
      consume();
      return { kind: 'not', child: parseNot(true) };
    }
    return parsePrimary(negated);
  }

  function parsePrimary(negated: boolean): BoolNode {
    const tok = peek();
    if (!tok) {
      return { kind: 'term', value: '', phrase: false };
    }
    if (tok.type === 'LPAREN') {
      consume();
      const inner = parseOr();
      if (peek()?.type === 'RPAREN') consume();
      return inner;
    }
    if (tok.type === 'PHRASE' || tok.type === 'TERM') {
      consume();
      if (!negated) positiveTerms.push(tok.value);
      return { kind: 'term', value: tok.value, phrase: tok.type === 'PHRASE' };
    }
    consume();
    return { kind: 'term', value: '', phrase: false };
  }

  try {
    const ast = parseOr();
    return { ast, positiveTerms };
  } catch (err) {
    return { ast: null, positiveTerms: [], error: err instanceof Error ? err.message : 'Invalid query' };
  }
}

export function evaluateBooleanAST(node: BoolNode, normalizedHaystack: string): boolean {
  switch (node.kind) {
    case 'term': {
      const needle = normalizeMultilingual(node.value);
      if (!needle) return true;
      return normalizedHaystack.includes(needle);
    }
    case 'not':
      return !evaluateBooleanAST(node.child, normalizedHaystack);
    case 'and':
      return evaluateBooleanAST(node.left, normalizedHaystack) && evaluateBooleanAST(node.right, normalizedHaystack);
    case 'or':
      return evaluateBooleanAST(node.left, normalizedHaystack) || evaluateBooleanAST(node.right, normalizedHaystack);
  }
}

export function extractMatchSnippet(text: string, terms: string[], windowSize = 180): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  if (terms.length === 0) return flat.slice(0, windowSize) + (flat.length > windowSize ? '...' : '');

  const normFlat = normalizeMultilingual(flat);
  let bestIdx = -1;
  for (const term of terms) {
    const idx = normFlat.indexOf(normalizeMultilingual(term));
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }

  if (bestIdx === -1) {
    return flat.slice(0, windowSize) + (flat.length > windowSize ? '...' : '');
  }

  const start = Math.max(0, bestIdx - Math.floor(windowSize * 0.35));
  const end = Math.min(flat.length, start + windowSize);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < flat.length ? '...' : '';
  return prefix + flat.slice(start, end).trim() + suffix;
}
