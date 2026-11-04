"use client";

import { shortAddress } from "@/lib/wallets";
import { KeyIcon, LinkButton, OutlineButton, PrimaryButton, Sheet, WalletIcon } from "./ui";

export interface ConfirmItsYouProps {
  /** What is being confirmed, e.g. `remove "Windows Hello"`. */
  action: string;
  /** The ways the player can still prove it. Omit one to hide it. */
  passkeyName?: string;
  wallet?: { address: string; walletId: string };
  hasPassword?: boolean;
  onPasskey?: () => void;
  onWallet?: () => void;
  onPassword?: () => void;
  onCancel?: () => void;
  overlay?: string;
}

/** J: step-up before removing a method, changing the email or signing out other devices. */
export function ConfirmItsYou(p: ConfirmItsYouProps) {
  return (
    <Sheet title="Confirm it's you" overlay={p.overlay} onDismiss={p.onCancel}>
      <p className="text-sm text-gray-600">To {p.action}, confirm with another way you sign in.</p>
      {p.passkeyName && <PrimaryButton onClick={p.onPasskey}><KeyIcon /> Use {p.passkeyName}</PrimaryButton>}
      {p.wallet && (
        <OutlineButton onClick={p.onWallet}>
          <WalletIcon id={p.wallet.walletId} size={22} /> Sign with {shortAddress(p.wallet.address)}
        </OutlineButton>
      )}
      {p.hasPassword && <OutlineButton onClick={p.onPassword}>Enter password</OutlineButton>}
      <LinkButton onClick={p.onCancel}>Cancel</LinkButton>
    </Sheet>
  );
}
