"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { LastUsed } from "../components/auth";
import { DesignHome } from "./DesignHome";
import { AccountDemo, ResetDemo, SignInDemo, WalletScreen } from "./demos";

// "/design/": a clickable gallery of the new sign-in and account screens.
// UI only, sample data, no session and no canister calls. Labels (A, A1, W1...)
// match the wireframes in the approved spec.

const PASSKEY: LastUsed = { kind: "passkey", team: "FC Lisbon Owls", device: "Passkey on this device" };
const EMAIL: LastUsed = { kind: "email", email: "owls@mail.com" };
const WALLET: LastUsed = { kind: "wallet", team: "Red Comets", address: "0x71C7…976F", walletId: "metamask", walletName: "MetaMask" };

interface Screen {
  id: string;
  group: string;
  label: string;
  hint: string;
  render: () => ReactNode;
}

const detectedEvm = ["metamask", "rabby"];

const SCREENS: Screen[] = [
  { id: "home-out", group: "Home", label: "Home, signed out", hint: "Click Sign in to open the sign-in dialog.", render: () => <HomeOut /> },
  { id: "home-in", group: "Home", label: "Home, signed in, account menu", hint: "Open the menu: Account and sign-in, Sign out.", render: () => <HomeIn /> },

  { id: "a", group: "Sign in", label: "A · First visit", hint: "Type an email and Continue. An email with \"new\" in it goes to create-account.", render: () => <SignInDemo /> },
  { id: "a1", group: "Sign in", label: "A1 · Last used: passkey", hint: "Passkey block with the team.", render: () => <SignInDemo last={PASSKEY} /> },
  { id: "a1b", group: "Sign in", label: "A1b · Last used: email", hint: "Email prefilled and marked Last used.", render: () => <SignInDemo last={EMAIL} initialEmail="owls@mail.com" /> },
  { id: "w4", group: "Sign in", label: "W4 · Last used: wallet", hint: "Wallet block with team and address.", render: () => <SignInDemo last={WALLET} /> },
  { id: "a-nopk", group: "Sign in", label: "A · No passkey support", hint: "Passkey buttons hidden (some in-app browsers).", render: () => <SignInDemo passkeysAvailable={false} /> },
  { id: "a2", group: "Sign in", label: "A2 · Password", hint: "Type \"wrong\" to see the error. Forgot password? opens N.", render: () => <SignInDemo initialStep="password" initialEmail="owls@mail.com" /> },
  { id: "a3", group: "Sign in", label: "A3 · Create account", hint: "Create account then shows the one-time passkey nudge (D).", render: () => <SignInDemo initialStep="create" initialEmail="new@mail.com" /> },
  { id: "o", group: "Sign in", label: "N/O · Forgot password", hint: "Send reset link goes to P.", render: () => <SignInDemo initialStep="forgot" initialEmail="owls@mail.com" /> },
  { id: "p", group: "Sign in", label: "P · Reset link sent", hint: "Resend counts down from 60 s.", render: () => <SignInDemo initialStep="sent" initialEmail="owls@mail.com" /> },

  { id: "w1", group: "Wallet", label: "W1 · Base (sign-in)", hint: "Chain chips switch the list. Last chain and wallet are marked. Pick a wallet.", render: () => <WalletScreen mode="signin" detected={detectedEvm} lastChain="base" lastWalletId="metamask" lastAddress="0x71C7…976F" /> },
  { id: "w1s", group: "Wallet", label: "W1s · Solana", hint: "Wallet Standard wallets.", render: () => <WalletScreen mode="signin" initialChain="solana" detected={["phantom"]} lastChain="base" lastWalletId="metamask" /> },
  { id: "w1r", group: "Wallet", label: "W1r · Robinhood (greyed group)", hint: "Coinbase and Phantom are detected but not available on this chain. Tap one to switch chain.", render: () => <WalletScreen mode="signin" initialChain="robinhood" detected={["metamask", "coinbase", "phantom"]} lastChain="base" lastWalletId="metamask" /> },
  { id: "w1m", group: "Wallet", label: "W1m · Phone browser", hint: "No extensions: rows open the wallet app.", render: () => <WalletScreen mode="signin" mobile /> },
  { id: "w1add", group: "Wallet", label: "Add a wallet (no Last marks)", hint: "Phantom leads to merge L1, Rabby to blocked L2.", render: () => <WalletScreen mode="add" detected={["metamask", "rabby", "phantom"]} lastChain="base" lastWalletId="metamask" /> },
  { id: "w2", group: "Wallet", label: "W2 · Connecting", hint: "Moves on to W3 by itself.", render: () => <WalletScreen mode="signin" initialStage="connecting" initialWallet="metamask" /> },
  { id: "w3", group: "Wallet", label: "W3 · Sign the message", hint: "Cancel returns to the list with a note.", render: () => <WalletScreen mode="signin" initialStage="sign" initialWallet="metamask" lastWalletId="metamask" lastAddress="0x71C7…976F" /> },
  { id: "w6", group: "Wallet", label: "W6 · Errors", hint: "Cancelled and slow signature check, shown under the list.", render: () => <WalletScreen mode="signin" initialError="check-failed" detected={["coinbase"]} /> },
  { id: "w6c", group: "Wallet", label: "W6 · Cancelled", hint: "Wallet request cancelled.", render: () => <WalletScreen mode="signin" initialError="cancelled" detected={["coinbase"]} /> },

  { id: "f", group: "Account", label: "F · Account page", hint: "Open any row. Remove asks Confirm it's you. Change the session length.", render: () => <AccountDemo /> },
  { id: "g", group: "Account", label: "G · No email attached", hint: "Warning banner and Add email sign-in.", render: () => <AccountDemo scenario="noemail" /> },
  { id: "h", group: "Account", label: "H · Add a way to sign in", hint: "Email is hidden when the account already has one.", render: () => <AccountDemo initialView={{ name: "add" }} /> },
  { id: "i", group: "Account", label: "I · Passkey details", hint: "Rename (Save name), Remove passkey.", render: () => <AccountDemo initialView={{ name: "method", id: "pk2" }} /> },
  { id: "w7", group: "Account", label: "W7 · Wallet details", hint: "Use for rewards toggle and network picker.", render: () => <AccountDemo initialView={{ name: "method", id: "w1" }} /> },
  { id: "t", group: "Account", label: "T · Email details", hint: "Change password, change email, remove.", render: () => <AccountDemo initialView={{ name: "method", id: "em1" }} /> },
  { id: "j", group: "Account", label: "J · Confirm it's you", hint: "Any option completes the removal.", render: () => <AccountDemo initialView={{ name: "method", id: "pk2" }} confirmFor="pk2" /> },
  { id: "k", group: "Account", label: "K · Last method", hint: "Remove is disabled, with a shortcut to add another.", render: () => <AccountDemo scenario="last" initialView={{ name: "method", id: "pk1" }} /> },
  { id: "l1", group: "Account", label: "L1 · Merge into old account", hint: "Switch or use a different wallet.", render: () => <AccountDemo overlayState="merge" /> },
  { id: "l2", group: "Account", label: "L2 · Both accounts have history", hint: "No merge.", render: () => <AccountDemo overlayState="blocked" /> },
  { id: "m", group: "Account", label: "M · After adding a passkey", hint: "Confirmation banner and New pill.", render: () => <AccountDemo newPasskey banner="Passkey added. You can now sign in with Face ID on this iPhone." /> },

  { id: "r", group: "Reset", label: "R · Set a new password", hint: "Opened from the emailed link.", render: () => <ResetDemo /> },
  { id: "s", group: "Reset", label: "S · Link expired", hint: "Used, expired or unknown link.", render: () => <ResetDemo expired /> },
];

function HomeOut() {
  const [open, setOpen] = useState(false);
  return open ? <SignInDemo /> : <DesignHome signedIn={false} onSignIn={() => setOpen(true)} />;
}

function HomeIn() {
  const [out, setOut] = useState(false);
  const [account, setAccount] = useState(false);
  if (account) return <AccountDemo />;
  return <DesignHome signedIn={!out} menuOpen onSignIn={() => setOut(false)} onSignOut={() => setOut(true)} onAccount={() => setAccount(true)} />;
}

export default function DesignPage() {
  const [id, setId] = useState(SCREENS[0].id);

  // The URL hash names the screen, so a state can be linked: /design/#a1
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1);
      if (SCREENS.some((s) => s.id === h)) setId(h);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const go = useCallback((next: string) => {
    setId(next);
    try { window.history.replaceState(null, "", `#${next}`); } catch { /* ignore */ }
  }, []);

  const index = SCREENS.findIndex((s) => s.id === id);
  const screen = SCREENS[index];
  const groups = Array.from(new Set(SCREENS.map((s) => s.group)));

  return (
    <div className="min-h-screen w-full text-gray-900">
      <div className="sticky top-0 z-[60] h-[4.75rem] bg-gray-950 text-white px-3 py-2 flex flex-col justify-center gap-1.5 border-b border-white/10">
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded bg-yellow-400 px-1.5 py-0.5 font-bold text-black uppercase tracking-wide">Design preview</span>
          <span className="text-gray-300">Sample data, nothing is saved or sent</span>
          <span className="hidden md:inline ml-auto text-gray-400 truncate">{screen.hint}</span>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Screen"
            value={id}
            onChange={(e) => go(e.target.value)}
            className="flex-1 min-w-0 h-9 rounded-md bg-gray-800 border border-gray-700 px-2 text-sm text-white"
          >
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {SCREENS.filter((s) => s.group === g).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </optgroup>
            ))}
          </select>
          <button type="button" aria-label="Previous screen" disabled={index === 0} onClick={() => go(SCREENS[index - 1].id)} className="h-9 w-9 rounded-md bg-gray-800 hover:bg-gray-700 disabled:opacity-40">‹</button>
          <button type="button" aria-label="Next screen" disabled={index === SCREENS.length - 1} onClick={() => go(SCREENS[index + 1].id)} className="h-9 w-9 rounded-md bg-gray-800 hover:bg-gray-700 disabled:opacity-40">›</button>
        </div>
      </div>
      <div key={screen.id}>{screen.render()}</div>
    </div>
  );
}
