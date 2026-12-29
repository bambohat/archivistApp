import React from 'react';
import { BookOpen, Plus, Search, Settings } from 'lucide-react';
import type { NavTab } from '../types/archive';

interface NavBarProps {
  activeTab: NavTab;
  onChange: (tab: NavTab) => void;
  totalStories: number;
}

const ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'library', label: 'Library', icon: BookOpen },
  { id: 'add', label: 'Add', icon: Plus },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const NavBar: React.FC<NavBarProps> = ({ activeTab, onChange, totalStories }) => {
  return (
    <>
      {/* Desktop Left Navigation Rail (lg+) */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 z-40 w-60 flex-col bg-[#08080a] border-r border-[#1f1f23] px-4 py-6">
        <div className="flex items-center gap-2.5 px-2 mb-8">
          <div className="w-8 h-8 rounded-lg bg-[#221902] border border-[#f5b800]/40 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4 text-[#f5b800]" />
          </div>
          <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
            The Archivist
          </span>
        </div>

        <nav className="flex flex-col gap-1.5 flex-1">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onChange(item.id)}
                className={`relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap min-h-[44px] ${
                  active
                    ? 'bg-[#221902] text-[#f5b800] border border-[#f5b800]/35'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#141416] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
                {item.id === 'library' && (
                  <span className="ml-auto text-xs tabular-nums text-zinc-500">
                    {totalStories}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-2 pt-4 border-t border-[#1f1f23] text-xs text-zinc-500 leading-relaxed">
          Local-first archive
        </div>
      </aside>

      {/* Mobile Bottom Navigation Bar (< lg) — exact match to reference screenshots */}
      <nav
        aria-label="Primary Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#050506]/95 backdrop-blur-md border-t border-[#1f1f23] pb-safe"
      >
        <div className="grid grid-cols-4 h-[62px]">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onChange(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 transition-colors min-h-[44px] ${
                  active ? 'text-[#f5b800]' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-3 h-[2px] bg-[#f5b800] rounded-b"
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
    </>
  );
};
