import React from 'react';
import { Check, Sparkles } from 'lucide-react';
import { APP_THEMES, type AppThemeId, type AppThemeMeta } from '../utils/themes';

interface ThemePickerSectionProps {
  activeTheme: AppThemeId;
  onSelectTheme: (id: AppThemeId) => void;
}

const MiniThemePreview: React.FC<{ meta: AppThemeMeta }> = ({ meta }) => {
  const { preview } = meta;
  const isHUD = meta.id === 'cyber-terminal';
  const isFolio = meta.id === 'library-candle';
  const isSumi = meta.id === 'ink-ukiyo';
  const isVapor = meta.id === 'velvet-synth';
  const isDune = meta.id === 'dune-copper';

  return (
    <div
      className="th-preview-card relative w-full h-[126px] overflow-hidden p-2.5 flex flex-col justify-between select-none"
      style={{
        backgroundColor: preview.canvas,
        backgroundImage: preview.canvasStyle,
        backgroundSize: 'cover',
        borderRadius: isDune || isHUD ? '2px' : isVapor ? '16px' : isSumi ? '4px 14px 4px 14px' : '10px',
        border: `${isDune ? '2px' : '1px'} solid ${isDune ? preview.border : 'rgba(255,255,255,0.1)'}`,
      }}
    >
      {/* Decorative corner flourish for Victorian Folio */}
      {isFolio && (
        <>
          <span
            className="pointer-events-none absolute top-1 left-1 w-2.5 h-2.5 border-t border-l"
            style={{ borderColor: preview.accent }}
          />
          <span
            className="pointer-events-none absolute top-1 right-1 w-2.5 h-2.5 border-t border-r"
            style={{ borderColor: preview.accent }}
          />
        </>
      )}

      {/* Subtle circular Hanko Stamp accent for Sumi Scroll */}
      {isSumi && (
        <span
          className="pointer-events-none absolute top-2 right-2 w-4 h-4 rounded-full flex items-center justify-center text-[7px] font-bold"
          style={{
            backgroundColor: preview.accent,
            color: preview.accentText,
            opacity: 0.9,
          }}
        >
          印
        </span>
      )}

      {/* Mini Header Row */}
      <div className="flex items-center justify-between gap-1.5 relative z-10">
        <span
          className="text-[11px] font-bold truncate leading-none"
          style={{
            color: preview.text,
            fontFamily: preview.displayFont,
            letterSpacing: isHUD ? '0.06em' : isFolio ? '0.04em' : isDune ? '0.02em' : undefined,
            textTransform: isHUD || isDune ? 'uppercase' : undefined,
            fontStyle: isFolio ? 'italic' : undefined,
          }}
        >
          {isHUD
            ? '// ARCHIVE_04'
            : isFolio
            ? 'Ex Libris'
            : isSumi
            ? 'Scrolls'
            : isVapor
            ? 'Dusk'
            : isDune
            ? 'CODEX-09'
            : 'Library'}
        </span>
      </div>

      {/* Mini Architectural Card — each genuinely unique! */}
      <div
        className="relative px-2 py-2 flex items-center gap-2 z-10"
        style={{
          backgroundColor: preview.surface,
          border: isSumi ? 'none' : `${preview.borderWidth} solid ${preview.border}`,
          borderLeft: isSumi
            ? `3.5px solid ${preview.accent}`
            : isHUD
            ? `2.5px solid ${preview.accent}`
            : isFolio
            ? `3px solid ${preview.accent}`
            : `${preview.borderWidth} solid ${preview.border}`,
          borderRadius: isVapor
            ? '14px'
            : isSumi
            ? '2px 14px 2px 14px'
            : isHUD || isDune
            ? '0px'
            : isFolio
            ? '2px'
            : '9px',
          boxShadow: preview.cardShadow,
          clipPath: isHUD
            ? 'polygon(0 0, calc(100% - 10px) 0, 100% 10px, 100% 100%, 10px 100%, 0 calc(100% - 10px))'
            : undefined,
          backdropFilter: isVapor ? 'blur(10px)' : undefined,
        }}
      >
        <div
          className="w-7 h-7 shrink-0"
          style={{
            background: isVapor
              ? `linear-gradient(135deg, ${preview.accent}, ${preview.accentSecondary})`
              : isHUD
              ? `linear-gradient(135deg, ${preview.accent} 0%, ${preview.accentSecondary} 100%)`
              : `linear-gradient(145deg, ${preview.accent}, ${preview.border})`,
            borderRadius: isVapor ? '9999px' : isSumi ? '2px 8px 2px 8px' : isHUD || isDune ? '0px' : '4px',
            border: isDune ? '1.5px solid #3f281b' : 'none',
          }}
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div
            className="text-[10px] font-bold truncate leading-none"
            style={{
              color: preview.text,
              fontFamily: preview.displayFont,
              letterSpacing: isHUD ? '0.03em' : undefined,
            }}
          >
            {isHUD ? '[NIGHT_SIGNAL]' : isFolio ? 'The Iron Folio' : isDune ? 'SAND MONOLITH' : 'Quiet Stories'}
          </div>
          <div className="flex items-center gap-1">
            <span
              className="inline-block h-[4px] w-10 rounded-full"
              style={{
                backgroundColor: preview.accent,
                opacity: 0.78,
                borderRadius: isHUD || isDune ? '0px' : '9999px',
              }}
            />
            <span
              className="inline-block h-[4px] w-6 rounded-full"
              style={{
                backgroundColor: preview.muted,
                opacity: 0.4,
                borderRadius: isHUD || isDune ? '0px' : '9999px',
              }}
            />
          </div>
        </div>
      </div>

      {/* Mini Bottom Navigation Silhouette */}
      {preview.navStyle === 'capsule' ? (
        <div className="flex justify-center relative z-10">
          <div
            className="w-[86%] h-4.5 rounded-full flex items-center justify-around px-1.5"
            style={{
              backgroundColor: 'rgba(26, 15, 38, 0.85)',
              border: `1px solid ${preview.border}`,
              boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
            }}
          >
            <span
              className="w-5 h-2.5 rounded-full"
              style={{ background: `linear-gradient(90deg, ${preview.accent}, ${preview.accentSecondary})` }}
            />
            <span className="w-2 h-1.5 rounded-full opacity-40" style={{ backgroundColor: preview.muted }} />
            <span className="w-2 h-1.5 rounded-full opacity-40" style={{ backgroundColor: preview.muted }} />
            <span className="w-2 h-1.5 rounded-full opacity-40" style={{ backgroundColor: preview.muted }} />
          </div>
        </div>
      ) : preview.navStyle === 'hud' ? (
        <div
          className="-mx-2.5 -mb-2.5 h-5 px-2.5 flex items-center justify-around"
          style={{
            backgroundColor: '#05090e',
            borderTop: `1px solid ${preview.accent}`,
          }}
        >
          <span
            className="w-6 h-2"
            style={{ backgroundColor: preview.accent, boxShadow: `0 0 8px ${preview.accent}` }}
          />
          <span className="w-3 h-1.5 opacity-35" style={{ backgroundColor: preview.muted }} />
          <span className="w-3 h-1.5 opacity-35" style={{ backgroundColor: preview.muted }} />
          <span className="w-3 h-1.5 opacity-35" style={{ backgroundColor: preview.muted }} />
        </div>
      ) : preview.navStyle === 'brass-rule' ? (
        <div
          className="-mx-2.5 -mb-2.5 h-5 px-3 flex flex-col justify-center"
          style={{
            backgroundColor: '#160f0a',
            borderTop: `1px solid ${preview.accent}`,
            boxShadow: `inset 0 2px 0 #160f0a, inset 0 3px 0 rgba(217,155,75,0.4)`,
          }}
        >
          <div className="flex items-center justify-around">
            <span className="w-2 h-2 rotate-45" style={{ backgroundColor: preview.accent }} />
            <span className="w-2.5 h-[2px] opacity-40" style={{ backgroundColor: preview.muted }} />
            <span className="w-2.5 h-[2px] opacity-40" style={{ backgroundColor: preview.muted }} />
            <span className="w-2.5 h-[2px] opacity-40" style={{ backgroundColor: preview.muted }} />
          </div>
        </div>
      ) : preview.navStyle === 'hanko' ? (
        <div className="flex justify-center relative z-10">
          <div
            className="w-[80%] h-4.5 flex items-center justify-around px-2"
            style={{
              backgroundColor: '#1b1916',
              borderRadius: '2px 12px 2px 12px',
              boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
            }}
          >
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: preview.accent }} />
            <span className="w-2 h-1.5 rounded-full opacity-35" style={{ backgroundColor: preview.muted }} />
            <span className="w-2 h-1.5 rounded-full opacity-35" style={{ backgroundColor: preview.muted }} />
            <span className="w-2 h-1.5 rounded-full opacity-35" style={{ backgroundColor: preview.muted }} />
          </div>
        </div>
      ) : preview.navStyle === 'monolith' ? (
        <div
          className="-mx-2.5 -mb-2.5 h-5.5 px-1.5 py-1 flex items-center gap-1"
          style={{
            backgroundColor: '#1b130e',
            borderTop: `2px solid ${preview.border}`,
          }}
        >
          <span
            className="flex-1 h-full"
            style={{ backgroundColor: preview.accent, border: '1px solid #3f281b' }}
          />
          <span className="flex-1 h-full opacity-25" style={{ backgroundColor: preview.muted }} />
          <span className="flex-1 h-full opacity-25" style={{ backgroundColor: preview.muted }} />
          <span className="flex-1 h-full opacity-25" style={{ backgroundColor: preview.muted }} />
        </div>
      ) : (
        <div
          className="-mx-2.5 -mb-2.5 h-5 px-3 flex items-center justify-around"
          style={{
            backgroundColor: '#070709',
            borderTop: `1px solid ${preview.border}`,
          }}
        >
          <span className="w-4 h-[2px] rounded-full" style={{ backgroundColor: preview.accent }} />
          <span className="w-2.5 h-1.5 rounded-full opacity-40" style={{ backgroundColor: preview.muted }} />
          <span className="w-2.5 h-1.5 rounded-full opacity-40" style={{ backgroundColor: preview.muted }} />
          <span className="w-2.5 h-1.5 rounded-full opacity-40" style={{ backgroundColor: preview.muted }} />
        </div>
      )}
    </div>
  );
};

export const ThemePickerSection: React.FC<ThemePickerSectionProps> = ({
  activeTheme,
  onSelectTheme,
}) => {
  return (
    <section className="space-y-3 pb-5 border-b th-divider">
      <div className="flex items-center justify-between gap-2">
        <h2
          className="text-base font-bold flex items-center gap-2 th-display"
          style={{ color: 'var(--th-accent)' }}
        >
          <Sparkles className="w-4 h-4 shrink-0" />
          App Styles & Themes
        </h2>
        <span
          className="text-[11px] font-medium whitespace-nowrap"
          style={{ color: 'var(--th-text-muted)' }}
        >
          All eye-safe dark
        </span>
      </div>
      <p className="text-xs leading-relaxed" style={{ color: 'var(--th-text-muted)' }}>
        Six completely different visual architectures — no harsh white screens. Each reshapes cards, corners, textures, fonts, tabs, and the bottom dock.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
        {APP_THEMES.map((meta) => {
          const selected = activeTheme === meta.id;
          return (
            <button
              key={meta.id}
              type="button"
              onClick={() => onSelectTheme(meta.id)}
              aria-pressed={selected}
              className={`group text-left p-2 flex flex-col gap-2 transition-all active:scale-[0.98] ${
                selected ? 'th-card-selected' : 'th-card'
              }`}
              style={{
                borderWidth: selected ? '2px' : undefined,
              }}
            >
              <div className="relative w-full">
                <MiniThemePreview meta={meta} />
                {selected && (
                  <span
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center shadow-lg z-20"
                    style={{
                      backgroundColor: 'var(--th-accent)',
                      color: 'var(--th-accent-text)',
                    }}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="px-0.5 pb-0.5 space-y-0.5 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="text-[13.5px] font-bold truncate"
                    style={{
                      color: 'var(--th-text)',
                      fontFamily: meta.preview.displayFont,
                    }}
                  >
                    {meta.name}
                  </span>
                </div>
                <div
                  className="text-[9.5px] font-bold uppercase tracking-[0.09em] truncate"
                  style={{ color: meta.preview.accent }}
                >
                  {meta.artStyle}
                </div>
                <p
                  className="text-[10.5px] leading-snug line-clamp-2 pt-0.5"
                  style={{ color: 'var(--th-text-muted)' }}
                >
                  {meta.tagline}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
