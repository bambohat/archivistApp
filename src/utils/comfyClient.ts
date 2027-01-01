import type { ComfyLoraConfig, ComfyUIConfig, ComfyWorkflowNodeMap } from '../types/archive';

export interface ComfyNodeSummary {
  id: string;
  classType: string;
  title: string;
}

export interface ComfyInventory {
  unets: string[];
  checkpoints: string[];
  clips: string[];
  clipTypes: string[];
  vaes: string[];
  loras: string[];
  samplers: string[];
  schedulers: string[];
}

export interface ComfyWorkflowListItem {
  path: string;
  name: string;
  size?: number;
  modified?: number;
}

export interface ComfyWorkflowLoraInfo {
  nodeId: string;
  slotKey?: string;
  nodeTitle: string;
  name: string;
  strengthModel: number;
  strengthClip: number;
  enabled: boolean;
}

export interface ComfyWorkflowDetails {
  modelName?: string;
  loaderType?: 'unet' | 'checkpoint';
  clipName?: string;
  clipType?: string;
  vaeName?: string;
  steps?: number;
  cfg?: number;
  sampler?: string;
  scheduler?: string;
  positivePreview?: string;
  loras: ComfyWorkflowLoraInfo[];
}

export interface ComfyConnectionStatus {
  ok: boolean;
  version?: string;
  deviceName?: string;
  vramFreeGb?: number;
  vramTotalGb?: number;
  error?: string;
}

export interface ComfyWorkflowNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
}

export type ComfyWorkflowGraph = Record<string, ComfyWorkflowNode>;

const ALLOWED_RASTER_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

export function isPrivateLanHost(hostname: string): boolean {
  const h = (hostname || '').toLowerCase();
  return (
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h) ||
    h.endsWith('.local')
  );
}

export function normalizeComfyUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const hasScheme = /^https?:\/\//i.test(trimmed);
  const looksPublicTunnel = /trycloudflare\.com|ts\.net|ngrok|loca\.lt|pinggy/i.test(trimmed);
  const withScheme = hasScheme ? trimmed : looksPublicTunnel ? `https://${trimmed}` : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Enter a valid ComfyUI URL like http://127.0.0.1:8188 or https://your-tunnel.trycloudflare.com');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('ComfyUI URL must start with http:// or https://');
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

export function getPrivateLanHttpsWarning(comfyUrl: string): string | null {
  try {
    const clean = normalizeComfyUrl(comfyUrl);
    if (!clean) return null;
    const target = new URL(clean);
    if (target.protocol === 'https:' && isPrivateLanHost(target.hostname)) {
      return `ComfyUI runs on plain http:// (not https://), so ${target.origin} cannot answer over HTTPS. Use the 1-line Cloudflare Tunnel below to get a real https:// link for your phone.`;
    }
    return null;
  } catch {
    return null;
  }
}

export function getMixedContentWarning(comfyUrl: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const clean = normalizeComfyUrl(comfyUrl);
    if (!clean) return null;
    const target = new URL(clean);
    const pageHttps = window.location.protocol === 'https:';
    const isLocalhost =
      target.hostname === '127.0.0.1' ||
      target.hostname === 'localhost' ||
      target.hostname === '[::1]';
    if (pageHttps && target.protocol === 'http:' && !isLocalhost) {
      return 'Android Chrome blocks plain http:// LAN links from HTTPS websites. Run the 1-line Cloudflare Tunnel command on your PC and paste the https://....trycloudflare.com link here.';
    }
    return null;
  } catch {
    return null;
  }
}

function buildFriendlyFetchError(err: unknown, url: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'Connection timed out. Make sure ComfyUI (and your tunnel, if using one) is running.';
  }
  const lanHttps = getPrivateLanHttpsWarning(url);
  if (lanHttps) return lanHttps;
  const mixed = getMixedContentWarning(url);
  if (mixed) return mixed;
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return `Could not reach ComfyUI at ${url}. Check that ComfyUI is running with "--listen --enable-cors-header", your tunnel is still open, and firewall allows port 8188.`;
  }
  return msg;
}

export async function testComfyConnection(rawUrl: string): Promise<ComfyConnectionStatus> {
  const url = normalizeComfyUrl(rawUrl);
  if (!url) return { ok: false, error: 'Enter your ComfyUI server URL.' };

  const lanHttps = getPrivateLanHttpsWarning(url);
  if (lanHttps) return { ok: false, error: lanHttps };

  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), 7000);
  try {
    const resp = await fetch(`${url}/system_stats`, { signal: ac.signal });
    if (!resp.ok) {
      return { ok: false, error: `ComfyUI responded with HTTP ${resp.status}.` };
    }
    const data = (await resp.json().catch(() => ({}))) as {
      system?: { comfyui_version?: string };
      devices?: Array<{ name?: string; vram_free?: number; vram_total?: number }>;
    };
    const dev = data.devices?.[0];
    return {
      ok: true,
      version: data.system?.comfyui_version,
      deviceName: dev?.name,
      vramFreeGb: dev?.vram_free ? Math.round((dev.vram_free / 1024 ** 3) * 10) / 10 : undefined,
      vramTotalGb: dev?.vram_total ? Math.round((dev.vram_total / 1024 ** 3) * 10) / 10 : undefined,
    };
  } catch (err) {
    return { ok: false, error: buildFriendlyFetchError(err, url) };
  } finally {
    window.clearTimeout(timer);
  }
}

function extractStringList(nodeDef: unknown, inputKey: string): string[] {
  if (!nodeDef || typeof nodeDef !== 'object') return [];
  const input = (nodeDef as { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }).input;
  const spec = input?.required?.[inputKey] ?? input?.optional?.[inputKey];
  if (!Array.isArray(spec) || !Array.isArray(spec[0])) return [];
  return spec[0].map((v) => String(v)).filter(Boolean);
}

async function fetchModelListFallback(url: string, endpoint: string): Promise<string[]> {
  try {
    const resp = await fetch(`${url}${endpoint}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data) ? data.map((v) => String(v)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export async function fetchComfyInventory(rawUrl: string): Promise<ComfyInventory> {
  const url = normalizeComfyUrl(rawUrl);
  if (!url) throw new Error('Enter your ComfyUI server URL.');

  const unetsSet = new Set<string>();
  const ckptsSet = new Set<string>();
  const clipsSet = new Set<string>();
  const clipTypesSet = new Set<string>();
  const vaesSet = new Set<string>();
  const lorasSet = new Set<string>();
  const samplersSet = new Set<string>();
  const schedulersSet = new Set<string>();

  try {
    const infoResp = await fetch(`${url}/object_info`);
    if (infoResp.ok) {
      const info = (await infoResp.json()) as Record<string, unknown>;
      for (const s of extractStringList(info.UNETLoader, 'unet_name')) unetsSet.add(s);
      for (const s of extractStringList(info.DiffusionModelLoader, 'model_name')) unetsSet.add(s);
      for (const s of extractStringList(info.CheckpointLoaderSimple, 'ckpt_name')) ckptsSet.add(s);
      for (const s of extractStringList(info.CLIPLoader, 'clip_name')) clipsSet.add(s);
      for (const s of extractStringList(info.CLIPLoader, 'type')) clipTypesSet.add(s);
      for (const s of extractStringList(info.DualCLIPLoader, 'clip_name1')) clipsSet.add(s);
      for (const s of extractStringList(info.DualCLIPLoader, 'clip_name2')) clipsSet.add(s);
      for (const s of extractStringList(info.VAELoader, 'vae_name')) vaesSet.add(s);
      for (const s of extractStringList(info.LoraLoader, 'lora_name')) lorasSet.add(s);
      for (const s of extractStringList(info.LoraLoaderModelOnly, 'lora_name')) lorasSet.add(s);
      for (const s of extractStringList(info.KSampler, 'sampler_name')) samplersSet.add(s);
      for (const s of extractStringList(info.KSampler, 'scheduler')) schedulersSet.add(s);
    }
  } catch {
    // Fallback to lightweight /models/* routes below
  }

  // Fallback for newer ComfyUI v0.50+ endpoints if /object_info was restricted or missing entries
  if (
    unetsSet.size === 0 ||
    ckptsSet.size === 0 ||
    lorasSet.size === 0 ||
    clipsSet.size === 0 ||
    vaesSet.size === 0
  ) {
    const [dm, unet, ckpt, lora, te, clip, vae] = await Promise.all([
      unetsSet.size === 0 ? fetchModelListFallback(url, '/models/diffusion_models') : Promise.resolve([]),
      unetsSet.size === 0 ? fetchModelListFallback(url, '/models/unet') : Promise.resolve([]),
      ckptsSet.size === 0 ? fetchModelListFallback(url, '/models/checkpoints') : Promise.resolve([]),
      lorasSet.size === 0 ? fetchModelListFallback(url, '/models/loras') : Promise.resolve([]),
      clipsSet.size === 0 ? fetchModelListFallback(url, '/models/text_encoders') : Promise.resolve([]),
      clipsSet.size === 0 ? fetchModelListFallback(url, '/models/clip') : Promise.resolve([]),
      vaesSet.size === 0 ? fetchModelListFallback(url, '/models/vae') : Promise.resolve([]),
    ]);
    dm.forEach((s) => unetsSet.add(s));
    unet.forEach((s) => unetsSet.add(s));
    ckpt.forEach((s) => ckptsSet.add(s));
    lora.forEach((s) => lorasSet.add(s));
    te.forEach((s) => clipsSet.add(s));
    clip.forEach((s) => clipsSet.add(s));
    vae.forEach((s) => vaesSet.add(s));
  }

  const defaultClipTypes = ['stable_diffusion', 'sdxl', 'flux', 'qwen_image', 'lumina2', 'sd3', 'chroma'];
  const defaultSamplers = ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_2m_sde', 'dpmpp_sde', 'uni_pc', 'ddim'];
  const defaultSchedulers = ['normal', 'karras', 'simple', 'sgm_uniform', 'beta', 'exponential'];

  return {
    unets: Array.from(unetsSet).sort((a, b) => a.localeCompare(b)),
    checkpoints: Array.from(ckptsSet).sort((a, b) => a.localeCompare(b)),
    clips: Array.from(clipsSet).sort((a, b) => a.localeCompare(b)),
    clipTypes: clipTypesSet.size > 0 ? Array.from(clipTypesSet) : defaultClipTypes,
    vaes: Array.from(vaesSet).sort((a, b) => a.localeCompare(b)),
    loras: Array.from(lorasSet).sort((a, b) => a.localeCompare(b)),
    samplers: samplersSet.size > 0 ? Array.from(samplersSet) : defaultSamplers,
    schedulers: schedulersSet.size > 0 ? Array.from(schedulersSet) : defaultSchedulers,
  };
}

export async function fetchComfyWorkflowList(rawUrl: string): Promise<ComfyWorkflowListItem[]> {
  const url = normalizeComfyUrl(rawUrl);
  if (!url) throw new Error('Enter your ComfyUI server URL first.');

  const endpoints = [
    `${url}/userdata?dir=workflows/&recurse=true&full_info=true`,
    `${url}/userdata?dir=workflows/`,
    `${url}/v2/userdata?dir=workflows/`,
  ];

  let lastError = '';
  for (const endpoint of endpoints) {
    try {
      const resp = await fetch(endpoint, { cache: 'no-store' });
      if (!resp.ok) {
        lastError = `HTTP ${resp.status}`;
        continue;
      }
      const data = (await resp.json()) as unknown;
      if (!Array.isArray(data)) continue;
      const items: ComfyWorkflowListItem[] = [];
      for (const entry of data) {
        if (typeof entry === 'string') {
          if (!/\.json$/i.test(entry)) continue;
          const cleanPath = entry.startsWith('workflows/') ? entry : `workflows/${entry.replace(/^\/+/, '')}`;
          const name = cleanPath.replace(/^workflows\//i, '').replace(/\.json$/i, '');
          items.push({ path: cleanPath, name });
        } else if (entry && typeof entry === 'object') {
          const obj = entry as { path?: string; name?: string; size?: number; modified?: number; type?: string };
          if (obj.type === 'directory') continue;
          const rawPath = obj.path || obj.name || '';
          if (!rawPath || !/\.json$/i.test(rawPath)) continue;
          const cleanPath = rawPath.startsWith('workflows/') ? rawPath : `workflows/${rawPath.replace(/^\/+/, '')}`;
          const name = cleanPath.replace(/^workflows\//i, '').replace(/\.json$/i, '');
          items.push({ path: cleanPath, name, size: obj.size, modified: obj.modified });
        }
      }
      items.sort((a, b) => (b.modified || 0) - (a.modified || 0) || a.name.localeCompare(b.name));
      return items;
    } catch (err) {
      lastError = buildFriendlyFetchError(err, url);
    }
  }

  throw new Error(
    lastError
      ? `Could not list PC workflows (${lastError}). Make sure ComfyUI is running and updated.`
      : 'Could not list PC workflows from ComfyUI.'
  );
}

export async function fetchComfyWorkflowJson(rawUrl: string, workflowPath: string): Promise<string> {
  const url = normalizeComfyUrl(rawUrl);
  if (!url) throw new Error('Enter your ComfyUI server URL first.');
  const cleanPath = workflowPath.startsWith('workflows/')
    ? workflowPath
    : `workflows/${workflowPath.replace(/^\/+/, '')}`;
  const resp = await fetch(`${url}/userdata/${encodeURIComponent(cleanPath)}`, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Could not load "${cleanPath}" from ComfyUI (HTTP ${resp.status}).`);
  }
  return await resp.text();
}

export function parseComfyWorkflowJson(jsonText: string): ComfyWorkflowGraph {
  const trimmed = (jsonText || '').trim();
  if (!trimmed) throw new Error('Workflow JSON is empty.');
  const parsed = JSON.parse(trimmed) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Workflow JSON must be an object exported with ComfyUI "Save (API Format)".');
  }
  const obj = parsed as Record<string, unknown>;
  // Detect UI-format workflow (has "nodes" array & "links" array instead of API node dictionary)
  if (Array.isArray(obj.nodes) && Array.isArray(obj.links)) {
    throw new Error(
      'That is a UI workflow file. In ComfyUI, enable Dev Mode (or use File → Export API) and save in API Format.'
    );
  }
  const validEntries = Object.entries(obj).filter(
    ([, val]) => val && typeof val === 'object' && 'class_type' in (val as Record<string, unknown>) && 'inputs' in (val as Record<string, unknown>)
  );
  if (validEntries.length === 0) {
    throw new Error('No ComfyUI API nodes found. Make sure you exported using "Save (API Format)".');
  }
  return obj as ComfyWorkflowGraph;
}

export function listWorkflowNodes(graph: ComfyWorkflowGraph | null): ComfyNodeSummary[] {
  if (!graph) return [];
  return Object.entries(graph)
    .filter(([, node]) => node && typeof node === 'object' && typeof node.class_type === 'string')
    .map(([id, node]) => ({
      id,
      classType: node.class_type,
      title: node._meta?.title || node.class_type,
    }))
    .sort((a, b) => Number(a.id) - Number(b.id) || a.id.localeCompare(b.id));
}

function followLinkId(val: unknown): string | null {
  if (Array.isArray(val) && val.length >= 1 && (typeof val[0] === 'string' || typeof val[0] === 'number')) {
    return String(val[0]);
  }
  return null;
}

const DIRECT_TEXT_KEYS = ['text', 'text_positive', 'text_g', 'text_l', 'prompt', 'string', 'value', 'opt_text', 'text_input'];
const TRACE_LINK_KEYS = [
  'conditioning',
  'positive',
  'negative',
  'guider',
  'text',
  'text_positive',
  'text_g',
  'prompt',
  'string',
  'value',
  'input',
  'opt_text',
  'text_input',
  'string_a',
  'string_b',
  'text_a',
  'text_b',
  'on_true',
  'on_false',
  'switch',
  'conditioning_to',
  'conditioning_from',
  'conditioning_1',
  'conditioning_2',
];

function isTextHolderNode(clsLower: string): boolean {
  return (
    clsLower.includes('cliptextencode') ||
    clsLower.includes('textencode') ||
    clsLower.includes('prompt') ||
    clsLower.includes('primitive') ||
    clsLower.includes('string') ||
    clsLower.includes('multiline') ||
    clsLower.includes('text literal') ||
    clsLower.includes('wildcard') ||
    clsLower === 'text' ||
    clsLower.includes('text_box') ||
    clsLower.includes('easy positive') ||
    clsLower.includes('easy negative') ||
    clsLower.includes('cr text')
  );
}

function nodeHasLiteralTextInput(node: ComfyWorkflowNode): boolean {
  const inputs = node.inputs || {};
  for (const key of DIRECT_TEXT_KEYS) {
    if (key in inputs && typeof inputs[key] === 'string') return true;
  }
  return false;
}

function findUpstreamTextNode(
  graph: ComfyWorkflowGraph,
  startId: string | null,
  depth = 0,
  visited = new Set<string>()
): string | null {
  if (!startId || depth > 12 || visited.has(startId)) return null;
  visited.add(startId);
  const node = graph[startId];
  if (!node) return null;
  const cls = (node.class_type || '').toLowerCase();
  const inputs = node.inputs || {};

  // First follow linked text inputs upstream so PrimitiveString / CR Prompt Text / Wildcard sources win over wrapper nodes!
  for (const linkKey of ['text', 'text_positive', 'text_g', 'prompt', 'string', 'value', 'opt_text', 'text_input']) {
    const linked = followLinkId(inputs[linkKey]);
    if (linked) {
      const upstream = findUpstreamTextNode(graph, linked, depth + 1, visited);
      if (upstream) return upstream;
    }
  }

  // If this node itself holds a literal string in a text/prompt/string field, return it
  if (isTextHolderNode(cls) && nodeHasLiteralTextInput(node)) {
    return startId;
  }

  // Otherwise keep traversing conditioning / guider / switch links upstream
  for (const key of TRACE_LINK_KEYS) {
    const linked = followLinkId(inputs[key]);
    if (linked) {
      const found = findUpstreamTextNode(graph, linked, depth + 1, visited);
      if (found) return found;
    }
  }

  // Also fallback to returning a CLIPTextEncode/prompt node even if its text was a link we couldn't resolve
  if (isTextHolderNode(cls) && ('text' in inputs || 'text_g' in inputs || 'prompt' in inputs || 'string' in inputs)) {
    return startId;
  }
  return null;
}

export function autoMapComfyWorkflow(graph: ComfyWorkflowGraph): ComfyWorkflowNodeMap {
  const entries = Object.entries(graph);
  const map: ComfyWorkflowNodeMap = { loraNodeIds: [] };

  // Sampler detection
  for (const [id, node] of entries) {
    const cls = (node.class_type || '').toLowerCase();
    if (
      !map.samplerNodeId &&
      (cls === 'ksampler' || cls === 'ksampleradvanced' || cls.includes('samplercustom') || cls.includes('ksampler'))
    ) {
      map.samplerNodeId = id;
    }
    if (!map.modelNodeId) {
      if (cls === 'unetloader' || cls === 'unetloadergguf' || typeof node.inputs?.unet_name === 'string') {
        map.modelNodeId = id;
        map.modelField = 'unet_name';
      } else if (cls === 'checkpointloadersimple' || typeof node.inputs?.ckpt_name === 'string') {
        map.modelNodeId = id;
        map.modelField = 'ckpt_name';
      }
    }
    if (
      !map.latentNodeId &&
      (cls === 'emptylatentimage' ||
        cls === 'emptysd3latentimage' ||
        cls === 'emptyfluxlatentimage' ||
        (cls.includes('latentimage') && typeof node.inputs?.width === 'number' && typeof node.inputs?.height === 'number'))
    ) {
      map.latentNodeId = id;
    }
    if (cls.includes('loraloader') || cls === 'power lora loader (rgthree)') {
      map.loraNodeIds!.push(id);
    }
    if (!map.saveNodeId && (cls === 'saveimage' || cls === 'previewimage' || cls === 'saveimageextended' || cls === 'image save')) {
      map.saveNodeId = id;
    }
  }

  // Positive / Negative prompt detection via sampler upstream tracing first (including guider chains!)
  if (map.samplerNodeId && graph[map.samplerNodeId]) {
    const sInputs = graph[map.samplerNodeId].inputs || {};
    const posStart = followLinkId(sInputs.positive) || followLinkId(sInputs.guider) || followLinkId(sInputs.conditioning);
    const negStart = followLinkId(sInputs.negative);
    const tracedPos = findUpstreamTextNode(graph, posStart);
    const tracedNeg = findUpstreamTextNode(graph, negStart);
    if (tracedPos) map.positiveNodeId = tracedPos;
    if (tracedNeg && tracedNeg !== tracedPos) map.negativeNodeId = tracedNeg;
  }

  // Check standalone BasicGuider / CFGGuider nodes if sampler tracing missed positive/negative
  if (!map.positiveNodeId || !map.negativeNodeId) {
    for (const [, node] of entries) {
      const cls = (node.class_type || '').toLowerCase();
      if (!cls.includes('guider')) continue;
      if (!map.positiveNodeId) {
        const traced = findUpstreamTextNode(graph, followLinkId(node.inputs?.conditioning) || followLinkId(node.inputs?.positive));
        if (traced) map.positiveNodeId = traced;
      }
      if (!map.negativeNodeId) {
        const traced = findUpstreamTextNode(graph, followLinkId(node.inputs?.negative));
        if (traced && traced !== map.positiveNodeId) map.negativeNodeId = traced;
      }
    }
  }

  // Fallback by node titles / any text-holder nodes with literal strings
  if (!map.positiveNodeId || !map.negativeNodeId) {
    const textNodes = entries.filter(([, node]) => {
      const cls = (node.class_type || '').toLowerCase();
      return isTextHolderNode(cls) && nodeHasLiteralTextInput(node);
    });
    for (const [id, node] of textNodes) {
      const title = (node._meta?.title || '').toLowerCase();
      const val = String(node.inputs?.text ?? node.inputs?.text_g ?? node.inputs?.prompt ?? node.inputs?.string ?? node.inputs?.value ?? '').toLowerCase();
      if (
        !map.negativeNodeId &&
        id !== map.positiveNodeId &&
        (title.includes('neg') || /bad anatomy|worst quality|blurry|extra fingers/.test(val))
      ) {
        map.negativeNodeId = id;
      } else if (
        !map.positiveNodeId &&
        id !== map.negativeNodeId &&
        (title.includes('pos') || !title.includes('neg'))
      ) {
        map.positiveNodeId = id;
      }
    }
    if (!map.positiveNodeId && textNodes[0]) map.positiveNodeId = textNodes[0][0];
    if (!map.negativeNodeId && textNodes[1] && textNodes[1][0] !== map.positiveNodeId) {
      map.negativeNodeId = textNodes[1][0];
    }
  }

  return map;
}

export function extractWorkflowDetails(graph: ComfyWorkflowGraph | null): ComfyWorkflowDetails {
  const details: ComfyWorkflowDetails = { loras: [] };
  if (!graph) return details;

  const map = autoMapComfyWorkflow(graph);
  if (map.modelNodeId && graph[map.modelNodeId]) {
    const mIn = graph[map.modelNodeId].inputs || {};
    if (typeof mIn.unet_name === 'string' && mIn.unet_name) {
      details.modelName = mIn.unet_name;
      details.loaderType = 'unet';
    } else if (typeof mIn.ckpt_name === 'string' && mIn.ckpt_name) {
      details.modelName = mIn.ckpt_name;
      details.loaderType = 'checkpoint';
    }
  }

  if (map.samplerNodeId && graph[map.samplerNodeId]) {
    const sIn = graph[map.samplerNodeId].inputs || {};
    if (typeof sIn.steps === 'number') details.steps = sIn.steps;
    if (typeof sIn.cfg === 'number') details.cfg = sIn.cfg;
    if (typeof sIn.sampler_name === 'string') details.sampler = sIn.sampler_name;
    if (typeof sIn.scheduler === 'string') details.scheduler = sIn.scheduler;
  }

  if (map.positiveNodeId && graph[map.positiveNodeId]) {
    const pIn = graph[map.positiveNodeId].inputs || {};
    for (const k of ['text', 'text_positive', 'text_g', 'prompt', 'string', 'value']) {
      if (typeof pIn[k] === 'string' && (pIn[k] as string).trim()) {
        details.positivePreview = (pIn[k] as string).trim().slice(0, 140);
        break;
      }
    }
  }

  for (const [id, node] of Object.entries(graph)) {
    if (!node || typeof node !== 'object') continue;
    const cls = (node.class_type || '').toLowerCase();
    const inputs = node.inputs || {};
    const title = node._meta?.title || node.class_type;

    if (!details.clipName && (cls === 'cliploader' || cls === 'dualcliploader' || cls.includes('cliploader'))) {
      if (typeof inputs.clip_name === 'string' && inputs.clip_name) details.clipName = inputs.clip_name;
      else if (typeof inputs.clip_name1 === 'string' && inputs.clip_name1) details.clipName = inputs.clip_name1;
      if (typeof inputs.type === 'string' && inputs.type) details.clipType = inputs.type;
    }

    if (!details.vaeName && cls.includes('vaeloader') && typeof inputs.vae_name === 'string' && inputs.vae_name) {
      details.vaeName = inputs.vae_name;
    }

    if (cls === 'power lora loader (rgthree)') {
      for (const [key, val] of Object.entries(inputs)) {
        if (!key.toLowerCase().startsWith('lora_') || !val || typeof val !== 'object') continue;
        const slot = val as { on?: boolean; lora?: string; strength?: number; strengthTwo?: number };
        if (typeof slot.lora === 'string' && slot.lora && slot.lora.toLowerCase() !== 'none') {
          const sm = Number.isFinite(Number(slot.strength)) ? Number(slot.strength) : 1;
          const sc = Number.isFinite(Number(slot.strengthTwo)) ? Number(slot.strengthTwo) : sm;
          details.loras.push({
            nodeId: id,
            slotKey: key,
            nodeTitle: title,
            name: slot.lora,
            strengthModel: sm,
            strengthClip: sc,
            enabled: slot.on !== false && (sm !== 0 || sc !== 0),
          });
        }
      }
    } else if (cls.includes('loraloader') && typeof inputs.lora_name === 'string' && inputs.lora_name) {
      const sm = Number.isFinite(Number(inputs.strength_model)) ? Number(inputs.strength_model) : 1;
      const sc = Number.isFinite(Number(inputs.strength_clip)) ? Number(inputs.strength_clip) : sm;
      details.loras.push({
        nodeId: id,
        nodeTitle: title,
        name: inputs.lora_name,
        strengthModel: sm,
        strengthClip: sc,
        enabled: sm !== 0 || sc !== 0,
      });
    }
  }

  return details;
}

export function buildDefaultComfyWorkflow(params: {
  config: ComfyUIConfig;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  seed: number;
}): ComfyWorkflowGraph {
  const { config, prompt, negativePrompt, width, height, seed } = params;
  const activeLoras: ComfyLoraConfig[] = (config.loras || []).filter(
    (l) => l.enabled && l.name && l.name.trim()
  );

  const isUnet =
    config.loaderType === 'unet' ||
    (config.loaderType === 'auto' &&
      /anima|krea|moss|zimage|z-image|flux|gguf/i.test(config.modelName));

  const graph: ComfyWorkflowGraph = {};

  if (isUnet) {
    graph['1'] = {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: config.modelName,
        weight_dtype: 'default',
      },
      _meta: { title: 'Load Diffusion Model (UNET)' },
    };
    graph['10'] = {
      class_type: 'CLIPLoader',
      inputs: {
        clip_name: (config.clipName || '').trim() || 'qwen_2.5_vl_7b_fp8_scaled.safetensors',
        type: (config.clipType || '').trim() || 'stable_diffusion',
      },
      _meta: { title: 'Load CLIP' },
    };
    graph['11'] = {
      class_type: 'VAELoader',
      inputs: {
        vae_name: (config.vaeName || '').trim() || 'ae.safetensors',
      },
      _meta: { title: 'Load VAE' },
    };
  } else {
    graph['1'] = {
      class_type: 'CheckpointLoaderSimple',
      inputs: {
        ckpt_name: config.modelName,
      },
      _meta: { title: 'Load Checkpoint' },
    };
  }

  let modelRef: [string, number] = ['1', 0];
  let clipRef: [string, number] = isUnet ? ['10', 0] : ['1', 1];
  const vaeRef: [string, number] = isUnet ? ['11', 0] : ['1', 2];

  activeLoras.forEach((lora, idx) => {
    const nodeId = String(20 + idx);
    graph[nodeId] = {
      class_type: 'LoraLoader',
      inputs: {
        model: modelRef,
        clip: clipRef,
        lora_name: lora.name,
        strength_model: lora.strengthModel,
        strength_clip: lora.strengthClip,
      },
      _meta: { title: `LoRA ${idx + 1}: ${lora.name}` },
    };
    modelRef = [nodeId, 0];
    clipRef = [nodeId, 1];
  });

  graph['2'] = {
    class_type: 'CLIPTextEncode',
    inputs: { text: prompt, clip: clipRef },
    _meta: { title: 'Positive Prompt' },
  };
  graph['3'] = {
    class_type: 'CLIPTextEncode',
    inputs: { text: negativePrompt || '', clip: clipRef },
    _meta: { title: 'Negative Prompt' },
  };
  graph['4'] = {
    class_type: isUnet ? 'EmptySD3LatentImage' : 'EmptyLatentImage',
    inputs: { width, height, batch_size: 1 },
    _meta: { title: 'Empty Latent Image' },
  };
  graph['5'] = {
    class_type: 'KSampler',
    inputs: {
      model: modelRef,
      positive: ['2', 0],
      negative: ['3', 0],
      latent_image: ['4', 0],
      seed,
      steps: Math.max(1, Math.min(80, Math.round(config.steps || 24))),
      cfg: Math.max(1, Math.min(20, Number(config.cfg || 4.5))),
      sampler_name: config.sampler || 'euler',
      scheduler: config.scheduler || 'normal',
      denoise: 1,
    },
    _meta: { title: 'KSampler' },
  };
  graph['6'] = {
    class_type: 'VAEDecode',
    inputs: { samples: ['5', 0], vae: vaeRef },
    _meta: { title: 'VAE Decode' },
  };
  graph['7'] = {
    class_type: 'SaveImage',
    inputs: { images: ['6', 0], filename_prefix: 'ArchivistCodex' },
    _meta: { title: 'Save Image' },
  };

  return graph;
}

export function applyOverridesToWorkflow(
  rawGraph: ComfyWorkflowGraph,
  nodeMap: ComfyWorkflowNodeMap,
  params: {
    config: ComfyUIConfig;
    prompt: string;
    negativePrompt: string;
    width: number;
    height: number;
    seed: number;
  }
): ComfyWorkflowGraph {
  const graph = JSON.parse(JSON.stringify(rawGraph)) as ComfyWorkflowGraph;
  const detected = autoMapComfyWorkflow(graph);
  const map: ComfyWorkflowNodeMap = {
    positiveNodeId: nodeMap.positiveNodeId || detected.positiveNodeId,
    negativeNodeId: nodeMap.negativeNodeId || detected.negativeNodeId,
    modelNodeId: nodeMap.modelNodeId || detected.modelNodeId,
    modelField: nodeMap.modelField || detected.modelField,
    samplerNodeId: nodeMap.samplerNodeId || detected.samplerNodeId,
    latentNodeId: nodeMap.latentNodeId || detected.latentNodeId,
    loraNodeIds: nodeMap.loraNodeIds?.length ? nodeMap.loraNodeIds : detected.loraNodeIds,
    saveNodeId: nodeMap.saveNodeId || detected.saveNodeId,
  };

  const setTextOnNode = (id: string | undefined, value: string, visited = new Set<string>()): string | null => {
    if (!id || !graph[id] || visited.has(id)) return null;
    visited.add(id);
    const inputs = graph[id].inputs || {};

    // First try direct string fields on this node
    for (const key of ['text', 'text_positive', 'prompt', 'string', 'value', 'opt_text', 'text_input']) {
      if (key in inputs && typeof inputs[key] === 'string') {
        inputs[key] = value;
        return id;
      }
    }
    if ('text_g' in inputs && typeof inputs.text_g === 'string') {
      inputs.text_g = value;
      if ('text_l' in inputs && typeof inputs.text_l === 'string') inputs.text_l = value;
      return id;
    }

    // If the text field is LINKED to another node (e.g. PrimitiveString / CR Prompt Text), trace upstream and write there!
    for (const key of ['text', 'text_positive', 'text_g', 'prompt', 'string', 'value', 'opt_text', 'text_input']) {
      const linked = followLinkId(inputs[key]);
      if (linked) {
        const hit = setTextOnNode(linked, value, visited);
        if (hit) return hit;
      }
    }

    // Last resort: if this node has a text/prompt/string input slot pointing nowhere resolvable, override the slot directly
    for (const key of ['text', 'text_positive', 'prompt', 'string']) {
      if (key in inputs) {
        inputs[key] = value;
        return id;
      }
    }
    return null;
  };

  const injectedPositiveNode = setTextOnNode(map.positiveNodeId, params.prompt);
  setTextOnNode(map.negativeNodeId, params.negativePrompt);
  (graph as ComfyWorkflowGraph & { __archivistPositiveNodeId?: string | null }).__archivistPositiveNodeId = injectedPositiveNode;

  const exactMode = params.config.workflowOverrideMode === 'exact';

  if (map.latentNodeId && graph[map.latentNodeId]) {
    const inputs = graph[map.latentNodeId].inputs;
    if ('width' in inputs && typeof inputs.width === 'number') inputs.width = params.width;
    if ('height' in inputs && typeof inputs.height === 'number') inputs.height = params.height;
    if ('batch_size' in inputs) inputs.batch_size = 1;
  }

  if (map.samplerNodeId && graph[map.samplerNodeId]) {
    const inputs = graph[map.samplerNodeId].inputs;
    if ('seed' in inputs && typeof inputs.seed === 'number') inputs.seed = params.seed;
    if ('noise_seed' in inputs && typeof inputs.noise_seed === 'number') inputs.noise_seed = params.seed;
    if (!exactMode) {
      if ('steps' in inputs && typeof inputs.steps === 'number') inputs.steps = Math.round(params.config.steps || inputs.steps);
      if ('cfg' in inputs && typeof inputs.cfg === 'number') inputs.cfg = Number(params.config.cfg || inputs.cfg);
      if ('sampler_name' in inputs && params.config.sampler) inputs.sampler_name = params.config.sampler;
      if ('scheduler' in inputs && params.config.scheduler) inputs.scheduler = params.config.scheduler;
    }
  }

  if (!exactMode) {
    if (map.modelNodeId && graph[map.modelNodeId] && params.config.modelName) {
      const inputs = graph[map.modelNodeId].inputs;
      if (map.modelField && map.modelField in inputs) {
        inputs[map.modelField] = params.config.modelName;
      } else if ('unet_name' in inputs) {
        inputs.unet_name = params.config.modelName;
      } else if ('ckpt_name' in inputs) {
        inputs.ckpt_name = params.config.modelName;
      }
    }

    // Inject LoRA overrides into existing LoraLoader / Power Lora Loader (rgthree) nodes when user configured a stack
    const stackLoras = params.config.loras || [];
    const enabledLoras = stackLoras.filter((l) => l.enabled && l.name);
    if (stackLoras.length > 0 && map.loraNodeIds && map.loraNodeIds.length > 0) {
      let cursor = 0;
      map.loraNodeIds.forEach((nodeId) => {
        const node = graph[nodeId];
        if (!node) return;
        const cls = (node.class_type || '').toLowerCase();
        if (cls === 'power lora loader (rgthree)') {
          Object.entries(node.inputs).forEach(([key, val]) => {
            if (!key.toLowerCase().startsWith('lora_') || !val || typeof val !== 'object') return;
            const slot = val as { on?: boolean; lora?: string; strength?: number; strengthTwo?: number };
            const nextLora = enabledLoras[cursor++];
            if (nextLora) {
              slot.on = true;
              slot.lora = nextLora.name;
              slot.strength = nextLora.strengthModel;
              if ('strengthTwo' in slot) slot.strengthTwo = nextLora.strengthClip;
            } else {
              slot.on = false;
              slot.strength = 0;
            }
          });
        } else {
          const lora = enabledLoras[cursor++];
          if (lora && 'lora_name' in node.inputs) {
            node.inputs.lora_name = lora.name;
            if ('strength_model' in node.inputs) node.inputs.strength_model = lora.strengthModel;
            if ('strength_clip' in node.inputs) node.inputs.strength_clip = lora.strengthClip;
          } else if (!lora && 'strength_model' in node.inputs) {
            node.inputs.strength_model = 0;
            if ('strength_clip' in node.inputs) node.inputs.strength_clip = 0;
          }
        }
      });
    }
  }

  // Also randomize any standalone RandomNoise nodes if seedMode === 'random'
  if (params.config.seedMode === 'random') {
    Object.values(graph).forEach((node) => {
      if (node.class_type === 'RandomNoise' && 'noise_seed' in node.inputs && typeof node.inputs.noise_seed === 'number') {
        node.inputs.noise_seed = params.seed;
      }
    });
  }

  return graph;
}

export async function interruptComfyQueue(rawUrl: string): Promise<void> {
  try {
    const url = normalizeComfyUrl(rawUrl);
    if (!url) return;
    await fetch(`${url}/interrupt`, { method: 'POST' });
  } catch {
    // ignore interrupt failures
  }
}

const RASTER_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

function sniffRasterMimeFromBytes(bytes: Uint8Array, filenameHint = ''): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // Explicitly reject SVG/HTML/XML payloads
  const headText = new TextDecoder().decode(bytes.slice(0, 64)).trimStart().toLowerCase();
  if (headText.startsWith('<svg') || headText.startsWith('<?xml') || headText.startsWith('<!doctype') || headText.startsWith('<html')) {
    return null;
  }
  const extMatch = filenameHint.toLowerCase().match(RASTER_EXT_RE);
  if (extMatch) {
    const ext = extMatch[1];
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
  }
  return null;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function blobToCompressedDataUrl(
  rawBlob: Blob,
  filenameHint = '',
  maxDim = 1024,
  quality = 0.86
): Promise<string> {
  if (rawBlob.size === 0 || rawBlob.size > 20 * 1024 * 1024) {
    throw new Error('ComfyUI image size exceeds the 20 MB limit.');
  }
  const buf = await rawBlob.arrayBuffer();
  const headerBytes = new Uint8Array(buf.slice(0, 64));
  const rawMime = (rawBlob.type || '').toLowerCase().split(';')[0].trim();
  if (rawMime.includes('svg') || rawMime.includes('html') || rawMime.includes('xml')) {
    throw new Error(`ComfyUI returned unsupported non-image content (${rawMime}).`);
  }
  const sniffedMime = sniffRasterMimeFromBytes(headerBytes, filenameHint);
  const resolvedMime = sniffedMime || (ALLOWED_RASTER_MIME.has(rawMime) ? (rawMime === 'image/jpg' ? 'image/jpeg' : rawMime) : '');
  if (!resolvedMime) {
    throw new Error(`ComfyUI returned unsupported image format (${rawMime || 'unknown'}).`);
  }

  const typedBlob = rawBlob.type === resolvedMime ? rawBlob : new Blob([buf], { type: resolvedMime });
  const fallbackDataUrl = `data:${resolvedMime};base64,${arrayBufferToBase64(buf)}`;

  const objUrl = URL.createObjectURL(typedBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode-error'));
      el.src = objUrl;
    });
    let { width, height } = img;
    if (width <= 0 || height <= 0) {
      throw new Error('decode-error');
    }
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallbackDataUrl;
    ctx.drawImage(img, 0, 0, width, height);
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp.startsWith('data:image/webp')) return webp;
    const jpeg = canvas.toDataURL('image/jpeg', quality);
    if (jpeg.startsWith('data:image/jpeg')) return jpeg;
    return fallbackDataUrl;
  } catch {
    // If canvas compression fails on mobile Chrome, keep valid raster bytes directly if reasonably sized
    if (buf.byteLength <= 6 * 1024 * 1024) {
      return fallbackDataUrl;
    }
    throw new Error('Could not decode or compress ComfyUI image.');
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runComfyGeneration(params: {
  config: ComfyUIConfig;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  signal?: AbortSignal;
  onStatus?: (status: string) => void;
}): Promise<{ imageDataUrl: string; seed: number; model: string; positiveNodeId?: string; promptWordCount: number }> {
  const { config, prompt, negativePrompt, width, height, signal, onStatus } = params;
  const cleanPrompt = (prompt || '').trim();
  if (!cleanPrompt) {
    throw new Error('This card/panel has an empty prompt. Edit it or tap Upgrade first.');
  }
  const promptWordCount = cleanPrompt.split(/\s+/).filter(Boolean).length;
  const url = normalizeComfyUrl(config.url);
  if (!url) throw new Error('Set your ComfyUI URL in Settings first.');
  const mixed = getMixedContentWarning(url);
  if (mixed) throw new Error(mixed);

  const seed =
    config.seedMode === 'fixed'
      ? Math.max(0, Math.floor(config.fixedSeed || 0))
      : Math.floor(Math.random() * 2_000_000_000);

  let workflow: ComfyWorkflowGraph;
  let injectedPositiveNodeId: string | undefined;
  if (config.workflowJson && config.workflowJson.trim()) {
    const parsed = parseComfyWorkflowJson(config.workflowJson);
    const applied = applyOverridesToWorkflow(parsed, config.nodeMap || {}, {
      config,
      prompt: cleanPrompt,
      negativePrompt,
      width,
      height,
      seed,
    });
    const metaHolder = applied as ComfyWorkflowGraph & { __archivistPositiveNodeId?: string | null };
    injectedPositiveNodeId = metaHolder.__archivistPositiveNodeId || undefined;
    delete metaHolder.__archivistPositiveNodeId;
    workflow = applied;
    if (!injectedPositiveNodeId) {
      throw new Error(
        'Could not find the Positive Prompt node in your custom ComfyUI workflow JSON. Open Settings -> Custom Workflow JSON and select your Positive Prompt node so prompts are actually sent.'
      );
    }
  } else {
    const isUnet =
      config.loaderType === 'unet' ||
      (config.loaderType === 'auto' &&
        /anima|krea|moss|zimage|z-image|flux|gguf/i.test(config.modelName));
    if (isUnet && !(config.clipName || '').trim()) {
      throw new Error(
        'Pick a CLIP / Text Encoder from your PC list under "Built-in Workflow CLIP & VAE" in Settings before rendering.'
      );
    }
    if (isUnet && !(config.vaeName || '').trim()) {
      throw new Error(
        'Pick a VAE from your PC list under "Built-in Workflow CLIP & VAE" in Settings before rendering.'
      );
    }
    workflow = buildDefaultComfyWorkflow({
      config,
      prompt: cleanPrompt,
      negativePrompt,
      width,
      height,
      seed,
    });
    injectedPositiveNodeId = '2';
  }

  const clientId = `archivist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  onStatus?.('Sending to ComfyUI...');

  let promptId = '';
  try {
    const resp = await fetch(`${url}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      prompt_id?: string;
      error?: { message?: string; details?: string } | string;
      node_errors?: Record<
        string,
        {
          class_type?: string;
          errors?: Array<{
            message?: string;
            details?: string;
            extra_info?: { input_name?: string; received_value?: unknown };
          }>;
        }
      >;
    };
    if (!resp.ok || !data.prompt_id) {
      const nodeErrList = Object.entries(data.node_errors || {})
        .flatMap(([nodeId, info]) => {
          const nodeLabel = info.class_type || workflow[nodeId]?.class_type || `Node ${nodeId}`;
          return (info.errors || []).map((e) => {
            const inputName = e.extra_info?.input_name;
            const recVal = e.extra_info?.received_value;
            const detailPart =
              inputName && recVal !== undefined
                ? `${inputName}="${String(recVal)}" not installed`
                : e.message || e.details || 'error';
            return `${nodeLabel} (#${nodeId}): ${detailPart}`;
          });
        })
        .slice(0, 2);
      const errMsg =
        typeof data.error === 'string'
          ? data.error
          : data.error?.message || data.error?.details || '';
      const combined = [errMsg, ...nodeErrList].filter(Boolean).join(' · ');
      throw new Error(
        combined
          ? `ComfyUI rejected workflow: ${combined}`
          : `ComfyUI error (HTTP ${resp.status}). For UNET models like Anima/Krea2/Moss, pick matching CLIP/VAE above or import your API-format workflow JSON in Settings.`
      );
    }
    promptId = data.prompt_id;
  } catch (err) {
    throw new Error(buildFriendlyFetchError(err, url));
  }

  onStatus?.('Queued in ComfyUI...');

  // Poll history until complete (up to 4 minutes for upscaled pro workflows)
  const startedAt = Date.now();
  const maxWaitMs = 240_000;
  let outputImage: { filename: string; subfolder: string; type: string } | null = null;
  let consecutivePollErrors = 0;
  let emptyCompletedRetries = 0;

  type ComfyOutputItem = { filename?: string; subfolder?: string; type?: string };
  type ComfyHistoryEntry = {
    status?: {
      completed?: boolean;
      status_str?: string;
      messages?: Array<[string, Record<string, unknown>]>;
    };
    outputs?: Record<string, Record<string, unknown>>;
  };

  const extractCandidatesFromOutputs = (
    outputs: Record<string, Record<string, unknown>>,
    preferredSaveId?: string
  ) => {
    const allKeys = Object.keys(outputs);
    const outputKeys =
      preferredSaveId && outputs[preferredSaveId]
        ? [preferredSaveId, ...allKeys.filter((k) => k !== preferredSaveId)]
        : [...allKeys].reverse();

    const candidates: Array<{ filename: string; subfolder: string; type: string; preferred: boolean }> = [];
    const pushList = (list: unknown, preferred: boolean) => {
      if (!Array.isArray(list)) return;
      for (const rawItem of list) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const im = rawItem as ComfyOutputItem;
        if (!im.filename || typeof im.filename !== 'string') continue;
        candidates.push({
          filename: im.filename,
          subfolder: typeof im.subfolder === 'string' ? im.subfolder : '',
          type: typeof im.type === 'string' && im.type ? im.type : 'output',
          preferred,
        });
      }
    };

    for (const nodeId of outputKeys) {
      const nodeOut = outputs[nodeId];
      if (!nodeOut || typeof nodeOut !== 'object') continue;
      const isPref = nodeId === preferredSaveId;
      for (const val of Object.values(nodeOut)) {
        if (Array.isArray(val)) {
          pushList(val, isPref);
        } else if (val && typeof val === 'object') {
          for (const nestedVal of Object.values(val as Record<string, unknown>)) {
            if (Array.isArray(nestedVal)) pushList(nestedVal, isPref);
          }
        }
      }
    }
    return candidates;
  };

  while (Date.now() - startedAt < maxWaitMs) {
    if (signal?.aborted) {
      await interruptComfyQueue(url);
      throw new DOMException('Aborted', 'AbortError');
    }
    await sleep(emptyCompletedRetries > 0 ? 1200 : 950, signal);

    try {
      const bust = `_t=${Date.now()}`;
      const histResp = await fetch(`${url}/history/${encodeURIComponent(promptId)}?${bust}`, {
        signal,
        cache: 'no-store',
      });
      if (histResp.ok) {
        consecutivePollErrors = 0;
        const hist = (await histResp.json()) as Record<string, ComfyHistoryEntry>;
        let entry: ComfyHistoryEntry | undefined = hist[promptId];

        // Fallback to recent history list if single-id route lagged behind or returned empty
        if (!entry || ((entry.status?.completed || entry.status?.status_str === 'success') && Object.keys(entry.outputs || {}).length === 0)) {
          const recentResp = await fetch(`${url}/history?max_items=5&${bust}`, {
            signal,
            cache: 'no-store',
          }).catch(() => null);
          if (recentResp && recentResp.ok) {
            const recent = (await recentResp.json().catch(() => ({}))) as Record<string, ComfyHistoryEntry>;
            if (recent[promptId]) {
              entry = recent[promptId];
            }
          }
        }

        if (entry) {
          const messages = entry.status?.messages || [];
          if (entry.status?.status_str === 'error') {
            const errTuple = messages.find((m) => m[0] === 'execution_error');
            const detail = errTuple?.[1]?.exception_message;
            throw new Error(
              detail
                ? `ComfyUI execution failed: ${String(detail)}`
                : 'ComfyUI execution failed. Check the ComfyUI console for details.'
            );
          }
          if (messages.some((m) => m[0] === 'execution_interrupted')) {
            throw new Error('ComfyUI execution was cancelled or interrupted on your PC.');
          }

          const outputs = entry.outputs || {};
          const preferredSaveId = config.nodeMap?.saveNodeId;
          const allCandidates = extractCandidatesFromOutputs(outputs, preferredSaveId);

          if (allCandidates.length > 0) {
            // Priority: preferred node raster 'output' -> any raster 'output' -> preferred temp -> any raster -> first candidate
            const chosen =
              allCandidates.find((c) => c.preferred && c.type === 'output' && RASTER_EXT_RE.test(c.filename)) ||
              allCandidates.find((c) => c.type === 'output' && RASTER_EXT_RE.test(c.filename)) ||
              allCandidates.find((c) => c.preferred && RASTER_EXT_RE.test(c.filename)) ||
              allCandidates.find((c) => RASTER_EXT_RE.test(c.filename)) ||
              allCandidates[0];
            outputImage = {
              filename: chosen.filename,
              subfolder: chosen.subfolder,
              type: chosen.type,
            };
            break;
          }

          if (entry.status?.completed === true || entry.status?.status_str === 'success') {
            emptyCompletedRetries++;
            onStatus?.(`Waiting for ComfyUI output (${emptyCompletedRetries}/5)...`);
            if (emptyCompletedRetries >= 5) {
              const outKeys = Object.keys(outputs);
              const msgNames = messages.map((m) => m[0]).join(', ');
              const diag = [
                outKeys.length ? `output nodes: [${outKeys.join(', ')}]` : 'outputs: empty',
                msgNames ? `events: [${msgNames}]` : '',
              ]
                .filter(Boolean)
                .join(' · ');
              throw new Error(
                `ComfyUI finished the workflow, but returned no saved image (${diag}). Make sure your workflow connects VAE Decode → SaveImage (and check the ComfyUI console for errors).`
              );
            }
            continue;
          }
        }
      } else if (histResp.status >= 500) {
        consecutivePollErrors++;
        if (consecutivePollErrors >= 6) {
          throw new Error(`ComfyUI tunnel returned HTTP ${histResp.status} while polling status.`);
        }
      }

      // Friendly queue status hint
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      const qResp = await fetch(`${url}/queue?${bust}`, { signal, cache: 'no-store' }).catch(() => null);
      if (qResp && qResp.ok) {
        const q = (await qResp.json()) as {
          queue_running?: unknown[];
          queue_pending?: unknown[];
        };
        const running = q.queue_running?.length || 0;
        const pending = q.queue_pending?.length || 0;
        if (running > 0) onStatus?.(`Rendering on ComfyUI (${elapsedSec}s)...`);
        else if (pending > 0) onStatus?.(`Queued (${pending} waiting · ${elapsedSec}s)...`);
        else onStatus?.(`Processing (${elapsedSec}s)...`);
      } else {
        onStatus?.(`Rendering (${elapsedSec}s)...`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        await interruptComfyQueue(url);
        throw err;
      }
      if (
        err instanceof Error &&
        (err.message.startsWith('ComfyUI execution failed') ||
          err.message.startsWith('ComfyUI execution was cancelled') ||
          err.message.startsWith('ComfyUI finished the workflow') ||
          err.message.startsWith('ComfyUI tunnel returned'))
      ) {
        throw err;
      }
      consecutivePollErrors++;
      if (consecutivePollErrors >= 6) {
        throw new Error(buildFriendlyFetchError(err, url));
      }
    }
  }

  if (!outputImage) {
    throw new Error('Timed out waiting for ComfyUI to finish rendering.');
  }

  onStatus?.('Downloading & saving offline...');
  const paramsQs = new URLSearchParams({
    filename: outputImage.filename,
    subfolder: outputImage.subfolder,
    type: outputImage.type,
    _t: String(Date.now()),
  });
  const imgResp = await fetch(`${url}/view?${paramsQs.toString()}`, {
    signal,
    cache: 'no-store',
  });
  if (!imgResp.ok) {
    throw new Error(`Could not fetch generated image from ComfyUI (HTTP ${imgResp.status}).`);
  }
  const blob = await imgResp.blob();
  const imageDataUrl = await blobToCompressedDataUrl(blob, outputImage.filename, 1024, 0.86);

  return {
    imageDataUrl,
    seed,
    model: config.modelName || 'ComfyUI',
    positiveNodeId: injectedPositiveNodeId,
    promptWordCount,
  };
}
