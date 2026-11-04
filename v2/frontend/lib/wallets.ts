// Which wallets we know about and which chains each one supports.
//
// This is a small table we keep up to date by hand. The wallet picker uses it
// to show only the wallets that work on the chosen chain, and to explain why a
// detected wallet is greyed out ("Base only").
//
// Icons: at runtime, wallets installed in the browser announce their own icon
// through EIP-6963 (EVM) or the Wallet Standard (Solana); use that when it is
// there. The bundled icons in /public/wallets (see NOTICE.md there) are only
// the fallback for wallets that are not installed (phone, WalletConnect) and
// for the design preview.

export type ChainId = "base" | "robinhood" | "solana";

export interface ChainInfo {
  id: ChainId;
  name: string;
  /** Short label for chips. */
  short: string;
  icon: string;
  kind: "evm" | "solana";
}

export const CHAINS: ChainInfo[] = [
  { id: "base", name: "Base", short: "Base", icon: "/wallets/chain-base.svg", kind: "evm" },
  { id: "robinhood", name: "Robinhood Chain", short: "Robinhood", icon: "/wallets/chain-robinhood.svg", kind: "evm" },
  { id: "solana", name: "Solana", short: "Solana", icon: "/wallets/chain-solana.svg", kind: "solana" },
];

export function chainInfo(id: ChainId): ChainInfo {
  return CHAINS.find((c) => c.id === id) ?? CHAINS[0];
}

export interface WalletInfo {
  id: string;
  name: string;
  chains: ChainId[];
  /** Fallback icon (EIP-6963 / Wallet Standard icon wins at runtime). */
  icon: string;
  /** Works from a phone browser (opens the wallet app). False for extension-only wallets. */
  mobile?: boolean;
  /** Short line under the name. */
  note?: string;
  /** Per-chain override of `note`. */
  chainNotes?: Partial<Record<ChainId, string>>;
}

export const WALLETS: WalletInfo[] = [
  { id: "metamask", name: "MetaMask", chains: ["base", "robinhood"], icon: "/wallets/metamask.svg", chainNotes: { robinhood: "Adds Robinhood Chain if needed" } },
  { id: "robinhood-wallet", name: "Robinhood Wallet", chains: ["robinhood"], icon: "/wallets/chain-robinhood.svg", note: "Opens the app" },
  { id: "coinbase", name: "Coinbase Wallet", chains: ["base"], icon: "/wallets/coinbase.svg", note: "App, extension or Smart Wallet (passkey)" },
  { id: "rabby", name: "Rabby", chains: ["base", "robinhood"], icon: "/wallets/rabby.svg", mobile: false },
  { id: "rainbow", name: "Rainbow", chains: ["base"], icon: "/wallets/rainbow.svg" },
  { id: "trust", name: "Trust Wallet", chains: ["base", "robinhood"], icon: "/wallets/trust.svg" },
  { id: "phantom", name: "Phantom", chains: ["base", "solana"], icon: "/wallets/phantom.svg" },
  { id: "solflare", name: "Solflare", chains: ["solana"], icon: "/wallets/solflare.svg" },
  { id: "backpack", name: "Backpack", chains: ["solana"], icon: "/wallets/backpack.svg", mobile: false },
  { id: "walletconnect", name: "WalletConnect", chains: ["base", "robinhood"], icon: "/wallets/wallet-connect.svg", note: "Rainbow, Trust, other phone wallets" },
];

export function walletInfo(id: string): WalletInfo | undefined {
  return WALLETS.find((w) => w.id === id);
}

export interface WalletListOptions {
  /** Ids of wallets found in this browser (EIP-6963 / Wallet Standard). */
  detectedIds?: string[];
  /** Phone browser: only wallets that have an app to open. */
  mobile?: boolean;
  /** Put this wallet first (the last-used one, sign-in only). */
  firstId?: string;
  /** Rows to leave out (WalletConnect when no project id is set). */
  hiddenIds?: string[];
}

export interface WalletList {
  available: WalletInfo[];
  /** Detected here, but no support for the chain. */
  unavailable: WalletInfo[];
}

/** Wallets for one chain: detected first (last-used before that), then the rest. */
export function walletsForChain(chain: ChainId, opts: WalletListOptions = {}): WalletList {
  const detected = new Set(opts.detectedIds ?? []);
  const hidden = new Set(opts.hiddenIds ?? []);
  const pool = WALLETS.filter((w) => !hidden.has(w.id) && (!opts.mobile || w.mobile !== false || detected.has(w.id)));
  const rank = (w: WalletInfo) => (w.id === opts.firstId ? 0 : detected.has(w.id) ? 1 : w.id === "walletconnect" ? 3 : 2);
  const available = pool.filter((w) => w.chains.includes(chain)).sort((a, b) => rank(a) - rank(b));
  const unavailable = pool.filter((w) => !w.chains.includes(chain) && detected.has(w.id));
  return { available, unavailable };
}

/** Short form of an address: 0x71C7…976F. */
export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}
