import type {
  CodexButtonPlacement,
  CodexEntry,
  CodexScene,
  ComfyUIConfig,
  ImageAIProviderType,
  ImageAISettings,
  ImageAspectRatio,
  ImageModelProfileId,
  ImagePromptStyle,
  PromptArtStylePreset,
  PromptPreferences,
  PromptQualityPreset,
  PromptRatingLevel,
} from '../types/archive';

export interface ImageModelPreset {
  id: string;
  label: string;
  provider: ImageAIProviderType;
  style: 'natural' | 'tags';
  note: string;
}

export interface ModelPromptProfile {
  id: Exclude<ImageModelProfileId, 'auto'>;
  label: string;
  shortLabel: string;
  syntax: 'tags' | 'natural' | 'hybrid';
  promptStyle: 'tags' | 'natural';
  defaultSteps: number;
  defaultCfg: number;
  defaultSampler: string;
  defaultScheduler: string;
  defaultLoaderType: 'unet' | 'checkpoint';
  defaultNegative: string;
  maxSubjectsHint: string;
  anatomyGuardSummary: string;
  strengthNote: string;
  avoidNote: string;
}

export const MODEL_PROMPT_PROFILES: Record<Exclude<ImageModelProfileId, 'auto'>, ModelPromptProfile> = {
  anima: {
    id: 'anima',
    label: 'Anima (walANIMA / Anime Hybrid)',
    shortLabel: 'Anima',
    syntax: 'hybrid',
    promptStyle: 'tags',
    defaultSteps: 24,
    defaultCfg: 4.5,
    defaultSampler: 'euler',
    defaultScheduler: 'normal',
    defaultLoaderType: 'unet',
    defaultNegative:
      'bad anatomy, bad hands, extra digits, fewer digits, missing fingers, deformed fingers, bad feet, extra toes, fused toes, malformed feet, deformed genitals, malformed organs, fused limbs, extra limbs, mutated, watermark, text, speech bubble, logo, signature, blurry, lowres, jpeg artifacts, worst quality, low quality',
    maxSubjectsHint: 'Best with 1–2 clearly separated characters',
    anatomyGuardSummary:
      'Uses concise booru tags + clean framing (upper body/cowboy shot, or dedicated close-up for feet/hands) to prevent extra toes, mangled hands, or merged bodies.',
    strengthNote: 'Crisp expressive faces, outfits, lighting, stylized illustration',
    avoidNote: 'Tiny distant feet/hands, >2 overlapping bodies, long prose paragraphs',
  },
  krea2: {
    id: 'krea2',
    label: 'Krea 2 (Cinematic / Photo Natural)',
    shortLabel: 'Krea 2',
    syntax: 'natural',
    promptStyle: 'natural',
    defaultSteps: 20,
    defaultCfg: 3.5,
    defaultSampler: 'euler',
    defaultScheduler: 'simple',
    defaultLoaderType: 'unet',
    defaultNegative:
      'deformed hands, extra fingers, extra toes, bad feet, malformed limbs, duplicate body, blurry, watermark, text, captions',
    maxSubjectsHint: 'Best with 1–2 subjects in grounded poses',
    anatomyGuardSummary:
      'Writes natural-language camera prose describing exact hand/foot placement ("hands resting flat on the desk", "bare feet planted squarely") and lens framing.',
    strengthNote: 'Photoreal skin, dramatic lighting, textures, cinematic depth',
    avoidNote: 'Tag spam ("masterpiece, 8k"), vague poses, tangled multi-body intimacy',
  },
  moss: {
    id: 'moss',
    label: 'Moss (Layered Storytelling / Artistic)',
    shortLabel: 'Moss',
    syntax: 'natural',
    promptStyle: 'natural',
    defaultSteps: 50,
    defaultCfg: 3.0,
    defaultSampler: 'euler',
    defaultScheduler: 'sgm_uniform',
    defaultLoaderType: 'unet',
    defaultNegative:
      'bad anatomy, deformed hands, extra fingers, fused fingers, bad feet, extra toes, mutated limbs, malformed organs, fused bodies, plastic skin, watermark, text, speech bubble, low quality, blurry',
    maxSubjectsHint: 'Best with 1 focal moment, clear left/right spacing',
    anatomyGuardSummary:
      'MOSS base works best at CFG 3.0, euler, sgm_uniform (or simple), ~50 steps. If using a Turbo LoRA, drop to 4–8 steps and CFG 1.0–1.5. High CFG (5+) burns skin plastic.',
    strengthNote: 'Atmosphere, moody storytelling, rich environments, likeness',
    avoidNote: 'CFG 5+ (overcooked skin), baked-in character LoRAs left ON, crowded limbs',
  },
  sdxl: {
    id: 'sdxl',
    label: 'SDXL / Pony / Illustrious / Unity',
    shortLabel: 'SDXL',
    syntax: 'tags',
    promptStyle: 'tags',
    defaultSteps: 26,
    defaultCfg: 6.0,
    defaultSampler: 'dpmpp_2m',
    defaultScheduler: 'karras',
    defaultLoaderType: 'checkpoint',
    defaultNegative:
      'bad anatomy, bad hands, missing fingers, extra fingers, extra digits, fewer digits, bad feet, extra toes, fused toes, mutated feet, deformed genitals, malformed organs, extra limbs, conjoined, fused bodies, cloned face, bad proportions, ugly, watermark, text, speech bubble, logo, signature, blurry, low quality, worst quality',
    maxSubjectsHint: 'Keep 45–70 lean tags; avoid 2-person trait soup',
    anatomyGuardSummary:
      'Front-loads framing & subject count, trims bloated tags, separates traits carefully, and pairs a strict anatomy negative prompt for hands/feet/organs.',
    strengthNote: 'Huge LoRA ecosystem, bold character styling, crisp details',
    avoidNote: 'Long prose, contradictory traits for 2 chars, distant full-body hands',
  },
  zimage: {
    id: 'zimage',
    label: 'Z-Image Turbo (Fast Natural)',
    shortLabel: 'Z-Image',
    syntax: 'natural',
    promptStyle: 'natural',
    defaultSteps: 8,
    defaultCfg: 1.0,
    defaultSampler: 'euler',
    defaultScheduler: 'simple',
    defaultLoaderType: 'unet',
    defaultNegative: '',
    maxSubjectsHint: 'Single clear focal subject, 40–65 words max',
    anatomyGuardSummary:
      'Keeps sentences ultra-direct and concrete with one clear action and clean framing so the fast distilled model avoids garbled hands or limbs.',
    strengthNote: 'Very fast previews, clean natural composition & lighting',
    avoidNote: 'Bloated descriptions, negative prompts (ignored at CFG 1), complex poses',
  },
};

export const DEFAULT_COMFYUI_CONFIG: ComfyUIConfig = {
  url: 'http://127.0.0.1:8188',
  modelProfile: 'auto',
  loaderType: 'unet',
  modelName: 'walANIMA_v10Base10.safetensors',
  loras: [],
  steps: 24,
  cfg: 4.5,
  sampler: 'euler',
  scheduler: 'normal',
  seedMode: 'random',
  fixedSeed: 123456789,
  workflowJson: '',
  workflowName: '',
  nodeMap: {},
  customNegative: MODEL_PROMPT_PROFILES.anima.defaultNegative,
};

export const DEFAULT_IMAGE_MODELS_BY_PROVIDER: Record<ImageAIProviderType, ImageModelPreset[]> = {
  comfyui: [
    {
      id: 'walANIMA_v10Base10.safetensors',
      label: 'Anima (walANIMA v10)',
      provider: 'comfyui',
      style: 'tags',
      note: 'Local ComfyUI · Hybrid tags + framing',
    },
    {
      id: 'krea2',
      label: 'Krea 2',
      provider: 'comfyui',
      style: 'natural',
      note: 'Local ComfyUI · Cinematic natural language',
    },
    {
      id: 'moss',
      label: 'Moss',
      provider: 'comfyui',
      style: 'natural',
      note: 'Local ComfyUI · Layered artistic natural prose',
    },
    {
      id: 'sdxl',
      label: 'SDXL / Pony / Illustrious',
      provider: 'comfyui',
      style: 'tags',
      note: 'Local ComfyUI · Lean structured tags',
    },
    {
      id: 'zimage',
      label: 'Z-Image Turbo',
      provider: 'comfyui',
      style: 'natural',
      note: 'Local ComfyUI · Fast direct natural prose',
    },
  ],
  nanogpt: [
    { id: 'chroma', label: 'Chroma', provider: 'nanogpt', style: 'tags', note: 'Tag-based / descriptive blend' },
    { id: 'z-image-turbo', label: 'Z-Image Turbo', provider: 'nanogpt', style: 'natural', note: 'Fast natural-language model' },
    { id: 'hidream-i1-full', label: 'HiDream Full', provider: 'nanogpt', style: 'natural', note: 'High-detail natural language' },
    { id: 'hidream-i1-fast', label: 'HiDream Fast', provider: 'nanogpt', style: 'natural', note: 'Quick natural-language drafts' },
    { id: 'flux-schnell', label: 'FLUX Schnell', provider: 'nanogpt', style: 'natural', note: 'Fast photoreal / painterly' },
    { id: 'flux-dev', label: 'FLUX Dev', provider: 'nanogpt', style: 'natural', note: 'Rich natural-language prose' },
  ],
  'openai-compatible': [
    { id: 'gpt-image-1', label: 'GPT Image 1', provider: 'openai-compatible', style: 'natural', note: 'Natural language' },
    { id: 'dall-e-3', label: 'DALL·E 3', provider: 'openai-compatible', style: 'natural', note: 'Natural language' },
    { id: 'chroma', label: 'Chroma', provider: 'openai-compatible', style: 'tags', note: 'Tag-based' },
    { id: 'z-image-turbo', label: 'Z-Image Turbo', provider: 'openai-compatible', style: 'natural', note: 'Natural language' },
    { id: 'hidream-i1-full', label: 'HiDream Full', provider: 'openai-compatible', style: 'natural', note: 'Natural language' },
  ],
  together: [
    { id: 'black-forest-labs/FLUX.1-schnell-Free', label: 'FLUX.1 Schnell (Free)', provider: 'together', style: 'natural', note: 'Natural language' },
    { id: 'black-forest-labs/FLUX.1-dev', label: 'FLUX.1 Dev', provider: 'together', style: 'natural', note: 'Natural language' },
    { id: 'HiDream-ai/HiDream-I1-Full', label: 'HiDream I1 Full', provider: 'together', style: 'natural', note: 'Natural language' },
  ],
  huggingface: [
    { id: 'Tongyi-MAI/Z-Image-Turbo', label: 'Z-Image Turbo', provider: 'huggingface', style: 'natural', note: 'Natural language' },
    { id: 'lodestones/Chroma', label: 'Chroma', provider: 'huggingface', style: 'tags', note: 'Tag-based' },
    { id: 'HiDream-ai/HiDream-I1-Full', label: 'HiDream I1 Full', provider: 'huggingface', style: 'natural', note: 'Natural language' },
    { id: 'black-forest-labs/FLUX.1-schnell', label: 'FLUX.1 Schnell', provider: 'huggingface', style: 'natural', note: 'Natural language' },
  ],
  gemini: [
    { id: 'gemini-2.5-flash-image', label: 'Gemini 2.5 Flash Image', provider: 'gemini', style: 'natural', note: 'Natural language' },
    { id: 'imagen-3.0-generate-002', label: 'Imagen 3', provider: 'gemini', style: 'natural', note: 'Natural language' },
  ],
  custom: [
    { id: 'chroma', label: 'Chroma', provider: 'custom', style: 'tags', note: 'Tag-based' },
    { id: 'z-image-turbo', label: 'Z-Image Turbo', provider: 'custom', style: 'natural', note: 'Natural language' },
    { id: 'hidream-i1-full', label: 'HiDream Full', provider: 'custom', style: 'natural', note: 'Natural language' },
  ],
};

export const DEFAULT_IMAGE_BASE_URLS: Record<ImageAIProviderType, string> = {
  comfyui: 'http://127.0.0.1:8188',
  nanogpt: 'https://nano-gpt.com/api/v1',
  'openai-compatible': 'https://api.openai.com/v1',
  together: 'https://api.together.xyz/v1',
  huggingface: 'https://router.huggingface.co/hf-inference/models',
  gemini: '',
  custom: 'https://nano-gpt.com/api/v1',
};

export const DEFAULT_PROMPT_PREFERENCES: PromptPreferences = {
  rating: 'nsfw_soft',
  artStylePreset: 'auto',
  artStyleNotes: '',
  femaleLook: '',
  maleLook: '',
  focusAndFetish: '',
  moodAndCamera: '',
  avoidThings: '',
  qualityPrefixMode: 'auto',
  customQualityPrefix: '',
  customNegativeExtra: '',
};

export const PROMPT_RATING_OPTIONS: Array<{
  id: PromptRatingLevel;
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  { id: 'sfw', label: 'SFW / Clean', shortLabel: 'SFW', desc: 'Clothed scenes, romance & drama only' },
  { id: 'sensual', label: 'Sensual / Teasing', shortLabel: 'Sensual', desc: 'Alluring outfits, close tension, blush, bare skin accents' },
  { id: 'nsfw_soft', label: 'NSFW Softcore', shortLabel: 'NSFW Soft', desc: 'Erotic poses, lingerie/partial nudity, fetish focus, suggestive intimacy' },
  { id: 'nsfw_explicit', label: 'NSFW Explicit', shortLabel: 'Explicit', desc: 'Direct full adult prompts for uncensored local models' },
];

export const PROMPT_ART_STYLE_OPTIONS: Array<{
  id: PromptArtStylePreset;
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  { id: 'auto', label: 'Match Model', shortLabel: 'Auto', desc: 'Best native style for active model' },
  { id: 'anime', label: 'Anime', shortLabel: 'Anime', desc: 'Clean cel-shaded / glossy anime art' },
  { id: 'cartoon', label: 'Cartoon', shortLabel: 'Cartoon', desc: 'Bold expressive stylized cartoon illustration' },
  { id: 'western-comic', label: 'Western Comic', shortLabel: 'Western', desc: 'American comic book ink lines & dynamic color' },
  { id: 'manhwa', label: 'Manhwa / Webtoon', shortLabel: 'Manhwa', desc: 'Sharp modern webtoon illustration' },
  { id: 'cinematic-3d', label: '3D / CG Render', shortLabel: '3D CG', desc: 'High-end stylized 3D character render' },
  { id: 'semi-realistic', label: 'Semi-Realistic', shortLabel: 'Semi-Real', desc: 'Lush painterly realism with stylized faces' },
  { id: 'photoreal', label: 'Realistic / Photo', shortLabel: 'Realistic', desc: 'Candid cinema photo, real skin & lens depth' },
  { id: 'painterly', label: 'Oil Painting', shortLabel: 'Painting', desc: 'Rich brushstrokes, dramatic warm shadows' },
  { id: 'watercolor', label: 'Watercolor', shortLabel: 'Watercolor', desc: 'Soft transparent washes & textured paper' },
  { id: 'comic-noir', label: 'Ink / Noir', shortLabel: 'Noir Ink', desc: 'High-contrast inked graphic novel shading' },
  { id: 'concept-art', label: 'Digital Painting', shortLabel: 'Digital Art', desc: 'Polished cinematic concept art rendering' },
];

const ART_STYLE_HINTS: Record<
  PromptArtStylePreset,
  { tags: string; natural: string; detectRe: RegExp }
> = {
  auto: { tags: '', natural: '', detectRe: /$^/ },
  anime: {
    tags: 'anime style, cel shading, clean lineart, vibrant anime illustration',
    natural: 'polished anime illustration style with crisp clean linework and luminous cel-soft shading',
    detectRe: /\banime\b|\bcel[- ]?shad/i,
  },
  cartoon: {
    tags: 'western cartoon style, bold outlines, stylized proportions, smooth flat shading',
    natural: 'bold expressive western cartoon illustration with clean ink outlines and vibrant stylized shapes',
    detectRe: /\bcartoon\b/i,
  },
  'western-comic': {
    tags: 'western comic book style, comic art, crisp ink linework, dynamic comic shading, halftone color',
    natural: 'classic modern western comic book art style with confident ink lines, sculpted shadows, and dynamic coloring',
    detectRe: /\bwestern comic\b|\bcomic book\b|\bamerican comic\b/i,
  },
  manhwa: {
    tags: 'manhwa style, webtoon art, sleek lineart, glossy soft shading, korean comic',
    natural: 'sleek modern Korean manhwa webtoon illustration with sharp lineart, rim light, and smooth gradients',
    detectRe: /\bmanhwa\b|\bwebtoon\b/i,
  },
  'cinematic-3d': {
    tags: '3d render, cgi, blender, subsurface scattering, detailed 3d character, volumetric lighting',
    natural: 'high-end stylized 3D CGI render with subsurface skin scattering, detailed fabric shaders, and cinematic depth of field',
    detectRe: /\b3d\b|\bcgi\b|\bblender\b/i,
  },
  'semi-realistic': {
    tags: 'semi-realistic, stylized realism, detailed skin texture, painterly shading, digital illustration',
    natural: 'semi-realistic digital illustration blending realistic skin lighting and textures with appealing stylized features',
    detectRe: /\bsemi[- ]?real/i,
  },
  photoreal: {
    tags: 'photorealistic, candid photo, 35mm film, natural skin texture, depth of field, raw photography',
    natural: 'photorealistic candid cinema photograph with real skin pores, authentic fabrics, and shallow 50mm lens depth',
    detectRe: /\bphotoreal|\braw photo|\b35mm\b|\bcandid photo/i,
  },
  painterly: {
    tags: 'oil painting, painterly, visible brushstrokes, chiaroscuro, rich textured canvas',
    natural: 'rich classical oil painting with expressive textured brushstrokes, deep chiaroscuro shadows, and warm pigment glow',
    detectRe: /\boil painting\b|\bpainterly\b|\bbrushstrokes\b/i,
  },
  watercolor: {
    tags: 'watercolor painting, soft washes, translucent pigment, delicate ink outlines, textured paper',
    natural: 'delicate watercolor painting with luminous translucent washes, soft pigment blooms, and fine textured paper grain',
    detectRe: /\bwatercolor\b/i,
  },
  'comic-noir': {
    tags: 'graphic novel, noir comic, heavy ink shadows, high contrast lighting, dramatic monochrome accents',
    natural: 'high-contrast noir graphic novel illustration with heavy black ink shadows and dramatic directional highlights',
    detectRe: /\bnoir\b|\bgraphic novel\b/i,
  },
  'concept-art': {
    tags: 'digital painting, concept art, atmospheric lighting, rich detail, polished brushwork',
    natural: 'polished cinematic digital painting and concept art with rich atmospheric perspective and crisp painterly rendering',
    detectRe: /\bconcept art\b|\bdigital painting\b/i,
  },
};

export function getArtStylePromptHint(
  preset: PromptArtStylePreset | undefined,
  promptStyle: 'natural' | 'tags',
  existingPrompt = ''
): string {
  if (!preset || preset === 'auto') return '';
  const entry = ART_STYLE_HINTS[preset];
  if (!entry) return '';
  if (existingPrompt && entry.detectRe.test(existingPrompt)) return '';
  return promptStyle === 'tags' ? entry.tags : entry.natural;
}

export const PROMPT_QUALITY_OPTIONS: Array<{
  id: PromptQualityPreset;
  label: string;
  desc: string;
}> = [
  { id: 'auto', label: 'Auto (Recommended)', desc: 'Smart quality tokens per model' },
  { id: 'anima-clean', label: 'Anima Clean', desc: 'masterpiece, best quality, absurdres' },
  { id: 'sdxl-score', label: 'SDXL / Pony Score', desc: 'score_9, score_8_up, score_7_up' },
  { id: 'photo-raw', label: 'Photo / RAW Film', desc: 'candid 35mm film, natural skin texture' },
  { id: 'none', label: 'None (Pure)', desc: 'Zero quality buzzwords' },
];

export const QUICK_CHIP_SUGGESTIONS = {
  femaleLook: [
    'curvy hourglass figure',
    'soft thick thighs',
    'slim athletic build',
    'petite',
    'long dark hair',
    'fair glowing skin',
    'warm tan skin',
    'expressive seductive eyes',
    'well-kept pedicured feet',
    'glossy painted toenails',
  ],
  maleLook: [
    'average lean build',
    'tall broad shoulders',
    'short neat dark hair',
    'light stubble',
    'clean-shaven',
    'casual fitted clothing',
  ],
  focusAndFetish: [
    'bare feet & soles focus',
    'high arches & toes detail',
    'stockings & heels',
    'lingerie & silk fabric',
    'intense eye contact',
    'teasing smirk & blush',
    'intimate closeness',
  ],
  moodAndCamera: [
    'warm golden hour light',
    'moody lamp light & shadows',
    'shallow depth of field',
    'intimate close-up',
    'low-angle perspective',
    'over-the-shoulder view',
  ],
  avoidThings: [
    'bulky muscular women',
    'cartoonish exaggerated proportions',
    'harsh flat flash lighting',
    'crowded messy backgrounds',
    'extra toes or deformed hands',
  ],
};

export function buildPreferencesSummary(prefs?: PromptPreferences): string {
  if (!prefs) return 'NSFW Soft · Auto style';
  const r = PROMPT_RATING_OPTIONS.find((x) => x.id === prefs.rating)?.shortLabel || 'NSFW Soft';
  const st = PROMPT_ART_STYLE_OPTIONS.find((x) => x.id === prefs.artStylePreset)?.shortLabel || 'Auto';
  const extras = [
    prefs.femaleLook.trim() ? 'Female look' : '',
    prefs.maleLook.trim() ? 'Male look' : '',
    prefs.focusAndFetish.trim() ? 'Focus' : '',
    prefs.avoidThings.trim() ? 'Avoid list' : '',
  ].filter(Boolean);
  return extras.length > 0 ? `${r} · ${st} · ${extras.join(', ')}` : `${r} · ${st}`;
}

export const DEFAULT_IMAGE_AI_SETTINGS: ImageAISettings = {
  provider: 'comfyui',
  baseUrl: 'http://127.0.0.1:8188',
  useSameKeyAsText: true,
  apiKey: '',
  activeModel: 'walANIMA_v10Base10.safetensors',
  customModels: [],
  promptStyle: 'auto',
  aspectRatio: '3:4',
  stylePrefix: '',
  negativePrompt: MODEL_PROMPT_PROFILES.anima.defaultNegative,
  codexButtonPlacement: 'header',
  codexSpoilerHideDefault: true,
  codexAuthorModeDefault: true,
  comfyUI: DEFAULT_COMFYUI_CONFIG,
  promptPreferences: DEFAULT_PROMPT_PREFERENCES,
};

export const CODEX_PLACEMENT_OPTIONS: Array<{
  id: CodexButtonPlacement;
  label: string;
  desc: string;
}> = [
  { id: 'header', label: 'Top Header', desc: 'Button in the top reading bar' },
  { id: 'top-left-thumb', label: 'Above Left', desc: 'Thumbnail strip above left' },
  { id: 'top-right-thumb', label: 'Above Right', desc: 'Thumbnail strip above right' },
  { id: 'floating-button', label: 'Floating', desc: 'Small button bottom-right' },
  { id: 'hidden', label: 'Hidden', desc: 'Only inside reader menu (⋯)' },
];

export const ASPECT_RATIO_SIZES: Record<ImageAspectRatio, { label: string; width: number; height: number; sizeStr: string }> = {
  '3:4': { label: 'Portrait (3:4)', width: 832, height: 1152, sizeStr: '832x1152' },
  '2:3': { label: 'Tall (2:3)', width: 768, height: 1152, sizeStr: '768x1152' },
  '1:1': { label: 'Square (1:1)', width: 1024, height: 1024, sizeStr: '1024x1024' },
  '4:3': { label: 'Classic (4:3)', width: 1152, height: 832, sizeStr: '1152x832' },
  '16:9': { label: 'Wide (16:9)', width: 1216, height: 704, sizeStr: '1216x704' },
};

const TAG_MODEL_RE = /chroma|pony|illustrious|noob|sdxl|sd1\.?5|wai|anima|novelai|\bnai\b|booru|danbooru|hassaku|autismmix|juggernaut|dreamshaper|terrarising|unity/i;
const NATURAL_MODEL_RE = /hidream|hi-dream|z-?image|flux|gpt-image|dall-?e|imagen|gemini|qwen-image|recraft|ideogram|seedream|kolors|luma|aura|krea|moss/i;

export function detectModelProfile(
  modelName: string,
  preferred: ImageModelProfileId = 'auto'
): Exclude<ImageModelProfileId, 'auto'> {
  if (preferred && preferred !== 'auto') return preferred;
  const m = (modelName || '').toLowerCase();
  if (m.includes('anima') || m.includes('walanima')) return 'anima';
  if (m.includes('krea')) return 'krea2';
  if (m.includes('moss')) return 'moss';
  if (m.includes('zimage') || m.includes('z-image') || m.includes('z_image')) return 'zimage';
  if (/sdxl|pony|illustrious|noob|wai|hassaku|autismmix|juggernaut|terrarising|unity|xl/i.test(m)) return 'sdxl';
  return 'moss';
}

export function getActiveModelProfile(imageSettings: ImageAISettings): ModelPromptProfile {
  const modelId =
    imageSettings.provider === 'comfyui'
      ? imageSettings.comfyUI?.modelName || imageSettings.activeModel
      : imageSettings.activeModel;
  const preferred = imageSettings.provider === 'comfyui' ? imageSettings.comfyUI?.modelProfile || 'auto' : 'auto';
  const id = detectModelProfile(modelId, preferred);
  return MODEL_PROMPT_PROFILES[id];
}

export function resolveImagePromptStyle(
  model: string,
  preference: ImagePromptStyle = 'auto',
  profilePref: ImageModelProfileId = 'auto'
): 'natural' | 'tags' {
  if (preference === 'natural' || preference === 'tags') return preference;
  if (profilePref && profilePref !== 'auto') {
    return MODEL_PROMPT_PROFILES[profilePref].promptStyle;
  }
  const m = (model || '').trim();
  if (TAG_MODEL_RE.test(m)) return 'tags';
  if (NATURAL_MODEL_RE.test(m)) return 'natural';
  return 'natural';
}

export function getEffectiveNegativePrompt(
  imageSettings: ImageAISettings,
  entryOrSceneNegative?: string
): string {
  const profile = getActiveModelProfile(imageSettings);
  const extraNeg = (imageSettings.promptPreferences?.customNegativeExtra || '').trim();
  const baseNeg = (() => {
    const custom = (entryOrSceneNegative || '').trim();
    if (custom) return custom;
    if (imageSettings.provider === 'comfyui') {
      if (imageSettings.comfyUI.cfg <= 1.2 && profile.id === 'zimage') return '';
      return imageSettings.comfyUI.customNegative?.trim() || profile.defaultNegative;
    }
    return imageSettings.negativePrompt?.trim() || profile.defaultNegative;
  })();
  if (!baseNeg && !extraNeg) return '';
  if (!extraNeg) return baseNeg;
  if (!baseNeg) return extraNeg;
  if (baseNeg.toLowerCase().includes(extraNeg.toLowerCase())) return baseNeg;
  return `${baseNeg}, ${extraNeg}`;
}

export function getEntryPrimaryImage(entry: CodexEntry | CodexScene): string | undefined {
  if (!entry.images || entry.images.length === 0) return undefined;
  const idx = entry.primaryImageIndex ?? 0;
  return entry.images[idx]?.src || entry.images[0]?.src;
}

export function getPreferredAspectForCategory(
  category: CodexEntry['category'],
  defaultRatio: ImageAspectRatio
): ImageAspectRatio {
  if (category === 'place' && (defaultRatio === '3:4' || defaultRatio === '2:3')) {
    return '16:9';
  }
  return defaultRatio;
}

export function composeFinalImagePrompt(
  basePrompt: string,
  stylePrefix: string,
  styleMode: 'natural' | 'tags'
): string {
  const cleanBase = basePrompt.trim();
  const cleanPrefix = stylePrefix.trim();
  if (!cleanPrefix) return cleanBase;
  if (!cleanBase) return cleanPrefix;
  if (styleMode === 'tags') {
    return `${cleanPrefix}, ${cleanBase}`;
  }
  return `${cleanPrefix}. ${cleanBase}`;
}
