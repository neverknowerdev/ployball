"use client";

// Small shared pieces for the sign-in and account screens. Presentational only.

import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { chainInfo, walletInfo, type ChainId } from "@/lib/wallets";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/* Icons ------------------------------------------------------------------ */

type IconProps = { className?: string };
const base = (className?: string) => ({
  className: className ?? "w-5 h-5",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  viewBox: "0 0 24 24",
  "aria-hidden": true,
});

export const KeyIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2 20 3" /><path d="m17 6 3 3" /><path d="m15 8 2 2" /></svg>
);
export const MailIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
);
export const WalletGlyph = ({ className }: IconProps) => (
  <svg {...base(className)}><path d="M3 7a2 2 0 012-2h13a1 1 0 011 1v2M3 7v10a2 2 0 002 2h14a1 1 0 001-1v-3M3 7h16a1 1 0 011 1v3m0 0h-4a2 2 0 000 4h4m0-4v4" /></svg>
);
export const ChevronRight = ({ className }: IconProps) => (
  <svg {...base(className ?? "w-4 h-4 text-gray-400")}><path d="m9 6 6 6-6 6" /></svg>
);
export const ChevronDown = ({ className }: IconProps) => (
  <svg {...base(className ?? "w-4 h-4")}><path d="m6 9 6 6 6-6" /></svg>
);
export const BackIcon = ({ className }: IconProps) => (
  <svg {...base(className ?? "w-4 h-4")}><path d="m15 6-6 6 6 6" /></svg>
);
export const PlusIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><path d="M12 5v14M5 12h14" /></svg>
);
export const CheckIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><path d="m5 12 5 5 9-10" /></svg>
);
export const CloseIcon = ({ className }: IconProps) => (
  <svg {...base(className ?? "w-4 h-4")}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const WarnIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><path d="M12 3 2 20h20L12 3z" /><path d="M12 10v4M12 17.5v.01" /></svg>
);
export const PenIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><path d="M4 20h4L19 9l-4-4L4 16v4z" /><path d="m13.5 6.5 4 4" /></svg>
);
export const LogoutIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><path d="M9 4H5a1 1 0 00-1 1v14a1 1 0 001 1h4" /><path d="M16 8l4 4-4 4M20 12H9" /></svg>
);
export const UserIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" /></svg>
);
export const SwapIcon = ({ className }: IconProps) => (
  <svg {...base(className)}><path d="M7 4v14m0 0-3-3m3 3 3-3M17 20V6m0 0-3 3m3-3 3 3" /></svg>
);

/* Logos ------------------------------------------------------------------ */

/** A bundled wallet logo (fallback; installed wallets bring their own via EIP-6963). */
export function WalletIcon({ id, icon, size = 36 }: { id?: string; icon?: string; size?: number }) {
  const src = icon ?? (id ? walletInfo(id)?.icon : undefined);
  const style = { width: size, height: size };
  if (!src) {
    return (
      <span style={style} className="inline-flex items-center justify-center rounded-lg bg-gray-200 text-gray-600 shrink-0">
        <WalletGlyph className="w-1/2 h-1/2" />
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" style={style} className="rounded-lg shrink-0" />;
}

export function ChainIcon({ chain, size = 18 }: { chain: ChainId; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={chainInfo(chain).icon} alt="" style={{ width: size, height: size }} className="rounded-full shrink-0" />;
}

/** Team avatar: yellow square with the first two letters, like the home page. */
export function TeamAvatar({ name, size = 40, color }: { name: string; size?: number; color?: string }) {
  return (
    <span
      style={{ width: size, height: size, background: color ?? "#facc15", fontSize: Math.round(size * 0.34) }}
      className={cx("shrink-0 rounded-lg border-2 border-black flex items-center justify-center font-bold", color ? "text-white" : "text-black")}
    >
      {name.substring(0, 2).toUpperCase()}
    </span>
  );
}

/* Controls --------------------------------------------------------------- */

const btn = "w-full h-12 rounded-lg font-semibold text-[15px] flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed";

export function PrimaryButton({ className, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={cx(btn, "bg-green-600 text-white hover:bg-green-700", className)} />;
}
export function BlackButton({ className, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={cx(btn, "bg-black text-white hover:bg-gray-800", className)} />;
}
export function OutlineButton({ className, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={cx(btn, "bg-white text-gray-900 border border-gray-300 hover:bg-gray-50", className)} />;
}
export function DangerButton({ className, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={cx(btn, "bg-white text-red-700 border border-red-300 hover:bg-red-50", className)} />;
}
export function LinkButton({ className, ...p }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={cx("text-sm text-blue-600 hover:underline self-center disabled:text-gray-400 disabled:no-underline", className)} />;
}

export function Field({ label, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-semibold text-gray-700">{label}</span>
      <input
        {...p}
        className="w-full h-12 rounded-lg border border-gray-300 bg-white px-3.5 text-[15px] text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-green-600 focus:ring-[3px] focus:ring-green-600/20"
      />
      {hint && <span className="text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

export function Divider({ children = "or" }: { children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 text-xs text-gray-400">
      <span className="flex-1 h-px bg-gray-200" />
      {children}
      <span className="flex-1 h-px bg-gray-200" />
    </div>
  );
}

type PillTone = "green" | "blue" | "gray" | "amber";
const TONES: Record<PillTone, string> = {
  green: "bg-green-100 text-green-800",
  blue: "bg-blue-100 text-blue-800",
  gray: "bg-gray-100 text-gray-600",
  amber: "bg-yellow-100 text-yellow-800",
};
export function Pill({ tone = "gray", children, className }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return <span className={cx("text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap", TONES[tone], className)}>{children}</span>;
}

export function Notice({ tone, children }: { tone: "error" | "warn" | "info" | "ok"; children: ReactNode }) {
  const t = {
    error: "bg-red-50 text-red-800 border-red-200",
    warn: "bg-yellow-50 text-yellow-900 border-yellow-300",
    info: "bg-blue-50 text-blue-900 border-blue-200",
    ok: "bg-green-50 text-green-900 border-green-200",
  }[tone];
  return <div role={tone === "error" ? "alert" : undefined} className={cx("rounded-lg border p-3 text-sm leading-snug", t)}>{children}</div>;
}

/* Containers ------------------------------------------------------------- */

/**
 * Centred dialog on a dimmed backdrop. `overlay` positions the backdrop: the
 * default covers the viewport, the design gallery passes "absolute inset-0" to
 * keep it inside its stage.
 */
export function ModalShell({
  title,
  onClose,
  onBack,
  children,
  overlay = "fixed inset-0 z-50",
  label,
}: {
  title: string;
  onClose?: () => void;
  onBack?: () => void;
  children: ReactNode;
  overlay?: string;
  label?: string;
}) {
  // Escape closes the dialog, like its Close button.
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className={cx(overlay, "flex items-start sm:items-center justify-center bg-gray-900/60 p-4 pt-14 sm:pt-4 overflow-y-auto")}>
      <div role="dialog" aria-label={label ?? title} className="modal w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden text-gray-900">
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-gray-200">
          {onBack ? (
            <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm font-medium text-gray-700 hover:text-black">
              <BackIcon /> Back
            </button>
          ) : (
            <h2 className="text-[19px] font-bold">{title}</h2>
          )}
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 rounded-lg bg-gray-100 text-gray-500 hover:bg-gray-200 flex items-center justify-center">
              <CloseIcon />
            </button>
          )}
        </div>
        <div className="p-5 flex flex-col gap-3">
          {onBack && <h2 className="text-xl font-bold">{title}</h2>}
          {children}
        </div>
      </div>
    </div>
  );
}

/** Bottom sheet on a phone, centred card from sm up. */
export function Sheet({ title, children, overlay = "fixed inset-0 z-50", onDismiss }: { title: string; children: ReactNode; overlay?: string; onDismiss?: () => void }) {
  return (
    <div className={cx(overlay, "flex items-end sm:items-center justify-center bg-gray-900/60 sm:p-4")} onClick={onDismiss}>
      <div role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl px-5 pt-3 pb-6 flex flex-col gap-3 text-gray-900 max-h-full overflow-y-auto">
        <div className="mx-auto h-1 w-10 rounded-full bg-gray-300 sm:hidden" />
        <h2 className="text-lg font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** The white rounded card used all over the home page. */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("w-full bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden", className)}>{children}</div>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-semibold text-gray-200 uppercase tracking-wide mt-5 mb-2 px-1">{children}</h3>;
}
