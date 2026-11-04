import { createConfig, http } from 'wagmi';
import { coinbaseWallet, injected, walletConnect } from 'wagmi/connectors';
import { walletChains } from '@/lib/chains';

/** Set to enable the WalletConnect row (phone wallets); without it the row is hidden. */
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || '';

// Injected wallets are discovered through EIP-6963 (each announces its name and
// icon), so `injected()` stands in for every installed extension. Coinbase
// Wallet may be its app, extension or a Smart Wallet (passkey): the canister
// checks smart-wallet signatures on chain (ERC-1271 / ERC-6492).
export const wagmiConfig = createConfig({
  chains: walletChains,
  connectors: [
    injected(),
    coinbaseWallet({ appName: 'PloyBall', preference: { options: 'all' } }),
    ...(WALLETCONNECT_PROJECT_ID ? [walletConnect({ projectId: WALLETCONNECT_PROJECT_ID, metadata: { name: 'PloyBall', description: 'Tactical football', url: 'https://ployball.fun', icons: [] } })] : []),
  ],
  transports: Object.fromEntries(walletChains.map((c) => [c.id, http()])) as Record<(typeof walletChains)[number]['id'], ReturnType<typeof http>>,
  ssr: true,
});
