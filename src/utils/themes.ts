export type AppThemeId =
  | 'obsidian-gold'
  | 'library-candle'
  | 'cyber-terminal'
  | 'ink-ukiyo'
  | 'velvet-synth'
  | 'dune-copper';

export type ThemeNavStyle =
  | 'bar'
  | 'brass-rule'
  | 'hud'
  | 'hanko'
  | 'capsule'
  | 'monolith';

export interface AppThemeMeta {
  id: AppThemeId;
  name: string;
  tagline: string;
  artStyle: string;
  /** Matches Android Chrome / PWA status bar color */
  themeColor: string;
  preview: {
    canvas: string;
    canvasStyle?: string;
    canvasSize?: string;
    surface: string;
    border: string;
    text: string;
    muted: string;
    accent: string;
    accentSecondary: string;
    accentText: string;
    displayFont: string;
    bodyFont: string;
    cardRadius: string;
    btnRadius: string;
    cardShadow: string;
    borderWidth: string;
    navStyle: ThemeNavStyle;
  };
}

export const APP_THEMES: AppThemeMeta[] = [
  {
    id: 'obsidian-gold',
    name: 'Noir Archive',
    tagline: 'Pure OLED black, razor hairlines & warm gold',
    artStyle: 'Minimalist OLED',
    themeColor: '#000000',
    preview: {
      canvas: '#000000',
      surface: '#131316',
      border: '#2c2c31',
      text: '#ececef',
      muted: '#9494a0',
      accent: '#f5b800',
      accentSecondary: '#fde68a',
      accentText: '#000000',
      displayFont: '"Plus Jakarta Sans", sans-serif',
      bodyFont: '"Plus Jakarta Sans", sans-serif',
      cardRadius: '14px',
      btnRadius: '10px',
      cardShadow: 'none',
      borderWidth: '1px',
      navStyle: 'bar',
    },
  },
  {
    id: 'library-candle',
    name: 'Victorian Folio',
    tagline: 'Candlelit leather, double-framed bookplates & brass rules',
    artStyle: 'Antique Bookplate',
    themeColor: '#120d09',
    preview: {
      canvas: '#120d09',
      canvasStyle:
        'radial-gradient(ellipse at 50% 0%, rgba(217, 155, 75, 0.22) 0%, transparent 65%), #120d09',
      surface: '#1d150f',
      border: '#5a412a',
      text: '#e8dcc8',
      muted: '#ab9478',
      accent: '#d99b4b',
      accentSecondary: '#9c5a30',
      accentText: '#140d07',
      displayFont: '"Fraunces", Georgia, serif',
      bodyFont: '"Lora", Georgia, serif',
      cardRadius: '3px',
      btnRadius: '2px',
      cardShadow: 'inset 0 0 0 3px #1d150f, inset 0 0 0 4px rgba(217, 155, 75, 0.35)',
      borderWidth: '1px',
      navStyle: 'brass-rule',
    },
  },
  {
    id: 'cyber-terminal',
    name: 'Midnight Synth',
    tagline: 'Chamfered HUD panels, soft cyan scanlines & monospace data',
    artStyle: 'Cyber HUD',
    themeColor: '#070b11',
    preview: {
      canvas: '#070b11',
      canvasStyle:
        'repeating-linear-gradient(0deg, rgba(94, 234, 212, 0.04) 0px, rgba(94, 234, 212, 0.04) 1px, transparent 1px, transparent 4px), radial-gradient(circle at 80% 10%, rgba(168, 85, 247, 0.16) 0%, transparent 55%), #070b11',
      surface: '#0e1722',
      border: '#1f4f5c',
      text: '#d6ebe8',
      muted: '#6fa0a8',
      accent: '#5eead4',
      accentSecondary: '#c084fc',
      accentText: '#051518',
      displayFont: '"Space Grotesk", sans-serif',
      bodyFont: '"JetBrains Mono", monospace',
      cardRadius: '0px',
      btnRadius: '0px',
      cardShadow: 'none',
      borderWidth: '1px',
      navStyle: 'hud',
    },
  },
  {
    id: 'ink-ukiyo',
    name: 'Sumi Scroll',
    tagline: 'Misty ink-wash clouds, leaf-cut scrolls & vermilion seal',
    artStyle: 'Japanese Ink',
    themeColor: '#12110f',
    preview: {
      canvas: '#12110f',
      canvasStyle:
        'radial-gradient(ellipse at 20% 25%, rgba(217, 91, 67, 0.14) 0%, transparent 50%), radial-gradient(ellipse at 85% 75%, rgba(168, 162, 148, 0.12) 0%, transparent 55%), #12110f',
      surface: '#1b1916',
      border: '#35312b',
      text: '#e8e0d2',
      muted: '#9b9182',
      accent: '#d95b43',
      accentSecondary: '#c7a46b',
      accentText: '#faf3eb',
      displayFont: '"Cormorant Garamond", Georgia, serif',
      bodyFont: '"Lora", "Noto Sans SC", serif',
      cardRadius: '2px 18px 2px 18px',
      btnRadius: '2px 12px 2px 12px',
      cardShadow: '0 8px 20px rgba(0, 0, 0, 0.35)',
      borderWidth: '0px',
      navStyle: 'hanko',
    },
  },
  {
    id: 'velvet-synth',
    name: 'Vapor Dusk',
    tagline: 'Layered sunset aurora, pillowy smoky glass & pill dock',
    artStyle: 'Aurora Glass',
    themeColor: '#110a1a',
    preview: {
      canvas: '#110a1a',
      canvasStyle:
        'radial-gradient(circle at 12% 10%, rgba(212, 127, 166, 0.34) 0%, transparent 52%), radial-gradient(circle at 88% 82%, rgba(124, 99, 168, 0.34) 0%, transparent 55%), radial-gradient(circle at 75% 15%, rgba(230, 164, 129, 0.2) 0%, transparent 45%), #110a1a',
      surface: 'rgba(34, 22, 48, 0.72)',
      border: 'rgba(218, 152, 184, 0.34)',
      text: '#f0e4f2',
      muted: '#b39ab8',
      accent: '#e08ab2',
      accentSecondary: '#e6a481',
      accentText: '#1a0b1d',
      displayFont: '"Outfit", sans-serif',
      bodyFont: '"DM Sans", sans-serif',
      cardRadius: '24px',
      btnRadius: '9999px',
      cardShadow: '0 10px 26px rgba(8, 2, 16, 0.48), inset 0 1px 0 rgba(255, 220, 238, 0.16)',
      borderWidth: '1px',
      navStyle: 'capsule',
    },
  },
  {
    id: 'dune-copper',
    name: 'Dune Bronze',
    tagline: 'Topographic canyon lines, slab borders & stepped shadows',
    artStyle: 'Brutalist Slab',
    themeColor: '#140f0c',
    preview: {
      canvas: '#140f0c',
      canvasStyle:
        'repeating-radial-gradient(circle at 85% 20%, transparent 0, transparent 14px, rgba(217, 138, 95, 0.09) 14px, rgba(217, 138, 95, 0.09) 15px), #140f0c',
      surface: '#211813',
      border: '#6b4733',
      text: '#ece0d4',
      muted: '#ad9480',
      accent: '#d98a5f',
      accentSecondary: '#6fa394',
      accentText: '#140d09',
      displayFont: '"Bricolage Grotesque", sans-serif',
      bodyFont: '"DM Sans", sans-serif',
      cardRadius: '2px',
      btnRadius: '2px',
      cardShadow: '4px 4px 0 #3f281b',
      borderWidth: '2px',
      navStyle: 'monolith',
    },
  },
];

export const DEFAULT_APP_THEME: AppThemeId = 'obsidian-gold';
const THEME_STORAGE_KEY = 'the_archivist_theme_v1';

const LEGACY_MAP: Record<string, AppThemeId> = {
  'parchment-editorial': 'library-candle',
  'sakura-glass': 'velvet-synth',
  'jade-study': 'ink-ukiyo',
  'neo-comic': 'dune-copper',
  'midnight-ocean': 'cyber-terminal',
};

export function getAppThemeMeta(id: AppThemeId): AppThemeMeta {
  return APP_THEMES.find((t) => t.id === id) || APP_THEMES[0];
}

export function loadAppTheme(): AppThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      if (APP_THEMES.some((t) => t.id === raw)) return raw as AppThemeId;
      if (LEGACY_MAP[raw]) return LEGACY_MAP[raw];
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_APP_THEME;
}

export function saveAppTheme(id: AppThemeId): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

export function applyAppThemeToDocument(id: AppThemeId): void {
  const meta = getAppThemeMeta(id);
  const root = document.documentElement;
  root.dataset.appTheme = meta.id;
  // Every theme is carefully tuned dark & low-glare for comfortable eye-safe reading
  root.classList.add('dark');
  root.classList.remove('light');
  root.style.colorScheme = 'dark';

  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', meta.themeColor);
  }
  const appleBarMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (appleBarMeta) {
    appleBarMeta.setAttribute('content', 'black-translucent');
  }
}
