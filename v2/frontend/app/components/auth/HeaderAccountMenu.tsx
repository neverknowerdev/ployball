"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogoutIcon, TeamAvatar, UserIcon, cx } from "./ui";

export interface HeaderAccountMenuProps {
  /** Team name, or the email / "Player" when there is no team yet. */
  label: string;
  onAccount?: () => void;
  onSignOut?: () => void;
  /** Start open (design preview). */
  defaultOpen?: boolean;
}

/** The black header button for a signed-in player, with its dropdown. */
export function HeaderAccountMenu({ label, onAccount, onSignOut, defaultOpen = false }: HeaderAccountMenuProps) {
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
        onClick={() => setOpen(!open)}
        className="h-10 pl-1.5 pr-2 rounded-lg bg-black text-white text-sm font-semibold flex items-center gap-2 hover:bg-gray-800 transition-colors"
      >
        <TeamAvatar name={label} size={28} />
        <span className="max-w-[140px] truncate">{label}</span>
        <ChevronDown className={cx("w-4 h-4 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div role="menu" aria-label="Account menu" className="absolute right-0 mt-2 w-56 rounded-xl bg-white text-gray-900 shadow-xl border border-gray-200 py-1 z-30">
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onAccount?.(); }} className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium hover:bg-gray-50 text-left">
            <UserIcon className="w-[18px] h-[18px]" /> Account and sign-in
          </button>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onSignOut?.(); }} className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-medium text-red-700 hover:bg-red-50 text-left border-t border-gray-100">
            <LogoutIcon className="w-[18px] h-[18px]" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
