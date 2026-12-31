import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Plus,
  X,
  Save,
  FlaskConical,
  Loader2,
  BookOpen,
  Shield,
  Pencil,
  PlugZap,
  FileJson,
  Layers,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Trash2,
  Copy,
  Check,
  Smartphone,
  FolderOpen,
  RefreshCw,
} from 'lucide-react';
import type {
  AISettings,
  ComfyLoraConfig,
  ComfyUIConfig,
  ImageAIProviderType,
  ImageAISettings,
  ImageAspectRatio,
  ImageModelProfileId,
  ImagePromptStyle,
} from '../types/archive';
import {
  ASPECT_RATIO_SIZES,
  CODEX_PLACEMENT_OPTIONS,
  DEFAULT_COMFYUI_CONFIG,
  DEFAULT_IMAGE_BASE_URLS,
  DEFAULT_IMAGE_MODELS_BY_PROVIDER,
  DEFAULT_PROMPT_PREFERENCES,
  MODEL_PROMPT_PROFILES,
  buildPreferencesSummary,
  detectModelProfile,
  getActiveModelProfile,
  resolveImagePromptStyle,
} from '../utils/imageModels';
import { PromptPreferencesEditor } from './PromptPreferencesEditor';
import {
  autoMapComfyWorkflow,
  extractWorkflowDetails,
  fetchComfyInventory,
  fetchComfyWorkflowJson,
  fetchComfyWorkflowList,
  getMixedContentWarning,
  getPrivateLanHttpsWarning,
  listWorkflowNodes,
  parseComfyWorkflowJson,
  runComfyGeneration,
  testComfyConnection,
  type ComfyConnectionStatus,
  type ComfyInventory,
  type ComfyWorkflowListItem,
} from '../utils/comfyClient';
import { ConfirmDialog } from './ConfirmDialog';

const COMFY_INVENTORY_CACHE_KEY = 'the_archivist_comfy_inventory_v1';

function loadCachedInventory(): ComfyInventory | null {
  try {
    const raw = localStorage.getItem(COMFY_INVENTORY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ComfyInventory>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      unets: Array.isArray(parsed.unets) ? parsed.unets : [],
      checkpoints: Array.isArray(parsed.checkpoints) ? parsed.checkpoints : [],
      clips: Array.isArray(parsed.clips) ? parsed.clips : [],
      clipTypes: Array.isArray(parsed.clipTypes) ? parsed.clipTypes : ['stable_diffusion', 'sdxl', 'flux', 'qwen_image', 'lumina2', 'sd3', 'chroma'],
      vaes: Array.isArray(parsed.vaes) ? parsed.vaes : [],
      loras: Array.isArray(parsed.loras) ? parsed.loras : [],
      samplers: Array.isArray(parsed.samplers) ? parsed.samplers : ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_2m_sde', 'dpmpp_sde', 'uni_pc', 'ddim'],
      schedulers: Array.isArray(parsed.schedulers) ? parsed.schedulers : ['normal', 'karras', 'simple', 'sgm_uniform', 'beta', 'exponential'],
    };
  } catch {
    return null;
  }
}

function saveCachedInventory(inv: ComfyInventory): void {
  try {
    localStorage.setItem(COMFY_INVENTORY_CACHE_KEY, JSON.stringify(inv));
  } catch {
    // ignore storage errors
  }
}

interface ImageAPISettingsSectionProps {
  imageAISettings: ImageAISettings;
  textAISettings: AISettings;
  onSaveImageAISettings: (next: ImageAISettings) => void;
  onNotify: (text: string, kind: 'success' | 'error' | 'info') => void;
}

export const ImageAPISettingsSection: React.FC<ImageAPISettingsSectionProps> = ({
  imageAISettings,
  textAISettings,
  onSaveImageAISettings,
  onNotify,
}) => {
  const [draft, setDraft] = useState<ImageAISettings>(() => ({
    ...imageAISettings,
    comfyUI: { ...DEFAULT_COMFYUI_CONFIG, ...(imageAISettings.comfyUI || {}) },
    promptPreferences: { ...DEFAULT_PROMPT_PREFERENCES, ...(imageAISettings.promptPreferences || {}) },
  }));
  const [showKey, setShowKey] = useState(false);
  const [addingModel, setAddingModel] = useState(false);
  const [newModelInput, setNewModelInput] = useState('');
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState('');
  const [testPreview, setTestPreview] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  // ComfyUI live discovery state (cached in localStorage so dropdowns persist on reload)
  const [connecting, setConnecting] = useState(false);
  const [connStatus, setConnStatus] = useState<ComfyConnectionStatus | null>(null);
  const [inventory, setInventory] = useState<ComfyInventory | null>(() => loadCachedInventory());
  const [inventoryCached, setInventoryCached] = useState<boolean>(() => loadCachedInventory() !== null);
  const [loraToAdd, setLoraToAdd] = useState('');
  const [showWorkflowEditor, setShowWorkflowEditor] = useState(false);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [showTunnelHelp, setShowTunnelHelp] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [showPcWorkflows, setShowPcWorkflows] = useState(false);
  const [loadingWorkflows, setLoadingWorkflows] = useState(false);
  const [pcWorkflows, setPcWorkflows] = useState<ComfyWorkflowListItem[]>([]);
  const [pcWorkflowError, setPcWorkflowError] = useState<string | null>(null);
  const [loadingWorkflowPath, setLoadingWorkflowPath] = useState<string | null>(null);
  const wfFileRef = useRef<HTMLInputElement>(null);
  const autoConnectAttemptedRef = useRef(false);

  const isComfy = draft.provider === 'comfyui';
  const comfy = draft.comfyUI;
  const presetModels = DEFAULT_IMAGE_MODELS_BY_PROVIDER[draft.provider];
  const presetIds = new Set(presetModels.map((m) => m.id));
  const customOnly = draft.customModels.filter((m) => !presetIds.has(m));
  const activeProfile = getActiveModelProfile(draft);
  const effectiveStyle = resolveImagePromptStyle(
    isComfy ? comfy.modelName || draft.activeModel : draft.activeModel,
    draft.promptStyle,
    isComfy ? comfy.modelProfile : 'auto'
  );
  const mixedWarning = isComfy ? getMixedContentWarning(comfy.url) : null;
  const lanHttpsWarning = isComfy ? getPrivateLanHttpsWarning(comfy.url) : null;

  const copyCommand = (cmd: string, id: string) => {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedCmd(id);
    window.setTimeout(() => setCopiedCmd((c) => (c === id ? null : c)), 1600);
  };

  const parsedWorkflowGraph = useMemo(() => {
    if (!comfy.workflowJson?.trim()) return null;
    try {
      return parseComfyWorkflowJson(comfy.workflowJson);
    } catch {
      return null;
    }
  }, [comfy.workflowJson]);

  const workflowNodes = useMemo(() => listWorkflowNodes(parsedWorkflowGraph), [parsedWorkflowGraph]);
  const workflowDetails = useMemo(() => extractWorkflowDetails(parsedWorkflowGraph), [parsedWorkflowGraph]);
  const detectedProfileId = useMemo(
    () => detectModelProfile(comfy.modelName, comfy.modelProfile),
    [comfy.modelName, comfy.modelProfile]
  );

  // Silently auto-refresh PC connection & inventory once on open when a reachable ComfyUI URL is configured
  useEffect(() => {
    if (!isComfy || autoConnectAttemptedRef.current) return;
    if (!comfy.url?.trim()) return;
    if (getMixedContentWarning(comfy.url) || getPrivateLanHttpsWarning(comfy.url)) return;
    autoConnectAttemptedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const status = await testComfyConnection(comfy.url);
        if (cancelled) return;
        if (!status.ok) return;
        setConnStatus(status);
        const inv = await fetchComfyInventory(comfy.url);
        if (cancelled) return;
        setInventory(inv);
        setInventoryCached(false);
        saveCachedInventory(inv);
      } catch {
        // Silent background refresh — keep cached dropdowns if PC is offline
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isComfy, comfy.url]);

  const updateComfy = (patch: Partial<ComfyUIConfig>) => {
    setDraft((prev) => {
      const nextComfy = { ...prev.comfyUI, ...patch };
      return {
        ...prev,
        baseUrl: patch.url !== undefined ? patch.url : prev.baseUrl,
        activeModel: patch.modelName !== undefined ? patch.modelName || prev.activeModel : prev.activeModel,
        comfyUI: nextComfy,
      };
    });
  };

  const applyProfileDefaults = (profileId: Exclude<ImageModelProfileId, 'auto'>) => {
    const spec = MODEL_PROMPT_PROFILES[profileId];
    updateComfy({
      modelProfile: profileId,
      steps: spec.defaultSteps,
      cfg: spec.defaultCfg,
      sampler: spec.defaultSampler,
      scheduler: spec.defaultScheduler,
      loaderType: spec.defaultLoaderType,
      customNegative: spec.defaultNegative,
    });
    setDraft((prev) => ({
      ...prev,
      negativePrompt: spec.defaultNegative,
      promptStyle: spec.promptStyle,
    }));
    onNotify(`Applied recommended ${spec.shortLabel} settings & anatomy negative prompt.`, 'success');
  };

  const handleProviderChange = (provider: ImageAIProviderType) => {
    const firstModel = DEFAULT_IMAGE_MODELS_BY_PROVIDER[provider][0]?.id || 'walANIMA_v10Base10.safetensors';
    setDraft((prev) => ({
      ...prev,
      provider,
      baseUrl: DEFAULT_IMAGE_BASE_URLS[provider],
      activeModel: provider === 'comfyui' ? prev.comfyUI.modelName || firstModel : firstModel,
    }));
    setTestPreview(null);
    setTestStatus('');
  };

  const handleConnectComfy = async () => {
    setConnecting(true);
    setConnStatus(null);
    try {
      const status = await testComfyConnection(comfy.url);
      setConnStatus(status);
      if (!status.ok) {
        if (getMixedContentWarning(comfy.url) || getPrivateLanHttpsWarning(comfy.url)) {
          setShowTunnelHelp(true);
        } else {
          onNotify(status.error || 'Could not reach ComfyUI.', 'error');
        }
        return;
      }
      const inv = await fetchComfyInventory(comfy.url);
      setInventory(inv);
      setInventoryCached(false);
      saveCachedInventory(inv);
      const count = inv.unets.length + inv.checkpoints.length;
      onNotify(
        `Connected to ComfyUI${status.version ? ` v${status.version}` : ''}! Found ${count} models, ${inv.loras.length} LoRAs, ${inv.clips.length} CLIPs & ${inv.vaes.length} VAEs.`,
        'success'
      );
      if (!comfy.modelName && inv.unets[0]) {
        updateComfy({ modelName: inv.unets[0], loaderType: 'unet' });
      } else if (!comfy.modelName && inv.checkpoints[0]) {
        updateComfy({ modelName: inv.checkpoints[0], loaderType: 'checkpoint' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed.';
      setConnStatus({ ok: false, error: msg });
      onNotify(msg, 'error');
    } finally {
      setConnecting(false);
    }
  };

  const handleBrowsePcWorkflows = async () => {
    setShowPcWorkflows(true);
    setLoadingWorkflows(true);
    setPcWorkflowError(null);
    try {
      const list = await fetchComfyWorkflowList(comfy.url);
      setPcWorkflows(list);
      if (list.length === 0) {
        setPcWorkflowError('No saved workflow JSON files found in your ComfyUI user/default/workflows folder.');
      }
    } catch (err) {
      setPcWorkflowError(err instanceof Error ? err.message : 'Could not list PC workflows.');
    } finally {
      setLoadingWorkflows(false);
    }
  };

  const handlePickPcWorkflow = async (item: ComfyWorkflowListItem) => {
    setLoadingWorkflowPath(item.path);
    setPcWorkflowError(null);
    setWorkflowError(null);
    try {
      const text = await fetchComfyWorkflowJson(comfy.url, item.path);
      handleImportWorkflowText(text, item.name);
      setShowPcWorkflows(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load workflow.';
      setPcWorkflowError(msg);
      onNotify(msg, 'error');
    } finally {
      setLoadingWorkflowPath(null);
    }
  };

  const handleImportBakedLorasToStack = () => {
    if (workflowDetails.loras.length === 0) return;
    const imported: ComfyLoraConfig[] = workflowDetails.loras.map((l) => ({
      name: l.name,
      strengthModel: l.strengthModel,
      strengthClip: l.strengthClip,
      enabled: l.enabled,
    }));
    updateComfy({
      loras: imported,
      workflowOverrideMode: 'override',
    });
    onNotify(`Imported ${imported.length} workflow LoRA(s) into your stack. Uncheck any LoRA to turn it off.`, 'success');
  };

  const handleImportWorkflowText = (rawText: string, name?: string) => {
    setWorkflowError(null);
    if (!rawText.trim()) {
      updateComfy({ workflowJson: '', workflowName: '', nodeMap: {} });
      return;
    }
    try {
      const graph = parseComfyWorkflowJson(rawText);
      const nodeMap = autoMapComfyWorkflow(graph);
      const nextPatch: Partial<ComfyUIConfig> = {
        workflowJson: rawText.trim(),
        workflowName: name || comfy.workflowName || 'Custom API Workflow',
        nodeMap,
      };
      // Read model name from detected model node if present
      if (nodeMap.modelNodeId && graph[nodeMap.modelNodeId]) {
        const inputs = graph[nodeMap.modelNodeId].inputs;
        if (typeof inputs.unet_name === 'string' && inputs.unet_name) {
          nextPatch.modelName = inputs.unet_name;
          nextPatch.loaderType = 'unet';
        } else if (typeof inputs.ckpt_name === 'string' && inputs.ckpt_name) {
          nextPatch.modelName = inputs.ckpt_name;
          nextPatch.loaderType = 'checkpoint';
        }
      }
      // Read sampler params if present
      if (nodeMap.samplerNodeId && graph[nodeMap.samplerNodeId]) {
        const sIn = graph[nodeMap.samplerNodeId].inputs;
        if (typeof sIn.steps === 'number') nextPatch.steps = sIn.steps;
        if (typeof sIn.cfg === 'number') nextPatch.cfg = sIn.cfg;
        if (typeof sIn.sampler_name === 'string') nextPatch.sampler = sIn.sampler_name;
        if (typeof sIn.scheduler === 'string') nextPatch.scheduler = sIn.scheduler;
      }
      updateComfy(nextPatch);
      onNotify(
        `Workflow loaded! Auto-mapped ${[
          nodeMap.positiveNodeId ? 'Positive' : '',
          nodeMap.negativeNodeId ? 'Negative' : '',
          nodeMap.modelNodeId ? 'Model' : '',
          nodeMap.samplerNodeId ? 'Sampler' : '',
          nodeMap.latentNodeId ? 'Size' : '',
          nodeMap.loraNodeIds?.length ? `${nodeMap.loraNodeIds.length} LoRA` : '',
        ]
          .filter(Boolean)
          .join(', ')}.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid workflow JSON.';
      setWorkflowError(msg);
      onNotify(msg, 'error');
    }
  };

  const handleWorkflowFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      handleImportWorkflowText(text, file.name.replace(/\.json$/i, ''));
      setShowWorkflowEditor(true);
    } catch {
      onNotify('Could not read workflow file.', 'error');
    } finally {
      if (wfFileRef.current) wfFileRef.current.value = '';
    }
  };

  const handleAddLora = () => {
    const clean = loraToAdd.trim();
    if (!clean) return;
    const item: ComfyLoraConfig = {
      name: clean,
      strengthModel: 0.75,
      strengthClip: 0.75,
      enabled: true,
    };
    updateComfy({ loras: [...comfy.loras, item] });
    setLoraToAdd('');
  };

  const handleAddModel = () => {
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

  const handleTestImageAPI = async () => {
    setTesting(true);
    setTestPreview(null);
    setTestStatus('Starting...');
    try {
      if (isComfy) {
        const size = ASPECT_RATIO_SIZES[draft.aspectRatio] || ASPECT_RATIO_SIZES['3:4'];
        const testPrompt =
          effectiveStyle === 'tags'
            ? '1girl, solo, upper body, portrait, warm amber lamp light, wooden library background, calm expression, cinematic lighting, soft shadows, detailed'
            : 'Medium portrait of a poised woman in a dimly lit library, warm amber lamp light from the left, wearing a dark tailored jacket, calm gentle expression, shallow depth of field, 50mm lens.';
        const result = await runComfyGeneration({
          config: comfy,
          prompt: draft.stylePrefix ? `${draft.stylePrefix}, ${testPrompt}` : testPrompt,
          negativePrompt: comfy.customNegative || activeProfile.defaultNegative,
          width: Math.min(1024, size.width),
          height: Math.min(1024, size.height),
          onStatus: (s) => setTestStatus(s),
        });
        setTestPreview(result.imageDataUrl);
        setTestStatus(`Rendered with ${result.model} (seed ${result.seed})`);
        onNotify('ComfyUI test render succeeded!', 'success');
        return;
      }

      const effectiveKey =
        draft.useSameKeyAsText && !draft.apiKey.trim()
          ? textAISettings.apiKey.trim()
          : draft.useSameKeyAsText && draft.provider !== 'gemini'
            ? textAISettings.apiKey.trim() || draft.apiKey.trim()
            : draft.apiKey.trim() || (draft.provider === 'gemini' ? textAISettings.apiKey.trim() : '');

      const resp = await fetch('/api/ai/test-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: draft.provider,
          baseUrl: draft.baseUrl,
          apiKey: effectiveKey,
          model: draft.activeModel,
          promptStyle: draft.promptStyle,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        latencyMs?: number;
        previewDataUrl?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.previewDataUrl) {
        throw new Error(data.error || 'Image test failed.');
      }
      setTestPreview(data.previewDataUrl);
      onNotify(`Image API works! Generated test preview (${Math.round((data.latencyMs || 0) / 100) / 10}s).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Image test failed.', 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    onSaveImageAISettings(draft);
    onNotify('Story Codex, ComfyUI & AI Image settings saved.', 'success');
  };

  const allDiscoveredModels = useMemo(() => {
    if (!inventory) return [];
    return [
      ...inventory.unets.map((name) => ({ name, kind: 'unet' as const })),
      ...inventory.checkpoints.map((name) => ({ name, kind: 'checkpoint' as const })),
    ];
  }, [inventory]);

  return (
    <section className="space-y-5 pt-4 border-t border-[#1f1f23]">
      <div className="space-y-1">
        <h2 className="text-base font-bold text-[#f5b800] flex items-center gap-2">
          <BookOpen className="w-4 h-4" />
          Story Codex, ComfyUI & Image AI
        </h2>
        <p className="text-xs text-zinc-400">
          Connect your local ComfyUI directly (models, LoRAs, custom API workflows) or pick a cloud image API. Prompts auto-adapt to Anima, Krea 2, Moss, SDXL, and Z-Image Turbo.
        </p>
      </div>

      {/* Reader Codex Button Placement */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-zinc-200">Codex Button Position in Reader</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {CODEX_PLACEMENT_OPTIONS.map((opt) => {
            const active = draft.codexButtonPlacement === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  const next = { ...draft, codexButtonPlacement: opt.id };
                  setDraft(next);
                  onSaveImageAISettings(next);
                }}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  active
                    ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                    : 'bg-[#121215] border-[#26262a] text-zinc-200 hover:border-zinc-500'
                }`}
              >
                <div className="text-xs font-bold">{opt.label}</div>
                <div className={`text-[10px] mt-0.5 ${active ? 'text-amber-200/80' : 'text-zinc-500'}`}>
                  {opt.desc}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Default Codex Behavior Toggles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            const next = { ...draft, codexSpoilerHideDefault: !draft.codexSpoilerHideDefault };
            setDraft(next);
            onSaveImageAISettings(next);
          }}
          className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors ${
            draft.codexSpoilerHideDefault
              ? 'bg-[#1d180a] border-[#c99600]/70'
              : 'bg-[#121215] border-[#26262a]'
          }`}
        >
          <Shield className={`w-4 h-4 shrink-0 ${draft.codexSpoilerHideDefault ? 'text-[#f5b800]' : 'text-zinc-500'}`} />
          <div className="min-w-0">
            <div className="text-xs font-bold text-white">Spoiler Shield Default</div>
            <div className="text-[10px] text-zinc-400">
              {draft.codexSpoilerHideDefault ? 'Hide future chapters by default' : 'Show all entries by default'}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            const next = { ...draft, codexAuthorModeDefault: !draft.codexAuthorModeDefault };
            setDraft(next);
            onSaveImageAISettings(next);
          }}
          className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors ${
            draft.codexAuthorModeDefault
              ? 'bg-[#1d180a] border-[#c99600]/70'
              : 'bg-[#121215] border-[#26262a]'
          }`}
        >
          <Pencil className={`w-4 h-4 shrink-0 ${draft.codexAuthorModeDefault ? 'text-[#f5b800]' : 'text-zinc-500'}`} />
          <div className="min-w-0">
            <div className="text-xs font-bold text-white">Default Codex Mode</div>
            <div className="text-[10px] text-zinc-400">
              {draft.codexAuthorModeDefault ? 'Author (add/edit/delete)' : 'Reader (view only)'}
            </div>
          </div>
        </button>
      </div>

      {/* Image AI Provider */}
      <div className="space-y-1.5 pt-2">
        <label className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
          <ImageIcon className="w-3.5 h-3.5 text-[#f5b800]" />
          Image Engine / Provider
        </label>
        <select
          value={draft.provider}
          onChange={(e) => handleProviderChange(e.target.value as ImageAIProviderType)}
          className="w-full h-12 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-4 text-sm text-white focus:outline-none focus:border-[#f5b800]"
        >
          <option value="comfyui">ComfyUI (Local PC / Models & LoRAs — Direct Browser)</option>
          <option value="nanogpt">NanoGPT (Chroma, Z-Image, HiDream, FLUX)</option>
          <option value="openai-compatible">OpenAI Compatible (/images/generations)</option>
          <option value="together">Together AI</option>
          <option value="huggingface">Hugging Face Inference Router</option>
          <option value="gemini">Google Gemini / Imagen</option>
          <option value="custom">Custom Endpoint URL</option>
        </select>
      </div>

      {/* ================================================================= */}
      {/* COMFYUI DIRECT LOCAL CONNECTOR                                     */}
      {/* ================================================================= */}
      {isComfy ? (
        <div className="rounded-2xl bg-[#101013] border border-[#c99600]/45 p-4 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#f5b800] flex items-center gap-1.5">
                <PlugZap className="w-4 h-4" />
                Local ComfyUI Connection
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                Connects directly from your browser using your{' '}
                <code className="px-1 py-0.5 rounded bg-black/60 text-amber-200">--listen --enable-cors-header</code>{' '}
                flags. Images save compressed offline inside your archive.
              </p>
            </div>
          </div>

          {/* URL + Connect */}
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={comfy.url}
              onChange={(e) => updateComfy({ url: e.target.value })}
              placeholder="http://127.0.0.1:8188"
              className="flex-1 h-11 bg-[#1b1b20] border border-[#2f2f38] rounded-xl px-3.5 text-xs text-white font-mono focus:outline-none focus:border-[#f5b800]"
            />
            <button
              type="button"
              disabled={connecting}
              onClick={handleConnectComfy}
              className="h-11 px-4 rounded-xl bg-[#f5b800] text-black text-xs font-bold hover:bg-[#facc15] disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
              Connect & Load Models
            </button>
          </div>

          {/* Single Clean Status Banner (no duplicate triple warnings) */}
          {connStatus && connStatus.ok ? (
            <div className="rounded-xl px-3 py-2 text-[11px] flex items-center gap-2 border bg-emerald-950/30 border-emerald-500/40 text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {`Connected${connStatus.version ? ` (ComfyUI v${connStatus.version})` : ''}${
                  connStatus.deviceName ? ` · ${connStatus.deviceName}` : ''
                }${connStatus.vramTotalGb ? ` · ${connStatus.vramTotalGb} GB VRAM` : ''}`}
              </span>
            </div>
          ) : (lanHttpsWarning || mixedWarning || (connStatus && !connStatus.ok)) ? (
            <div className="rounded-xl bg-amber-950/30 border border-amber-500/45 p-3 space-y-2.5 text-[11px]">
              <div className="flex items-start gap-2 text-amber-200 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{lanHttpsWarning || mixedWarning || connStatus?.error}</span>
              </div>

              {(lanHttpsWarning || mixedWarning || showTunnelHelp) && (
                <div className="rounded-lg bg-black/55 border border-[#2f2f38] p-2.5 space-y-2">
                  <div className="font-bold text-white flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-[#f5b800]" />
                    Fast Fix for Phone (free, 10 seconds, no account):
                  </div>
                  <div className="space-y-1.5 text-[10px] text-zinc-300">
                    <div>
                      <span className="text-zinc-400">1. On your Windows PC terminal, install once:</span>
                      <div className="mt-1 flex items-center gap-1.5">
                        <code className="flex-1 px-2 py-1.5 rounded bg-[#141418] text-amber-200 font-mono truncate">
                          winget install Cloudflare.cloudflared
                        </code>
                        <button
                          type="button"
                          onClick={() => copyCommand('winget install Cloudflare.cloudflared', 'install')}
                          className="px-2 py-1.5 rounded bg-[#221902] border border-[#c99600]/60 text-[#f5b800] font-bold shrink-0 inline-flex items-center gap-1"
                        >
                          {copiedCmd === 'install' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedCmd === 'install' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <div>
                      <span className="text-zinc-400">2. Run this while ComfyUI is open:</span>
                      <div className="mt-1 flex items-center gap-1.5">
                        <code className="flex-1 px-2 py-1.5 rounded bg-[#141418] text-emerald-300 font-mono truncate">
                          cloudflared tunnel --url http://127.0.0.1:8188
                        </code>
                        <button
                          type="button"
                          onClick={() => copyCommand('cloudflared tunnel --url http://127.0.0.1:8188', 'run')}
                          className="px-2 py-1.5 rounded bg-[#221902] border border-[#c99600]/60 text-[#f5b800] font-bold shrink-0 inline-flex items-center gap-1"
                        >
                          {copiedCmd === 'run' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedCmd === 'run' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <p className="text-zinc-400 pt-0.5 leading-relaxed">
                      3. Copy the <strong className="text-white">https://....trycloudflare.com</strong> link it prints, paste it in the box above, and tap <strong className="text-[#f5b800]">Connect & Load Models</strong>. (Works on Wi-Fi and mobile data!)
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowTunnelHelp((v) => !v)}
              className="text-[11px] text-zinc-400 hover:text-[#f5b800] inline-flex items-center gap-1.5"
            >
              <Smartphone className="w-3.5 h-3.5" />
              {showTunnelHelp ? 'Hide phone connection guide' : 'Connecting from your phone? See 10-second HTTPS tunnel guide'}
            </button>
          )}

          {showTunnelHelp && !lanHttpsWarning && !mixedWarning && !(connStatus && !connStatus.ok) && (
            <div className="rounded-xl bg-black/55 border border-[#2f2f38] p-3 space-y-2 text-[10px] text-zinc-300">
              <div className="font-bold text-white">Run on your PC while ComfyUI is open:</div>
              <div className="flex items-center gap-1.5">
                <code className="flex-1 px-2 py-1.5 rounded bg-[#141418] text-emerald-300 font-mono truncate">
                  cloudflared tunnel --url http://127.0.0.1:8188
                </code>
                <button
                  type="button"
                  onClick={() => copyCommand('cloudflared tunnel --url http://127.0.0.1:8188', 'run2')}
                  className="px-2 py-1.5 rounded bg-[#221902] border border-[#c99600]/60 text-[#f5b800] font-bold shrink-0"
                >
                  {copiedCmd === 'run2' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="text-zinc-400">
                Paste the <strong className="text-white">https://....trycloudflare.com</strong> link above. (Or on your PC browser, just use <code className="text-amber-200">http://127.0.0.1:8188</code>.)
              </div>
            </div>
          )}

          {/* Model Prompt Profile Selector */}
          <div className="space-y-2 pt-1 border-t border-[#222228]">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#f5b800]" />
                Prompt Engineering Profile
              </label>
              <span className="px-2 py-0.5 rounded-md bg-[#221902] border border-[#c99600]/60 text-[10px] font-bold text-[#f5b800]">
                Active: {activeProfile.shortLabel} ({activeProfile.syntax})
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {(['auto', 'anima', 'krea2', 'moss', 'sdxl', 'zimage'] as ImageModelProfileId[]).map((pid) => {
                const active = comfy.modelProfile === pid;
                const label = pid === 'auto' ? 'Auto' : MODEL_PROMPT_PROFILES[pid].shortLabel;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => updateComfy({ modelProfile: pid })}
                    className={`h-9 px-2 rounded-lg border text-[11px] font-bold transition-colors ${
                      active
                        ? 'bg-[#f5b800] border-[#f5b800] text-black'
                        : 'bg-[#17171b] border-[#2b2b33] text-zinc-300 hover:border-[#f5b800]/60'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl bg-[#16161a] border border-[#282830] p-3 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-white">{activeProfile.label}</span>
                <button
                  type="button"
                  onClick={() => applyProfileDefaults(activeProfile.id)}
                  className="text-[10px] font-bold text-[#f5b800] hover:underline shrink-0"
                >
                  Apply Recommended Defaults
                </button>
              </div>
              <p className="text-zinc-300 leading-relaxed">{activeProfile.anatomyGuardSummary}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-zinc-400 pt-0.5">
                <span>
                  <strong className="text-emerald-400">Strength:</strong> {activeProfile.strengthNote}
                </span>
                <span>
                  <strong className="text-amber-400">Avoid:</strong> {activeProfile.avoidNote}
                </span>
              </div>
            </div>
          </div>

          {/* Model / UNET Picker */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold text-zinc-300">
                UNET / Checkpoint Model Name
              </label>
              {allDiscoveredModels.length > 0 ? (
                <select
                  value={comfy.modelName}
                  onChange={(e) => {
                    const name = e.target.value;
                    const found = allDiscoveredModels.find((m) => m.name === name);
                    updateComfy({
                      modelName: name,
                      loaderType: found?.kind || comfy.loaderType,
                    });
                  }}
                  className="w-full h-11 bg-[#1b1b20] border border-[#2f2f38] rounded-xl px-3 text-xs text-white font-mono focus:outline-none focus:border-[#f5b800]"
                >
                  {!allDiscoveredModels.some((m) => m.name === comfy.modelName) && comfy.modelName && (
                    <option value={comfy.modelName}>{comfy.modelName} (current)</option>
                  )}
                  {inventory?.unets && inventory.unets.length > 0 && (
                    <optgroup label="UNET / Diffusion Models">
                      {inventory.unets.map((m) => (
                        <option key={`u:${m}`} value={m}>
                          {m}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {inventory?.checkpoints && inventory.checkpoints.length > 0 && (
                    <optgroup label="Checkpoints (SDXL / Pony / Unity)">
                      {inventory.checkpoints.map((m) => (
                        <option key={`c:${m}`} value={m}>
                          {m}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              ) : (
                <input
                  type="text"
                  value={comfy.modelName}
                  onChange={(e) => updateComfy({ modelName: e.target.value })}
                  placeholder="walANIMA_v10Base10.safetensors"
                  className="w-full h-11 bg-[#1b1b20] border border-[#2f2f38] rounded-xl px-3 text-xs text-white font-mono focus:outline-none focus:border-[#f5b800]"
                />
              )}
              <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
                <span>
                  Detected profile:{' '}
                  <span className="text-zinc-300 font-semibold">
                    {MODEL_PROMPT_PROFILES[detectedProfileId].shortLabel}
                  </span>
                </span>
                {inventory && (
                  <span className={inventoryCached && !connStatus?.ok ? 'text-amber-300/80' : 'text-emerald-400/90'}>
                    {inventoryCached && !connStatus?.ok
                      ? `Cached list (${allDiscoveredModels.length} models · ${inventory.loras.length} LoRAs)`
                      : `Live from PC (${allDiscoveredModels.length} models · ${inventory.loras.length} LoRAs)`}
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-zinc-300">Loader Type</label>
              <select
                value={comfy.loaderType}
                onChange={(e) => updateComfy({ loaderType: e.target.value as ComfyUIConfig['loaderType'] })}
                className="w-full h-11 bg-[#1b1b20] border border-[#2f2f38] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
              >
                <option value="auto">Auto-detect</option>
                <option value="unet">UNET Loader (Anima/Krea2/Moss/ZImage)</option>
                <option value="checkpoint">Checkpoint Loader (SDXL/Pony/Unity)</option>
              </select>
            </div>
          </div>

          {/* Built-in Workflow Mode: PC CLIP & VAE dropdowns so users don't HAVE to export API JSON */}
          {!comfy.workflowJson && comfy.loaderType !== 'checkpoint' && (
            <div className="rounded-xl bg-[#141418] border border-[#282832] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-zinc-200">
                  Built-in Workflow CLIP & VAE (No JSON Export Needed)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <label className="space-y-1 min-w-0">
                  <span className="text-[10px] text-zinc-400">CLIP / Text Encoder</span>
                  {inventory?.clips && inventory.clips.length > 0 ? (
                    <select
                      value={comfy.clipName || ''}
                      onChange={(e) => updateComfy({ clipName: e.target.value })}
                      className={`w-full min-w-0 h-9 bg-[#1b1b20] border rounded-lg px-2 text-[11px] text-white font-mono ${
                        !comfy.clipName || !inventory.clips.includes(comfy.clipName)
                          ? 'border-amber-500/80'
                          : 'border-[#2f2f38]'
                      }`}
                    >
                      <option value="">Select your PC CLIP...</option>
                      {comfy.clipName && !inventory.clips.includes(comfy.clipName) && (
                        <option value={comfy.clipName}>{comfy.clipName} (missing on PC)</option>
                      )}
                      {inventory.clips.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={comfy.clipName || ''}
                      onChange={(e) => updateComfy({ clipName: e.target.value })}
                      placeholder="Select CLIP (connect above to auto-list)"
                      className={`w-full min-w-0 h-9 bg-[#1b1b20] border rounded-lg px-2.5 text-[11px] text-white font-mono ${
                        !comfy.clipName ? 'border-amber-500/70' : 'border-[#2f2f38]'
                      }`}
                    />
                  )}
                </label>
                <label className="space-y-1 min-w-0">
                  <span className="text-[10px] text-zinc-400">CLIP Type</span>
                  <select
                    value={comfy.clipType || 'stable_diffusion'}
                    onChange={(e) => updateComfy({ clipType: e.target.value })}
                    className="w-full min-w-0 h-9 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2 text-[11px] text-white font-mono"
                  >
                    {(inventory?.clipTypes || ['stable_diffusion', 'sdxl', 'flux', 'qwen_image', 'lumina2', 'sd3', 'chroma']).map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 min-w-0">
                  <span className="text-[10px] text-zinc-400">VAE</span>
                  {inventory?.vaes && inventory.vaes.length > 0 ? (
                    <select
                      value={comfy.vaeName || ''}
                      onChange={(e) => updateComfy({ vaeName: e.target.value })}
                      className={`w-full min-w-0 h-9 bg-[#1b1b20] border rounded-lg px-2 text-[11px] text-white font-mono ${
                        !comfy.vaeName || !inventory.vaes.includes(comfy.vaeName)
                          ? 'border-amber-500/80'
                          : 'border-[#2f2f38]'
                      }`}
                    >
                      <option value="">Select your PC VAE...</option>
                      {comfy.vaeName && !inventory.vaes.includes(comfy.vaeName) && (
                        <option value={comfy.vaeName}>{comfy.vaeName} (missing on PC)</option>
                      )}
                      {inventory.vaes.map((v) => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={comfy.vaeName || ''}
                      onChange={(e) => updateComfy({ vaeName: e.target.value })}
                      placeholder="Select VAE (connect above to auto-list)"
                      className={`w-full min-w-0 h-9 bg-[#1b1b20] border rounded-lg px-2.5 text-[11px] text-white font-mono ${
                        !comfy.vaeName ? 'border-amber-500/70' : 'border-[#2f2f38]'
                      }`}
                    />
                  )}
                </label>
              </div>
              {(!comfy.clipName || !comfy.vaeName) && (
                <div className="text-[10px] text-amber-200/90 leading-relaxed">
                  Pick your exact installed {!comfy.clipName ? 'CLIP / Text Encoder' : ''}{!comfy.clipName && !comfy.vaeName ? ' and ' : ''}{!comfy.vaeName ? 'VAE' : ''} above so ComfyUI doesn&apos;t reject Node 10 / Node 11.
                </div>
              )}
            </div>
          )}

          {/* MOSS High-CFG Overcook Warning */}
          {detectedProfileId === 'moss' && comfy.cfg >= 4.5 && comfy.workflowOverrideMode !== 'exact' && (
            <div className="rounded-xl bg-amber-950/35 border border-amber-500/45 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
              <div className="flex items-start gap-2 text-amber-200 leading-relaxed">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  <strong>MOSS burns skin plastic at CFG {comfy.cfg}.</strong> Base MOSS wants <strong>CFG 3.0</strong> with <code className="text-amber-100">euler</code> + <code className="text-amber-100">sgm_uniform</code> (or 4–8 steps, CFG 1.0–1.5 if using a Turbo LoRA).
                </span>
              </div>
              <button
                type="button"
                onClick={() => applyProfileDefaults('moss')}
                className="px-3 h-8 rounded-lg bg-[#f5b800] text-black font-bold text-[10px] shrink-0 hover:bg-[#facc15]"
              >
                Fix to MOSS 3.0
              </button>
            </div>
          )}

          {/* Sampler / Steps / CFG / Seed */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-zinc-400">Steps</label>
              <input
                type="number"
                min={1}
                max={80}
                value={comfy.steps}
                onChange={(e) => updateComfy({ steps: Math.max(1, Math.min(80, Number(e.target.value) || 24)) })}
                className="w-full h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2.5 text-xs text-white tabular-nums focus:outline-none focus:border-[#f5b800]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-zinc-400">CFG Scale</label>
              <input
                type="number"
                step={0.5}
                min={0.5}
                max={20}
                value={comfy.cfg}
                onChange={(e) => updateComfy({ cfg: Math.max(0.5, Math.min(20, Number(e.target.value) || 4.5)) })}
                className="w-full h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2.5 text-xs text-white tabular-nums focus:outline-none focus:border-[#f5b800]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-zinc-400">Sampler</label>
              {inventory?.samplers ? (
                <select
                  value={comfy.sampler}
                  onChange={(e) => updateComfy({ sampler: e.target.value })}
                  className="w-full h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2 text-xs text-white font-mono"
                >
                  {inventory.samplers.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={comfy.sampler}
                  onChange={(e) => updateComfy({ sampler: e.target.value })}
                  className="w-full h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2.5 text-xs text-white font-mono"
                />
              )}
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-semibold text-zinc-400">Scheduler</label>
              {inventory?.schedulers ? (
                <select
                  value={comfy.scheduler}
                  onChange={(e) => updateComfy({ scheduler: e.target.value })}
                  className="w-full h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2 text-xs text-white font-mono"
                >
                  {inventory.schedulers.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={comfy.scheduler}
                  onChange={(e) => updateComfy({ scheduler: e.target.value })}
                  className="w-full h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2.5 text-xs text-white font-mono"
                />
              )}
            </div>
          </div>

          {/* Seed mode */}
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="text-[11px] font-semibold text-zinc-400">Seed:</span>
            <button
              type="button"
              onClick={() => updateComfy({ seedMode: 'random' })}
              className={`px-3 h-8 rounded-lg border text-[11px] font-bold ${
                comfy.seedMode === 'random'
                  ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                  : 'bg-[#17171b] border-[#2b2b33] text-zinc-400'
              }`}
            >
              Random
            </button>
            <button
              type="button"
              onClick={() => updateComfy({ seedMode: 'fixed' })}
              className={`px-3 h-8 rounded-lg border text-[11px] font-bold ${
                comfy.seedMode === 'fixed'
                  ? 'bg-[#221902] border-[#f5b800] text-[#f5b800]'
                  : 'bg-[#17171b] border-[#2b2b33] text-zinc-400'
              }`}
            >
              Fixed
            </button>
            {comfy.seedMode === 'fixed' && (
              <input
                type="number"
                value={comfy.fixedSeed}
                onChange={(e) => updateComfy({ fixedSeed: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                className="w-36 h-8 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2.5 text-xs text-white font-mono tabular-nums"
              />
            )}
          </div>

          {/* LoRA Stack */}
          <div className="space-y-2 pt-2 border-t border-[#222228]">
            <div className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#f5b800]" />
              LoRA Stack ({comfy.loras.length})
            </div>
            {comfy.loras.map((lora, idx) => (
              <div
                key={`${lora.name}-${idx}`}
                className="rounded-xl bg-[#16161a] border border-[#2a2a33] p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lora.enabled}
                      onChange={() => {
                        const next = comfy.loras.map((l, i) =>
                          i === idx ? { ...l, enabled: !l.enabled } : l
                        );
                        updateComfy({ loras: next });
                      }}
                      className="w-4 h-4 accent-[#f5b800]"
                    />
                    <span className="text-[11px] font-mono text-zinc-100 truncate">{lora.name}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: 'Remove LoRA?',
                        message: `Remove "${lora.name}" from your LoRA stack?`,
                        confirmLabel: 'Remove',
                        onConfirm: () =>
                          updateComfy({ loras: comfy.loras.filter((_, i) => i !== idx) }),
                      })
                    }
                    className="text-zinc-500 hover:text-red-400 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 text-[10px] text-zinc-400">
                  <label className="space-y-1">
                    <div className="flex justify-between">
                      <span>Model Strength</span>
                      <span className="text-zinc-200 tabular-nums">{lora.strengthModel.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={lora.strengthModel}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateComfy({
                          loras: comfy.loras.map((l, i) =>
                            i === idx ? { ...l, strengthModel: val } : l
                          ),
                        });
                      }}
                      className="w-full accent-[#f5b800]"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between">
                      <span>CLIP Strength</span>
                      <span className="text-zinc-200 tabular-nums">{lora.strengthClip.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={lora.strengthClip}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateComfy({
                          loras: comfy.loras.map((l, i) =>
                            i === idx ? { ...l, strengthClip: val } : l
                          ),
                        });
                      }}
                      className="w-full accent-[#f5b800]"
                    />
                  </label>
                </div>
              </div>
            ))}
            <div className="flex gap-2 min-w-0">
              {inventory?.loras && inventory.loras.length > 0 ? (
                <select
                  value={loraToAdd}
                  onChange={(e) => setLoraToAdd(e.target.value)}
                  className="flex-1 min-w-0 h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-2.5 text-xs text-white font-mono"
                >
                  <option value="">Select installed LoRA...</option>
                  {inventory.loras.map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={loraToAdd}
                  onChange={(e) => setLoraToAdd(e.target.value)}
                  placeholder="LoRA filename (connect above to auto-list)"
                  className="flex-1 min-w-0 h-10 bg-[#1b1b20] border border-[#2f2f38] rounded-lg px-3 text-xs text-white font-mono"
                />
              )}
              <button
                type="button"
                onClick={handleAddLora}
                className="px-3.5 h-10 rounded-lg bg-[#221902] border border-[#c99600]/70 text-[#f5b800] text-xs font-bold shrink-0"
              >
                + Add
              </button>
            </div>
          </div>

          {/* Custom Workflow JSON (API Format) */}
          <div className="space-y-2 pt-2 border-t border-[#222228]">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <FileJson className="w-3.5 h-3.5 text-[#f5b800]" />
                Custom Workflow JSON (API Format)
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleBrowsePcWorkflows}
                  disabled={loadingWorkflows}
                  className="px-2.5 h-8 rounded-lg bg-[#221902] border border-[#c99600]/65 text-[11px] font-bold text-[#f5b800] hover:border-[#f5b800] inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {loadingWorkflows ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderOpen className="w-3.5 h-3.5" />}
                  Browse PC
                </button>
                <button
                  type="button"
                  onClick={() => wfFileRef.current?.click()}
                  className="px-2.5 h-8 rounded-lg bg-[#1b1b20] border border-[#2f2f38] text-[11px] font-bold text-zinc-100 hover:border-[#f5b800]/60"
                >
                  Upload .json
                </button>
                <input
                  ref={wfFileRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => handleWorkflowFile(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => setShowWorkflowEditor((v) => !v)}
                  className="px-2.5 h-8 rounded-lg bg-[#1b1b20] border border-[#2f2f38] text-[11px] font-bold text-zinc-300"
                >
                  {showWorkflowEditor ? 'Hide' : comfy.workflowJson ? 'Configure' : 'Paste JSON'}
                </button>
              </div>
            </div>

            <p className="text-[10px] text-zinc-500 leading-relaxed">
              ComfyUI&apos;s execution API only accepts <strong className="text-zinc-300">API-format</strong> JSON (saved UI workflows only store node positions). Export once via <strong className="text-zinc-300">File → Export (API)</strong> for complex upscalers/custom nodes — or tap <strong className="text-zinc-300">Clear</strong> to run straight from the PC model, CLIP, VAE & LoRA dropdowns above.
            </p>

            {/* PC Workflow Browser */}
            {showPcWorkflows && (
              <div className="rounded-xl bg-[#141418] border border-[#2c2c38] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-zinc-200 flex items-center gap-1.5">
                    <FolderOpen className="w-3.5 h-3.5 text-[#f5b800]" />
                    Saved Workflows on Your PC
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleBrowsePcWorkflows}
                      disabled={loadingWorkflows}
                      className="text-[10px] text-zinc-400 hover:text-[#f5b800] inline-flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingWorkflows ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPcWorkflows(false)}
                      className="text-zinc-500 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {loadingWorkflows ? (
                  <div className="py-3 text-[11px] text-zinc-400 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f5b800]" />
                    Reading workflows from ComfyUI...
                  </div>
                ) : pcWorkflows.length > 0 ? (
                  <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                    {pcWorkflows.map((wf) => (
                      <button
                        key={wf.path}
                        type="button"
                        disabled={loadingWorkflowPath === wf.path}
                        onClick={() => handlePickPcWorkflow(wf)}
                        className="w-full text-left px-3 py-2 rounded-lg bg-[#1b1b21] border border-[#2b2b36] hover:border-[#f5b800]/60 flex items-center justify-between gap-2 text-[11px] disabled:opacity-60"
                      >
                        <span className="font-mono text-zinc-100 truncate">{wf.name}</span>
                        {loadingWorkflowPath === wf.path ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f5b800] shrink-0" />
                        ) : (
                          <span className="text-[10px] text-[#f5b800] font-bold shrink-0">Load</span>
                        )}
                      </button>
                    ))}
                  </div>
                ) : null}

                {pcWorkflowError && (
                  <div className="text-[10px] text-amber-200 bg-amber-950/35 border border-amber-500/35 rounded-lg px-2.5 py-2 leading-relaxed">
                    {pcWorkflowError}
                  </div>
                )}
              </div>
            )}

            {comfy.workflowJson && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-950/25 border border-emerald-500/35 text-[11px]">
                  <span className="text-emerald-200 font-semibold truncate">
                    Active: {comfy.workflowName || 'Custom API Workflow'} ({workflowNodes.length} nodes)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingConfirm({
                        title: 'Clear custom workflow?',
                        message: 'Revert to the built-in default ComfyUI workflow (using your dropdown model, CLIP, VAE & LoRAs)?',
                        confirmLabel: 'Clear Workflow',
                        onConfirm: () => updateComfy({ workflowJson: '', workflowName: '', nodeMap: {} }),
                      })
                    }
                    className="text-red-300 hover:text-red-200 text-[10px] font-bold shrink-0"
                  >
                    Clear
                  </button>
                </div>

                {!comfy.nodeMap.positiveNodeId ? (
                  <div className="text-[11px] text-amber-200 bg-amber-950/35 border border-amber-500/40 rounded-lg px-3 py-2">
                    Positive Prompt node not mapped yet — tap <strong>Configure</strong> and pick which node receives your text prompts.
                  </div>
                ) : (
                  <div className="text-[10px] text-zinc-400 px-1">
                    Prompt target: <span className="text-zinc-200 font-mono">Node #{comfy.nodeMap.positiveNodeId}</span>
                    {comfy.nodeMap.negativeNodeId ? (
                      <>
                        {' · '}Negative: <span className="text-zinc-200 font-mono">Node #{comfy.nodeMap.negativeNodeId}</span>
                      </>
                    ) : null}
                  </div>
                )}

                {/* Workflow Execution Mode Toggle + Baked-In Inspector */}
                {workflowNodes.length > 0 && (
                  <div className="rounded-xl bg-[#141418] border border-[#2c2c38] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-bold text-zinc-200">Inside Your Workflow</span>
                      <div className="inline-flex rounded-lg bg-black/60 border border-[#2f2f38] p-0.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() => updateComfy({ workflowOverrideMode: 'override' })}
                          className={`px-2 py-1 rounded-md font-bold transition-colors ${
                            comfy.workflowOverrideMode !== 'exact'
                              ? 'bg-[#f5b800] text-black'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          Override from App
                        </button>
                        <button
                          type="button"
                          onClick={() => updateComfy({ workflowOverrideMode: 'exact' })}
                          className={`px-2 py-1 rounded-md font-bold transition-colors ${
                            comfy.workflowOverrideMode === 'exact'
                              ? 'bg-[#f5b800] text-black'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          Keep Exact Workflow
                        </button>
                      </div>
                    </div>

                    <div className="text-[10px] text-zinc-400 leading-relaxed space-y-1">
                      <div>
                        {comfy.workflowOverrideMode === 'exact'
                          ? 'Only your story prompt, size, and seed are injected — your workflow’s exact model, LoRAs, steps, CFG, and sampler stay untouched.'
                          : 'App settings above (model, steps, CFG, sampler, scheduler, and LoRA Stack when non-empty) override the workflow.'}
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-zinc-300 pt-0.5">
                        {workflowDetails.modelName && <span className="truncate max-w-full">Model: {workflowDetails.modelName}</span>}
                        {workflowDetails.steps !== undefined && <span>Steps: {workflowDetails.steps}</span>}
                        {workflowDetails.cfg !== undefined && <span>CFG: {workflowDetails.cfg}</span>}
                        {workflowDetails.sampler && <span>Sampler: {workflowDetails.sampler}</span>}
                        {workflowDetails.scheduler && <span>Sched: {workflowDetails.scheduler}</span>}
                        {workflowDetails.clipName && <span className="truncate max-w-full">CLIP: {workflowDetails.clipName}</span>}
                        {workflowDetails.vaeName && <span className="truncate max-w-full">VAE: {workflowDetails.vaeName}</span>}
                      </div>
                    </div>

                    {/* Baked-in LoRA Inspector */}
                    {workflowDetails.loras.length > 0 && (
                      <div className="rounded-lg bg-amber-950/25 border border-amber-500/35 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[10px] font-bold text-amber-300 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            {workflowDetails.loras.filter((l) => l.enabled).length} Baked-in LoRA(s) Active in Workflow
                          </span>
                          <button
                            type="button"
                            onClick={handleImportBakedLorasToStack}
                            className="px-2 py-1 rounded bg-[#221902] border border-[#c99600]/65 text-[10px] font-bold text-[#f5b800] hover:border-[#f5b800]"
                          >
                            Import to Stack (edit/disable)
                          </button>
                        </div>
                        <div className="space-y-1">
                          {workflowDetails.loras.map((l, i) => (
                            <div
                              key={`${l.nodeId}-${l.slotKey || i}`}
                              className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-200"
                            >
                              <span className={`truncate ${l.enabled ? 'text-amber-100' : 'text-zinc-500 line-through'}`}>
                                {l.name}
                              </span>
                              <span className="text-zinc-400 shrink-0 tabular-nums">
                                {l.enabled ? `${l.strengthModel.toFixed(2)}` : 'OFF'}
                              </span>
                            </div>
                          ))}
                        </div>
                        {comfy.loras.length === 0 && workflowDetails.loras.some((l) => l.enabled) && (
                          <div className="text-[10px] text-amber-200/85 leading-relaxed">
                            Your LoRA Stack above is empty, so these workflow LoRAs still run at full strength on every story image. Tap <strong>Import to Stack</strong> to turn them off or adjust strength.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {workflowError && (
              <div className="text-[11px] text-red-300 bg-red-950/35 border border-red-500/35 rounded-lg px-3 py-2">
                {workflowError}
              </div>
            )}

            {showWorkflowEditor && (
              <div className="space-y-3">
                <textarea
                  rows={5}
                  value={comfy.workflowJson}
                  onChange={(e) => updateComfy({ workflowJson: e.target.value })}
                  onBlur={(e) => {
                    if (e.target.value.trim()) handleImportWorkflowText(e.target.value);
                  }}
                  placeholder='Paste ComfyUI API-format workflow JSON here...'
                  className="w-full rounded-xl bg-[#16161a] border border-[#2f2f38] p-3 text-[11px] font-mono text-zinc-200 focus:outline-none focus:border-[#f5b800]"
                />
                {workflowNodes.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    {(
                      [
                        { key: 'positiveNodeId', label: 'Positive Prompt Node' },
                        { key: 'negativeNodeId', label: 'Negative Prompt Node' },
                        { key: 'modelNodeId', label: 'Model / UNET Node' },
                        { key: 'samplerNodeId', label: 'Sampler Node' },
                        { key: 'latentNodeId', label: 'Resolution / Latent Node' },
                        { key: 'saveNodeId', label: 'Save / Output Node' },
                      ] as const
                    ).map(({ key, label }) => (
                      <label key={key} className="space-y-1">
                        <span className="text-zinc-400">{label}</span>
                        <select
                          value={comfy.nodeMap[key] || ''}
                          onChange={(e) =>
                            updateComfy({
                              nodeMap: { ...comfy.nodeMap, [key]: e.target.value || undefined },
                            })
                          }
                          className="w-full h-9 rounded-lg bg-[#1b1b20] border border-[#2f2f38] px-2 text-[11px] text-white font-mono"
                        >
                          <option value="">(auto / none)</option>
                          {workflowNodes.map((n) => (
                            <option key={n.id} value={n.id}>
                              #{n.id} · {n.title} ({n.classType})
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Anatomy Negative Prompt */}
          <div className="space-y-1 pt-1">
            <label className="text-[11px] font-semibold text-zinc-300">
              Default Anatomy Negative Prompt ({activeProfile.shortLabel})
            </label>
            <textarea
              rows={2}
              value={comfy.customNegative}
              onChange={(e) => updateComfy({ customNegative: e.target.value })}
              placeholder={activeProfile.defaultNegative || 'Optional negative prompt'}
              className="w-full rounded-xl bg-[#1b1b20] border border-[#2f2f38] px-3 py-2 text-[11px] text-white font-mono focus:outline-none focus:border-[#f5b800]"
            />
          </div>
        </div>
      ) : (
        <>
          {/* Cloud Provider Fields */}
          {draft.provider !== 'gemini' && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Image API Base URL</label>
              <input
                type="url"
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                placeholder={DEFAULT_IMAGE_BASE_URLS[draft.provider]}
                className="w-full h-12 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-4 text-sm text-white font-mono focus:outline-none focus:border-[#f5b800]"
              />
            </div>
          )}

          <div className="space-y-2">
            <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draft.useSameKeyAsText}
                onChange={(e) => setDraft({ ...draft, useSameKeyAsText: e.target.checked })}
                className="w-4 h-4 accent-[#f5b800] rounded"
              />
              <span>Reuse my Text AI API Key automatically</span>
            </label>

            {!draft.useSameKeyAsText && (
              <div className="flex gap-2">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                  placeholder="Enter separate Image API key..."
                  className="flex-1 h-12 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-4 text-sm text-white font-mono focus:outline-none focus:border-[#f5b800]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="px-4 h-12 rounded-xl bg-[#111114] border border-[#2c2c31] text-xs font-semibold text-zinc-200 whitespace-nowrap"
                >
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-zinc-200">Image Model Selection</div>
              <span className="px-2 py-0.5 rounded-md bg-[#221902] border border-[#c99600]/60 text-[10px] font-bold text-[#f5b800]">
                {effectiveStyle === 'tags' ? 'Tag-Based' : 'Natural Language'}
              </span>
            </div>

            <div className="space-y-1.5">
              {presetModels.map((preset) => {
                const selected = draft.activeModel === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, activeModel: preset.id })}
                    className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors ${
                      selected
                        ? 'bg-[#221902] border-[#c99600]'
                        : 'bg-[#121215] border-[#26262a] hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-4 h-4 rounded-full border-2 shrink-0 ${
                          selected ? 'border-[#f5b800] bg-[#f5b800]' : 'border-zinc-500'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className={`text-sm font-semibold truncate ${selected ? 'text-[#f5b800]' : 'text-zinc-200'}`}>
                          {preset.label}
                        </div>
                        <div className="text-[11px] text-zinc-500 truncate">{preset.id} · {preset.note}</div>
                      </div>
                    </div>
                  </button>
                );
              })}

              {customOnly.map((model) => {
                const selected = draft.activeModel === model;
                return (
                  <div
                    key={model}
                    className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border ${
                      selected ? 'bg-[#221902] border-[#c99600]' : 'bg-[#121215] border-[#26262a]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, activeModel: model })}
                      className="flex items-center gap-3 flex-1 text-left min-w-0"
                    >
                      <span
                        className={`w-4 h-4 rounded-full border-2 shrink-0 ${
                          selected ? 'border-[#f5b800] bg-[#f5b800]' : 'border-zinc-500'
                        }`}
                      />
                      <span className={`text-sm font-semibold truncate font-mono ${selected ? 'text-[#f5b800]' : 'text-zinc-200'}`}>
                        {model}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingConfirm({
                          title: 'Remove custom model?',
                          message: `Remove "${model}" from your image models list?`,
                          confirmLabel: 'Remove',
                          onConfirm: () =>
                            setDraft((prev) => ({
                              ...prev,
                              customModels: prev.customModels.filter((x) => x !== model),
                            })),
                        })
                      }
                      className="p-1 text-zinc-400 hover:text-red-400"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}

              {addingModel ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newModelInput}
                    onChange={(e) => setNewModelInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddModel()}
                    placeholder="e.g., hidream-i1-dev or pony-diffusion-v6"
                    autoFocus
                    className="flex-1 h-11 bg-[#1c1c20] border border-[#f5b800]/60 rounded-xl px-3.5 text-sm text-white font-mono focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleAddModel}
                    className="px-4 h-11 rounded-xl bg-[#f5b800] text-black text-xs font-bold"
                  >
                    Add
                  </button>
                  <button
                    type="button"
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
                  className="w-full h-11 rounded-xl bg-[#0b0b0d] border border-[#2a2a30] text-xs font-semibold text-zinc-200 hover:border-[#f5b800]/60 flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add Custom Image Model
                </button>
              )}
            </div>
          </div>

          {effectiveStyle === 'tags' && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300">Default Negative Prompt</label>
              <input
                type="text"
                value={draft.negativePrompt}
                onChange={(e) => setDraft({ ...draft, negativePrompt: e.target.value })}
                className="w-full h-11 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-3.5 text-xs text-white font-mono focus:outline-none focus:border-[#f5b800]"
              />
            </div>
          )}
        </>
      )}

      {/* My Prompt Taste & Style Preferences (beginner-friendly!) */}
      <div className="rounded-2xl bg-[#101013] border border-[#c99600]/45 p-4 space-y-3">
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-xs font-bold text-[#f5b800] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" />
              My Prompt Taste & Style Controls
            </div>
            <span className="px-2 py-0.5 rounded-md bg-[#221902] border border-[#c99600]/50 text-[10px] font-bold text-[#facc15]">
              {buildPreferencesSummary(draft.promptPreferences)}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Tell the AI what you like in plain English (or tap chips). It automatically writes expert, detailed prompts for your active model every time.
          </p>
        </div>
        <PromptPreferencesEditor
          value={draft.promptPreferences}
          onChange={(nextPrefs) => setDraft((prev) => ({ ...prev, promptPreferences: nextPrefs }))}
        />
      </div>

      {/* Global Shared Settings */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-300">Prompt Style Override</label>
          <select
            value={draft.promptStyle}
            onChange={(e) => setDraft({ ...draft, promptStyle: e.target.value as ImagePromptStyle })}
            className="w-full h-11 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
          >
            <option value="auto">Auto-detect from model profile</option>
            <option value="natural">Natural language (Krea 2, Moss, Z-Image, FLUX)</option>
            <option value="tags">Tag-based (Anima, SDXL, Chroma, Pony)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-zinc-300">Default Character Card Ratio</label>
          <select
            value={draft.aspectRatio}
            onChange={(e) => setDraft({ ...draft, aspectRatio: e.target.value as ImageAspectRatio })}
            className="w-full h-11 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-3 text-xs text-white focus:outline-none focus:border-[#f5b800]"
          >
            {(Object.keys(ASPECT_RATIO_SIZES) as ImageAspectRatio[]).map((r) => (
              <option key={r} value={r}>
                {ASPECT_RATIO_SIZES[r].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-medium text-zinc-300">Global Art Style Prefix (optional)</label>
        <input
          type="text"
          value={draft.stylePrefix}
          onChange={(e) => setDraft({ ...draft, stylePrefix: e.target.value })}
          placeholder="e.g., moody cinematic graphic novel, warm amber lighting, rich shadows"
          className="w-full h-11 bg-[#1c1c20] border border-[#2c2c31] rounded-xl px-3.5 text-xs text-white focus:outline-none focus:border-[#f5b800]"
        />
      </div>

      {(testing && testStatus) && (
        <div className="px-3.5 py-2.5 rounded-xl bg-[#16161b] border border-[#c99600]/40 text-xs text-[#facc15] flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>{testStatus}</span>
        </div>
      )}

      {testPreview && (
        <div className="p-3 rounded-xl bg-[#141417] border border-[#2c2c34] flex items-center gap-3">
          <img src={testPreview} alt="Image test preview" className="w-20 h-20 rounded-xl object-cover border border-[#f5b800]/50" />
          <div className="text-xs text-zinc-300 min-w-0">
            <div className="font-bold text-emerald-400">
              {isComfy ? 'Local ComfyUI works!' : 'Image API connected!'}
            </div>
            <div className="text-zinc-400 mt-0.5 truncate">{testStatus || draft.activeModel}</div>
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        <button
          type="button"
          onClick={handleTestImageAPI}
          disabled={testing}
          className="w-full h-11 rounded-xl bg-[#0d0d10] border border-[#2f2f36] text-xs font-semibold text-white hover:border-[#f5b800]/60 flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4 text-emerald-400" />}
          {isComfy ? 'Test ComfyUI Render' : 'Test Image API'}
        </button>

        <button
          type="button"
          onClick={handleSave}
          className="w-full h-12 rounded-xl bg-[#f5b800] text-black font-bold text-sm hover:bg-[#facc15] flex items-center justify-center gap-2"
        >
          <Save className="w-4 h-4" />
          Save Codex, ComfyUI & Image Settings
        </button>
      </div>

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
        tone="danger"
        onConfirm={() => {
          const fn = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          fn?.();
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </section>
  );
};
