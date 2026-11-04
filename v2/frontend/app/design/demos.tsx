"use client";

// Clickable demos for the design preview. Sample data only, nothing is saved or sent.

import { useEffect, useState } from "react";
import type { ChainId } from "@/lib/wallets";
import {
  AccountPage, ConfirmItsYou, MergeBlocked, MergeSheet, PasskeyNudge, ResetExpired, ResetPassword, SignInModal, SignMessage, WalletConnecting, WalletError, WalletPicker,
  type AccountDevice, type AccountMethod, type AccountView, type LastUsed, type SignInStep, type WalletErrorKind,
} from "../components/auth";
import { Card, ModalShell, PrimaryButton } from "../components/auth/ui";
import { DesignHome } from "./DesignHome";

/** Overlay below the sticky preview bar (4.75rem tall). */
export const OVERLAY = "fixed inset-x-0 bottom-0 top-[4.75rem] z-50";

function Done({ title, text, onAgain }: { title: string; text: string; onAgain: () => void }) {
  return (
    <ModalShell title={title} overlay={OVERLAY}>
      <p className="text-sm text-gray-600">{text}</p>
      <PrimaryButton onClick={onAgain}>Start over</PrimaryButton>
    </ModalShell>
  );
}

/* Sign in ---------------------------------------------------------------- */

export function SignInDemo({ initialStep = "start", initialEmail = "", last, passkeysAvailable = true }: { initialStep?: SignInStep; initialEmail?: string; last?: LastUsed; passkeysAvailable?: boolean }) {
  const [step, setStep] = useState<SignInStep>(initialStep);
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<string | undefined>();
  const [wallet, setWallet] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [nudge, setNudge] = useState(false);
  const [resend, setResend] = useState(60);

  useEffect(() => {
    if (step !== "sent") return;
    setResend(60);
    const t = setInterval(() => setResend((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, [step]);

  const reset = () => { setStep("start"); setEmail(initialEmail); setError(undefined); setDone(null); setWallet(false); setNudge(false); };

  return (
    <DesignHome signedIn={false} onSignIn={reset}>
      {nudge && <PasskeyNudge overlay={OVERLAY} onAdd={() => { setNudge(false); setDone("Passkey added. You can now sign in with Face ID on this device."); }} onSkip={() => { setNudge(false); setDone("Account created. Now create your team!"); }} />}
      {done && !nudge && <Done title="Signed in" text={`${done} (design preview: nothing was sent)`} onAgain={reset} />}
      {wallet && !done && <WalletDemo mode="signin" onClose={() => setWallet(false)} onDone={() => { setWallet(false); setDone("Signed in with your wallet."); }} lastChain="base" lastWalletId="metamask" lastAddress="0x71C7…976F" detected={["metamask", "rabby"]} />}
      {!done && !wallet && !nudge && (
        <SignInModal
          overlay={OVERLAY}
          step={step}
          email={email}
          onEmailChange={(v) => { setEmail(v); setError(undefined); }}
          last={last}
          passkeysAvailable={passkeysAvailable}
          error={error}
          resendIn={resend}
          onClose={reset}
          // Prototype rule: an email containing "new" has no account yet.
          onContinue={() => setStep(email.toLowerCase().includes("new") ? "create" : "password")}
          onBack={() => { setError(undefined); setStep(step === "forgot" ? "password" : "start"); }}
          onSubmitPassword={(pw) => (pw === "wrong" ? setError("Wrong password. 4 tries left before a 15-minute pause.") : setDone("Signed in."))}
          onCreateAccount={() => setNudge(true)}
          onPasskey={() => setDone("Signed in with a passkey.")}
          onOtherPasskey={() => setDone("The passkey picker would open here.")}
          onWallet={() => setWallet(true)}
          onOtherWallet={() => setWallet(true)}
          onForgot={() => setStep("forgot")}
          onSendReset={() => { setResend(60); setStep("sent"); }}
          onBackToSignIn={() => setStep("start")}
        />
      )}
    </DesignHome>
  );
}

/* Wallet ----------------------------------------------------------------- */

type WalletStage = "pick" | "connecting" | "sign" | "merge" | "blocked";

export function WalletDemo({
  mode, initialChain = "base", mobile = false, detected = [], lastChain, lastWalletId, lastAddress, initialError, onClose, onDone, initialStage = "pick", initialWallet = "metamask",
}: {
  mode: "signin" | "add";
  initialChain?: ChainId;
  mobile?: boolean;
  detected?: string[];
  lastChain?: ChainId;
  lastWalletId?: string;
  lastAddress?: string;
  initialError?: WalletErrorKind;
  initialStage?: WalletStage;
  initialWallet?: string;
  onClose?: () => void;
  onDone?: (walletId: string) => void;
}) {
  const [chain, setChain] = useState<ChainId>(initialChain);
  const [stage, setStage] = useState<WalletStage>(initialStage);
  const [wallet, setWallet] = useState(initialWallet);
  const [error, setError] = useState<WalletErrorKind | undefined>(initialError);

  // Prototype timing: the wallet "answers" after a moment.
  useEffect(() => {
    if (stage === "connecting") {
      const t = setTimeout(() => setStage("sign"), 1400);
      return () => clearTimeout(t);
    }
    if (stage === "sign") {
      const t = setTimeout(() => {
        // In the add flow, Phantom is "already someone's empty account" and Rabby "has games".
        if (mode === "add" && wallet === "phantom") setStage("merge");
        else if (mode === "add" && wallet === "rabby") setStage("blocked");
        else onDone?.(wallet);
      }, 2600);
      return () => clearTimeout(t);
    }
  }, [stage, wallet, mode, onDone]);

  const address = wallet === "phantom" && chain === "solana" ? "7xKX…gAsU" : lastAddress && wallet === lastWalletId ? lastAddress : "0x71C7…976F";
  const retry = () => { setStage("pick"); };

  if (stage === "connecting") return <WalletConnecting overlay={OVERLAY} walletId={wallet} onCancel={() => { setError("cancelled"); retry(); }} />;
  if (stage === "sign") return <SignMessage overlay={OVERLAY} walletId={wallet} address={address} chain={chain} onCancel={() => { setError("cancelled"); retry(); }} onOtherWallet={retry} />;
  if (stage === "merge") return <MergeSheet overlay={OVERLAY} methodLabel={`Wallet ${address}`} walletId={wallet} address={address} other={{ team: "Red Comets", elo: 1412, games: 34, since: "Aug 2026" }} emptyTeam="Night Strikers" bringing="your passkey" onSwitch={() => onDone?.(wallet)} onDifferent={retry} />;
  if (stage === "blocked") return <MergeBlocked overlay={OVERLAY} methodLabel="" walletId={wallet} address="0xA3f9…12bE" via="Rabby · Base" other={{ team: "Red Comets", elo: 1412, games: 34, since: "Aug 2026" }} onDifferent={retry} onBackToAccount={onClose} />;

  return (
    <WalletPicker
      overlay={OVERLAY}
      title={mode === "add" ? "Add a wallet" : "Connect a wallet"}
      chain={chain}
      onChainChange={(c) => { setChain(c); setError(undefined); }}
      signInContext={mode === "signin"}
      lastChain={lastChain}
      lastWalletId={lastWalletId}
      lastAddress={lastAddress}
      detectedIds={detected}
      mobile={mobile}
      onBack={onClose}
      onClose={onClose}
      onPick={(id) => { setWallet(id); setError(undefined); setStage("connecting"); }}
      footer={error && <WalletError kind={error} walletName="Coinbase Wallet" />}
    />
  );
}

export function WalletScreen(props: Parameters<typeof WalletDemo>[0]) {
  const [open, setOpen] = useState(true);
  const [done, setDone] = useState(false);
  const reset = () => { setDone(false); setOpen(true); };
  return (
    <DesignHome signedIn={false} onSignIn={reset}>
      {open && !done && <WalletDemo {...props} onClose={() => setOpen(false)} onDone={() => setDone(true)} />}
      {done && <Done title="Signed in" text="The wallet signed the message. (design preview: nothing was sent)" onAgain={reset} />}
      {!open && !done && <Done title="Closed" text="The wallet dialog was closed." onAgain={reset} />}
    </DesignHome>
  );
}

/* Account ---------------------------------------------------------------- */

const PASSKEY_IPHONE: Extract<AccountMethod, { kind: "passkey" }> = { kind: "passkey", id: "pk1", name: "iPhone passkey", used: "today", thisDevice: true, added: "2 Nov 2026", lastUsed: "Today, 14:02", storedIn: "iCloud Keychain (synced)" };
const PASSKEY_WIN: Extract<AccountMethod, { kind: "passkey" }> = { kind: "passkey", id: "pk2", name: "Windows Hello", used: "12 Oct", added: "9 Oct 2026", lastUsed: "12 Oct, 09:31", storedIn: "This Windows PC" };
const EMAIL: Extract<AccountMethod, { kind: "email" }> = { kind: "email", id: "em1", email: "owls@mail.com", passwordChanged: "12 Oct" };
const WALLET_EVM: Extract<AccountMethod, { kind: "wallet" }> = { kind: "wallet", id: "w1", address: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F", walletId: "metamask", walletName: "MetaMask", chains: ["base", "robinhood"], main: true, rewardsChain: "base", added: "2 Nov 2026", used: "today" };
const WALLET_SOL: Extract<AccountMethod, { kind: "wallet" }> = { kind: "wallet", id: "w2", address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", walletId: "phantom", walletName: "Phantom", chains: ["solana"], added: "20 Oct 2026", used: "3 days ago" };

const DEVICES: AccountDevice[] = [
  { id: "d1", name: "iPhone · Safari", detail: "This device · via passkey", current: true },
  { id: "d2", name: "Mac · Chrome", detail: "2 days ago · via wallet" },
];

export type AccountScenario = "full" | "noemail" | "last";

export function AccountDemo({
  scenario = "full", initialView = { name: "list" }, confirmFor, banner, newPasskey, overlayState,
}: {
  scenario?: AccountScenario;
  initialView?: AccountView;
  /** Open "Confirm it's you" for removing this method id. */
  confirmFor?: string;
  banner?: string;
  newPasskey?: boolean;
  overlayState?: "merge" | "blocked";
}) {
  const initial: AccountMethod[] =
    scenario === "noemail" ? [PASSKEY_IPHONE] : scenario === "last" ? [{ ...PASSKEY_IPHONE, used: "today" }] : newPasskey ? [{ ...PASSKEY_IPHONE, isNew: true }, EMAIL] : [PASSKEY_IPHONE, PASSKEY_WIN, EMAIL, WALLET_EVM, WALLET_SOL];
  const [methods, setMethods] = useState<AccountMethod[]>(initial);
  const [devices, setDevices] = useState(DEVICES);
  const [view, setView] = useState<AccountView>(initialView);
  const [confirm, setConfirm] = useState<{ id: string } | { devices: true } | null>(confirmFor ? { id: confirmFor } : null);
  const [days, setDays] = useState(3);
  const [msg, setMsg] = useState<string | undefined>(banner);
  const [wallet, setWallet] = useState(false);
  const [sheet, setSheet] = useState<"merge" | "blocked" | null>(overlayState ?? null);
  const [nonce, setNonce] = useState(0);

  const name = scenario === "noemail" || scenario === "last" ? "Night Strikers" : "FC Lisbon Owls";
  const main = methods.find((m) => m.kind === "wallet" && m.main);
  const otherPasskey = methods.find((m): m is Extract<AccountMethod, { kind: "passkey" }> => m.kind === "passkey" && !(confirm && "id" in confirm && confirm.id === m.id));
  const target = confirm && "id" in confirm ? methods.find((m) => m.id === confirm.id) : undefined;

  const add = (m: AccountMethod, text?: string) => { setMethods((xs) => [...xs, m]); setMsg(text); setView({ name: "list" }); };
  const walletOf = (id: string): Extract<AccountMethod, { kind: "wallet" }> => ({ ...WALLET_EVM, id: `w-${id}-${nonce}`, walletId: id, walletName: id === "phantom" ? "Phantom" : id[0].toUpperCase() + id.slice(1), main: false, added: "Today", used: "just now", isNew: true, address: "0xB41d3e7a09c25f6a8C1e5D2b90F7a3c4E6d812aF" });

  return (
    <div className="min-h-[calc(100dvh-4.75rem)] w-full flex flex-col items-center p-4 font-sans">
      <AccountPage
        key={nonce}
        team={{ name, elo: scenario === "full" ? 1240 : 1000 }}
        rewardsTo={main && main.kind === "wallet" ? main.address : undefined}
        methods={methods}
        devices={devices}
        sessionDays={days}
        view={view}
        banner={msg}
        onView={(v) => { setView(v); if (v.name !== "list") setMsg(undefined); }}
        onAdd={(k) => {
          if (k === "passkey") add({ kind: "passkey", id: `pk-${nonce}-${methods.length}`, name: "Mac passkey", used: "today", isNew: true, added: "Today", lastUsed: "Today", storedIn: "iCloud Keychain (synced)" }, "Passkey added. You can now sign in with Face ID on this device.");
          else if (k === "email") add({ ...EMAIL, id: `em-${nonce}`, isNew: true }, "Email sign-in added.");
          else setWallet(true);
        }}
        onRename={(id, n) => { setMethods((xs) => xs.map((m) => (m.id === id && m.kind === "passkey" ? { ...m, name: n } : m))); setView({ name: "list" }); setMsg(`Renamed to "${n}".`); }}
        onRemove={(id) => setConfirm({ id })}
        onUseForRewards={(id, on) => setMethods((xs) => xs.map((m) => (m.kind === "wallet" ? { ...m, main: on && m.id === id } : m)))}
        onRewardsChain={(id, c) => setMethods((xs) => xs.map((m) => (m.id === id && m.kind === "wallet" ? { ...m, rewardsChain: c } : m)))}
        onChangePassword={() => setConfirm({ devices: true })}
        onSetPasswordWithoutOld={() => setConfirm({ devices: true })}
        onChangeEmail={() => setConfirm({ devices: true })}
        onSignOutDevice={(id) => setDevices((xs) => xs.filter((d) => d.id !== id))}
        onSignOutOthers={() => setConfirm({ devices: true })}
        onSessionDays={setDays}
        onHome={() => setNonce(nonce + 1)}
      />

      {wallet && (
        <WalletDemo
          mode="add"
          detected={["metamask", "rabby", "phantom"]}
          onClose={() => setWallet(false)}
          onDone={(id) => { setWallet(false); add(walletOf(id), "Wallet added."); }}
        />
      )}

      {confirm && !wallet && (
        <ConfirmItsYou
          overlay={OVERLAY}
          action={target ? `remove "${target.kind === "passkey" ? target.name : target.kind === "email" ? target.email : "this wallet"}"` : "do this"}
          passkeyName={otherPasskey?.name}
          wallet={methods.some((m) => m.kind === "wallet") ? { address: "0x71C7…976F", walletId: "metamask" } : undefined}
          hasPassword={methods.some((m) => m.kind === "email")}
          onPasskey={finish}
          onWallet={finish}
          onPassword={finish}
          onCancel={() => setConfirm(null)}
        />
      )}

      {sheet === "merge" && <MergeSheet overlay={OVERLAY} methodLabel="Wallet 0xA3f9…12bE" walletId="metamask" address="0xA3f9…12bE" other={{ team: "Red Comets", elo: 1412, games: 34, since: "Aug 2026" }} emptyTeam="Night Strikers" bringing="this passkey" onSwitch={() => setSheet(null)} onDifferent={() => setSheet(null)} />}
      {sheet === "blocked" && <MergeBlocked overlay={OVERLAY} methodLabel="" walletId="metamask" address="0xA3f9…12bE" via="MetaMask · Base" other={{ team: "Red Comets", elo: 1412, games: 34, since: "Aug 2026" }} onDifferent={() => setSheet(null)} onBackToAccount={() => setSheet(null)} />}
    </div>
  );

  function finish() {
    if (confirm && "id" in confirm) {
      setMethods((xs) => xs.filter((m) => m.id !== confirm.id));
      setView({ name: "list" });
      setMsg("Removed.");
    } else {
      setMsg("Done. Other devices were signed out.");
      setDevices((xs) => xs.filter((d) => d.current));
    }
    setConfirm(null);
  }
}

/* Reset ------------------------------------------------------------------ */

export function ResetDemo({ expired = false }: { expired?: boolean }) {
  const [state, setState] = useState<"form" | "done" | "expired">(expired ? "expired" : "form");
  return (
    <div className="min-h-[calc(100dvh-4.75rem)] w-full flex flex-col items-center p-4 font-sans gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo2.png" alt="PloyBall Logo" className="w-[160px] mt-2" />
      <div className="w-full max-w-md">
        {state === "form" && <ResetPassword email="owls@mail.com" team="FC Lisbon Owls" onSubmit={() => setState("done")} />}
        {state === "expired" && <ResetExpired onSendNew={() => setState("form")} onBack={() => setState("form")} />}
        {state === "done" && (
          <Card className="p-5 flex flex-col gap-3 text-center">
            <h1 className="text-xl font-bold">Password changed</h1>
            <p className="text-sm text-gray-600">You are signed in on this browser; every other device was signed out. (design preview)</p>
            <PrimaryButton onClick={() => setState("form")}>Start over</PrimaryButton>
          </Card>
        )}
      </div>
    </div>
  );
}
