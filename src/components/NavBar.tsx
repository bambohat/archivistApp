import React from 'react';
import { BookOpen, Plus, Search, Settings } from 'lucide-react';
import type { NavTab } from '../types/archive';
import { getAppThemeMeta, type AppThemeId } from '../utils/themes';

interface NavBarProps {
  activeTab: NavTab;
  onChange: (tab: NavTab) => void;
  totalStories: number;
  appTheme: AppThemeId;
}

const ITEMS: Array<{
  id: NavTab;
  label: string;
  hudCode: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'library', label: 'Library', hudCode: 'LIB', icon: BookOpen },
  { id: 'add', label: 'Add', hudCode: 'ADD', icon: Plus },
  { id: 'search', label: 'Search', hudCode: 'SRC', icon: Search },
  { id: 'settings', label: 'Settings', hudCode: 'SYS', icon: Settings },
];

export const NavBar: React.FC<NavBarProps> = ({ activeTab, onChange, totalStories, appTheme }) => {
  const themeMeta = getAppThemeMeta(appTheme);
  const navStyle = themeMeta.preview.navStyle;

  return (
    <>
      {/* Desktop Left Navigation Rail (lg+) */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 z-40 w-60 flex-col th-nav-rail px-4 py-6">
        <div className="flex items-center gap-3 px-2 mb-8">
          <div
            className="w-9 h-9 flex items-center justify-center shrink-0 th-brand-badge"
            style={{
              backgroundColor: 'var(--th-accent-soft)',
              color: 'var(--th-accent)',
              border: 'var(--th-border-w) solid var(--th-accent-border)',
              borderRadius: 'var(--th-radius-btn)',
            }}
          >
            <BookOpen className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span
              className="block text-[17px] font-bold tracking-tight th-display truncate"
              style={{ color: 'var(--th-text)' }}
            >
              The Archivist
            </span>
            <span
              className="block text-[9.5px] font-bold uppercase tracking-[0.14em] truncate"
              style={{ color: 'var(--th-accent)' }}
            >
              {themeMeta.artStyle}
            </span>
          </div>
        </div>

        <nav className="flex flex-col gap-1.5 flex-1">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onChange(item.id)}
                className={`relative flex items-center gap-3 px-3.5 py-2.5 text-sm font-semibold transition-all whitespace-nowrap min-h-[44px] ${
                  active
                    ? navStyle === 'capsule' || navStyle === 'monolith'
                      ? 'th-chip-active'
                      : 'th-accent-pill'
                    : 'hover:bg-white/5 border border-transparent'
                }`}
                style={{
                  borderRadius: 'var(--th-radius-btn)',
                  color: active ? undefined : 'var(--th-text-muted)',
                  fontFamily: navStyle === 'hud' ? 'var(--font-mono)' : undefined,
                  letterSpacing: navStyle === 'hud' ? '0.06em' : undefined,
                }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{navStyle === 'hud' ? `[${item.hudCode}]` : item.label}</span>
                {item.id === 'library' && (
                  <span className="ml-auto text-xs tabular-nums opacity-75">
                    {totalStories}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div
          className="px-2 pt-4 border-t th-divider text-[11px] leading-relaxed"
          style={{ color: 'var(--th-text-muted)' }}
        >
          {themeMeta.name} · Local Archive
        </div>
      </aside>

      {/* Mobile Bottom Navigation (< lg) — 6 completely distinct app docks */}
      {navStyle === 'capsule' ? (
        /* VAPOR DUSK: Floating Frosted Aurora Glass Capsule Dock */
        <div
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 px-3.5 pt-1 pointer-events-none"
          style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}
        >
          <nav
            aria-label="Primary Navigation"
            className="pointer-events-auto max-w-md mx-auto rounded-full th-nav-capsule p-1.5"
          >
            <div className="grid grid-cols-4 gap-1">
              {ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => onChange(item.id)}
                    className="relative flex flex-col items-center justify-center gap-0.5 rounded-full min-h-[48px] transition-all active:scale-95"
                    style={
                      active
                        ? {
                            background: 'linear-gradient(135deg, #e08ab2 0%, #e6a481 100%)',
                            color: '#1b0b1c',
                            boxShadow: '0 4px 16px rgba(224, 138, 178, 0.42)',
                          }
                        : { color: 'var(--th-text-muted)' }
                    }
                  >
                    <Icon className="w-[19px] h-[19px]" />
                    <span className="text-[10px] font-bold leading-none tracking-tight">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      ) : navStyle === 'hanko' ? (
        /* SUMI SCROLL: Floating Leaf-Cut Ink Stone Dock with Vermilion Hanko Dot */
        <div
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 px-4 pt-1 pointer-events-none"
          style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}
        >
          <nav
            aria-label="Primary Navigation"
            className="pointer-events-auto max-w-md mx-auto px-2 py-1.5"
            style={{
              backgroundColor: 'rgba(25, 22, 19, 0.94)',
              borderRadius: '3px 20px 3px 20px',
              boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(232, 224, 210, 0.08)',
              borderLeft: '3px solid #d95b43',
              backdropFilter: 'blur(12px)',
            }}
          >
            <div className="grid grid-cols-4 gap-1">
              {ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => onChange(item.id)}
                    className="relative flex flex-col items-center justify-center gap-1 min-h-[48px] transition-all"
                    style={{ color: active ? '#e8e0d2' : '#8c8273' }}
                  >
                    <Icon className="w-[19px] h-[19px]" />
                    <span
                      className="text-[10px] leading-none tracking-[0.06em] th-display"
                      style={{ fontWeight: active ? 700 : 500 }}
                    >
                      {item.label}
                    </span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0.5 w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: '#d95b43', boxShadow: '0 0 6px rgba(217, 91, 67, 0.8)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      ) : navStyle === 'hud' ? (
        /* MIDNIGHT SYNTH: Glowing Cyber Console Bar with Monospace Brackets */
        <nav
          aria-label="Primary Navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe"
          style={{
            backgroundColor: 'rgba(6, 10, 16, 0.96)',
            borderTop: '1px solid #5eead4',
            boxShadow: '0 -4px 20px rgba(94, 234, 212, 0.14)',
            backdropFilter: 'blur(10px)',
          }}
        >
          <div className="grid grid-cols-4 h-[60px] px-1.5 gap-1">
            {ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onChange(item.id)}
                  className="relative flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all font-mono"
                  style={{
                    color: active ? '#5eead4' : '#658891',
                    backgroundColor: active ? 'rgba(94, 234, 212, 0.09)' : 'transparent',
                  }}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 inset-x-2 h-[2px]"
                      style={{
                        backgroundColor: '#5eead4',
                        boxShadow: '0 0 10px #5eead4',
                      }}
                    />
                  )}
                  <Icon className="w-[18px] h-[18px]" />
                  <span className="text-[10px] font-bold leading-none tracking-[0.08em]">
                    {active ? `[${item.hudCode}]` : item.hudCode}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      ) : navStyle === 'brass-rule' ? (
        /* VICTORIAN FOLIO: Leather Bar with Engraved Double Brass Rule & Diamond Mark */
        <nav
          aria-label="Primary Navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe"
          style={{
            backgroundColor: '#150f0a',
            borderTop: '1px solid #d99b4b',
            boxShadow: 'inset 0 2px 0 #150f0a, inset 0 3px 0 rgba(217, 155, 75, 0.45), 0 -6px 24px rgba(0, 0, 0, 0.5)',
          }}
        >
          <div className="grid grid-cols-4 h-[64px]">
            {ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onChange(item.id)}
                  className="relative flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors"
                  style={{ color: active ? '#e5b268' : '#8f7a61' }}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-[5px] w-2 h-2 rotate-45"
                      style={{ backgroundColor: '#d99b4b' }}
                    />
                  )}
                  <Icon className="w-[19px] h-[19px] mt-1" />
                  <span
                    className="text-[10px] uppercase tracking-[0.1em] leading-none th-display"
                    style={{ fontWeight: active ? 700 : 500 }}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      ) : navStyle === 'monolith' ? (
        /* DUNE BRONZE: Chunky Brutalist Slab Bar with Solid Copper Active Tile */
        <nav
          aria-label="Primary Navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe"
          style={{
            backgroundColor: '#1a120d',
            borderTop: '2px solid #6b4733',
          }}
        >
          <div className="grid grid-cols-4 h-[64px] p-1.5 gap-1.5">
            {ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onChange(item.id)}
                  className="relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-transform active:translate-y-[1px]"
                  style={
                    active
                      ? {
                          backgroundColor: '#d98a5f',
                          color: '#140d09',
                          border: '2px solid #3f281b',
                          boxShadow: '2px 2px 0 #3f281b',
                          borderRadius: '2px',
                        }
                      : {
                          color: '#a38973',
                          border: '2px solid transparent',
                          borderRadius: '2px',
                        }
                  }
                >
                  <Icon className="w-[19px] h-[19px]" />
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.04em] leading-none th-display">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      ) : (
        /* NOIR ARCHIVE: Classic Minimalist OLED Bar */
        <nav
          aria-label="Primary Navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-40 th-nav-bar pb-safe"
        >
          <div className="grid grid-cols-4 h-[62px]">
            {ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onChange(item.id)}
                  className="relative flex flex-col items-center justify-center gap-1 transition-colors min-h-[44px]"
                  style={{ color: active ? 'var(--th-accent)' : 'var(--th-text-muted)' }}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 inset-x-3 h-[2px] rounded-b"
                      style={{ backgroundColor: 'var(--th-accent)' }}
                    />
                  )}
                  <Icon className="w-[21px] h-[21px]" />
                  <span className="text-[11px] font-medium leading-none tracking-tight">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </>
  );
};
