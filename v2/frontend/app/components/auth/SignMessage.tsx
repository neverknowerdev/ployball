"use client";

import { chainInfo, shortAddress, walletInfo, type ChainId } from "@/lib/wallets";
import { LinkButton, ModalShell, OutlineButton, WalletIcon } from "./ui";

/** W2: waiting for the wallet to share its address. */
export function WalletConnecting({ walletId, onCancel, overlay }: { walletId: string; onCancel?: () => void; overlay?: string }) {
  const name = walletInfo(walletId)?.name ?? "your wallet";
  return (
    <ModalShell title="Connect a wallet" onClose={onCancel} overlay={overlay}>
      <div className="flex flex-col items-center text-center gap-3 py-3">
        <WalletIcon id={walletId} size={56} />
        <h3 className="text-lg font-bold">Open {name}</h3>
        <p className="text-sm text-gray-600">Approve the connection in {name} to continue.</p>
        <Spinner />
        <OutlineButton onClick={onCancel}>Cancel</OutlineButton>
      </div>
    </ModalShell>
  );
}

function Spinner() {
  return <span className="animate-spin rounded-full h-6 w-6 border-b-2 border-green-600" role="status" aria-label="Waiting" />;
}

export interface SignMessageProps {
  walletId: string;
  address: string;
  chain: ChainId;
  /** Site named in the sign-in message. */
  domain?: string;
  onCancel?: () => void;
  onOtherWallet?: () => void;
  overlay?: string;
}

/** W3: waiting for the sign-in signature. */
export function SignMessage({ walletId, address, chain, domain = "play.ployball.fun", onCancel, onOtherWallet, overlay }: SignMessageProps) {
  const w = walletInfo(walletId);
  const c = chainInfo(chain);
  return (
    <ModalShell title="Sign to continue" onClose={onCancel} overlay={overlay}>
      <div className="flex flex-col items-center text-center gap-3 py-1">
        <span className="w-14 h-14 rounded-full bg-gray-100 text-2xl flex items-center justify-center" aria-hidden>✍</span>
        <div className="flex items-center gap-2 rounded-lg bg-gray-100 px-3 py-2 text-sm">
          <WalletIcon id={walletId} size={22} />
          <span className="font-semibold">{shortAddress(address)}</span>
          <span className="text-gray-500">{w?.name}</span>
        </div>
        <p className="text-sm text-gray-600">
          {w?.name ?? "Your wallet"} will show a sign-in message from {domain} for {c.name}. Signing is free and doesn&apos;t send a transaction.
        </p>
        <Spinner />
        <OutlineButton onClick={onCancel}>Cancel</OutlineButton>
        <LinkButton onClick={onOtherWallet}>Use a different wallet</LinkButton>
      </div>
    </ModalShell>
  );
}
