import type {
  AISettings,
  BackupSnapshot,
  BenchmarkReport,
  Bookmark,
  Chapter,
  FilterState,
  Folder,
  HistoryEntry,
  ImageAISettings,
  IndexStats,
  IntegrityReport,
  LibraryViewMode,
  SearchHit,
  Story,
  StoryCodex,
  StoryIntelAnalysis,
  TaggingProfile,
} from '../types/archive';
import {
  cosineSimilarity,
  embedTextLocal,
  evaluateBooleanAST,
  extractMatchSnippet,
  extractQueryKeywords,
  NEURAL_DIM,
  NEURAL_MODEL_ID,
  normalizeMultilingual,
  parseBooleanQuery,
  splitIntoSceneChunks,
  stemEnglish,
  tokenizeMultilingual,
  VECTOR_DIM,
} from '../search/searchEngine';
import { neuralEmbedder } from '../search/neuralEmbedder';
import {
  countWords,
  createSeedData,
  detectLanguage,
  generateUUID,
  inferTitleFromText,
  makeExcerpt,
  sha256Hex,
  splitIntoChapters,
} from '../utils/textTools';
import {
  extractFirstImage,
  isSafeImageSrc,
  sanitizeRichHtml,
} from '../utils/richText';

const DB_NAME = 'TheArchivistDB';
const DB_VERSION = 2;

interface SemanticVectorRecord {
  id: string; // `${storyId}:${chunkIndex}`
  storyId: string;
  chunkIndex: number;
  chunkHash: string;
  snippet: string;
  vector: number[]; // compact Float32 values (384-dim neural OR 256-dim fallback hash)
  chapterIndex?: number;
  chapterTitle?: string;
  source?: 'chapter' | 'intel';
  modelId?: string; // NEURAL_MODEL_ID when embedded by neural model
}

interface PostingRecord {
  token: string;
  storyIds: string[];
}

function openDB(name = DB_NAME, version = DB_VERSION): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('stories')) {
        const s = db.createObjectStore('stories', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt', { unique: false });
        s.createIndex('folderId', 'folderId', { unique: false });
        s.createIndex('favorite', 'favorite', { unique: false });
        s.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('chapters')) {
        const c = db.createObjectStore('chapters', { keyPath: 'id' });
        c.createIndex('storyId', 'storyId', { unique: false });
      }
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        const b = db.createObjectStore('bookmarks', { keyPath: 'id' });
        b.createIndex('storyId', 'storyId', { unique: false });
      }
      if (!db.objectStoreNames.contains('analyses')) {
        const a = db.createObjectStore('analyses', { keyPath: 'id' });
        a.createIndex('storyId', 'storyId', { unique: false });
      }
      if (!db.objectStoreNames.contains('searchIndex')) {
        db.createObjectStore('searchIndex', { keyPath: 'token' });
      }
      if (!db.objectStoreNames.contains('semanticVectors')) {
        const v = db.createObjectStore('semanticVectors', { keyPath: 'id' });
        v.createIndex('storyId', 'storyId', { unique: false });
      }
      if (!db.objectStoreNames.contains('backups')) {
        db.createObjectStore('backups', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('history')) {
        const h = db.createObjectStore('history', { keyPath: 'id' });
        h.createIndex('openedAt', 'openedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('codex')) {
        db.createObjectStore('codex', { keyPath: 'storyId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

class ArchivistDatabase {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private seededPromise: Promise<void> | null = null;

  private getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDB();
    }
    return this.dbPromise;
  }

  async ensureInitialized(): Promise<void> {
    if (!this.seededPromise) {
      this.seededPromise = (async () => {
        const db = await this.getDB();
        const tx = db.transaction('meta', 'readonly');
        const initFlag = await idbReq<{ key: string; value: boolean } | undefined>(
          tx.objectStore('meta').get('seeded_v1')
        );
        if (!initFlag) {
          await this.seedInitialLibrary();
        }
        const mtx = db.transaction('meta', 'readonly');
        const chunkV2 = await idbReq<{ key: string; value: boolean } | undefined>(
          mtx.objectStore('meta').get('chunk_schema_v2')
        );
        if (!chunkV2) {
          await this.rebuildAllIndexes();
          const wtx = db.transaction('meta', 'readwrite');
          wtx.objectStore('meta').put({ key: 'chunk_schema_v2', value: true });
          await txDone(wtx);
        }
      })();
    }
    return this.seededPromise;
  }

  private async seedInitialLibrary(): Promise<void> {
    const db = await this.getDB();
    const seed = createSeedData();

    for (const f of seed.folders) {
      const folder: Folder = {
        id: f.id,
        name: f.name,
        parentId: f.parentId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const tx = db.transaction('folders', 'readwrite');
      tx.objectStore('folders').put(folder);
      await txDone(tx);
    }

    const hashByStory = new Map<string, string>();
    for (const s of seed.stories) {
      const saved = await this.saveStory({
        id: s.id,
        title: s.title,
        author: s.author,
        content: s.content,
        tags: s.tags,
        genres: s.genres,
        tone: s.tone,
        warnings: s.warnings,
        endingType: s.endingType,
        intensity: s.intensity,
        favorite: s.favorite,
        folderId: s.folderId,
        sourceUrls: s.sourceUrls,
      });
      hashByStory.set(s.id, saved.contentHash);
    }

    for (const a of seed.analyses) {
      const analysis: StoryIntelAnalysis = {
        ...a,
        id: generateUUID(),
        sourceHash: hashByStory.get(a.storyId) || '',
      };
      await this.saveAnalysis(analysis);
    }

    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key: 'seeded_v1', value: true });
    await txDone(tx);
  }

  // =======================================================================
  // Stories & Chapters
  // =======================================================================

  async saveStory(input: {
    id?: string;
    title?: string;
    author?: string;
    content: string;
    richContent?: string;
    coverImage?: string | null;
    chapters?: Array<{ id?: string; title: string; content: string; richContent?: string }>;
    tags?: string[];
    genres?: string[];
    tone?: string;
    warnings?: string[];
    endingType?: Story['endingType'];
    intensity?: Story['intensity'];
    readingStatus?: Story['readingStatus'];
    favorite?: boolean;
    folderId?: string | null;
    sourceUrls?: string[];
    originalContent?: string | null;
    originalLanguage?: string;
    customMetadata?: Record<string, string>;
  }): Promise<Story> {
    const db = await this.getDB();
    const now = Date.now();
    const id = input.id || generateUUID();

    // Load existing if updating
    const existing = await this.getStoryById(id);

    const rawChapters =
      input.chapters && input.chapters.length > 0
        ? input.chapters
        : splitIntoChapters(input.content).map((c) => ({ ...c, richContent: undefined }));

    const combinedContent = rawChapters
      .map((c) => (rawChapters.length > 1 ? `${c.title}\n\n${c.content}` : c.content))
      .join('\n\n');

    const safeRichContent =
      input.richContent !== undefined
        ? sanitizeRichHtml(input.richContent)
        : input.chapters && input.chapters.some((c) => c.richContent)
          ? undefined
          : existing?.richContent;

    const safeCoverImage =
      input.coverImage !== undefined
        ? input.coverImage && isSafeImageSrc(input.coverImage)
          ? input.coverImage.trim()
          : undefined
        : existing?.coverImage;

    const chapterRichJoined = rawChapters.map((c) => c.richContent || '').join('\n');
    const cachedFirstImage = extractFirstImage(
      safeRichContent || chapterRichJoined,
      combinedContent
    );

    const title = (input.title || '').trim() || existing?.title || inferTitleFromText(combinedContent);
    const contentHash = await sha256Hex(`${title}\n${input.author ?? existing?.author ?? ''}\n${combinedContent}`);
    const wordCount = countWords(combinedContent);

    const story: Story = {
      id,
      title,
      author: input.author ?? existing?.author ?? '',
      excerpt: makeExcerpt(rawChapters[0]?.content || combinedContent, 195),
      content: combinedContent,
      richContent: safeRichContent || undefined,
      coverImage: safeCoverImage,
      firstImage: cachedFirstImage,
      aiPreview: existing?.aiPreview,
      aiTaggedAt: existing?.aiTaggedAt,
      aiFingerprint: existing?.aiFingerprint,
      seriesId: existing?.seriesId,
      seriesTitle: existing?.seriesTitle,
      seriesOrder: existing?.seriesOrder,
      seriesLabel: existing?.seriesLabel,
      seriesReason: existing?.seriesReason,
      seriesConfidence: existing?.seriesConfidence,
      chapterCount: rawChapters.length,
      wordCount,
      tags: input.tags ?? existing?.tags ?? [],
      genres: input.genres ?? existing?.genres ?? [],
      tone: input.tone ?? existing?.tone ?? '',
      warnings: input.warnings ?? existing?.warnings ?? [],
      endingType: input.endingType !== undefined ? input.endingType : (existing?.endingType ?? null),
      intensity: input.intensity !== undefined ? input.intensity : (existing?.intensity ?? null),
      readingStatus: input.readingStatus ?? existing?.readingStatus ?? 'unread',
      favorite: input.favorite ?? existing?.favorite ?? false,
      folderId: input.folderId !== undefined ? input.folderId : (existing?.folderId ?? null),
      sourceUrls: input.sourceUrls ?? existing?.sourceUrls ?? [],
      originalContent:
        input.originalContent !== undefined
          ? input.originalContent && input.originalContent.trim()
            ? input.originalContent
            : undefined
          : existing?.originalContent,
      originalLanguage:
        input.originalLanguage !== undefined
          ? input.originalLanguage.trim() || undefined
          : existing?.originalLanguage,
      customMetadata: input.customMetadata ?? existing?.customMetadata ?? {},
      language: detectLanguage(combinedContent),
      contentHash,
      lastReadAt: existing?.lastReadAt ?? null,
      lastChapterIndex: Math.min(existing?.lastChapterIndex ?? 0, Math.max(0, rawChapters.length - 1)),
      scrollProgress: existing?.scrollProgress ?? 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      indexedHash: existing?.indexedHash,
      embeddedHash: existing?.embeddedHash,
    };

    const chapters: Chapter[] = [];
    for (let i = 0; i < rawChapters.length; i++) {
      const ch = rawChapters[i];
      chapters.push({
        id: `${id}:ch:${i}`,
        storyId: id,
        index: i,
        title: ch.title || `Chapter ${i + 1}`,
        content: ch.content,
        richContent: ch.richContent ? sanitizeRichHtml(ch.richContent) : undefined,
        wordCount: countWords(ch.content),
        contentHash: await sha256Hex(ch.content),
        updatedAt: now,
      });
    }

    // Write story + chapters atomically
    const tx = db.transaction(['stories', 'chapters'], 'readwrite');
    tx.objectStore('stories').put(story);

    const chStore = tx.objectStore('chapters');
    const oldKeys = await idbReq<IDBValidKey[]>(
      chStore.index('storyId').getAllKeys(IDBKeyRange.only(id))
    );
    for (const k of oldKeys) chStore.delete(k);
    for (const c of chapters) chStore.put(c);
    await txDone(tx);

    // Incrementally index ONLY if content changed
    if (story.indexedHash !== contentHash || story.embeddedHash !== contentHash) {
      await this.indexSingleStory(story, chapters);
    }

    return story;
  }

  async updateStoryMeta(id: string, patch: Partial<Story>): Promise<Story | null> {
    const db = await this.getDB();
    const existing = await this.getStoryById(id);
    if (!existing) return null;
    const updated: Story = {
      ...existing,
      ...patch,
      id: existing.id,
      updatedAt: Date.now(),
    };
    const tx = db.transaction('stories', 'readwrite');
    tx.objectStore('stories').put(updated);
    await txDone(tx);
    return updated;
  }

  async getStoryById(id: string): Promise<Story | null> {
    const db = await this.getDB();
    const tx = db.transaction('stories', 'readonly');
    const res = await idbReq<Story | undefined>(tx.objectStore('stories').get(id));
    return res ?? null;
  }

  async getChaptersForStory(storyId: string): Promise<Chapter[]> {
    const db = await this.getDB();
    const tx = db.transaction('chapters', 'readonly');
    const rows = await idbReq<Chapter[]>(
      tx.objectStore('chapters').index('storyId').getAll(IDBKeyRange.only(storyId))
    );
    return rows.sort((a, b) => a.index - b.index);
  }

  async getAllStories(): Promise<Story[]> {
    const db = await this.getDB();
    const tx = db.transaction('stories', 'readonly');
    return idbReq<Story[]>(tx.objectStore('stories').getAll());
  }

  async deleteStories(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.getDB();
    const idSet = new Set(ids);

    // Remove stories, chapters, bookmarks, analyses, vectors, codex
    const tx = db.transaction(
      ['stories', 'chapters', 'bookmarks', 'analyses', 'semanticVectors', 'codex'],
      'readwrite'
    );
    for (const id of ids) {
      tx.objectStore('stories').delete(id);
      tx.objectStore('codex').delete(id);
      for (const storeName of ['chapters', 'bookmarks', 'analyses', 'semanticVectors'] as const) {
        const store = tx.objectStore(storeName);
        const keys = await idbReq<IDBValidKey[]>(
          store.index('storyId').getAllKeys(IDBKeyRange.only(id))
        );
        for (const k of keys) store.delete(k);
      }
    }
    await txDone(tx);

    // Prune deleted IDs from inverted index
    const itx = db.transaction('searchIndex', 'readwrite');
    const is = itx.objectStore('searchIndex');
    const postings = await idbReq<PostingRecord[]>(is.getAll());
    for (const p of postings) {
      const next = p.storyIds.filter((sid) => !idSet.has(sid));
      if (next.length !== p.storyIds.length) {
        if (next.length === 0) is.delete(p.token);
        else is.put({ token: p.token, storyIds: next });
      }
    }
    await txDone(itx);
  }

  // Paginated & filtered query without holding full chapters in RAM
  async queryStories(
    filters: FilterState,
    page = 1,
    pageSize = 24
  ): Promise<{ items: Story[]; total: number; allTags: string[] }> {
    const all = await this.getAllStories();
    const { filtered, allTags } = filterAndSortStories(all, filters);
    const start = (page - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      allTags,
    };
  }

  // =======================================================================
  // Incremental Indexing & Multilingual Search
  // =======================================================================

  private async buildStoryIntelIndexTexts(storyId: string): Promise<string[]> {
    const analyses = await this.getAnalysesForStory(storyId);
    const latest = analyses[0];
    if (!latest?.structured) return [];
    const s = latest.structured;
    const parts: string[] = [];
    if (s.vibeCheck) {
      parts.push(
        `Ending: ${s.vibeCheck.endingLabel || s.vibeCheck.endingType}. Intensity: ${s.vibeCheck.intensity}. Mood: ${s.vibeCheck.mood}. Outcome: ${s.vibeCheck.spoiler}`
      );
    }
    if (s.summary) parts.push(s.summary);
    if (s.timeline?.length) {
      parts.push(
        'Timeline: ' + s.timeline.map((t) => `${t.title}: ${t.description}`).join(' | ')
      );
    }
    if (s.characters?.length) {
      parts.push(
        'Characters: ' + s.characters.map((c) => `${c.name} (${c.role}): ${c.description}`).join(' | ')
      );
    }
    if (s.relationships?.length) {
      parts.push(
        'Relationships: ' + s.relationships.map((r) => `${r.pair} (${r.dynamic}): ${r.notes}`).join(' | ')
      );
    }
    if (s.themes?.length) parts.push('Themes: ' + s.themes.join(', '));
    if (s.openThreads?.length) parts.push('Open threads: ' + s.openThreads.join(' | '));
    return parts.filter((p) => p.trim().length > 0);
  }

  private async indexSingleStory(story: Story, chapters: Chapter[]): Promise<void> {
    const db = await this.getDB();

    // 1. Build unique token set for inverted index
    const combinedMeta = `${story.title} ${story.author} ${story.tags.join(' ')} ${story.genres.join(' ')} ${story.tone} ${Object.values(story.customMetadata).join(' ')}`;
    const fullText = `${combinedMeta}\n${chapters.map((c) => `${c.title}\n${c.content}`).join('\n')}`;
    const tokens = Array.from(new Set(tokenizeMultilingual(fullText))).slice(0, 2500);

    const itx = db.transaction('searchIndex', 'readwrite');
    const store = itx.objectStore('searchIndex');
    for (const token of tokens) {
      const existing = await idbReq<PostingRecord | undefined>(store.get(token));
      if (!existing) {
        store.put({ token, storyIds: [story.id] });
      } else if (!existing.storyIds.includes(story.id)) {
        existing.storyIds.push(story.id);
        store.put(existing);
      }
    }
    await txDone(itx);

    // 2. Build full-novel scene chunks (ALL chapters + Story Intel) — preserve existing neural vectors when hash unchanged!
    const intelTexts = await this.buildStoryIntelIndexTexts(story.id);
    const sceneChunks = splitIntoSceneChunks(
      chapters.map((c) => ({ index: c.index, title: c.title, content: c.content })),
      { title: story.title, tags: story.tags, genres: story.genres, tone: story.tone },
      intelTexts
    );

    const vtxRead = db.transaction('semanticVectors', 'readonly');
    const existingVecs = await idbReq<SemanticVectorRecord[]>(
      vtxRead.objectStore('semanticVectors').index('storyId').getAll(IDBKeyRange.only(story.id))
    );
    const prevByHash = new Map<string, SemanticVectorRecord>();
    for (const v of existingVecs) {
      if (v.modelId === NEURAL_MODEL_ID) prevByHash.set(v.chunkHash, v);
      else if (!prevByHash.has(v.chunkHash)) prevByHash.set(v.chunkHash, v);
    }

    const toPut: SemanticVectorRecord[] = [];
    for (let i = 0; i < sceneChunks.length; i++) {
      const sc = sceneChunks[i];
      const chunkHash = await sha256Hex(sc.text);
      const prev = prevByHash.get(chunkHash);
      if (prev && prev.chunkIndex === i && prev.chapterIndex === sc.chapterIndex && prev.modelId === NEURAL_MODEL_ID) {
        continue; // Preserve unchanged neural vector!
      }
      if (prev && prev.modelId === NEURAL_MODEL_ID) {
        // Reuse neural vector at updated chunkIndex
        toPut.push({
          ...prev,
          id: `${story.id}:${i}`,
          chunkIndex: i,
          chapterIndex: sc.chapterIndex,
          chapterTitle: sc.chapterTitle,
          source: sc.source,
          snippet: sc.text.slice(0, 360),
        });
        continue;
      }
      const vec = embedTextLocal(sc.text);
      toPut.push({
        id: `${story.id}:${i}`,
        storyId: story.id,
        chunkIndex: i,
        chunkHash,
        snippet: sc.text.slice(0, 360),
        vector: Array.from(vec),
        chapterIndex: sc.chapterIndex,
        chapterTitle: sc.chapterTitle,
        source: sc.source,
        modelId: 'hash-v2',
      });
    }

    const vtx = db.transaction('semanticVectors', 'readwrite');
    const vStore = vtx.objectStore('semanticVectors');
    for (const old of existingVecs) {
      if (old.chunkIndex >= sceneChunks.length) vStore.delete(old.id);
    }
    for (const rec of toPut) vStore.put(rec);
    await txDone(vtx);

    // Mark hashes up to date
    const stx = db.transaction('stories', 'readwrite');
    stx.objectStore('stories').put({
      ...story,
      indexedHash: story.contentHash,
      embeddedHash: story.contentHash,
    });
    await txDone(stx);
  }

  /** Incrementally embeds one story's chunks with the real multilingual MiniLM-L12-v2 model */
  async indexStoryWithNeural(
    storyId: string,
    onProgress?: (done: number, total: number) => void
  ): Promise<{ embedded: number; skipped: number }> {
    const story = await this.getStoryById(storyId);
    if (!story) return { embedded: 0, skipped: 0 };
    const chapters = await this.getChaptersForStory(storyId);
    const intelTexts = await this.buildStoryIntelIndexTexts(storyId);
    const sceneChunks = splitIntoSceneChunks(
      chapters.map((c) => ({ index: c.index, title: c.title, content: c.content })),
      { title: story.title, tags: story.tags, genres: story.genres, tone: story.tone },
      intelTexts
    );

    const db = await this.getDB();
    const readTx = db.transaction('semanticVectors', 'readonly');
    const existingVecs = await idbReq<SemanticVectorRecord[]>(
      readTx.objectStore('semanticVectors').index('storyId').getAll(IDBKeyRange.only(storyId))
    );
    const neuralByHash = new Map<string, SemanticVectorRecord>();
    for (const v of existingVecs) {
      if (v.modelId === NEURAL_MODEL_ID) neuralByHash.set(v.chunkHash, v);
    }

    const hashes = await Promise.all(sceneChunks.map((sc) => sha256Hex(sc.text)));
    const needsEmbedIdx: number[] = [];
    const reusedRecords: SemanticVectorRecord[] = [];
    for (let i = 0; i < sceneChunks.length; i++) {
      const existing = neuralByHash.get(hashes[i]);
      if (existing) {
        if (existing.chunkIndex !== i || existing.snippet.length < 300) {
          reusedRecords.push({
            ...existing,
            id: `${storyId}:${i}`,
            chunkIndex: i,
            chapterIndex: sceneChunks[i].chapterIndex,
            chapterTitle: sceneChunks[i].chapterTitle,
            source: sceneChunks[i].source,
            snippet: sceneChunks[i].text.slice(0, 360),
          });
        }
      } else {
        needsEmbedIdx.push(i);
      }
    }

    if (needsEmbedIdx.length === 0 && reusedRecords.length === 0) {
      onProgress?.(sceneChunks.length, sceneChunks.length);
      return { embedded: 0, skipped: sceneChunks.length };
    }

    const textsToEmbed = needsEmbedIdx.map((i) => sceneChunks[i].text);
    const vectors =
      textsToEmbed.length > 0
        ? await neuralEmbedder.embedTexts(textsToEmbed, (done, total) => {
            onProgress?.(sceneChunks.length - total + done, sceneChunks.length);
          })
        : [];

    const writeTx = db.transaction('semanticVectors', 'readwrite');
    const vStore = writeTx.objectStore('semanticVectors');
    for (const old of existingVecs) {
      if (old.chunkIndex >= sceneChunks.length) vStore.delete(old.id);
    }
    for (const rec of reusedRecords) vStore.put(rec);
    for (let k = 0; k < needsEmbedIdx.length; k++) {
      const i = needsEmbedIdx[k];
      const sc = sceneChunks[i];
      vStore.put({
        id: `${storyId}:${i}`,
        storyId,
        chunkIndex: i,
        chunkHash: hashes[i],
        snippet: sc.text.slice(0, 360),
        vector: vectors[k],
        chapterIndex: sc.chapterIndex,
        chapterTitle: sc.chapterTitle,
        source: sc.source,
        modelId: NEURAL_MODEL_ID,
      } satisfies SemanticVectorRecord);
    }
    await txDone(writeTx);
    onProgress?.(sceneChunks.length, sceneChunks.length);
    return { embedded: needsEmbedIdx.length, skipped: sceneChunks.length - needsEmbedIdx.length };
  }

  /** Embeds ALL stories not yet neurally indexed (incremental — skips unchanged neural chunks) */
  async indexAllStoriesWithNeural(
    onProgress?: (info: { storyIndex: number; totalStories: number; storyTitle: string; chunkDone: number; chunkTotal: number }) => void
  ): Promise<{ storiesProcessed: number; chunksEmbedded: number }> {
    await neuralEmbedder.ensureLoaded();
    const stories = await this.getAllStories();
    let chunksEmbedded = 0;
    for (let i = 0; i < stories.length; i++) {
      const s = stories[i];
      onProgress?.({
        storyIndex: i + 1,
        totalStories: stories.length,
        storyTitle: s.title,
        chunkDone: 0,
        chunkTotal: 1,
      });
      const res = await this.indexStoryWithNeural(s.id, (done, total) => {
        onProgress?.({
          storyIndex: i + 1,
          totalStories: stories.length,
          storyTitle: s.title,
          chunkDone: done,
          chunkTotal: Math.max(1, total),
        });
      });
      chunksEmbedded += res.embedded;
      // Yield to UI thread so reading/scrolling stays smooth
      await new Promise((r) => setTimeout(r, 0));
    }
    return { storiesProcessed: stories.length, chunksEmbedded };
  }

  async rebuildAllIndexes(onProgress?: (done: number, total: number) => void): Promise<void> {
    const db = await this.getDB();
    const clearTx = db.transaction(['searchIndex', 'semanticVectors'], 'readwrite');
    clearTx.objectStore('searchIndex').clear();
    clearTx.objectStore('semanticVectors').clear();
    await txDone(clearTx);

    const stories = await this.getAllStories();
    for (let i = 0; i < stories.length; i++) {
      const s = stories[i];
      const chapters = await this.getChaptersForStory(s.id);
      await this.indexSingleStory({ ...s, indexedHash: undefined, embeddedHash: undefined }, chapters);
      onProgress?.(i + 1, stories.length);
      // Yield to browser main thread so reading/scrolling never blocks
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  async booleanSearch(query: string, limit = 60): Promise<{ hits: SearchHit[]; latencyMs: number; error?: string }> {
    const t0 = performance.now();
    const parsed = parseBooleanQuery(query);
    if (parsed.error) {
      return { hits: [], latencyMs: performance.now() - t0, error: parsed.error };
    }
    if (!parsed.ast) return { hits: [], latencyMs: performance.now() - t0 };

    const stories = await this.getAllStories();
    const hits: SearchHit[] = [];

    for (const story of stories) {
      const metaBlob = `${story.title} ${story.author} ${story.tags.join(' ')} ${story.genres.join(' ')} ${story.tone} ${Object.values(story.customMetadata).join(' ')}`;
      const fullBlob = `${metaBlob}\n${story.content}`;
      const normFull = normalizeMultilingual(fullBlob);
      if (evaluateBooleanAST(parsed.ast, normFull)) {
        const matchedIn: string[] = [];
        const normTitle = normalizeMultilingual(story.title);
        const normMeta = normalizeMultilingual(metaBlob);
        const normBody = normalizeMultilingual(story.content);
        if (parsed.positiveTerms.some((t) => normTitle.includes(normalizeMultilingual(t)))) matchedIn.push('Title');
        if (parsed.positiveTerms.some((t) => normBody.includes(normalizeMultilingual(t)))) matchedIn.push('Body');
        if (parsed.positiveTerms.some((t) => normMeta.includes(normalizeMultilingual(t)))) matchedIn.push('Metadata');

        hits.push({
          story,
          score: matchedIn.includes('Title') ? 1.0 : 0.78,
          matchedIn: matchedIn.length ? matchedIn : ['Content'],
          excerpt: extractMatchSnippet(story.content, parsed.positiveTerms),
          highlightTerms: parsed.positiveTerms,
        });
      }
      if (hits.length >= limit) break;
    }

    hits.sort((a, b) => b.score - a.score);
    return { hits, latencyMs: Math.round((performance.now() - t0) * 10) / 10 };
  }

  private scorePassageLexical(
    text: string,
    kwSet: Array<{ raw: string; stem: string }>
  ): { matched: number; exactHits: string[]; score: number } {
    if (kwSet.length === 0) return { matched: 0, exactHits: [], score: 0 };
    const norm = normalizeMultilingual(text);
    const exactHits: string[] = [];
    let totalFreq = 0;
    for (const kw of kwSet) {
      const needle = kw.raw;
      const isCJK = /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(needle);
      const foundRaw = isCJK
        ? norm.includes(needle)
        : new RegExp(
            `(?:^|[^a-z0-9\\u0600-\\u06FF])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
            'i'
          ).test(norm);
      const foundStem =
        !foundRaw && !isCJK && kw.stem.length >= 3 && kw.stem !== needle
          ? new RegExp(
              `(?:^|[^a-z0-9\\u0600-\\u06FF])${kw.stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
              'i'
            ).test(norm)
          : false;
      if (foundRaw || foundStem) {
        exactHits.push(needle);
        totalFreq += foundRaw ? 1.0 : 0.75;
      }
    }
    const coverage = exactHits.length / kwSet.length;
    return {
      matched: exactHits.length,
      exactHits,
      score: coverage * 0.7 + Math.min(0.3, totalFreq * 0.12),
    };
  }

  private expandSnippetInStory(fullText: string, snippet: string, maxLen = 500): string {
    const cleanSnippet = snippet.trim();
    if (!fullText || cleanSnippet.length < 24) return cleanSnippet.slice(0, maxLen);
    const probe = cleanSnippet.slice(0, Math.min(72, cleanSnippet.length)).trim();
    const idx = fullText.indexOf(probe);
    if (idx === -1) return cleanSnippet.slice(0, maxLen);
    const padBefore = Math.floor((maxLen - cleanSnippet.length) * 0.35);
    const start = Math.max(0, idx - Math.max(40, padBefore));
    const end = Math.min(fullText.length, start + maxLen);
    let out = fullText.slice(start, end).trim();
    if (start > 0) {
      const firstSpace = out.indexOf(' ');
      if (firstSpace > 0 && firstSpace < 24) out = out.slice(firstSpace + 1);
      out = '...' + out;
    }
    if (end < fullText.length) {
      const lastSpace = out.lastIndexOf(' ');
      if (lastSpace > out.length - 28) out = out.slice(0, lastSpace);
      out = out + '...';
    }
    return out;
  }

  private buildCombinedKeywords(primaryQuery: string, extraKeywords: string[]): Array<{ raw: string; stem: string }> {
    const seen = new Set<string>();
    const out: Array<{ raw: string; stem: string }> = [];
    const addToken = (raw: string) => {
      const clean = normalizeMultilingual(raw.trim());
      if (!clean || clean.length < 2 || seen.has(clean)) return;
      seen.add(clean);
      out.push({ raw: clean, stem: stemEnglish(clean) });
    };
    for (const kw of extractQueryKeywords(primaryQuery)) addToken(kw);
    for (const ek of extraKeywords) {
      const parts = ek.split(/\s+/).filter(Boolean);
      if (parts.length === 1) addToken(parts[0]);
      else {
        addToken(ek);
        for (const p of extractQueryKeywords(ek)) addToken(p);
      }
      if (out.length >= 24) break;
    }
    return out.slice(0, 24);
  }

  async semanticSearch(
    query: string,
    limit = 30
  ): Promise<{ hits: SearchHit[]; latencyMs: number; engine: 'neural' | 'lexical'; unindexedStories: number }> {
    return this.semanticSearchMulti([query], [], limit);
  }

  async semanticSearchMulti(
    queries: string[],
    extraKeywords: string[] = [],
    limit = 30
  ): Promise<{ hits: SearchHit[]; latencyMs: number; engine: 'neural' | 'lexical'; unindexedStories: number }> {
    const t0 = performance.now();
    const cleanQueries = Array.from(
      new Set(queries.map((q) => q.trim()).filter((q) => q.length > 0))
    ).slice(0, 6);
    if (cleanQueries.length === 0) {
      return { hits: [], latencyMs: 0, engine: 'lexical', unindexedStories: 0 };
    }
    const primaryQuery = cleanQueries[0];
    const hasExpansion = cleanQueries.length > 1 || extraKeywords.length > 0;

    const db = await this.getDB();
    const stories = await this.getAllStories();
    const storyMap = new Map(stories.map((s) => [s.id, s]));

    const vtx = db.transaction('semanticVectors', 'readonly');
    const allVecs = await idbReq<SemanticVectorRecord[]>(vtx.objectStore('semanticVectors').getAll());

    const neuralVecs = allVecs.filter((v) => v.modelId === NEURAL_MODEL_ID && v.vector.length === NEURAL_DIM);
    const neuralStoryIds = new Set(neuralVecs.map((v) => v.storyId));
    const unindexedStories = stories.filter((s) => !neuralStoryIds.has(s.id)).length;

    const kwSet = this.buildCombinedKeywords(primaryQuery, extraKeywords);
    const keywords = kwSet.map((k) => k.raw);

    // -----------------------------------------------------------------
    // PATH A: Real Multilingual Neural Search (MiniLM-L12-v2, 384-dim)
    // Multi-query max-similarity: matches concrete prose written differently from abstract query!
    // -----------------------------------------------------------------
    const canUseNeural =
      neuralVecs.length > 0 &&
      (neuralEmbedder.getState().status === 'ready' || neuralEmbedder.getState().enabled);

    if (canUseNeural) {
      try {
        const qVecsRaw = await neuralEmbedder.embedTexts(cleanQueries);
        const qVecs = qVecsRaw.filter((v) => v.length === NEURAL_DIM);
        if (qVecs.length > 0) {
          const bestByStory = new Map<
            string,
            {
              cos: number;
              combined: number;
              rec: SemanticVectorRecord;
              lexMatched: number;
              exactHits: string[];
            }
          >();

          for (const rec of neuralVecs) {
            let maxCos = -1;
            for (const qv of qVecs) {
              const c = cosineSimilarity(qv, rec.vector);
              if (c > maxCos) maxCos = c;
            }
            const lex = this.scorePassageLexical(rec.snippet, kwSet);
            // True multi-vector semantic meaning leads; content-word hits sharpen ties without gating
            const combined = Math.max(0, maxCos) * 0.85 + lex.score * 0.22;
            const prev = bestByStory.get(rec.storyId);
            if (!prev || combined > prev.combined) {
              bestByStory.set(rec.storyId, {
                cos: maxCos,
                combined,
                rec,
                lexMatched: lex.matched,
                exactHits: lex.exactHits,
              });
            }
          }

          const hits: SearchHit[] = [];
          bestByStory.forEach((best, storyId) => {
            const story = storyMap.get(storyId);
            if (!story) return;

            // Lowered conceptual threshold so abstract-trope matches (~0.23+) are surfaced for AI judging
            const passesThreshold =
              best.cos >= (hasExpansion ? 0.21 : 0.23) ||
              (best.cos >= 0.16 && best.lexMatched >= 1);
            if (!passesThreshold) return;

            const calibrated = Math.min(
              0.99,
              Math.max(0.15, (best.combined - 0.13) / 0.62)
            );
            const snippet =
              best.exactHits.length > 0
                ? extractMatchSnippet(best.rec.snippet, best.exactHits, 320)
                : best.rec.snippet.slice(0, 340) + (best.rec.snippet.length > 340 ? '...' : '');

            const matchedIn: string[] = [best.rec.source === 'intel' ? 'Story Intel' : 'Neural Scene'];
            if (best.lexMatched > 0) matchedIn.push('Keyword');

            hits.push({
              story,
              score: calibrated,
              matchedIn,
              excerpt: snippet,
              highlightTerms: best.exactHits.length > 0 ? best.exactHits : keywords.slice(0, 6),
              chapterIndex: best.rec.chapterIndex ?? 0,
              chapterTitle: best.rec.chapterTitle,
              source: best.rec.source,
              engine: 'neural',
            });
          });

          hits.sort((a, b) => b.score - a.score);
          return {
            hits: hits.slice(0, limit),
            latencyMs: Math.round((performance.now() - t0) * 10) / 10,
            engine: 'neural',
            unindexedStories,
          };
        }
      } catch {
        // Fall through cleanly to lexical passage search if worker failed
      }
    }

    // -----------------------------------------------------------------
    // PATH B: Lexical Passage Fallback (with expanded keywords when available)
    // Searches ALL scene chunks across ALL chapters + Story Intel.
    // -----------------------------------------------------------------
    if (kwSet.length === 0) {
      return {
        hits: [],
        latencyMs: Math.round((performance.now() - t0) * 10) / 10,
        engine: 'lexical',
        unindexedStories: stories.length,
      };
    }

    const df = new Map<string, number>();
    const storyBestChunk = new Map<
      string,
      { score: number; snippet: string; chapterIndex: number; chapterTitle: string; source: 'chapter' | 'intel'; matched: string[] }
    >();

    for (const story of stories) {
      const norm = normalizeMultilingual(`${story.title} ${story.tags.join(' ')} ${story.content}`);
      for (const kw of kwSet) {
        const isCJK = /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(kw.raw);
        const present = isCJK
          ? norm.includes(kw.raw)
          : new RegExp(
              `(?:^|[^a-z0-9\\u0600-\\u06FF])${kw.stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
              'i'
            ).test(norm);
        if (present) df.set(kw.raw, (df.get(kw.raw) || 0) + 1);
      }
    }

    const totalDocs = Math.max(1, stories.length);
    const idf = (term: string) =>
      Math.log(1 + (totalDocs - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5));

    for (const rec of allVecs) {
      const lex = this.scorePassageLexical(rec.snippet, kwSet);
      if (lex.matched === 0) continue;

      let idfSum = 0;
      let maxIdf = 0;
      for (const kw of kwSet) {
        const w = idf(kw.raw);
        maxIdf += w;
        if (lex.exactHits.includes(kw.raw)) idfSum += w;
      }
      const normalizedScore = hasExpansion
        ? Math.min(0.95, (idfSum / Math.max(0.01, maxIdf)) * 0.6 + Math.min(0.4, lex.matched * 0.18))
        : maxIdf > 0
          ? (idfSum / maxIdf) * 0.8 + (lex.matched / kwSet.length) * 0.2
          : 0;

      const prev = storyBestChunk.get(rec.storyId);
      if (!prev || normalizedScore > prev.score) {
        storyBestChunk.set(rec.storyId, {
          score: normalizedScore,
          snippet: rec.snippet,
          chapterIndex: rec.chapterIndex ?? 0,
          chapterTitle: rec.chapterTitle || `Chapter ${(rec.chapterIndex ?? 0) + 1}`,
          source: rec.source || 'chapter',
          matched: lex.exactHits,
        });
      }
    }

    const hits: SearchHit[] = [];
    for (const story of stories) {
      const best = storyBestChunk.get(story.id);
      if (!best) continue;
      if (!hasExpansion && kwSet.length >= 2 && best.score < 0.35) continue;

      const snippet = extractMatchSnippet(best.snippet, best.matched, 320);
      hits.push({
        story,
        score: Math.min(0.95, Math.max(0.25, best.score)),
        matchedIn: best.source === 'intel' ? ['Story Intel', 'Keyword'] : ['Keyword Passage'],
        excerpt: snippet,
        highlightTerms: best.matched,
        chapterIndex: best.chapterIndex,
        chapterTitle: best.chapterTitle,
        source: best.source,
        engine: 'lexical',
      });
    }

    hits.sort((a, b) => b.score - a.score);
    return {
      hits: hits.slice(0, limit),
      latencyMs: Math.round((performance.now() - t0) * 10) / 10,
      engine: 'lexical',
      unindexedStories,
    };
  }

  /** Collects up to 4 distinct full-length scene passages + Story Intel per candidate story for holistic AI judging */
  async getCandidatePassagesForRerank(
    query: string,
    existingHits: SearchHit[],
    maxCandidates = 10,
    extraQueries: string[] = [],
    extraKeywords: string[] = []
  ): Promise<
    Array<{
      storyId: string;
      title: string;
      tags: string[];
      storyIntel: string;
      chapterIndex: number;
      chapterTitle: string;
      snippet: string;
      passages: Array<{ chapterIndex: number; chapterTitle: string; text: string }>;
    }>
  > {
    const db = await this.getDB();
    const stories = await this.getAllStories();
    const storyMap = new Map(stories.map((s) => [s.id, s]));

    const vtx = db.transaction('semanticVectors', 'readonly');
    const allVecs = await idbReq<SemanticVectorRecord[]>(vtx.objectStore('semanticVectors').getAll());

    const cleanQueries = Array.from(
      new Set([query, ...extraQueries].map((q) => q.trim()).filter(Boolean))
    ).slice(0, 6);
    const kwSet = this.buildCombinedKeywords(query, extraKeywords);

    // Optional neural batch scoring across ALL scenes (handles paraphrased scenes with zero shared keywords)
    let qVecs: number[][] = [];
    const neuralVecs = allVecs.filter((v) => v.modelId === NEURAL_MODEL_ID && v.vector.length === NEURAL_DIM);
    const canUseNeural =
      neuralVecs.length > 0 &&
      cleanQueries.length > 0 &&
      (neuralEmbedder.getState().status === 'ready' || neuralEmbedder.getState().enabled);

    if (canUseNeural) {
      try {
        const embedded = await neuralEmbedder.embedTexts(cleanQueries);
        qVecs = embedded.filter((v) => v.length === NEURAL_DIM);
      } catch {
        qVecs = [];
      }
    }

    // Group & score all chunks per story
    const scoredByStory = new Map<string, Array<{ score: number; rec: SemanticVectorRecord }>>();
    const sourceVecs = qVecs.length > 0 ? neuralVecs : allVecs;

    for (const rec of sourceVecs) {
      let score = 0;
      if (qVecs.length > 0 && rec.modelId === NEURAL_MODEL_ID && rec.vector.length === NEURAL_DIM) {
        let maxCos = -1;
        for (const qv of qVecs) {
          const c = cosineSimilarity(qv, rec.vector);
          if (c > maxCos) maxCos = c;
        }
        const lex = this.scorePassageLexical(rec.snippet, kwSet);
        score = Math.max(0, maxCos) * 0.85 + lex.score * 0.25;
      } else {
        const lex = this.scorePassageLexical(rec.snippet, kwSet);
        score = lex.score + lex.matched * 0.05;
      }
      let arr = scoredByStory.get(rec.storyId);
      if (!arr) {
        arr = [];
        scoredByStory.set(rec.storyId, arr);
      }
      arr.push({ score, rec });
    }

    for (const arr of scoredByStory.values()) {
      arr.sort((a, b) => b.score - a.score);
    }

    // Choose candidate story IDs: existing hits first, then best-scoring remaining stories, then fill remaining library
    const selectedIds: string[] = [];
    const seen = new Set<string>();

    for (const h of existingHits) {
      if (selectedIds.length >= maxCandidates) break;
      if (storyMap.has(h.story.id) && !seen.has(h.story.id)) {
        seen.add(h.story.id);
        selectedIds.push(h.story.id);
      }
    }

    if (selectedIds.length < maxCandidates) {
      const remainingRanked = Array.from(scoredByStory.entries())
        .filter(([sid]) => storyMap.has(sid) && !seen.has(sid))
        .map(([sid, arr]) => ({ sid, topScore: arr[0]?.score ?? 0 }))
        .sort((a, b) => b.topScore - a.topScore);

      for (const item of remainingRanked) {
        if (selectedIds.length >= maxCandidates) break;
        seen.add(item.sid);
        selectedIds.push(item.sid);
      }
    }

    if (selectedIds.length < maxCandidates) {
      for (const s of stories) {
        if (selectedIds.length >= maxCandidates) break;
        if (!seen.has(s.id)) {
          seen.add(s.id);
          selectedIds.push(s.id);
        }
      }
    }

    const picked: Array<{
      storyId: string;
      title: string;
      tags: string[];
      storyIntel: string;
      chapterIndex: number;
      chapterTitle: string;
      snippet: string;
      passages: Array<{ chapterIndex: number; chapterTitle: string; text: string }>;
    }> = [];

    for (const storyId of selectedIds) {
      const story = storyMap.get(storyId);
      if (!story) continue;

      const intelTexts = await this.buildStoryIntelIndexTexts(storyId);
      const storyIntel = intelTexts.join(' ').slice(0, 900);

      // Select up to 4 distinct scene chunks (skip adjacent duplicates where possible)
      const rankedChunks = scoredByStory.get(storyId) || [];
      const chosenRecs: SemanticVectorRecord[] = [];
      for (const { rec } of rankedChunks) {
        if (chosenRecs.length >= 4) break;
        const tooClose = chosenRecs.some(
          (prev) =>
            prev.source === rec.source &&
            prev.chapterIndex === rec.chapterIndex &&
            Math.abs(prev.chunkIndex - rec.chunkIndex) <= 1
        );
        if (!tooClose) chosenRecs.push(rec);
      }
      if (chosenRecs.length < 4) {
        for (const { rec } of rankedChunks) {
          if (chosenRecs.length >= 4) break;
          if (!chosenRecs.some((prev) => prev.id === rec.id)) chosenRecs.push(rec);
        }
      }

      const passages = chosenRecs.map((rec) => {
        const isIntel = rec.source === 'intel';
        const text = isIntel
          ? rec.snippet.slice(0, 500)
          : this.expandSnippetInStory(story.content, rec.snippet, 500);
        return {
          chapterIndex: rec.chapterIndex ?? 0,
          chapterTitle: rec.chapterTitle || (isIntel ? 'Story Intel' : `Chapter ${(rec.chapterIndex ?? 0) + 1}`),
          text,
        };
      });

      if (passages.length === 0) {
        passages.push({
          chapterIndex: 0,
          chapterTitle: storyIntel ? 'Story Intel' : 'Opening',
          text: (storyIntel || extractMatchSnippet(story.content, kwSet.map((k) => k.raw), 480)).slice(0, 500),
        });
      }

      picked.push({
        storyId: story.id,
        title: story.title,
        tags: [...story.tags, ...story.genres].slice(0, 8),
        storyIntel,
        chapterIndex: passages[0].chapterIndex,
        chapterTitle: passages[0].chapterTitle,
        snippet: passages[0].text,
        passages,
      });
    }

    return picked;
  }

  // =======================================================================
  // Folders, Bookmarks, Analyses, History
  // =======================================================================

  async getFolders(): Promise<Folder[]> {
    const db = await this.getDB();
    const tx = db.transaction('folders', 'readonly');
    const list = await idbReq<Folder[]>(tx.objectStore('folders').getAll());
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }

  async saveFolder(folder: { id?: string; name: string; parentId: string | null }): Promise<Folder> {
    const db = await this.getDB();
    const now = Date.now();
    const rec: Folder = {
      id: folder.id || generateUUID(),
      name: folder.name.trim(),
      parentId: folder.parentId,
      createdAt: now,
      updatedAt: now,
    };
    const tx = db.transaction('folders', 'readwrite');
    tx.objectStore('folders').put(rec);
    await txDone(tx);
    return rec;
  }

  async deleteFolder(id: string): Promise<void> {
    const db = await this.getDB();
    const folders = await this.getFolders();
    const targetIds = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of folders) {
        if (f.parentId && targetIds.has(f.parentId) && !targetIds.has(f.id)) {
          targetIds.add(f.id);
          changed = true;
        }
      }
    }

    // Move affected stories to root (folderId = null)
    const stories = await this.getAllStories();
    const tx = db.transaction(['folders', 'stories'], 'readwrite');
    for (const fid of targetIds) tx.objectStore('folders').delete(fid);
    for (const s of stories) {
      if (s.folderId && targetIds.has(s.folderId)) {
        tx.objectStore('stories').put({ ...s, folderId: null });
      }
    }
    await txDone(tx);
  }

  async getBookmarksForStory(storyId: string): Promise<Bookmark[]> {
    const db = await this.getDB();
    const tx = db.transaction('bookmarks', 'readonly');
    const rows = await idbReq<Bookmark[]>(
      tx.objectStore('bookmarks').index('storyId').getAll(IDBKeyRange.only(storyId))
    );
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  }

  async addBookmark(bookmark: Omit<Bookmark, 'id' | 'createdAt'>): Promise<Bookmark> {
    const db = await this.getDB();
    const rec: Bookmark = { ...bookmark, id: generateUUID(), createdAt: Date.now() };
    const tx = db.transaction('bookmarks', 'readwrite');
    tx.objectStore('bookmarks').put(rec);
    await txDone(tx);
    return rec;
  }

  async deleteBookmark(id: string): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('bookmarks', 'readwrite');
    tx.objectStore('bookmarks').delete(id);
    await txDone(tx);
  }

  async getAnalysesForStory(storyId: string): Promise<StoryIntelAnalysis[]> {
    const db = await this.getDB();
    const tx = db.transaction('analyses', 'readonly');
    const rows = await idbReq<StoryIntelAnalysis[]>(
      tx.objectStore('analyses').index('storyId').getAll(IDBKeyRange.only(storyId))
    );
    return rows.sort((a, b) => b.version - a.version);
  }

  async saveAnalysis(analysis: StoryIntelAnalysis): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction('analyses', 'readwrite');
    tx.objectStore('analyses').put(analysis);
    await txDone(tx);
  }

  async getCodexForStory(storyId: string): Promise<StoryCodex | null> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('codex')) return null;
    const tx = db.transaction('codex', 'readonly');
    const row = await idbReq<StoryCodex | undefined>(tx.objectStore('codex').get(storyId));
    return row ?? null;
  }

  async saveCodex(codex: StoryCodex): Promise<StoryCodex> {
    const db = await this.getDB();
    const safe: StoryCodex = {
      ...codex,
      entries: (codex.entries || []).map((entry) => ({
        ...entry,
        images: (entry.images || []).filter((img) => isSafeImageSrc(img.src)),
      })),
      scenes: Array.isArray(codex.scenes)
        ? codex.scenes.map((sc) => ({
            ...sc,
            images: (sc.images || []).filter((img) => isSafeImageSrc(img.src)),
          }))
        : [],
      updatedAt: Date.now(),
    };
    const tx = db.transaction('codex', 'readwrite');
    tx.objectStore('codex').put(safe);
    await txDone(tx);
    return safe;
  }

  async deleteCodex(storyId: string): Promise<void> {
    const db = await this.getDB();
    if (!db.objectStoreNames.contains('codex')) return;
    const tx = db.transaction('codex', 'readwrite');
    tx.objectStore('codex').delete(storyId);
    await txDone(tx);
  }

  async recordHistory(story: Story, chapterIndex: number): Promise<void> {
    const db = await this.getDB();
    const entry: HistoryEntry = {
      id: generateUUID(),
      storyId: story.id,
      storyTitle: story.title,
      chapterIndex,
      openedAt: Date.now(),
    };
    const tx = db.transaction(['history', 'stories'], 'readwrite');
    tx.objectStore('history').put(entry);
    tx.objectStore('stories').put({
      ...story,
      lastReadAt: entry.openedAt,
      lastChapterIndex: chapterIndex,
    });
    await txDone(tx);

    // Keep latest 60 history entries
    const htx = db.transaction('history', 'readwrite');
    const all = await idbReq<HistoryEntry[]>(htx.objectStore('history').getAll());
    if (all.length > 60) {
      all.sort((a, b) => b.openedAt - a.openedAt);
      for (const old of all.slice(60)) htx.objectStore('history').delete(old.id);
    }
    await txDone(htx);
  }

  async getHistory(limit = 30): Promise<HistoryEntry[]> {
    const db = await this.getDB();
    const tx = db.transaction('history', 'readonly');
    const all = await idbReq<HistoryEntry[]>(tx.objectStore('history').getAll());
    return all.sort((a, b) => b.openedAt - a.openedAt).slice(0, limit);
  }

  // =======================================================================
  // Export / Restore / Auto-Backups
  // =======================================================================

  async exportFullArchiveObject() {
    const db = await this.getDB();
    const tx = db.transaction(['stories', 'chapters', 'folders', 'bookmarks', 'analyses', 'history', 'codex'], 'readonly');
    const [stories, chapters, folders, bookmarks, analyses, history, codex] = await Promise.all([
      idbReq<Story[]>(tx.objectStore('stories').getAll()),
      idbReq<Chapter[]>(tx.objectStore('chapters').getAll()),
      idbReq<Folder[]>(tx.objectStore('folders').getAll()),
      idbReq<Bookmark[]>(tx.objectStore('bookmarks').getAll()),
      idbReq<StoryIntelAnalysis[]>(tx.objectStore('analyses').getAll()),
      idbReq<HistoryEntry[]>(tx.objectStore('history').getAll()),
      idbReq<StoryCodex[]>(tx.objectStore('codex').getAll()),
    ]);
    return {
      schema: 'the-archivist-v1',
      exportedAt: new Date().toISOString(),
      counts: {
        stories: stories.length,
        chapters: chapters.length,
        folders: folders.length,
        bookmarks: bookmarks.length,
        analyses: analyses.length,
        codex: codex.length,
      },
      folders,
      stories,
      chapters,
      bookmarks,
      analyses,
      history,
      codex,
    };
  }

  async restoreFromArchiveObject(data: {
    folders?: Folder[];
    stories?: Story[];
    chapters?: Chapter[];
    bookmarks?: Bookmark[];
    analyses?: StoryIntelAnalysis[];
    history?: HistoryEntry[];
    codex?: StoryCodex[];
  }): Promise<{ storiesRestored: number }> {
    const db = await this.getDB();
    const tx = db.transaction(
      ['stories', 'chapters', 'folders', 'bookmarks', 'analyses', 'history', 'codex'],
      'readwrite'
    );
    for (const name of ['stories', 'chapters', 'folders', 'bookmarks', 'analyses', 'history', 'codex'] as const) {
      tx.objectStore(name).clear();
    }
    for (const f of data.folders || []) tx.objectStore('folders').put(f);
    for (const s of data.stories || []) {
      tx.objectStore('stories').put({ ...s, indexedHash: undefined, embeddedHash: undefined });
    }
    for (const c of data.chapters || []) tx.objectStore('chapters').put(c);
    for (const b of data.bookmarks || []) tx.objectStore('bookmarks').put(b);
    for (const a of data.analyses || []) tx.objectStore('analyses').put(a);
    for (const h of data.history || []) tx.objectStore('history').put(h);
    for (const cx of data.codex || []) tx.objectStore('codex').put(cx);
    await txDone(tx);

    await this.rebuildAllIndexes();
    return { storiesRestored: (data.stories || []).length };
  }

  async createBackupSnapshot(reason: BackupSnapshot['reason'], keepLast = 10): Promise<BackupSnapshot> {
    const payload = await this.exportFullArchiveObject();
    const payloadJson = JSON.stringify(payload);
    const snapshot: BackupSnapshot = {
      id: generateUUID(),
      createdAt: Date.now(),
      reason,
      storyCount: payload.counts.stories,
      sizeBytes: new Blob([payloadJson]).size,
      payloadJson,
    };

    const db = await this.getDB();
    const tx = db.transaction('backups', 'readwrite');
    tx.objectStore('backups').put(snapshot);
    const all = await idbReq<BackupSnapshot[]>(tx.objectStore('backups').getAll());
    if (all.length > Math.max(1, keepLast)) {
      all.sort((a, b) => b.createdAt - a.createdAt);
      for (const old of all.slice(Math.max(1, keepLast))) {
        tx.objectStore('backups').delete(old.id);
      }
    }
    await txDone(tx);
    return snapshot;
  }

  async getBackups(): Promise<BackupSnapshot[]> {
    const db = await this.getDB();
    const tx = db.transaction('backups', 'readonly');
    const all = await idbReq<BackupSnapshot[]>(tx.objectStore('backups').getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  // =======================================================================
  // Stats, Integrity Check & Isolated Performance Benchmark
  // =======================================================================

  async getStats(): Promise<IndexStats> {
    const db = await this.getDB();
    const tx = db.transaction(
      ['stories', 'folders', 'bookmarks', 'analyses', 'backups', 'searchIndex', 'semanticVectors'],
      'readonly'
    );
    const [stories, folders, bookmarks, analyses, backups, tokenCount, vecCount] = await Promise.all([
      idbReq<Story[]>(tx.objectStore('stories').getAll()),
      idbReq<number>(tx.objectStore('folders').count()),
      idbReq<number>(tx.objectStore('bookmarks').count()),
      idbReq<number>(tx.objectStore('analyses').count()),
      idbReq<number>(tx.objectStore('backups').count()),
      idbReq<number>(tx.objectStore('searchIndex').count()),
      idbReq<number>(tx.objectStore('semanticVectors').count()),
    ]);
    const vtxStats = db.transaction('semanticVectors', 'readonly');
    const allVecRows = await idbReq<SemanticVectorRecord[]>(vtxStats.objectStore('semanticVectors').getAll());
    const neuralStoriesSet = new Set<string>();
    let neuralChunks = 0;
    for (const v of allVecRows) {
      if (v.modelId === NEURAL_MODEL_ID) {
        neuralChunks++;
        neuralStoriesSet.add(v.storyId);
      }
    }

    let estimatedBytes = 0;
    for (const s of stories) estimatedBytes += s.content.length * 2 + 512;
    estimatedBytes += vecCount * VECTOR_DIM * 4;

    return {
      totalStories: stories.length,
      indexedStories: stories.filter((s) => s.indexedHash === s.contentHash).length,
      embeddedChunks: vecCount,
      neuralChunks,
      neuralStories: neuralStoriesSet.size,
      invertedTokens: tokenCount,
      folderCount: folders,
      bookmarkCount: bookmarks,
      analysisCount: analyses,
      backupCount: backups,
      estimatedBytes,
    };
  }

  async runIntegrityCheck(): Promise<IntegrityReport> {
    const db = await this.getDB();
    const tx = db.transaction(['stories', 'chapters', 'analyses'], 'readonly');
    const [stories, chapters, analyses] = await Promise.all([
      idbReq<Story[]>(tx.objectStore('stories').getAll()),
      idbReq<Chapter[]>(tx.objectStore('chapters').getAll()),
      idbReq<StoryIntelAnalysis[]>(tx.objectStore('analyses').getAll()),
    ]);
    const storyMap = new Map(stories.map((s) => [s.id, s]));
    const chaptersByStory = new Set(chapters.map((c) => c.storyId));

    let orphanChapters = 0;
    for (const c of chapters) {
      if (!storyMap.has(c.storyId)) orphanChapters++;
    }
    let missingChapterStories = 0;
    let staleIndexes = 0;
    for (const s of stories) {
      if (!chaptersByStory.has(s.id)) missingChapterStories++;
      if (s.indexedHash !== s.contentHash) staleIndexes++;
    }
    let outdatedAnalyses = 0;
    for (const a of analyses) {
      const parent = storyMap.get(a.storyId);
      if (parent && parent.contentHash !== a.sourceHash) outdatedAnalyses++;
    }

    const notes: string[] = [];
    if (orphanChapters === 0 && missingChapterStories === 0) {
      notes.push('All stories and chapters maintain referential integrity.');
    }
    if (staleIndexes > 0) notes.push(`${staleIndexes} story index(es) pending refresh.`);
    if (outdatedAnalyses > 0) notes.push(`${outdatedAnalyses} saved Story Intel analysis(es) predate recent edits.`);

    return {
      checkedAt: Date.now(),
      ok: orphanChapters === 0 && missingChapterStories === 0,
      storyCount: stories.length,
      chapterCount: chapters.length,
      orphanChapters,
      missingChapterStories,
      staleIndexes,
      outdatedAnalyses,
      notes,
    };
  }

  async runIsolatedBenchmark(docCount = 2500): Promise<BenchmarkReport> {
    const chunkCount = docCount * 2;
    const tInsert0 = performance.now();
    const docs: Array<{ id: number; title: string; body: string; vec: Float32Array }> = [];
    const sampleSnippets = [
      'A quiet archive preserves old letters and maps beneath the clocktower.',
      'رحلة المسافر عبر الصحراء للبحث عن المخطوطة المفقودة في مكتبة المدينة.',
      '夜班列车停靠在山谷车站，旅人打开了尘封已久的航海日志。',
      'Vineyard workers stood firm with wax-sealed ledgers as the carriage arrived.',
    ];

    for (let i = 0; i < docCount; i++) {
      const snippet = sampleSnippets[i % sampleSnippets.length];
      docs.push({
        id: i,
        title: `Archive Record ${i + 1}`,
        body: `${snippet} Entry ref ${i}.`,
        vec: embedTextLocal(snippet),
      });
    }
    const insertMs = Math.round((performance.now() - tInsert0) * 10) / 10;

    // Keyword scan benchmark
    const tFts0 = performance.now();
    let ftsHits = 0;
    for (let i = 0; i < docs.length; i++) {
      if (docs[i].body.includes('ledgers') || docs[i].body.includes('مكتبة')) ftsHits++;
    }
    const ftsQueryLatencyMs = Math.round((performance.now() - tFts0) * 100) / 100;

    // Semantic cosine scan across 2*docCount simulated chunks
    const qVec = embedTextLocal('hidden map in old library archive');
    const tSem0 = performance.now();
    let topScore = 0;
    for (let i = 0; i < docs.length; i++) {
      const s1 = cosineSimilarity(qVec, docs[i].vec);
      if (s1 > topScore) topScore = s1;
      const s2 = cosineSimilarity(qVec, docs[(i + 1) % docs.length].vec);
      if (s2 > topScore) topScore = s2;
    }
    const semanticQueryLatencyMs = Math.round((performance.now() - tSem0) * 100) / 100;

    // Startup paginated read check
    const tStart0 = performance.now();
    await this.queryStories(
      {
        query: '',
        sortBy: 'date_added',
        sortDir: 'desc',
        readingStatus: [],
        includeTags: [],
        excludeTags: [],
        genres: [],
        tones: [],
        includeWarnings: [],
        excludeWarnings: [],
        endingTypes: [],
        wordCountRange: 'any',
        customWordCountOp: 'gt',
        customWordCountValue: null,
        customWordCountMax: null,
        folderId: null,
        favoritesOnly: false,
      },
      1,
      24
    );
    const startupQueryMs = Math.round((performance.now() - tStart0) * 100) / 100;

    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const memoryDeltaMb = perfMem ? Math.round((perfMem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;

    // Prevent unused optimizer elimination
    if (ftsHits < 0 || topScore < -1) console.log(ftsHits, topScore);

    return {
      ranAt: Date.now(),
      docCount,
      chunkCount,
      insertMs,
      ftsQueryLatencyMs,
      semanticQueryLatencyMs,
      startupQueryMs,
      memoryDeltaMb,
    };
  }
}

export const archivistDB = new ArchivistDatabase();

export function filterAndSortStories(
  all: Story[],
  filters: FilterState
): { filtered: Story[]; allTags: string[] } {
  const tagSet = new Set<string>();
  for (const s of all) {
    for (const t of s.tags) tagSet.add(t);
  }

  const q = normalizeMultilingual(filters.query.trim());
  const incTagsNorm = filters.includeTags.map((t) => normalizeMultilingual(t));
  const excTagsNorm = filters.excludeTags.map((t) => normalizeMultilingual(t));
  const genresLower = filters.genres.map((g) => g.toLowerCase());
  const endingFilterNorm = filters.endingTypes.map((e) => e.toLowerCase().replace(/[\s_-]+/g, ''));
  const intensityFilterLower = (filters.intensities || []).map((i) => i.toLowerCase());

  const filtered = all.filter((s) => {
    if (filters.favoritesOnly && !s.favorite) return false;
    if (filters.folderId !== null && s.folderId !== filters.folderId) return false;
    if (filters.readingStatus.length > 0 && !filters.readingStatus.includes(s.readingStatus)) return false;
    if (endingFilterNorm.length > 0) {
      const storyEnd = (s.endingType || '').toLowerCase().replace(/[\s_-]+/g, '');
      const storyEndAlt = storyEnd === 'badending' ? 'badend' : storyEnd;
      if (!storyEnd || (!endingFilterNorm.includes(storyEnd) && !endingFilterNorm.includes(storyEndAlt))) {
        return false;
      }
    }
    if (intensityFilterLower.length > 0) {
      if (!s.intensity || !intensityFilterLower.includes(s.intensity.toLowerCase())) return false;
    }
    if (genresLower.length > 0) {
      const storyGenresLower = new Set(s.genres.map((g) => g.toLowerCase()));
      const storyTagsLower = new Set(s.tags.map((t) => t.toLowerCase()));
      if (!genresLower.some((g) => storyGenresLower.has(g) || storyTagsLower.has(g))) {
        return false;
      }
    }
    if (incTagsNorm.length > 0 || excTagsNorm.length > 0) {
      const lowerTags = new Set(s.tags.map((t) => normalizeMultilingual(t)));
      if (incTagsNorm.length > 0 && !incTagsNorm.every((t) => lowerTags.has(t))) return false;
      if (excTagsNorm.length > 0 && excTagsNorm.some((t) => lowerTags.has(t))) return false;
    }
    if (filters.wordCountRange !== 'any') {
      const wc = s.wordCount;
      if (filters.wordCountRange === 'short' && wc >= 2000) return false;
      if (filters.wordCountRange === 'medium' && (wc < 2000 || wc > 10000)) return false;
      if (filters.wordCountRange === 'long' && (wc <= 10000 || wc > 50000)) return false;
      if (filters.wordCountRange === 'novel' && wc <= 50000) return false;
      if (filters.wordCountRange === 'custom') {
        const val = filters.customWordCountValue;
        const maxVal = filters.customWordCountMax;
        if (filters.customWordCountOp === 'exact' && val !== null && wc !== val) return false;
        if (filters.customWordCountOp === 'lt' && val !== null && wc >= val) return false;
        if (filters.customWordCountOp === 'gt' && val !== null && wc <= val) return false;
        if (filters.customWordCountOp === 'between') {
          if (val !== null && wc < val) return false;
          if (maxVal !== null && wc > maxVal) return false;
        }
      }
    }
    if (q) {
      const hay = normalizeMultilingual(
        `${s.title} ${s.author} ${s.excerpt} ${s.tags.join(' ')} ${s.genres.join(' ')} ${s.tone}`
      );
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = filters.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    if (filters.sortBy === 'title') return a.title.localeCompare(b.title) * dir;
    if (filters.sortBy === 'word_count') return (a.wordCount - b.wordCount) * dir;
    if (filters.sortBy === 'last_read') return ((a.lastReadAt || 0) - (b.lastReadAt || 0)) * dir;
    return (a.createdAt - b.createdAt) * dir;
  });

  return {
    filtered,
    allTags: Array.from(tagSet).sort((a, b) => a.localeCompare(b)),
  };
}

// Settings stored locally in browser localStorage (never sent automatically anywhere)
const AI_SETTINGS_KEY = 'the_archivist_ai_settings_v1';
const READING_SETTINGS_KEY = 'the_archivist_reading_settings_v1';

export function loadAISettings(fallback: AISettings): AISettings {
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export function saveAISettingsLocal(settings: AISettings): void {
  localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(settings));
}

const DEFAULT_LIBRARY_VIEW_KEY = 'the_archivist_default_library_view_v1';

export function loadDefaultLibraryView(fallback: LibraryViewMode = 'cards'): LibraryViewMode {
  try {
    const raw = localStorage.getItem(DEFAULT_LIBRARY_VIEW_KEY);
    if (raw === 'cards' || raw === 'list' || raw === 'grid' || raw === 'minimal') {
      return raw;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function saveDefaultLibraryViewLocal(mode: LibraryViewMode): void {
  try {
    localStorage.setItem(DEFAULT_LIBRARY_VIEW_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export function loadReadingSettings<T>(fallback: T): T {
  try {
    const raw = localStorage.getItem(READING_SETTINGS_KEY);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export function saveReadingSettingsLocal<T>(settings: T): void {
  localStorage.setItem(READING_SETTINGS_KEY, JSON.stringify(settings));
}

const TAGGING_PROFILE_KEY = 'the_archivist_tagging_profile_v1';

export function loadTaggingProfile(fallback: TaggingProfile): TaggingProfile {
  try {
    const raw = localStorage.getItem(TAGGING_PROFILE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<TaggingProfile>;
    return {
      canonicalTags: Array.isArray(parsed.canonicalTags) && parsed.canonicalTags.length > 0
        ? parsed.canonicalTags.map((t) => String(t).trim()).filter(Boolean)
        : fallback.canonicalTags,
      canonicalGenres: Array.isArray(parsed.canonicalGenres) && parsed.canonicalGenres.length > 0
        ? parsed.canonicalGenres.map((t) => String(t).trim()).filter(Boolean)
        : fallback.canonicalGenres,
      canonicalIntensities: Array.isArray(parsed.canonicalIntensities) && parsed.canonicalIntensities.length > 0
        ? parsed.canonicalIntensities.map((t) => String(t).trim()).filter(Boolean)
        : fallback.canonicalIntensities,
      canonicalEndings: Array.isArray(parsed.canonicalEndings) && parsed.canonicalEndings.length > 0
        ? parsed.canonicalEndings.map((t) => String(t).trim()).filter(Boolean)
        : fallback.canonicalEndings,
      endingDefinitions:
        parsed.endingDefinitions && typeof parsed.endingDefinitions === 'object' && !Array.isArray(parsed.endingDefinitions)
          ? Object.fromEntries(
              Object.entries(parsed.endingDefinitions).filter(
                ([k, v]) =>
                  k !== '__proto__' &&
                  k !== 'constructor' &&
                  k !== 'prototype' &&
                  typeof v === 'string' &&
                  v.trim().length > 0
              ).map(([k, v]) => [k.trim(), String(v).trim().slice(0, 280)])
            )
          : fallback.endingDefinitions,
      intensityDefinitions:
        parsed.intensityDefinitions && typeof parsed.intensityDefinitions === 'object' && !Array.isArray(parsed.intensityDefinitions)
          ? Object.fromEntries(
              Object.entries(parsed.intensityDefinitions).filter(
                ([k, v]) =>
                  k !== '__proto__' &&
                  k !== 'constructor' &&
                  k !== 'prototype' &&
                  typeof v === 'string' &&
                  v.trim().length > 0
              ).map(([k, v]) => [k.trim(), String(v).trim().slice(0, 280)])
            )
          : fallback.intensityDefinitions,
      genreDefinitions:
        parsed.genreDefinitions && typeof parsed.genreDefinitions === 'object' && !Array.isArray(parsed.genreDefinitions)
          ? Object.fromEntries(
              Object.entries(parsed.genreDefinitions).filter(
                ([k, v]) =>
                  k !== '__proto__' &&
                  k !== 'constructor' &&
                  k !== 'prototype' &&
                  typeof v === 'string' &&
                  v.trim().length > 0
              ).map(([k, v]) => [k.trim(), String(v).trim().slice(0, 280)])
            )
          : fallback.genreDefinitions,
      tagDefinitions:
        parsed.tagDefinitions && typeof parsed.tagDefinitions === 'object' && !Array.isArray(parsed.tagDefinitions)
          ? Object.fromEntries(
              Object.entries(parsed.tagDefinitions).filter(
                ([k, v]) =>
                  k !== '__proto__' &&
                  k !== 'constructor' &&
                  k !== 'prototype' &&
                  typeof v === 'string' &&
                  v.trim().length > 0
              ).map(([k, v]) => [k.trim(), String(v).trim().slice(0, 280)])
            )
          : fallback.tagDefinitions,
      aliases: parsed.aliases && typeof parsed.aliases === 'object' && !Array.isArray(parsed.aliases)
        ? Object.fromEntries(
            Object.entries(parsed.aliases).filter(
              ([k, v]) =>
                k !== '__proto__' &&
                k !== 'constructor' &&
                k !== 'prototype' &&
                typeof v === 'string' &&
                v.trim().length > 0
            )
          )
        : fallback.aliases,
      bannedTags: Array.isArray(parsed.bannedTags)
        ? parsed.bannedTags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
        : fallback.bannedTags,
      strictMode: typeof parsed.strictMode === 'boolean' ? parsed.strictMode : fallback.strictMode,
      strictGenres: typeof parsed.strictGenres === 'boolean' ? parsed.strictGenres : fallback.strictGenres,
      strictIntensity: typeof parsed.strictIntensity === 'boolean' ? parsed.strictIntensity : fallback.strictIntensity,
      strictEnding: typeof parsed.strictEnding === 'boolean' ? parsed.strictEnding : fallback.strictEnding,
      minTags: typeof parsed.minTags === 'number' ? Math.max(1, Math.min(10, Math.round(parsed.minTags))) : fallback.minTags,
      maxTags: typeof parsed.maxTags === 'number' ? Math.max(1, Math.min(12, Math.round(parsed.maxTags))) : fallback.maxTags,
      maxGenres: typeof parsed.maxGenres === 'number' ? Math.max(1, Math.min(5, Math.round(parsed.maxGenres))) : fallback.maxGenres,
      previewMaxChars:
        typeof parsed.previewMaxChars === 'number'
          ? Math.max(80, Math.min(220, Math.round(parsed.previewMaxChars)))
          : fallback.previewMaxChars,
      previewStylePrompt:
        typeof parsed.previewStylePrompt === 'string' && parsed.previewStylePrompt.trim()
          ? parsed.previewStylePrompt
          : fallback.previewStylePrompt,
      customPrompt: typeof parsed.customPrompt === 'string' ? parsed.customPrompt : fallback.customPrompt,
      temperature:
        typeof parsed.temperature === 'number'
          ? Math.max(0, Math.min(1, Number(parsed.temperature.toFixed(2))))
          : fallback.temperature,
      includeMeta: typeof parsed.includeMeta === 'boolean' ? parsed.includeMeta : fallback.includeMeta,
    };
  } catch {
    return fallback;
  }
}

export function saveTaggingProfileLocal(profile: TaggingProfile): void {
  try {
    localStorage.setItem(TAGGING_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

const IMAGE_AI_SETTINGS_KEY = 'the_archivist_image_ai_settings_v1';

export function loadImageAISettings(fallback: ImageAISettings): ImageAISettings {
  try {
    const raw = localStorage.getItem(IMAGE_AI_SETTINGS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ImageAISettings>;
    const validPlacements = new Set(['header', 'top-left-thumb', 'top-right-thumb', 'floating-button', 'hidden']);
    const validProviders = new Set(['comfyui', 'nanogpt', 'openai-compatible', 'together', 'huggingface', 'gemini', 'custom']);
    const validStyles = new Set(['auto', 'natural', 'tags']);
    const validRatios = new Set(['1:1', '2:3', '3:4', '4:3', '16:9']);
    const validProfiles = new Set(['auto', 'anima', 'krea2', 'moss', 'sdxl', 'zimage']);
    const validLoaders = new Set(['auto', 'unet', 'checkpoint']);
    const rawComfy: Partial<ImageAISettings['comfyUI']> =
      parsed.comfyUI && typeof parsed.comfyUI === 'object' ? parsed.comfyUI : {};
    const mergedComfy = {
      ...fallback.comfyUI,
      ...rawComfy,
      url: typeof rawComfy.url === 'string' && rawComfy.url.trim() ? rawComfy.url.trim() : fallback.comfyUI.url,
      modelProfile:
        typeof rawComfy.modelProfile === 'string' && validProfiles.has(rawComfy.modelProfile)
          ? (rawComfy.modelProfile as ImageAISettings['comfyUI']['modelProfile'])
          : fallback.comfyUI.modelProfile,
      loaderType:
        typeof rawComfy.loaderType === 'string' && validLoaders.has(rawComfy.loaderType)
          ? (rawComfy.loaderType as ImageAISettings['comfyUI']['loaderType'])
          : fallback.comfyUI.loaderType,
      modelName:
        typeof rawComfy.modelName === 'string' ? rawComfy.modelName : fallback.comfyUI.modelName,
      loras: Array.isArray(rawComfy.loras)
        ? rawComfy.loras
            .filter((l) => l && typeof l === 'object' && typeof l.name === 'string' && l.name.trim())
            .map((l) => ({
              name: String(l.name).trim(),
              strengthModel: Number.isFinite(Number(l.strengthModel)) ? Number(l.strengthModel) : 0.8,
              strengthClip: Number.isFinite(Number(l.strengthClip)) ? Number(l.strengthClip) : 0.8,
              enabled: Boolean(l.enabled ?? true),
            }))
        : fallback.comfyUI.loras,
      steps: Number.isFinite(Number(rawComfy.steps)) ? Math.max(1, Math.min(100, Number(rawComfy.steps))) : fallback.comfyUI.steps,
      cfg: Number.isFinite(Number(rawComfy.cfg)) ? Math.max(0.5, Math.min(25, Number(rawComfy.cfg))) : fallback.comfyUI.cfg,
      sampler: typeof rawComfy.sampler === 'string' && rawComfy.sampler.trim() ? rawComfy.sampler.trim() : fallback.comfyUI.sampler,
      scheduler: typeof rawComfy.scheduler === 'string' && rawComfy.scheduler.trim() ? rawComfy.scheduler.trim() : fallback.comfyUI.scheduler,
      seedMode: rawComfy.seedMode === 'fixed' ? 'fixed' as const : 'random' as const,
      fixedSeed: Number.isFinite(Number(rawComfy.fixedSeed)) ? Math.floor(Number(rawComfy.fixedSeed)) : fallback.comfyUI.fixedSeed,
      workflowJson: typeof rawComfy.workflowJson === 'string' ? rawComfy.workflowJson : fallback.comfyUI.workflowJson,
      workflowName: typeof rawComfy.workflowName === 'string' ? rawComfy.workflowName : fallback.comfyUI.workflowName,
      workflowOverrideMode:
        rawComfy.workflowOverrideMode === 'exact' ? ('exact' as const) : ('override' as const),
      clipName: typeof rawComfy.clipName === 'string' ? rawComfy.clipName : fallback.comfyUI.clipName,
      clipType: typeof rawComfy.clipType === 'string' ? rawComfy.clipType : fallback.comfyUI.clipType,
      vaeName: typeof rawComfy.vaeName === 'string' ? rawComfy.vaeName : fallback.comfyUI.vaeName,
      nodeMap: rawComfy.nodeMap && typeof rawComfy.nodeMap === 'object' ? rawComfy.nodeMap : fallback.comfyUI.nodeMap,
      customNegative:
        typeof rawComfy.customNegative === 'string' ? rawComfy.customNegative : fallback.comfyUI.customNegative,
    };
    const validRatings = new Set(['sfw', 'sensual', 'nsfw_soft', 'nsfw_explicit']);
    const validArtStyles = new Set([
      'auto',
      'anime',
      'cartoon',
      'western-comic',
      'manhwa',
      'cinematic-3d',
      'semi-realistic',
      'photoreal',
      'painterly',
      'watercolor',
      'comic-noir',
      'concept-art',
    ]);
    const validQualities = new Set(['auto', 'none', 'anima-clean', 'sdxl-score', 'photo-raw']);
    const rawPrefs: Partial<ImageAISettings['promptPreferences']> =
      parsed.promptPreferences && typeof parsed.promptPreferences === 'object' ? parsed.promptPreferences : {};
    const mergedPrefs: ImageAISettings['promptPreferences'] = {
      rating:
        typeof rawPrefs.rating === 'string' && validRatings.has(rawPrefs.rating)
          ? (rawPrefs.rating as ImageAISettings['promptPreferences']['rating'])
          : fallback.promptPreferences.rating,
      artStylePreset:
        typeof rawPrefs.artStylePreset === 'string' && validArtStyles.has(rawPrefs.artStylePreset)
          ? (rawPrefs.artStylePreset as ImageAISettings['promptPreferences']['artStylePreset'])
          : fallback.promptPreferences.artStylePreset,
      artStyleNotes: typeof rawPrefs.artStyleNotes === 'string' ? rawPrefs.artStyleNotes : fallback.promptPreferences.artStyleNotes,
      femaleLook: typeof rawPrefs.femaleLook === 'string' ? rawPrefs.femaleLook : fallback.promptPreferences.femaleLook,
      maleLook: typeof rawPrefs.maleLook === 'string' ? rawPrefs.maleLook : fallback.promptPreferences.maleLook,
      focusAndFetish: typeof rawPrefs.focusAndFetish === 'string' ? rawPrefs.focusAndFetish : fallback.promptPreferences.focusAndFetish,
      moodAndCamera: typeof rawPrefs.moodAndCamera === 'string' ? rawPrefs.moodAndCamera : fallback.promptPreferences.moodAndCamera,
      avoidThings: typeof rawPrefs.avoidThings === 'string' ? rawPrefs.avoidThings : fallback.promptPreferences.avoidThings,
      qualityPrefixMode:
        typeof rawPrefs.qualityPrefixMode === 'string' && validQualities.has(rawPrefs.qualityPrefixMode)
          ? (rawPrefs.qualityPrefixMode as ImageAISettings['promptPreferences']['qualityPrefixMode'])
          : fallback.promptPreferences.qualityPrefixMode,
      customQualityPrefix:
        typeof rawPrefs.customQualityPrefix === 'string' ? rawPrefs.customQualityPrefix : fallback.promptPreferences.customQualityPrefix,
      customNegativeExtra:
        typeof rawPrefs.customNegativeExtra === 'string' ? rawPrefs.customNegativeExtra : fallback.promptPreferences.customNegativeExtra,
    };

    return {
      provider: typeof parsed.provider === 'string' && validProviders.has(parsed.provider)
        ? (parsed.provider as ImageAISettings['provider'])
        : fallback.provider,
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : fallback.baseUrl,
      useSameKeyAsText: typeof parsed.useSameKeyAsText === 'boolean' ? parsed.useSameKeyAsText : fallback.useSameKeyAsText,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : fallback.apiKey,
      activeModel: typeof parsed.activeModel === 'string' && parsed.activeModel.trim()
        ? parsed.activeModel.trim()
        : fallback.activeModel,
      customModels: Array.isArray(parsed.customModels)
        ? parsed.customModels.map((m) => String(m).trim()).filter(Boolean)
        : fallback.customModels,
      promptStyle: typeof parsed.promptStyle === 'string' && validStyles.has(parsed.promptStyle)
        ? (parsed.promptStyle as ImageAISettings['promptStyle'])
        : fallback.promptStyle,
      aspectRatio: typeof parsed.aspectRatio === 'string' && validRatios.has(parsed.aspectRatio)
        ? (parsed.aspectRatio as ImageAISettings['aspectRatio'])
        : fallback.aspectRatio,
      stylePrefix: typeof parsed.stylePrefix === 'string' ? parsed.stylePrefix : fallback.stylePrefix,
      negativePrompt: typeof parsed.negativePrompt === 'string' ? parsed.negativePrompt : fallback.negativePrompt,
      codexButtonPlacement: typeof parsed.codexButtonPlacement === 'string' && validPlacements.has(parsed.codexButtonPlacement)
        ? (parsed.codexButtonPlacement as ImageAISettings['codexButtonPlacement'])
        : fallback.codexButtonPlacement,
      codexSpoilerHideDefault: typeof parsed.codexSpoilerHideDefault === 'boolean'
        ? parsed.codexSpoilerHideDefault
        : fallback.codexSpoilerHideDefault,
      codexAuthorModeDefault: typeof parsed.codexAuthorModeDefault === 'boolean'
        ? parsed.codexAuthorModeDefault
        : fallback.codexAuthorModeDefault,
      comfyUI: mergedComfy,
      promptPreferences: mergedPrefs,
    };
  } catch {
    return fallback;
  }
}

export function saveImageAISettingsLocal(settings: ImageAISettings): void {
  try {
    localStorage.setItem(IMAGE_AI_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}


