"use client";

import type { ReactNode } from "react";
import { CHAINS, chainInfo, shortAddress, walletsForChain, type ChainId, type WalletInfo } from "@/lib/wallets";
import { ChainIcon, ChevronRight, ModalShell, Pill, WalletIcon, cx } from "./ui";

export interface WalletPickerProps {
  /** "Connect a wallet" for sign-in, "Add a wallet" on the Account page. */
  title?: string;
  chain: ChainId;
  onChainChange: (chain: ChainId) => void;
  onPick: (walletId: string) => void;
  onBack?: () => void;
  onClose?: () => void;
  /**
   * True only on the sign-in / sign-up screens. Then the last chain and wallet
   * are marked ("Last", "Last used") and the last wallet is listed first. On
   * the Account page ("Add a wallet") leave it false: no marks, no preselection.
   */
  signInContext?: boolean;
  lastChain?: ChainId;
  lastWalletId?: string;
  lastAddress?: string;
  /** Wallets found in this browser (EIP-6963 / Wallet Standard). */
  detectedIds?: string[];
  /** Phone browser: rows open the wallet app. */
  mobile?: boolean;
  /** Icons announced by installed wallets (EIP-6963 / Wallet Standard), by wallet id; they win over the bundled ones. */
  icons?: Record<string, string>;
  /** Rows to leave out. */
  hiddenIds?: string[];
  /** Chains the canister accepts; others are hidden. Default: all. */
  enabledChains?: ChainId[];
  /** Error or notice shown under the list (see WalletError). */
  footer?: ReactNode;
  /** A wallet whose request is in flight. */
  busyId?: string;
  overlay?: string;
  /** Render without the dialog frame (for embedding). */
  bare?: boolean;
}

export function WalletPicker(p: WalletPickerProps) {
  const { chain, signInContext = false, detectedIds = [], mobile = false } = p;
  const chains = CHAINS.filter((c) => !p.enabledChains || p.enabledChains.includes(c.id));
  const firstId = signInContext ? p.lastWalletId : undefined;
  const { available, unavailable } = walletsForChain(chain, { detectedIds, mobile, firstId, hiddenIds: p.hiddenIds });
  const info = chainInfo(chain);

  const rowNote = (w: WalletInfo): string | undefined => {
    if (mobile && !detectedIds.includes(w.id) && w.id !== "walletconnect") return "Opens the app";
    if (w.id === "walletconnect" && mobile) return "Other wallet via WalletConnect";
    return w.chainNotes?.[chain] ?? w.note;
  };

  const body = (
    <>
      <div>
        <div className="text-[13px] font-semibold text-gray-700 mb-1.5">Chain</div>
        <div role="tablist" aria-label="Chain" className="flex flex-wrap gap-2">
          {chains.map((c) => {
            const on = c.id === chain;
            return (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => p.onChainChange(c.id)}
                className={cx("h-10 pl-2.5 pr-3.5 rounded-full border text-sm font-semibold flex items-center gap-2 transition-colors", on ? "border-green-600 bg-green-50 text-gray-900 ring-2 ring-green-600/20" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50")}
              >
                <ChainIcon chain={c.id} />
                {c.short}
                {signInContext && p.lastChain === c.id && <span className="text-[11px] font-bold text-green-700">Last</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="text-[13px] font-semibold text-gray-700 mb-1.5">Wallet</div>
        <ul className="flex flex-col gap-2">
          {available.map((w) => {
            const isLast = signInContext && p.lastWalletId === w.id;
            const detected = detectedIds.includes(w.id);
            const note = rowNote(w);
            return (
              <li key={w.id}>
                <button
                  type="button"
                  onClick={() => p.onPick(w.id)}
                  disabled={p.busyId !== undefined && p.busyId !== w.id}
                  className={cx("w-full min-h-[56px] rounded-xl border px-3 py-2 flex items-center gap-3 text-left transition-colors disabled:opacity-50", isLast ? "border-2 border-green-600 bg-green-50" : "border-gray-200 bg-white hover:bg-gray-50")}
                >
                  <WalletIcon id={w.id} icon={p.icons?.[w.id]} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-[15px] truncate">{w.name}</span>
                    {isLast && p.lastAddress ? (
                      <span className="block text-[13px] text-gray-500">{shortAddress(p.lastAddress)}</span>
                    ) : (
                      note && <span className="block text-[13px] text-gray-500 leading-tight">{note}</span>
                    )}
                  </span>
                  {isLast && <Pill tone="green">Last used</Pill>}
                  {detected && !isLast && <Pill tone="blue">Detected</Pill>}
                  {p.busyId === w.id ? <span className="text-xs text-gray-500">Connecting…</span> : !isLast && !detected && <ChevronRight />}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {unavailable.length > 0 && (
        <div>
          <div className="text-[13px] font-semibold text-gray-500 mb-1.5">Not available on {info.name}</div>
          <ul className="flex flex-col gap-2">
            {unavailable.map((w) => {
              const target = w.chains[0];
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    onClick={() => p.onChainChange(target)}
                    title={`Switch to ${chainInfo(target).name}`}
                    className="w-full min-h-[52px] rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 flex items-center gap-3 text-left opacity-70 hover:opacity-100"
                  >
                    <span className="grayscale"><WalletIcon id={w.id} /></span>
                    <span className="flex-1 min-w-0 font-semibold text-[15px] text-gray-600 truncate">{w.name}</span>
                    <span className="text-xs text-gray-500">{w.chains.length === 1 ? `${chainInfo(w.chains[0]).short} only` : w.chains.map((c) => chainInfo(c).short).join(", ")}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {p.footer}
      <p className="text-xs text-gray-500 text-center">
        {mobile ? "No wallet app? Email or passkey is quicker. You can add a wallet later." : info.kind === "solana" ? "Signing in is free: no transaction, no fees." : "Signing in is free: no transaction, no gas."}
      </p>
    </>
  );

  if (p.bare) return <div className="flex flex-col gap-4">{body}</div>;
  return (
    <ModalShell title={p.title ?? "Connect a wallet"} onBack={p.onBack} onClose={p.onClose} overlay={p.overlay} label={p.title ?? "Connect a wallet"}>
      {body}
    </ModalShell>
  );
}
