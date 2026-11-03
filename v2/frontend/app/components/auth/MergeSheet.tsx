"use client";

import { shortAddress } from "@/lib/wallets";
import { Card, LinkButton, Notice, OutlineButton, PrimaryButton, Sheet, TeamAvatar, WalletIcon } from "./ui";

export interface OtherAccount {
  team: string;
  elo: number;
  games: number;
  since: string;
  color?: string;
}

export interface MergeProps {
  /** The method being added, as shown to the player: "Wallet 0xA3f9…12bE". */
  methodLabel: string;
  walletId?: string;
  address?: string;
  other: OtherAccount;
  /** Team of the new, empty account that will be removed. */
  emptyTeam?: string;
  /** What comes along, e.g. "this passkey". */
  bringing?: string;
  onSwitch?: () => void;
  onDifferent?: () => void;
  onBackToAccount?: () => void;
  overlay?: string;
}

function OtherTeam({ other, address, walletId }: Pick<MergeProps, "other" | "address" | "walletId">) {
  return (
    <Card className="border-gray-200 bg-gray-50">
      <div className="flex items-center gap-3 p-3">
        <TeamAvatar name={other.team} color={other.color ?? "#ef4444"} />
        <div className="flex-1 min-w-0">
          <div className="font-bold">{other.team}</div>
          <div className="text-[13px] text-gray-500">Rating {other.elo.toLocaleString("en-US")} · {other.games} games · since {other.since}</div>
        </div>
        {walletId && address && <WalletIcon id={walletId} size={24} />}
      </div>
    </Card>
  );
}

/** L1: the other account has history, this one is empty: fold this one into it. */
export function MergeSheet(p: MergeProps) {
  return (
    <Sheet title="You already have an account" overlay={p.overlay}>
      <p className="text-sm text-gray-600">{p.methodLabel} signs in to:</p>
      <OtherTeam {...p} />
      <p className="text-sm text-gray-700">Switch to {p.other.team} and bring {p.bringing ?? "this passkey"} along.</p>
      <Notice tone="warn">
        This new account has no games, so it will be removed.{p.emptyTeam ? <> Its team name &quot;{p.emptyTeam}&quot; becomes free again.</> : null}
      </Notice>
      <PrimaryButton onClick={p.onSwitch}>Switch to {p.other.team}</PrimaryButton>
      <LinkButton onClick={p.onDifferent}>Use a different {p.address ? "wallet" : "method"}</LinkButton>
    </Sheet>
  );
}

/** L2: both accounts have played games, so they can't be joined. */
export function MergeBlocked(p: MergeProps & { via?: string }) {
  return (
    <Sheet title="Can't add this wallet" overlay={p.overlay}>
      {p.address && (
        <div className="flex items-center gap-2 rounded-lg bg-gray-100 px-3 py-2 text-sm">
          {p.walletId && <WalletIcon id={p.walletId} size={22} />}
          <span className="font-semibold">{shortAddress(p.address)}</span>
          {p.via && <span className="text-gray-500">{p.via}</span>}
        </div>
      )}
      <Notice tone="error">
        This wallet belongs to another account with games (team &quot;{p.other.team}&quot;). Both accounts have played, so they can&apos;t be joined. Sign in with this wallet to use that account, or pick a different one.
      </Notice>
      <PrimaryButton onClick={p.onDifferent}>Use a different wallet</PrimaryButton>
      <OutlineButton onClick={p.onBackToAccount}>Back to account</OutlineButton>
    </Sheet>
  );
}
