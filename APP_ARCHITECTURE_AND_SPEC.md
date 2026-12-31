# The Archivist — Complete Architecture, Feature & Rebuild Specification

> **Purpose of this document**: A self-contained, exhaustive engineering blueprint for **The Archivist** (offline-first personal text archive PWA). Any engineer or LLM given only this file can rebuild an identical application with matching visual design, data schema, offline storage, search pipeline, rich-text editor, inline image engine, Story Intel integration, security guarantees, backup formats, and deployment configuration.

---

## 1. Product Overview & Core Principles

**The Archivist** is an offline-first, single-user personal story and text archive Progressive Web App (PWA) designed for libraries containing thousands of long-form stories in English, Arabic (RTL + diacritic folding), and Chinese (CJK bigrams/unigrams).

### Core Product Guarantees
1. **Local-First Ownership**: Every story, chapter, folder, bookmark, rich HTML document, inline image, cover image, search index token, neural embedding vector, Story Intel analysis, reading history record, and backup snapshot lives permanently in the user's browser **IndexedDB** (`TheArchivistDB`). No hosted database account is required.
2. **Zero Automatic AI Calls**: External AI APIs are **never** invoked in the background, on startup, or on import. They run **only** on explicit user clicks (Test Connection, Story Intel analysis, or Smart AI Semantic Search when toggled on).
3. **Plain-Text Mirror Architecture**: Stories store clean plain text in `story.content` / `chapter.content` (stripped of HTML and base64 images) alongside optional sanitized rich HTML in `story.richContent` / `chapter.richContent`. This guarantees word counts, inverted search, neural embeddings, Story Intel, and plain-text exports remain fast and clean regardless of formatting or embedded images.
4. **Zero-Friction Reading & Safety**:
   - No `window.alert`, `window.confirm`, or `window.open` anywhere. All destructive/toggle actions use custom dark OLED modal dialogs (`ConfirmDialog.tsx`).
   - Bulk delete requires an acknowledgement checkbox.
   - Toggling **Favorite** (add or remove) always shows a rose-accented confirmation dialog to prevent accidental taps.
5. **Multilingual First**: Full English, Arabic (RTL auto-detection, alef/ya/ta-marbuta/diacritic normalization), and Chinese support across reading, editing, tokenization, and semantic embeddings.

---

## 2. Technology Stack & `package.json`

- **Frontend**: React 19 (`react: ^19.0.1`, `react-dom: ^19.0.1`), TypeScript (`typescript: ^7.0.2`), Vite 8 (`vite: ^8.3.0`, `@vitejs/plugin-react: ^6.1.1`)
- **Styling**: Tailwind CSS v4 (`tailwindcss: ^4.3.3`, `@tailwindcss/vite: ^4.3.3`, `autoprefixer: ^10.4.21`) imported via `@import "tailwindcss";` (no CSS modules, minimal custom classes in `src/index.css`)
- **Icons**: `lucide-react: ^0.546.0`
- **Archives/Exports**: `jszip: ^3.10.2`
- **Local Neural Embeddings**: `@huggingface/transformers: ^4.4.0` running `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (384-dim, quantized `q8`, single-threaded WASM inside a dedicated Web Worker)
- **Backend Proxy Server**: Express 4 (`express: ^4.21.2`), `dotenv: ^17.2.3`, `tsx: ^4.21.0`
- **Optional SDK**: `@google/genai: ^2.4.0`
- **Build Tool Compatibility**: **`"esbuild": "^0.28.0"`** in `devDependencies` (required to resolve peer dependency conflicts with Vite 8 and `tsx` on clean `npm install` hosts such as Render).

### `package.json` Scripts
```json
{
  "type": "module",
  "scripts": {
    "dev": "tsx server.ts",
    "start": "node server.ts",
    "build": "vite build",
    "preview": "vite preview",
    "clean": "rm -rf dist server.js",
    "lint": "tsc --noEmit"
  }
}
```
> **Note for Render/production**: Because `server.ts` is TypeScript, Render's Start Command runs `npx tsx server.ts` with `NODE_ENV=production` so Express serves the built `dist/` folder directly.

---

## 3. Repository File Tree

```text
/
├── index.html                        # HTML entry point, meta/OG tags, PWA links, Google Fonts
├── metadata.json                     # App name & description metadata
├── package.json                      # Dependencies & scripts (esbuild ^0.28.0)
├── tsconfig.json                     # TypeScript config
├── vite.config.ts                    # Vite config (React + Tailwind v4 plugin)
├── server.ts                         # Express server (port 3000/PORT): static/Vite + /api/* proxy routes
├── .env.example                      # Environment variable template (no real secrets)
├── APP_ARCHITECTURE_AND_SPEC.md      # This complete blueprint file
├── public/
│   ├── manifest.webmanifest          # PWA manifest (standalone, OLED #000, GET share_target)
│   ├── sw.js                         # Service Worker (network-first nav, cache-first static, bypass /api/)
│   ├── icon.svg                      # Vector icon
│   ├── icon-180.png                  # Apple touch icon
│   ├── icon-192.png                  # PWA icon 192x192
│   ├── icon-512.png                  # PWA icon 512x512
│   └── icon-maskable-512.png         # Adaptive maskable PWA icon
└── src/
    ├── main.tsx                      # React root mount + SW registration
    ├── index.css                     # Tailwind v4 @theme tokens, animations, .archivist-prose, reader highlights
    ├── App.tsx                       # App shell, tab state, modals, confirm dialogs, share_target handler
    ├── types/
    │   └── archive.ts                # All TypeScript interfaces, defaults, presets, ending badge metadata
    ├── db/
    │   └── database.ts               # IndexedDB wrapper (TheArchivistDB v1, 10 stores) + localStorage settings
    ├── hooks/
    │   └── usePWAInstall.ts          # Captures beforeinstallprompt for in-app install UI
    ├── search/
    │   ├── searchEngine.ts           # Multilingual normalizer, tokenizer, Boolean AST parser, chunker, fallback vector
    │   └── neuralEmbedder.ts         # Main-thread controller for embeddingWorker.ts
    ├── workers/
    │   └── embeddingWorker.ts        # Dedicated Web Worker running MiniLM-L12-v2 (q8 WASM, single-threaded)
    ├── utils/
    │   ├── richText.ts               # Allowlist HTML sanitizer, safe URL/image/color checks, compression, figure HTML
    │   ├── notionImporter.ts         # Smart Notion Markdown & CSV export scanner (ZIP/nested ZIP/folder/files), auto-mapper, safe MD->HTML
    │   ├── bulkZipImporter.ts        # Universal bulk ZIP/EPUB/TXT/MD/HTML/RTF/JSON importer (full EPUB chapters, metadata, covers & inline images)
    │   ├── seriesLinker.ts           # High-precision multi-part series detector (title patterns, URL slugs, same-author character continuity)
    │   ├── textTools.ts              # UUID, language/RTL detection, word count, clean text, chapter split, seed data
    │   └── exporter.ts               # JSON, Plain Text UTF-8, Obsidian ZIP, Standalone Offline HTML, single MD
    └── components/
        ├── NavBar.tsx                # Responsive bottom nav (mobile) / sidebar (desktop) for 4 main tabs
        ├── LibraryView.tsx           # Library/Favorites/Folders, 4 view modes, avatars, aiPreview, tags, series badges, Auto-Tag/Series buttons, instant paging + jump-to-page
        ├── FiltersDrawer.tsx         # Slide-over multi-facet filter drawer (incl. custom word count ops)
        ├── FolderPickerModal.tsx     # Nested folder tree picker for creating/moving stories
        ├── AddView.tsx               # From URL, Manual Entry, Bulk / ZIP (ZIP/EPUB/TXT + Notion Export)
        ├── NotionImportPanel.tsx     # Smart Notion .ZIP/folder/.MD+.CSV importer with preview, column mapping & progress bar
        ├── BulkZipImportPanel.tsx    # Bulk .ZIP/.EPUB/.TXT/.HTML/.MD/.RTF/.JSON importer with auto-series linking
        ├── AutoTagModal.tsx          # Explicit user-triggered AI Auto-Tagger (specific tags + spoiler-free 2-line previews, batch/stop)
        ├── SeriesManagerModal.tsx    # Scan/link/unlink multi-part series + optional AI verification for ambiguous pairs
        ├── ReaderView.tsx            # Fast reader, chapters, bookmarks, settings, clean text, in-reader search, lightbox, Edit Story (Details/Cover + RichStoryEditor)
        ├── RichStoryEditor.tsx       # Full WYSIWYG rich-text editor + smart inline image controls + HTML source toggle
        ├── SearchView.tsx            # 3-mode search: Deep Semantic (3-stage AI), Boolean, Tags
        ├── StoryIntelModal.tsx       # Explicit AI Story Intel runner (parallel chapter batches, progress, versions)
        ├── SettingsView.tsx          # Default Library View, AI provider config, exports, backups, rebuild/integrity/benchmark
        ├── ConfirmDialog.tsx         # Reusable confirm modal (`danger` amber/red & `favorite` rose tones)
        └── Toast.tsx                 # Non-blocking bottom toast notifications
```

---

## 4. Visual Design System

- **Aesthetic**: High-contrast **OLED Black / Charcoal / Gold** (`#000000` background, `#121214` charcoal cards, `#f5b800` gold accents). Dark mode enforced with `@custom-variant dark (&:where(.dark, .dark *));`.
- **Exact Tailwind v4 `@theme` Color Tokens** (`src/index.css`):
  - `--color-oled: #000000`
  - `--color-charcoal: #121214`
  - `--color-surface: #18181b`
  - `--color-surface-elevated: #1e1e22`
  - `--color-hairline: #27272a`
  - `--color-gold: #f5b800`
  - `--color-gold-bright: #facc15`
  - `--color-gold-dim: #a17a00`
  - `--color-gold-tint: #221902`
- **Typography**:
  - Sans (`--font-sans`): `"Plus Jakarta Sans", "Cairo", "Noto Sans SC", system-ui, -apple-system, sans-serif`
  - Serif (`--font-serif`): `"Lora", "Cairo", "Noto Sans SC", Georgia, serif`
  - Mono (`--font-mono`): `"JetBrains Mono", ui-monospace, SFMono-Regular, monospace`
  - Numeric alignment: `.tabular-nums` (`font-variant-numeric: tabular-nums`) on counts, metrics, timestamps.
- **Mobile & Safe Areas**: `.pb-safe` and `.pt-safe` using `env(safe-area-inset-*)`; `overscroll-behavior-y: none`; custom thin dark scrollbars (`#2e2e32` on `#000000`).
- **Motion**: GPU-composited `animate-fade-in` (180ms), `animate-slide-up` (200ms), `animate-slide-left` (200ms) with `cubic-bezier(0.16, 1, 0.3, 1)` and `prefers-reduced-motion: reduce` support.
- **Ending Type Badges (`ENDING_META`)**:
  - `permanent`: `"Permanent"` (`text-amber-300`, `bg-amber-500/15`)
  - `free`: `"Free"` (`text-emerald-300`, `bg-emerald-500/15`)
  - `hea`: `"HEA"` (`text-rose-300`, `bg-rose-500/15`)
  - `bad_end`: `"Bad End"` (`text-slate-300`, `bg-zinc-500/20`)
  - `death`: `"Death"` (`text-red-300`, `bg-red-500/15`)
  - `open`: `"Open"` (`text-sky-300`, `bg-sky-500/15`)
- **Rich Prose & Inline Image Styles (`.archivist-prose`)**:
  - `h1`: `1.75em`, weight 800, `#facc15`
  - `h2`: `1.4em`, weight 700, `#fde68a`
  - `h3`: `1.18em`, weight 700, `#ffffff`
  - `blockquote`: 3px left border `#f5b800`, tinted gold background `rgba(245,184,0,0.06)`, italic
  - `code` / `pre`: mono font, subtle dark surface (`#0c0c0e` with `#27272a` border)
  - `a`: `#facc15` underlined
  - `.archivist-figure[data-width="sm|md|lg|full"]`: `38%` (min 160px) / `65%` (min 220px) / `85%` / `100%`
  - `.archivist-figure[data-align="left|center|right"]`: left/center/right margin & text alignment
  - Editor selected image (`.archivist-fig-selected`): 2px `#f5b800` outline + soft gold halo
  - Reader search highlights: `.archivist-reader-match` (`rgba(250,204,21,0.35)` bg, `#fef9c3` text) and `.archivist-reader-match-active` (`#f5b800` bg, `#000000` text, bold, gold ring)

---

## 5. Data Model (`src/types/archive.ts`)

### Core Types
- `NavTab`: `'library' | 'add' | 'search' | 'settings'`
- `LibraryViewMode`: `'cards' | 'list' | 'grid' | 'minimal'`
- `LibrarySubTab`: `'library' | 'favorites' | 'folders'`
- `SearchMode`: `'deep' | 'boolean' | 'tags'`
- `ReadingStatus`: `'unread' | 'in_progress' | 'completed'`
- `EndingType`: `'permanent' | 'free' | 'hea' | 'bad_end' | 'death' | 'open'`
- `IntensityLevel`: `'Mild' | 'Medium' | 'Intense'`
- `AIProviderType`: `'openai-compatible' | 'gemini' | 'anthropic' | 'ollama'`

### Core Entities
- **`Story`**:
  - Identity: `id` (UUID), `title`, `author`, `excerpt`, `aiPreview?` (AI spoiler-free 2-line preview), `seriesId?`, `seriesTitle?`, `seriesOrder?`, `seriesLabel?`, `content` (combined plain-text mirror), `richContent?` (sanitized HTML with formatting & inline images), `coverImage?` (custom avatar/cover data URL or https URL), `firstImage?` (auto-cached first inline image for instant Library avatar rendering)
  - Metrics: `chapterCount`, `wordCount`, `language: 'en' | 'ar' | 'zh' | 'mixed'`, `contentHash`
  - Taxonomy: `tags[]`, `genres[]`, `tone`, `warnings[]`, `endingType: EndingType | null`, `intensity: IntensityLevel | null`, `readingStatus`, `favorite: boolean`, `folderId: string | null`, `sourceUrls[]`, `customMetadata: Record<string, string>`
  - Reading State: `lastReadAt`, `lastChapterIndex`, `scrollProgress` (`0..1`)
  - Indexing State: `createdAt`, `updatedAt`, `indexedHash?`, `embeddedHash?`
- **`Chapter`**:
  - `id`, `storyId`, `index`, `title`, `content` (plain text), `richContent?` (sanitized HTML), `wordCount`, `contentHash`, `updatedAt`
- **`Folder`**: `id`, `name`, `parentId: string | null` (nested tree), `color?`, `createdAt`, `updatedAt`
- **`Bookmark`**: `id`, `storyId`, `chapterIndex`, `label`, `snippet`, `scrollRatio`, `createdAt`
- **`StoryIntelAnalysis`**: `id`, `storyId`, `version`, `provider`, `model`, `promptVersion`, `sourceHash`, `chaptersProcessed`, `generatedAt`, `structured: { vibeCheck, summary, timeline[], characters[], relationships[], themes[], openThreads[] }`
- **`HistoryEntry`**: `id`, `storyId`, `storyTitle`, `chapterIndex`, `openedAt`
- **`BackupSnapshot`**: `id`, `createdAt`, `reason: 'manual' | 'session' | 'daily'`, `storyCount`, `sizeBytes`, `payloadJson`
- **`FilterState`**: `query`, `sortBy: 'date_added' | 'title' | 'word_count' | 'last_read'`, `sortDir: 'asc' | 'desc'`, `readingStatus[]`, `includeTags[]`, `excludeTags[]`, `genres[]`, `tones[]`, `includeWarnings[]`, `excludeWarnings[]`, `endingTypes[]`, `wordCountRange: 'any' | 'short' | 'medium' | 'long' | 'novel' | 'custom'`, `customWordCountOp: 'exact' | 'lt' | 'gt' | 'between'`, `customWordCountValue: number | null`, `customWordCountMax: number | null`, `folderId: string | null`, `favoritesOnly: boolean`
- **`SearchHit`**: `story`, `score`, `matchedIn[]`, `excerpt`, `highlightTerms[]`, `chapterIndex?`, `chapterTitle?`, `source?: 'chapter' | 'intel'`, `engine?: 'neural' | 'lexical' | 'ai-verified'`, `aiReason?`, `matchTier?: 'strong' | 'possible'`

### Presets
- `GENRE_PRESETS`: Historical, Mystery, Sci-Fi, Fantasy, Thriller, Drama, Noir, Folklore, Literary, Biography, Philosophy, Essay
- `TONE_PRESETS`: Atmospheric, Suspenseful, Reflective, Satirical, Melancholic
- `WARNING_PRESETS`: Violence, Death, Horror, Grief, Tragedy, War, Betrayal, Medical
- `DEFAULT_AI_SETTINGS`: `provider: 'openai-compatible'`, `baseUrl: 'https://nano-gpt.com/api/v1'`, `apiKey: ''`, `activeModel: 'gpt-4o-mini'`, `customModels: []`, `autoBackupMode: 'session'`, `keepBackups: 10`, `lastBackupAt: null`
- `DEFAULT_READING_SETTINGS`: `fontFamily: 'serif'`, `fontSize: 18`, `lineHeight: 1.75`, `maxWidth: 'medium'`, `theme: 'oled'`

---

## 6. Storage Architecture (IndexedDB + `localStorage`)

### IndexedDB: `TheArchivistDB` (version `1`)
10 object stores:
1. `stories` (`keyPath: 'id'`) — indexes: `createdAt`, `folderId`, `favorite`, `updatedAt`
2. `chapters` (`keyPath: 'id'`) — index: `storyId`
3. `folders` (`keyPath: 'id'`)
4. `bookmarks` (`keyPath: 'id'`) — index: `storyId`
5. `analyses` (`keyPath: 'id'`) — index: `storyId`
6. `searchIndex` (`keyPath: 'token'`) — inverted keyword index postings
7. `semanticVectors` (`keyPath: 'id'`) — index: `storyId` (stores neural 384-dim & fallback 256-dim scene/intel chunk vectors)
8. `backups` (`keyPath: 'id'`) — full JSON archive snapshots (`manual | session | daily`)
9. `history` (`keyPath: 'id'`) — index: `openedAt`
10. `meta` (`keyPath: 'key'`) — internal metadata flags (e.g., seeded state, versions)

### `localStorage` Keys
- `the_archivist_ai_settings_v1` — `AISettings` (provider, baseUrl, apiKey, activeModel, customModels, autoBackupMode, keepBackups, lastBackupAt). Never transmitted anywhere except when the user explicitly triggers an AI action.
- `the_archivist_reading_settings_v1` — `ReadingSettings` (fontFamily, fontSize, lineHeight, maxWidth, theme).
- `the_archivist_default_library_view_v1` — Permanent default `LibraryViewMode` (`'cards' | 'list' | 'grid' | 'minimal'`).

### `saveStory()` Rich-Text & Cover Rules
When creating or updating a story:
- Accepts optional `richContent?: string`, `coverImage?: string | null`, and `chapters?: Array<{ title: string; content: string; richContent?: string }>`.
- Sanitizes every `richContent` through `sanitizeRichHtml()` before saving.
- Derives clean plain text via `richHtmlToPlainText()` whenever `richContent` is provided so `story.content`, `wordCount`, search indexes, and embeddings ignore HTML markup and base64 image blobs.
- Validates `coverImage` with `isSafeImageSrc()`. Passing `null` clears the custom cover back to auto mode.
- Automatically computes and caches `story.firstImage = extractFirstImage(story.richContent, ...)` so `LibraryView` renders thumbnails with zero HTML parsing per scroll frame.

---

## 7. Feature-by-Feature Specification

### 7.1 Navigation & PWA Shell
- **4 Primary Tabs** (`NavBar.tsx`): `Library`, `Add`, `Search`, `Settings` (fixed bottom bar on mobile, left sidebar on desktop).
- **Manifest (`public/manifest.webmanifest`)**: `display: "standalone"`, `theme_color: "#000000"`, `background_color: "#000000"`, icons (`192`, `512`, `maskable-512`), and Android `share_target`:
  - `GET /?share_title=...&share_text=...&share_url=...`
  - Handled on mount in `App.tsx` to route directly into **Add** with pre-filled content/URL.
- **Service Worker (`public/sw.js`)**:
  - Cache name `the-archivist-v1`
  - Never intercepts non-`GET` or `/api/*` requests.
  - Network-first for navigation (`request.mode === 'navigate'`) so updates deploy cleanly, falling back to cached `/index.html` offline.
  - Cache-first for same-origin static assets.
- **Install Prompt (`usePWAInstall.ts`)**: Listens for `beforeinstallprompt` and offers an in-app install button inside Settings.

### 7.2 Library (`LibraryView.tsx` + `FiltersDrawer.tsx`)
- **Sub-tabs**: `Library` (all), `Favorites`, `Folders` (nested hierarchy tree with folder create/rename/delete/move).
- **4 View Modes** (switchable in Library toolbar + permanently configurable in Settings):
  1. `cards` — rich cards showing `w-14 h-14` avatar/cover beside the title, excerpt, tags, ending badge, word count, and quick actions.
  2. `list` — compact rows with `w-11 h-11` avatar thumbnail (or `BookOpen` fallback icon), metadata, and actions.
  3. `grid` — multi-column grid with `aspect-[16/10]` top cover banner when an image exists.
  4. `minimal` — ultra-dense list with `w-7 h-7` micro-avatar when an image exists.
- **Avatar / Cover Resolution**: Always uses `getStoryDisplayImage(story)` → custom `story.coverImage` first, automatically falling back to `story.firstImage` (the first inline image embedded in the story).
- **Filtering & Sorting (`FiltersDrawer.tsx`)**:
  - Instant text filter + sort by `date_added`, `title`, `word_count`, or `last_read` (`asc`/`desc`).
  - Reading status, include/exclude tags, genres, tones, include/exclude warnings, ending types, folder filter, favorites-only toggle.
  - **Word Count Filter**: Presets (`Any`, `Short`, `Medium`, `Long`, `Novel`) **plus `Custom`** with operators: **`exact`** (exact word count), **`lt`** (less than), **`gt`** (greater than), and **`between`** (min–max range).
- **Safety Dialogs**:
  - **Favorite toggle** (add or remove) always pops `ConfirmDialog` (`tone="favorite"`, rose heart icon).
  - **Delete** (single or bulk) pops `ConfirmDialog` (`tone="danger"`) with mandatory acknowledgement checkbox for bulk delete.
- **Extras**: Bulk multi-select (move to folder, favorite, delete), reading history drawer, pagination for thousands of entries, quick Story Intel button.

### 7.3 Capture & Import (`AddView.tsx`)
- **Instant Paste & Save**: Auto-infers title if left blank, detects language/RTL, counts words, splits chapters automatically when chapter headings are present.
- **File Import**: Supports `.txt`, `.md`, and full archive `.json` import (with duplicate handling/merge).
- **Multi-Page / Forum URL Import**: Calls `POST /api/fetch-url` on the Express server. Automatically strips boilerplate, preserves clean paragraphs, detects next-page/chapter links for multi-page threads/stories, and gracefully instructs users to copy-paste when a target site blocks server scraping (bot protection/HTTP 403/Cloudflare).
- **Android Share Target**: Pre-populates title, text, and source URL directly from OS share sheets.
- **Smart Notion Markdown & CSV Importer (`NotionImportPanel.tsx` + `src/utils/notionImporter.ts`)**:
  - Dedicated 3rd tab (**Notion**) inside **Add**.
  - Accepts **Notion `.zip` exports directly** (including recursive nested `Part-N.zip` archives), **extracted folders** (`webkitdirectory`), or **multi-selected `.md` + `.csv` + image files**. Runs 100% locally in the browser using `jszip`.
  - Automatically prefers `*_all.csv` over `*.csv` (matching Notion's duplicate export format), strips trailing 32-char hex UUID suffixes from titles, parses RFC-4180 CSVs (BOM/quoted commas/multiline fields), and skips tiny database index/stub `.md` pages.
  - Matches `.md` stories to CSV rows by (1) exact Notion 32-hex ID, (2) normalized exact title, or (3) prefix match for truncated long filenames. Also reads Notion's inline `Property: Value` metadata lines directly under `# Title`.
  - Auto-maps CSV columns (`title`, `author`, `tags`, `genres`, `tone`, `warnings`, `readingStatus`, `favorite`, `endingType`, `intensity`, `sourceUrls`, `folder`, `coverImage`, `customMetadata`, or `ignore`) with a collapsible manual override UI, destination folder picker (new/existing/root + optional CSV subfolder creation), duplicate title skipping, sample preview, live progress bar with stop button, and summary report.
  - Converts Markdown to sanitized rich HTML via `sanitizeRichHtml()` and resolves/compresses referenced local images offline (PNG/JPG/WebP/GIF only; SVG blocked), automatically enabling Library cover/avatar fallback. Protects against prototype pollution (`__proto__`/`constructor`/`prototype`) and caps file sizes/image counts per story.

### 7.4 Reader (`ReaderView.tsx`)
- **Fast Long-Text Canvas**: Renders plain text or sanitized rich HTML (`.archivist-prose`) with automatic RTL (`dir="rtl"`) detection for Arabic.
- **Chapter Navigation**: Previous/Next chapter controls + chapter drawer; tracks `lastChapterIndex` and `scrollProgress` (`0..1`) automatically.
- **Bookmarks**: Create named bookmarks at current chapter & scroll ratio; delete with confirmation dialog.
- **Reading Settings Panel**: Theme (`oled`, `charcoal`, `sepia`), font family (`sans`, `serif`, `mono`), font size (px), line height, max width (`narrow`, `medium`, `wide`).
- **Clean Text + Undo**: One-click whitespace/mojibake/blank-line cleanup (`cleanStoryText()`) with undo stack.
- **Source URLs**: Editable list of original URLs stored with the story.
- **In-Reader Word Search (`Ctrl+F` / Search icon)**:
  - Highlights every occurrence in yellow across both plain text and rich HTML chapters, with Prev/Next arrow jumping and match counter (`1 / N`).
  - For rich HTML chapters, highlighting uses a safe DOM `TreeWalker` over text nodes only — never mutates raw HTML tags or breaks inline images.
- **Inline Image Lightbox**: Tapping any inline image inside the Reader opens a fullscreen zoom lightbox overlay with close control.
- **Edit Story Modal (2 tabs)**:
  1. **Details & Tags**: Title, author, reading status, ending type, intensity, tone, genres, tags, warnings, folder assignment, custom metadata, AND **Story Avatar / Cover Manager** (live preview, indicator showing Custom vs. Auto-first-image fallback, upload compressed device image, paste image URL, one-tap quick-pick from inline story images, Reset to Auto).
  2. **Content**: Powered by **`RichStoryEditor`** with a **Chapter Selector** dropdown on multi-chapter stories so every chapter preserves its own rich formatting and inline images.

### 7.5 Robust Rich-Text Editor & Smart Inline Images (`RichStoryEditor.tsx` + `src/utils/richText.ts`)
- **Formatting Toolbar (dark OLED + gold active states)**:
  - Block styles: Normal (`P`), `H1`, `H2`, `H3`, Blockquote, Code block, Horizontal Divider (`HR`)
  - Inline styles: **Bold**, *Italic*, <u>Underline</u>, ~~Strikethrough~~
  - Colors: Text color palette swatches + native custom color picker; Highlight color palette swatches + clear highlight
  - Layout: Align Left / Center / Right / Justify
  - Lists: Bullet list, Numbered list
  - Links: Insert/edit safe hyperlink (`http://`, `https://`, `mailto:` only; adds `rel="noopener noreferrer"`)
  - History & Utilities: Undo, Redo, Clear Formatting, **HTML Source Toggle** (raw sanitized code edit)
- **Smart Inline Image Controls**:
  - **3 Insertion Methods**:
    1. Upload image from device (auto-resized & compressed offline via HTML5 Canvas to WebP with JPEG fallback — stays lightweight inside IndexedDB).
    2. Paste external image URL (`http://` or `https://`).
    3. Direct clipboard image paste (`Ctrl+V` / mobile paste).
  - **Tap-to-Control Inline Bar**: Clicking any inline image selects it with a gold outline and reveals an inline floating toolbar to:
    - Resize width: `Small (38%)`, `Medium (65%)`, `Large (85%)`, `Full (100%)`
    - Align: `Left`, `Center`, `Right`
    - Add/edit `<figcaption>` caption
    - **Set as Cover** (promotes that inline image to `story.coverImage` avatar)
    - Remove image

### 7.6 Story Intel (`StoryIntelModal.tsx`)
- **Supported Providers**: `openai-compatible` (e.g., NanoGPT, OpenRouter, OpenAI, DeepSeek, Groq), `gemini`, `anthropic`, and local `ollama`.
- **Execution Model**: Strictly user-triggered. Client drives parallel chapter batches against `POST /api/ai/story-intel-batch`, retries transient failures once, strips model reasoning `<think>` blocks, supports live **Cancel** via `AbortController`, displays progress bar & elapsed timer, then synthesizes the final structured JSON via `POST /api/ai/story-intel`.
- **Permanent Versioned Records**: Each run stores a new versioned `StoryIntelAnalysis` (`v1`, `v2`, ...) in IndexedDB `analyses` containing:
  - `vibeCheck` (ending type/label, intensity, mood, spoiler summary)
  - `summary`
  - `timeline[]` (ordered plot beats with chapter titles)
  - `characters[]` (name, role, description, icon archetype)
  - `relationships[]` (pair, dynamic, notes)
  - `themes[]`, `openThreads[]`
- **Search Integration**: Saved Story Intel summaries/timelines/characters are automatically indexed into scene chunks (`source: 'intel'`) so outcome queries find stories accurately.

### 7.7 Search (`SearchView.tsx` + `src/search/`)
3 distinct modes:
1. **Deep Semantic Search (3-Stage Hybrid AI Pipeline)**:
   - **Local Neural Engine**: Runs `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (384-dim, `dtype: 'q8'`, single-threaded WASM) in `src/workers/embeddingWorker.ts`, cached persistently by the browser Cache API. Works fully offline after first download. Falls back cleanly to a 256-dim FNV-1a hashed lexical + concept-group vector (`embedTextLocal`) before the neural model is downloaded.
   - **Scene Chunker (`splitIntoSceneChunks`)**: Paragraph/sentence-aware, ~650 chars per chunk with 110-char overlap, max 600 chunks per story (no small cap!), indexing both Story Intel (`source: 'intel'`) and every chapter (`source: 'chapter'`).
   - **Stage 1 — AI Query Expansion** (when Smart AI Search is ON & API key configured): `POST /api/ai/expand-query` translates vague memories into underlying tropes, power dynamics, actions, synonyms, and subtext keywords — never relying on literal surface word matches alone. Displays an `AI interpreted:` banner.
   - **Stage 2 — Multi-Signal Retrieval (`semanticSearchMulti`)**: Combines local 384-dim neural cosine similarity + expanded concept keywords + up to **4 distinct matching scenes + Story Intel** per candidate story (`getCandidatePassagesForRerank`).
   - **Stage 3 — Holistic AI Scene Reranker**: `POST /api/ai/rerank` judges whether each candidate story genuinely depicts the described scene, dynamic, or outcome (even when zero literal words match), returning `strong` vs `possible` match tiers and a short explanation (`aiReason`). Includes a **"Show near misses"** toggle for borderline matches.
2. **Boolean Search**:
   - Full recursive-descent AST parser (`parseBooleanQuery` / `evaluateBooleanAST`) supporting `"exact phrase"`, `AND` (`&&`), `OR` (`||`), `NOT` (`!`), parentheses `( )`, and implicit `AND`, with multilingual normalization.
3. **Tags Search**:
   - Multi-tag inclusion/exclusion filtering across the entire archive.

### 7.8 Settings, Backups & Maintenance (`SettingsView.tsx`)
- **Default Library View**: Choose `Cards`, `List`, `Grid`, or `Minimal` — persists immediately and permanently in `localStorage`.
- **AI Provider Configuration**: Provider selector, Base URL, API Key (stored locally only), Active Model, custom models list, and **Test Connection** button (`POST /api/ai/test`).
- **Universal Backup Exports (`src/utils/exporter.ts`)**:
  - **Offline HTML Website** (`the-archivist-offline-YYYY-MM-DD.html`) — self-contained searchable dark-mode reader website with zero external dependencies.
  - **Obsidian Vault ZIP** (`the-archivist-obsidian-YYYY-MM-DD.zip`) — nested folders preserved, Markdown files with YAML frontmatter + appended latest Story Intel.
  - **Standard JSON Archive** (`the-archivist-backup-YYYY-MM-DD.json`) — complete restorable dump (stories, chapters, folders, bookmarks, analyses, etc.).
  - **Plain Text UTF-8** (`the-archivist-export-YYYY-MM-DD.txt`) — human-readable concatenated export.
  - Single-story Markdown export directly from Reader.
- **Snapshot Backups & Auto-Backup**: `Backup Library Now`, Restore snapshot, Auto-Backup mode (`session` or `daily`), configurable retention (`keepBackups`, default 10).
- **Maintenance Tools**: Rebuild Search & Vector Index, Integrity Check (orphan chapters, missing chapters, stale indexes, outdated analyses), Performance Benchmark (insert, FTS latency, semantic latency, startup time, memory delta).

---

## 8. Backend Express API Reference (`server.ts`)

Express server listens on `Number(process.env.PORT) || 3000` bound to `0.0.0.0` with `express.json({ limit: '6mb' })`. In development (`NODE_ENV !== 'production'`), it mounts `vite.middlewares`; in production, it serves `dist/` with SPA fallback `app.get('*', ...)`.

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/fetch-url` | `POST` | Fetches external story/forum URL safely, extracts clean text & pagination links, returns `blocked: true` hint if bot-protected |
| `/api/ai/test` | `POST` | Verifies configured AI provider credentials & model with a minimal prompt |
| `/api/ai/story-intel-batch` | `POST` | Summarizes one batch of chapters (used in parallel by client) into a concise digest |
| `/api/ai/story-intel` | `POST` | Synthesizes chapter digests into strict `StoryIntelStructured` JSON |
| `/api/ai/expand-query` | `POST` | Stage 1 Smart Semantic Search: expands vague user query into concepts, tropes, subtext, and synonyms |
| `/api/ai/rerank` | `POST` | Stage 3 Smart Semantic Search: holistically judges candidate stories (multi-passage + intel) and assigns match tiers & reasons |
| `/api/ai/autotag` | `POST` | Explicit user-triggered AI Auto-Tagger returning 5–10 specific erotica/trope tags (vague filler banned) + 2-line spoiler-free preview + optional tone/intensity/genres |
| `/api/ai/verify-series` | `POST` | Explicit AI continuation check comparing Story A ending vs Story B opening to confirm direct sequel order |

---

## 9. Security Safeguards

1. **Strict Rich-HTML Allowlist Sanitizer (`src/utils/richText.ts`)**:
   - Uses an inert parsed document to strip `<script>`, `<iframe>`, `<object>`, `<embed>`, `<svg>`, `<style>`, `<form>`, all `on*` event handler attributes, and unknown tags.
   - Allows only structural/formatting tags (`p`, `br`, `div`, `span`, `h1`-`h3`, `strong`, `b`, `em`, `i`, `u`, `s`, `strike`, `del`, `blockquote`, `ul`, `ol`, `li`, `code`, `pre`, `hr`, `a`, `figure`, `figcaption`, `img`) and strictly allowlisted attributes/CSS properties (`color`, `background-color`, `text-align`).
2. **Safe Image, Link & Color Validation**:
   - `isSafeImageSrc`: permits only `http://`, `https://`, and `data:image/(png|jpeg|jpg|webp|gif);base64,...`. Explicitly **blocks `data:image/svg+xml`**, `javascript:`, and arbitrary data URIs.
   - `isSafeLinkHref`: permits only `http://`, `https://`, and `mailto:`; forces `rel="noopener noreferrer"` on links.
   - `isSafeColorValue`: allows only strict hex, `rgb()`, or `rgba()` color formats.
3. **Safe In-Reader Search Highlighting**:
   - Highlights rich HTML chapters by walking text nodes only (`TreeWalker`), wrapping matched substrings without rewriting raw HTML tags or breaking images.
4. **Server-Side Fetch & URL Protection (`server.ts`)**:
   - `isPrivateOrDisallowedUrl()` blocks localhost, loopback, link-local, RFC1918 private IPs, and non-HTTP(S) schemes on `/api/fetch-url` and external AI endpoints (only allowing local loopback when provider is explicitly `ollama`).
5. **Client-Only Secret Handling**:
   - User-provided AI API keys live only in browser `localStorage`, are passed per-request over HTTPS only on explicit user actions, and are never stored on the server disk or logged.
6. **Offline HTML Export Escaping**:
   - Escapes `<` in embedded JSON (`\\u003c`) and neutralizes `<` in rendered titles/content to prevent broken markup or injected scripts.

---

## 10. Deployment Guide (Free Hosting on Render)

> **Why not GitHub Pages?** GitHub Pages serves only raw/static files and cannot run the Express server (`server.ts`) needed for URL fetching and Smart AI Semantic Search / Story Intel proxy routes. Opening raw `index.html` on GitHub Pages produces a blank white page.

### Render Free Web Service Settings
1. Connect GitHub repository (e.g., `bambohat/archivistApp`) to a **Web Service** on Render (Free plan).
2. **Runtime**: `Node`
3. **Build Command**: `npm install && npm run build` (Note: `esbuild: ^0.28.0` is already pinned in `package.json`; fallback if ever needed: `npm install --legacy-peer-deps && npm run build`)
4. **Start Command**: `npx tsx server.ts`
5. **Environment Variable**: `NODE_ENV` = `production`
6. *(Optional)* **Auto-Deploy**: Enabled (`Yes`) so every push to `main` rebuilds and updates the live app automatically.
7. **PWA Installation**: Open the live `https://<service>.onrender.com` URL in Chrome (Android/Desktop) or Safari (iOS) → **Install app / Add to Home Screen**. Full offline reading, IndexedDB storage, rich editing, inline images, and local semantic search continue working offline once loaded.
8. **Data Note**: Because Render's free tier runs your app's code while stories are saved inside your browser's **IndexedDB**, updating/redeploying on Render keeps the same domain URL and preserves your saved library. Always export a quick **Standard JSON Backup** before major browser resets or switching devices.
