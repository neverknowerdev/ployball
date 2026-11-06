"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogoutIcon, TeamAvatar, UserIcon, cx } from "./ui";
import { nextLessonHref } from "../LearnCard";

export interface HeaderAccountMenuProps {
  /** Team name, or "Player" when there is no team yet. */
  label: string;
  /** How the player is signed in (email or short wallet), shown in the menu. */
  detail?: string;
  onAccount?: () => void;
  /** Opens the team settings (colour, formation, player style); hidden without a team. */
  onTeamSettings?: () => void;
  onSignOut?: () => void;
  /** Start open (design preview). */
  defaultOpen?: boolean;
}

/** The black header button for a signed-in player, with its dropdown. */
export function HeaderAccountMenu({ label, detail, onAccount, onTeamSettings, onSignOut, defaultOpen = false }: HeaderAccountMenuProps) {
  const [open, setOpen] = useState(defaultOpen);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${label}`}
        onClick={() => setOpen(!open)}
        className="h-10 p-1.5 sm:pr-2 rounded-lg bg-black text-white text-sm font-semibold flex items-center gap-2 hover:bg-gray-800 transition-colors"
      >
        <TeamAvatar name={label} size={28} />
        {/* Phones show only the avatar; the name is in the menu. */}
        <span className="hidden sm:inline max-w-[140px] truncate">{label}</span>
        <ChevronDown className={cx("hidden sm:block w-4 h-4 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div role="menu" aria-label="Account menu" className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl bg-white text-gray-900 shadow-xl border border-gray-200 py-1 z-30">
          <div className="px-4 py-3 border-b border-gray-100">
            <div className="text-sm font-semibold truncate">{label}</div>
            {detail && <div className="text-xs text-gray-500 truncate">{detail}</div>}
          </div>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onAccount?.(); }} className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium hover:bg-gray-50 text-left">
            <UserIcon className="w-[18px] h-[18px]" /> Account and sign-in
          </button>
          {onTeamSettings && (
            <button type="button" role="menuitem" onClick={() => { setOpen(false); onTeamSettings(); }} className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium hover:bg-gray-50 text-left">
              <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
              </svg>
              Team settings
            </button>
          )}
          <Link href="/learn/" role="menuitem" data-testid="menu-learn" onClick={(e) => { e.preventDefault(); setOpen(false); window.location.assign(nextLessonHref()); }} className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium hover:bg-gray-50 text-left">
            <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M22 10L12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 2 9 2 12 0v-5" />
            </svg>
            Learn to play
          </Link>
          <Link href="/how-to-play/" role="menuitem" onClick={() => setOpen(false)} className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium hover:bg-gray-50 text-left">
            <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17h.01" />
            </svg>
            How to play
          </Link>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onSignOut?.(); }} className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium text-red-700 hover:bg-red-50 text-left border-t border-gray-100">
            <LogoutIcon className="w-[18px] h-[18px]" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
