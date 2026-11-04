// Solana wallets through the Wallet Standard (Phantom, Solflare, Backpack and
// any other wallet that registers itself). Sign-in only needs two features:
// connect, and sign a message. The message is the SIWS text from the canister.

import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/base';
import bs58 from 'bs58';

interface ConnectFeature {
  connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }>;
}
interface SignMessageFeature {
  signMessage(...inputs: { account: WalletAccount; message: Uint8Array }[]): Promise<readonly { signedMessage: Uint8Array; signature: Uint8Array }[]>;
}

export interface SolanaWallet {
  /** Id from lib/wallets.ts when it is a known wallet, else a slug of the name. */
  id: string;
  name: string;
  icon: string;
  wallet: Wallet;
}

const KNOWN: [string, RegExp][] = [
  ['phantom', /phantom/i],
  ['solflare', /solflare/i],
  ['backpack', /backpack/i],
];

const supports = (w: Wallet) => 'standard:connect' in w.features && 'solana:signMessage' in w.features;

/** Solana wallets installed in this browser. */
export function detectSolanaWallets(): SolanaWallet[] {
  if (typeof window === 'undefined') return [];
  return getWallets()
    .get()
    .filter(supports)
    .map((wallet) => ({ id: KNOWN.find(([, re]) => re.test(wallet.name))?.[0] ?? wallet.name.toLowerCase().replace(/\W+/g, '-'), name: wallet.name, icon: wallet.icon, wallet }));
}

/** Calls `onChange` when a wallet registers or leaves. Returns the unsubscribe function. */
export function watchSolanaWallets(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const api = getWallets();
  const offs = [api.on('register', onChange), api.on('unregister', onChange)];
  return () => offs.forEach((off) => off());
}

export interface SolanaConnection {
  /** Base58 public key. */
  address: string;
  /** Signs UTF-8 text and returns the base58 signature the canister expects. */
  sign: (message: string) => Promise<string>;
}

export async function connectSolana(w: SolanaWallet): Promise<SolanaConnection> {
  const connect = (w.wallet.features['standard:connect'] as ConnectFeature).connect;
  const { accounts } = await connect.call(w.wallet.features['standard:connect']);
  const account = accounts[0] ?? w.wallet.accounts[0];
  if (!account) throw new Error(`${w.name} did not share an account`);
  const signer = w.wallet.features['solana:signMessage'] as SignMessageFeature;
  return {
    address: account.address,
    sign: async (message) => {
      const [out] = await signer.signMessage({ account, message: new TextEncoder().encode(message) });
      if (!out) throw new Error('Wallet request cancelled.');
      return bs58.encode(out.signature);
    },
  };
}
