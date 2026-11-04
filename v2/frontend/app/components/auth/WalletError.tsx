"use client";

import type { ReactNode } from "react";
import { Notice } from "./ui";

export type WalletErrorKind = "cancelled" | "check-failed" | "locked" | "network" | "unsupported-chain";

const TEXT: Record<WalletErrorKind, (name?: string) => ReactNode> = {
  cancelled: () => "Wallet request cancelled.",
  "check-failed": () => "Couldn't check this wallet's signature. The Base network didn't answer in time. Try again in a moment.",
  locked: (n) => `${n ?? "Your wallet"} is locked. Unlock it and try again.`,
  network: () => "Couldn't reach the network. Check your connection and try again.",
  "unsupported-chain": (n) => `${n ?? "This wallet"} doesn't support the chain you picked. Pick another chain or wallet.`,
};

/** W6: a red note shown in place, under the wallet list. */
export function WalletError({ kind, walletName, children }: { kind: WalletErrorKind; walletName?: string; children?: ReactNode }) {
  return <Notice tone="error">{children ?? TEXT[kind](walletName)}</Notice>;
}
