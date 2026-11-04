// Connects a wallet chosen in the picker and signs a message with it. EVM goes
// through wagmi (EIP-6963 discovery, Coinbase, WalletConnect), Solana through
// the Wallet Standard. The sign-in message itself comes from the canister.

import { connect, disconnect, getAccount, signMessage } from 'wagmi/actions';
import type { Connector } from 'wagmi';
import { wagmiConfig, WALLETCONNECT_PROJECT_ID } from '@/lib/wagmi';
import { connectSolana, detectSolanaWallets } from '@/lib/solana';
import { walletInfo, type ChainId } from '@/lib/wallets';
import type { ChainConfig } from '@/lib/backend';

export interface WalletConnection {
  kind: 'evm' | 'solana';
  address: string;
  sign: (message: string) => Promise<string>;
}

const PATTERNS: [string, RegExp][] = [
  ['metamask', /metamask/i],
  ['rabby', /rabby/i],
  ['rainbow', /rainbow/i],
  ['trust', /trust/i],
  ['phantom', /phantom/i],
  ['robinhood-wallet', /robinhood/i],
  ['coinbase', /coinbase/i],
];

/** Our wallet id for a wagmi connector, if it is one we list. */
export function evmWalletId(c: Connector): string | undefined {
  if (c.id === 'coinbaseWalletSDK') return 'coinbase';
  if (c.id === 'walletConnect') return 'walletconnect';
  const hay = `${c.id} ${c.name}`;
  return PATTERNS.find(([, re]) => re.test(hay))?.[0];
}

/** Wallets announcing themselves in this browser (EIP-6963), with their own icon. */
export function detectedEvm(connectors: readonly Connector[]): { id: string; icon?: string; connector: Connector }[] {
  const out: { id: string; icon?: string; connector: Connector }[] = [];
  for (const c of connectors) {
    if (c.type !== 'injected' || c.id === 'injected') continue;
    const id = evmWalletId(c);
    if (id && !out.some((o) => o.id === id)) out.push({ id, icon: c.icon, connector: c });
  }
  // A lone `window.ethereum` that announces nothing: name it by its flags.
  if (out.length === 0 && typeof window !== 'undefined') {
    const eth = (window as unknown as { ethereum?: { isMetaMask?: boolean; isRabby?: boolean; isTrust?: boolean } }).ethereum;
    const generic = connectors.find((c) => c.id === 'injected');
    const id = eth?.isRabby ? 'rabby' : eth?.isMetaMask ? 'metamask' : eth?.isTrust ? 'trust' : undefined;
    if (generic && eth && id) out.push({ id, connector: generic });
  }
  return out;
}

const walletName = (id: string) => walletInfo(id)?.name ?? 'Your wallet';

function pickConnector(walletId: string): Connector | undefined {
  const all = wagmiConfig.connectors;
  if (walletId === 'coinbase') return all.find((c) => c.id === 'coinbaseWalletSDK');
  if (walletId === 'walletconnect') return all.find((c) => c.id === 'walletConnect');
  return detectedEvm(all).find((d) => d.id === walletId)?.connector;
}

/** The phone wallet apps that open this page in their own browser. */
export function deepLinkFor(walletId: string): string | undefined {
  const url = window.location.href;
  switch (walletId) {
    case 'metamask':
      return `https://metamask.app.link/dapp/${url.replace(/^https?:\/\//, '')}`;
    case 'phantom':
      return `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(window.location.origin)}`;
    case 'trust':
      return `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(url)}`;
    default:
      return undefined;
  }
}

export const walletConnectEnabled = Boolean(WALLETCONNECT_PROJECT_ID);

export async function connectWallet(chain: ChainId, walletId: string): Promise<WalletConnection> {
  if (chain === 'solana') {
    const w = detectSolanaWallets().find((s) => s.id === walletId);
    if (!w) throw new Error(`${walletName(walletId)} was not found in this browser. Install it or open this page in its app.`);
    return { kind: 'solana', ...(await connectSolana(w)) };
  }
  const connector = pickConnector(walletId);
  if (!connector) {
    const link = isMobileBrowser() ? deepLinkFor(walletId) : undefined;
    if (link) {
      window.location.href = link;
      throw new Error(`Opening ${walletName(walletId)}…`);
    }
    throw new Error(`${walletName(walletId)} was not found in this browser. Install it or open this page in its app.`);
  }
  const current = getAccount(wagmiConfig);
  const existing = wagmiConfig.state.connections.get(connector.uid);
  const address =
    current.status === 'connected' && current.connector?.uid === connector.uid && current.address
      ? current.address
      : existing?.accounts[0] ?? (await connect(wagmiConfig, { connector })).accounts[0];
  if (!address) throw new Error(`${walletName(walletId)} did not share an account`);
  return { kind: 'evm', address, sign: (message) => signMessage(wagmiConfig, { account: address, connector, message }) };
}

/**
 * Guesses the chain chip from the browser, without asking for any permission:
 * the chain of an already connected EVM wallet, else the chain an installed EVM
 * wallet is on (`eth_chainId` needs no approval), else Solana when only Solana
 * wallets are installed. Returns undefined when nothing matches an enabled chip.
 */
export async function detectChip(
  evm: readonly { connector: Connector }[],
  solanaWallets: number,
  enabled: readonly ChainId[],
): Promise<ChainId | undefined> {
  const pick = (id?: number) => {
    const c = id ? chipFor(`eip155:${id}`) : undefined;
    return c && enabled.includes(c) ? c : undefined;
  };
  const connected = pick(getAccount(wagmiConfig).chainId);
  if (connected) return connected;
  for (const d of evm) {
    try {
      const provider = (await d.connector.getProvider()) as { request?: (a: { method: string }) => Promise<unknown> } | undefined;
      if (!provider?.request) continue;
      const hex = await Promise.race([provider.request({ method: 'eth_chainId' }), new Promise((r) => setTimeout(() => r(undefined), 800))]);
      const c = typeof hex === 'string' ? pick(parseInt(hex, 16)) : undefined;
      if (c) return c;
    } catch {
      // A wallet that refuses or is locked tells us nothing; try the next one.
    }
  }
  if (evm.length === 0 && solanaWallets > 0 && enabled.includes('solana')) return 'solana';
  return undefined;
}

/** Disconnects every EVM wallet (after sign-out, so a remembered wallet doesn't sign in again). */
export async function disconnectWallets() {
  for (const c of [...wagmiConfig.state.connections.values()].map((x) => x.connector)) {
    await disconnect(wagmiConfig, { connector: c }).catch(() => {});
  }
}

/** The CAIP-2 id the canister knows a chip by, from `get_settings().chains` (enabled only). */
export function caip2For(chain: ChainId, chains: readonly ChainConfig[]): string | undefined {
  const enabled = chains.filter((c) => c.enabled);
  const match = (c: ChainConfig) => (chain === 'solana' ? Boolean(c.caip2?.startsWith('solana:')) : !c.caip2 && (chain === 'base' ? [8453n, 84532n].includes(c.chain_id) : [4663n, 46630n].includes(c.chain_id)));
  const found = enabled.filter(match).sort((a, b) => Number(a.testnet) - Number(b.testnet))[0];
  return found ? (found.caip2 ?? `eip155:${found.chain_id}`) : undefined;
}

/** Chips for the picker: chains the canister has enabled. */
export function enabledChipChains(chains: readonly ChainConfig[]): ChainId[] {
  return (['base', 'robinhood', 'solana'] as ChainId[]).filter((c) => caip2For(c, chains));
}

/** Chip for a CAIP-2 id. */
export function chipFor(caip2: string): ChainId | undefined {
  if (caip2.startsWith('solana:')) return 'solana';
  const id = Number(caip2.split(':')[1]);
  return [8453, 84532].includes(id) ? 'base' : [4663, 46630].includes(id) ? 'robinhood' : undefined;
}

export const isMobileBrowser = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
