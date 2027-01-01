import React, { useRef, useState } from 'react';
import {
  Cpu,
  Download,
  Save,
  Package,
  FolderOpen,
  FileJson,
  FileText,
  Upload,
  Plus,
  X,
  FlaskConical,
  Loader2,
  ShieldCheck,
  RefreshCw,
  Gauge,
  Smartphone,
  Wifi,
  LayoutGrid,
  List,
  Grid2x2,
  AlignLeft,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { ImageAPISettingsSection } from './ImageAPISettingsSection';
import { ThemePickerSection } from './ThemePickerSection';
import type { AppThemeId } from '../utils/themes';
import { getAppThemeMeta } from '../utils/themes';
import type {
  AIProviderType,
  AISettings,
  BackupSnapshot,
  BenchmarkReport,
  ImageAISettings,
  IndexStats,
  IntegrityReport,
  LibraryViewMode,
} from '../types/archive';
import {
  exportObsidianVaultZip,
  exportOfflineWebsiteHTML,
  exportPlainTextUTF8,
  exportStandardJSON,
} from '../utils/exporter';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface SettingsViewProps {
  aiSettings: AISettings;
  imageAISettings: ImageAISettings;
  stats: IndexStats | null;
  backups: BackupSnapshot[];
  appTheme: AppThemeId;
  onChangeAppTheme: (id: AppThemeId) => void;
  defaultLibraryView: LibraryViewMode;
  onChangeDefaultLibraryView: (mode: LibraryViewMode) => void;
  onSaveAISettings: (next: AISettings) => void;
  onSaveImageAISettings: (next: ImageAISettings) => void;
  onBackupNow: () => Promise<void>;
  onRestoreBackupJson: (jsonText: string) => Promise<void>;
  onRebuildIndexes: () => Promise<void>;
  onRunIntegrityCheck: () => Promise<IntegrityReport>;
  onRunBenchmark: () => Promise<BenchmarkReport>;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

const DEFAULT_MODELS_BY_PROVIDER: Record<AIProviderType, string[]> = {
  'openai-compatible': ['gpt-4o-mini'],
  gemini: ['gemini-2.5-flash'],
  anthropic: ['claude-3-5-sonnet-20241022'],
  ollama: ['llama3.2'],
};

const DEFAULT_URLS_BY_PROVIDER: Record<AIProviderType, string> = {
  'openai-compatible': 'https://nano-gpt.com/api/v1',
  gemini: '',
  anthropic: 'https://api.anthropic.com/v1',
  ollama: 'http://localhost:11434/v1',
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  aiSettings,
  imageAISettings,
  stats,
  backups,
  appTheme,
  onChangeAppTheme,
  defaultLibraryView,
  onChangeDefaultLibraryView,
  onSaveAISettings,
  onSaveImageAISettings,
  onBackupNow,
  onRestoreBackupJson,
  onRebuildIndexes,
  onRunIntegrityCheck,
  onRunBenchmark,
  onNotify,
}) => {
  const [draft, setDraft] = useState<AISettings>(aiSettings);
  const [showKey, setShowKey] = useState(false);
  const [addingModel, setAddingModel] = useState(false);
  const [newModelInput, setNewModelInput] = useState('');
  const [testing, setTesting] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkReport | null>(null);
  const [benching, setBenching] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'danger' | 'warning';
    requireAcknowledge?: boolean;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  const restoreInputRef = useRef<HTMLInputElement>(null);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const defaultModels = DEFAULT_MODELS_BY_PROVIDER[draft.provider];
  const allModels = Array.from(new Set([...defaultModels, ...draft.customModels]));

  const handleProviderChange = (provider: AIProviderType) => {
    setDraft((prev) => ({
      ...prev,
      provider,
      baseUrl: DEFAULT_URLS_BY_PROVIDER[provider],
      activeModel: DEFAULT_MODELS_BY_PROVIDER[provider][0],
    }));
  };

  const handleAddCustomModel = () => {
    const m = newModelInput.trim();
    if (!m) return;
    setDraft((prev) => ({
      ...prev,
      customModels: prev.customModels.includes(m) ? prev.customModels : [...prev.customModels, m],
      activeModel: m,
    }));
    setNewModelInput('');
    setAddingModel(false);
  };

  const handleRemoveCustomModel = (m: string) => {
    setDraft((prev) => {
      const nextCustom = prev.customModels.filter((x) => x !== m);
      return {
        ...prev,
        customModels: nextCustom,
        activeModel:
          prev.activeModel === m ? DEFAULT_MODELS_BY_PROVIDER[prev.provider][0] : prev.activeModel,
      };
    });
  };

  const handleTestConnection = async () => {
    setTesting(true);
    try {
      const resp = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: draft.provider,
          baseUrl: draft.baseUrl,
          apiKey: draft.apiKey,
          model: draft.activeModel,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Connection failed.');
      onNotify(`Connected to ${draft.activeModel} (${data.latencyMs} ms).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test connection failed.', 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleSaveSettings = () => {
    onSaveAISettings(draft);
    onNotify('AI API and backup settings saved locally.', 'success');
  };

  const handleRestoreFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const text = await file.text();
    if (restoreInputRef.current) restoreInputRef.current.value = '';
    setPendingConfirm({
      title: 'Restore from backup file?',
      message: `Restore stories and folders from "${file.name}"? Matching items may be replaced.`,
      confirmLabel: 'Restore Backup',
      tone: 'warning',
      requireAcknowledge: true,
      onConfirm: async () => {
        try {
          await onRestoreBackupJson(text);
        } catch {
          onNotify('Invalid backup JSON file.', 'error');
        }
      },
    });
  };

  return (
    <div className="min-h-screen bg-black pb-28 lg:pb-12 pt-safe">
      <div className="max-w-2xl mx-auto px-4 lg:px-6 pt-5 space-y-8">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-white">Settings</h1>
          {!isInstalled && isInstallable && (
            <button
              onClick={install}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#221902] border border-[#c99600] text-[#f5b800] text-xs font-bold whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Install App
            </button>
          )}
          {!isInstalled && isIOS && !isInstallable && (
            <button
              onClick={() => setShowIOSGuide(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#221902] border border-[#c99600] text-[#f5b800] text-xs font-bold whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Install App
            </button>
          )}
        </div>

        {/* Appearance & Themes — Full Visual Look Switcher */}
        <ThemePickerSection
          activeTheme={appTheme}
          onSelectTheme={(id) => {
            onChangeAppTheme(id);
            const meta = getAppThemeMeta(id);
            onNotify(`Switched theme to ${meta.name}.`, 'success');
          }}
        />

        {/* Display Preferences — Permanent Default Library View */}
        <section className="space-y-3 pb-4 border-b border-[#1f1f23]">
          <h2 className="text-base font-bold text-[#f5b800] flex items-center gap-2">
            <LayoutGrid className="w-4 h-4" />
            Default Library View
          </h2>
          <p className="text-xs text-zinc-400">
            Choose which layout The Archivist always opens to permanently on this device.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {(
              [
                { id: 'cards' as LibraryViewMode, label: 'Cards', icon: LayoutGrid },
                { id: 'list' as LibraryViewMode, label: 'List', icon: List },
                { id: 'grid' as LibraryViewMode, label: 'Grid', icon: Grid2x2 },
                { id: 'minimal' as LibraryViewMode, label: 'Minimal', icon: AlignLeft },
              ]
            ).map((opt) => {
              const Icon = opt.icon;
              const active = defaultLibraryView === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onChangeDefaultLibraryView(opt.id);
                    onNotify(`Default library view set to ${opt.label}.`, 'success');
                  }}
                  className={`h-12 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                    active
                      ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                      : 'bg-[#121215] border-[#26262a] text-zinc-300 hover:border-zinc-500'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* AI API Configuration — exact match to Screenshot 8 */}
        <section className="space-y-4">
          <h2 className="text-base font-bold text-[#f5b800] flex items-center gap-2">
            <Cpu className="w-4 h-4" />
            AI API Configuration
          </h2>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">AI Provider</label>
            <select
              value={draft.provider}
              onChange={(e) => handleProviderChange(e.target.value as AIProviderType)}
              className="w-full h-12 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-4 text-sm text-white focus:outline-none focus:border-[#f5b800]"
            >
              <option value="openai-compatible">OpenAI Compatible</option>
              <option value="gemini">Google Gemini</option>
              <option value="anthropic">Anthropic</option>
              <option value="ollama">Ollama (Local)</option>
            </select>
          </div>

          {draft.provider !== 'gemini' && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Base URL</label>
              <input
                type="url"
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                placeholder="https://nano-gpt.com/api/v1"
                className="w-full h-12 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-4 text-sm text-white font-mono focus:outline-none focus:border-[#f5b800]"
              />
              <p className="text-xs text-zinc-500">
                {draft.provider === 'ollama'
                  ? 'Local endpoint — no internet required.'
                  : 'For NanoGPT, use: https://nano-gpt.com/api/v1'}
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">
              API Key{' '}
              <span className="text-zinc-500 font-normal">
                (stored locally; native builds use OS secure keystore)
              </span>
            </label>
            <div className="flex gap-2">
              <input
                type={showKey ? 'text' : 'password'}
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder={
                  draft.provider === 'gemini'
                    ? 'Optional (or uses server key)'
                    : 'Enter your API key...'
                }
                className="flex-1 h-12 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-4 text-sm text-white font-mono focus:outline-none focus:border-[#f5b800]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="px-4 h-12 rounded-xl bg-[#111114] border border-[#2c2c31] text-xs font-semibold text-zinc-200 hover:border-zinc-500 whitespace-nowrap"
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <div>
              <div className="text-xs font-semibold text-zinc-200">Model Selection</div>
              <div className="text-xs text-zinc-500">Click a model to select it as active</div>
            </div>

            <div className="space-y-2">
              {allModels.map((model) => {
                const isDefault = defaultModels.includes(model);
                const selected = draft.activeModel === model;
                return (
                  <div
                    key={model}
                    className={`flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border transition-colors ${
                      selected
                        ? 'bg-[#221902] border-[#c99600]'
                        : 'bg-[#121215] border-[#26262a] hover:border-zinc-600'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, activeModel: model })}
                      className="flex items-center gap-3 flex-1 text-left min-w-0"
                    >
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          selected ? 'border-[#f5b800] bg-[#f5b800]' : 'border-zinc-500'
                        }`}
                      />
                      <span
                        className={`text-sm font-semibold truncate ${
                          selected ? 'text-[#f5b800]' : 'text-zinc-200'
                        }`}
                      >
                        {model}
                      </span>
                      {isDefault && (
                        <span className="px-2 py-0.5 rounded-md border border-[#c99600]/60 text-[#f5b800] text-[10px] font-bold">
                          Default
                        </span>
                      )}
                    </button>

                    {!isDefault && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            title: `Remove custom model?`,
                            message: `Remove "${model}" from your saved models list?`,
                            confirmLabel: 'Remove Model',
                            tone: 'danger',
                            onConfirm: () => handleRemoveCustomModel(model),
                          })
                        }
                        aria-label={`Remove ${model}`}
                        className="p-1 text-zinc-400 hover:text-red-400"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}

              {addingModel ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newModelInput}
                    onChange={(e) => setNewModelInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddCustomModel()}
                    placeholder="e.g., google/gemma-4-26b-a4b-it"
                    autoFocus
                    className="flex-1 h-11 bg-[#1c1c20] border border-[#f5b800]/60 rounded-xl px-3.5 text-sm text-white font-mono focus:outline-none"
                  />
                  <button
                    onClick={handleAddCustomModel}
                    className="px-4 h-11 rounded-xl bg-[#f5b800] text-black text-xs font-bold"
                  >
                    Add
                  </button>
                  <button
                    onClick={() => setAddingModel(false)}
                    className="px-3 h-11 rounded-xl bg-[#18181b] border border-[#2c2c31] text-zinc-300 text-xs"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setAddingModel(true)}
                  className="w-full h-12 rounded-xl bg-[#0b0b0d] border border-[#2a2a30] text-sm font-medium text-zinc-200 hover:border-[#f5b800]/60 flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add Custom Model
                </button>
              )}
            </div>
          </div>

          <p className="text-xs text-zinc-400 flex items-center gap-1.5">
            <Wifi className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            AI requests only execute when you explicitly click Test Connection or Generate Story Intel.
          </p>

          <button
            type="button"
            onClick={handleTestConnection}
            disabled={testing}
            className="w-full h-12 rounded-xl bg-[#0d0d10] border border-[#2f2f36] text-sm font-semibold text-white hover:border-[#f5b800]/60 flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4 text-emerald-400" />}
            Test Connection
          </button>

          <button
            type="button"
            onClick={handleSaveSettings}
            className="w-full h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm hover:bg-[#facc15] flex items-center justify-center gap-2"
          >
            <Save className="w-4 h-4" />
            Save API Settings
          </button>
        </section>

        {/* Story Codex & AI Image API Settings */}
        <ImageAPISettingsSection
          imageAISettings={imageAISettings}
          textAISettings={draft}
          onSaveImageAISettings={onSaveImageAISettings}
          onNotify={onNotify}
        />

        {/* Universal Backup — exact match to Screenshot 8 */}
        <section className="space-y-3 pt-4 border-t border-[#1f1f23]">
          <h2 className="text-base font-bold text-[#f5b800] flex items-center gap-2">
            <Download className="w-4 h-4" />
            Universal Backup
          </h2>

          <div className="space-y-2.5">
            <button
              onClick={async () => {
                await exportOfflineWebsiteHTML();
                onNotify('Downloaded Offline Website (.html).', 'success');
              }}
              className="w-full text-left flex items-center gap-3.5 p-4 rounded-2xl bg-[#18181b] border border-[#2a2a30] hover:border-[#f5b800]/50 transition-colors"
            >
              <Package className="w-6 h-6 text-amber-400 shrink-0" />
              <div>
                <div className="text-sm font-bold text-white">Offline Website (.html)</div>
                <div className="text-xs text-zinc-400">
                  Self-contained HTML, opens anywhere, no server needed
                </div>
              </div>
            </button>

            <button
              onClick={async () => {
                await exportObsidianVaultZip();
                onNotify('Downloaded Obsidian Vault (.zip of Markdown).', 'success');
              }}
              className="w-full text-left flex items-center gap-3.5 p-4 rounded-2xl bg-[#18181b] border border-[#2a2a30] hover:border-[#f5b800]/50 transition-colors"
            >
              <FolderOpen className="w-6 h-6 text-[#f5b800] shrink-0" />
              <div>
                <div className="text-sm font-bold text-white">Obsidian Vault (.md)</div>
                <div className="text-xs text-zinc-400">
                  Markdown + YAML frontmatter with folder structure
                </div>
              </div>
            </button>

            <button
              onClick={async () => {
                await exportStandardJSON();
                onNotify('Downloaded Standard JSON backup.', 'success');
              }}
              className="w-full text-left flex items-center gap-3.5 p-4 rounded-2xl bg-[#18181b] border border-[#2a2a30] hover:border-[#f5b800]/50 transition-colors"
            >
              <FileJson className="w-6 h-6 text-zinc-200 shrink-0" />
              <div>
                <div className="text-sm font-bold text-white">Standard JSON (.json)</div>
                <div className="text-xs text-zinc-400">Full database export</div>
              </div>
            </button>

            <button
              onClick={async () => {
                await exportPlainTextUTF8();
                onNotify('Downloaded Plain Text (.txt) export.', 'success');
              }}
              className="w-full text-left flex items-center gap-3.5 p-4 rounded-2xl bg-[#18181b] border border-[#2a2a30] hover:border-[#f5b800]/50 transition-colors"
            >
              <FileText className="w-6 h-6 text-sky-400 shrink-0" />
              <div>
                <div className="text-sm font-bold text-white">Plain Text (.txt)</div>
                <div className="text-xs text-zinc-400">UTF-8 archive of all original stories</div>
              </div>
            </button>
          </div>
        </section>

        {/* Data Persistence — exact match to Screenshot 8 */}
        <section className="space-y-4 pt-4 border-t border-[#1f1f23]">
          <h2 className="text-base font-bold text-[#f5b800] flex items-center gap-2">
            <Save className="w-4 h-4" />
            Data Persistence
          </h2>

          <button
            onClick={onBackupNow}
            className="w-full h-12 rounded-xl bg-[#1e1e22] border border-[#2e2e34] text-sm font-semibold text-white hover:border-[#f5b800]/55 flex items-center justify-center gap-2"
          >
            <Save className="w-4 h-4 text-[#f5b800]" />
            Backup Library Now
          </button>

          <div className="text-xs text-zinc-400 tabular-nums">
            Last backup:{' '}
            {aiSettings.lastBackupAt
              ? new Date(aiSettings.lastBackupAt).toLocaleString()
              : backups[0]
              ? new Date(backups[0].createdAt).toLocaleString()
              : 'Never'}{' '}
            ({backups.length} snapshot{backups.length === 1 ? '' : 's'} saved)
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={exportStandardJSON}
              className="h-11 rounded-xl bg-[#0e0e11] border border-[#2c2c31] text-sm font-semibold text-zinc-100 flex items-center justify-center gap-2 hover:border-[#f5b800]/50"
            >
              <Upload className="w-4 h-4" /> Export
            </button>
            <button
              onClick={() => restoreInputRef.current?.click()}
              className="h-11 rounded-xl bg-[#0e0e11] border border-[#2c2c31] text-sm font-semibold text-zinc-100 flex items-center justify-center gap-2 hover:border-[#f5b800]/50"
            >
              <Download className="w-4 h-4" /> Restore
            </button>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => handleRestoreFile(e.target.files)}
            />
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-zinc-400">Auto-Backup:</div>
            <div className="grid grid-cols-2 gap-2.5">
              {(['session', 'daily'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    const next = { ...draft, autoBackupMode: mode };
                    setDraft(next);
                    onSaveAISettings(next);
                  }}
                  className={`h-11 rounded-xl border text-xs font-semibold transition-colors ${
                    draft.autoBackupMode === mode
                      ? 'bg-[#221902] border-[#c99600] text-[#f5b800]'
                      : 'bg-[#0e0e11] border-[#2c2c31] text-zinc-300'
                  }`}
                >
                  {mode === 'session' ? 'Every session' : 'Daily'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-zinc-400">
            <span>Keep last:</span>
            <input
              type="number"
              min={1}
              max={50}
              value={draft.keepBackups}
              onChange={(e) => setDraft({ ...draft, keepBackups: Math.max(1, Number(e.target.value) || 10) })}
              className="w-20 bg-[#1c1c20] border border-[#2c2c31] rounded-lg px-3 py-2 text-sm text-white tabular-nums focus:outline-none focus:border-[#f5b800]"
            />
            <span>backups</span>
          </div>
        </section>

        {/* Storage Integrity, Index Rebuild & Benchmark */}
        <section className="space-y-3 pt-4 border-t border-[#1f1f23]">
          <h2 className="text-base font-bold text-[#f5b800] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" />
            Index & Integrity Tools
          </h2>

          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
              <div className="p-3 rounded-xl bg-[#141416] border border-[#26262a]">
                <div className="text-zinc-500">Stories</div>
                <div className="text-base font-bold text-white mt-0.5">{stats.totalStories}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#141416] border border-[#26262a]">
                <div className="text-zinc-500">Chunks</div>
                <div className="text-base font-bold text-white mt-0.5">{stats.embeddedChunks}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#141416] border border-[#26262a]">
                <div className="text-zinc-500">Analyses</div>
                <div className="text-base font-bold text-white mt-0.5">{stats.analysisCount}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#141416] border border-[#26262a]">
                <div className="text-zinc-500">Storage</div>
                <div className="text-base font-bold text-white mt-0.5">
                  {Math.max(1, Math.round(stats.estimatedBytes / 1024))} KB
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              onClick={() =>
                setPendingConfirm({
                  title: 'Rebuild search indexes?',
                  message: 'This will regenerate full-text and semantic search indexes for your entire archive.',
                  confirmLabel: 'Rebuild Indexes',
                  tone: 'warning',
                  onConfirm: async () => {
                    setRebuilding(true);
                    try {
                      await onRebuildIndexes();
                    } finally {
                      setRebuilding(false);
                    }
                  },
                })
              }
              disabled={rebuilding}
              className="h-11 rounded-xl bg-[#141416] border border-[#2c2c31] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]/60 flex items-center justify-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${rebuilding ? 'animate-spin' : ''}`} />
              Rebuild Indexes
            </button>
            <button
              onClick={async () => {
                const rep = await onRunIntegrityCheck();
                setIntegrity(rep);
              }}
              className="h-11 rounded-xl bg-[#141416] border border-[#2c2c31] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]/60 flex items-center justify-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Integrity Check
            </button>
            <button
              onClick={async () => {
                setBenching(true);
                try {
                  const res = await onRunBenchmark();
                  setBenchmark(res);
                } finally {
                  setBenching(false);
                }
              }}
              disabled={benching}
              className="h-11 rounded-xl bg-[#141416] border border-[#2c2c31] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]/60 flex items-center justify-center gap-1.5"
            >
              {benching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Gauge className="w-3.5 h-3.5" />}
              Run Benchmark
            </button>
          </div>

          {integrity && (
            <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-xs space-y-1.5 tabular-nums">
              <div className={`font-bold ${integrity.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                Integrity: {integrity.ok ? 'Healthy' : 'Attention Needed'}
              </div>
              <div className="text-zinc-400">
                {integrity.storyCount} stories · {integrity.chapterCount} chapters ·{' '}
                {integrity.orphanChapters} orphan chapters · {integrity.outdatedAnalyses} outdated analyses
              </div>
              {integrity.notes.map((n, i) => (
                <div key={i} className="text-zinc-300">
                  {n}
                </div>
              ))}
            </div>
          )}

          {benchmark && (
            <div className="p-4 rounded-xl bg-[#121214] border border-[#26262a] text-xs space-y-1.5 tabular-nums">
              <div className="font-bold text-[#f5b800]">
                Benchmark ({benchmark.docCount.toLocaleString()} docs · {benchmark.chunkCount.toLocaleString()} chunks)
              </div>
              <div className="grid grid-cols-2 gap-2 text-zinc-300 pt-1">
                <span>Embed & Index: {benchmark.insertMs} ms</span>
                <span>Keyword Scan: {benchmark.ftsQueryLatencyMs} ms</span>
                <span>Semantic Scan: {benchmark.semanticQueryLatencyMs} ms</span>
                <span>Paginated Read: {benchmark.startupQueryMs} ms</span>
              </div>
              {benchmark.memoryDeltaMb !== null && (
                <div className="text-zinc-500">Heap used: {benchmark.memoryDeltaMb} MB</div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* iOS Safari Add to Home Screen Guide */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#141416] border border-[#27272a] p-6 space-y-4">
            <h3 className="text-base font-bold text-white">Install The Archivist</h3>
            <p className="text-sm text-zinc-300 leading-relaxed">
              1. Tap the <strong>Share</strong> icon in your browser toolbar.<br />
              2. Choose <strong>Add to Home Screen</strong> to launch offline in fullscreen.
            </p>
            <button
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#f5b800] text-black text-sm font-bold"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
        tone={pendingConfirm?.tone ?? 'danger'}
        requireAcknowledge={pendingConfirm?.requireAcknowledge ?? false}
        onConfirm={async () => {
          const action = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (action) await action();
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
};
