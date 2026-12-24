// "Last used" memory: the sign-in way (it only drives which block the sign-in
// dialog highlights) and the practice bot level. Browser-only convenience. Every read and write is wrapped, because
// storage can be missing or blocked (private mode, embedded browsers).

import type { BotLevel } from '@/lib/engine';
import type { ChainId } from '@/lib/wallets';

const LAST_SIGN_IN = 'ployball.lastSignIn';
const LAST_WALLET = 'ployball.lastWallet';
const WALLET_IDS = 'ployball.walletIds';
const PRACTICE_LEVEL = 'ployball.practiceLevel';

export interface LastSignIn {
  method: 'passkey' | 'email' | 'wallet';
  /** Team name when known, else the email or a short address. */
  label: string;
  email?: string;
  address?: string;
  chain?: ChainId;
  walletId?: string;
  credentialId?: string;
}

export interface LastWallet {
  chain: ChainId;
  walletId: string;
  address: string;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: the memory just doesn't persist.
  }
}

export const getLastSignIn = () => read<LastSignIn>(LAST_SIGN_IN);
export const setLastSignIn = (v: LastSignIn) => write(LAST_SIGN_IN, v);
export const getLastWallet = () => read<LastWallet>(LAST_WALLET);
export const setLastWallet = (v: LastWallet) => write(LAST_WALLET, v);

/** "Not you?": forgets the remembered sign-in and wallet. */
export function clearLast() {
  try {
    localStorage.removeItem(LAST_SIGN_IN);
    localStorage.removeItem(LAST_WALLET);
  } catch {
    // ignore
  }
}

/** Which wallet app an address was used with, so the Account page can show its logo. */
export const rememberWalletId = (address: string, walletId: string) => write(WALLET_IDS, { ...(read<Record<string, string>>(WALLET_IDS) ?? {}), [address.toLowerCase()]: walletId });
export const walletIdFor = (address: string): string | undefined => read<Record<string, string>>(WALLET_IDS)?.[address.toLowerCase()];

/** The bot level last picked for practice; Easy until one is picked. */
export const getPracticeLevel = (): BotLevel => {
  const v = read<number>(PRACTICE_LEVEL);
  return v === 1 || v === 2 ? v : 0;
};
export const setPracticeLevel = (v: BotLevel) => write(PRACTICE_LEVEL, v);
