"use client";

import { useState, type ReactNode } from "react";
import { shortAddress } from "@/lib/wallets";
import {
  BlackButton, Divider, Field, KeyIcon, LinkButton, MailIcon, ModalShell, Notice, OutlineButton, Pill, PrimaryButton, TeamAvatar, WalletGlyph, WalletIcon, cx,
} from "./ui";
import { StepIndicator } from "./StepIndicator";

export type SignInStep = "start" | "password" | "create" | "forgot" | "sent";

/** How the player signed in last time on this device (drives the highlighted block). */
export type LastUsed =
  | { kind: "passkey"; team: string; device?: string }
  | { kind: "email"; email: string }
  | { kind: "wallet"; team?: string; address: string; walletId: string; walletName: string };

export interface SignInModalProps {
  step: SignInStep;
  email: string;
  onEmailChange: (email: string) => void;
  /** Email step: "Continue". The parent decides whether the email has an account (password or create step). */
  onContinue: () => void;
  onSubmitPassword?: (password: string) => void;
  onCreateAccount?: (password: string) => void;
  onPasskey?: () => void;
  /** "Not you? Use another passkey" */
  onOtherPasskey?: () => void;
  onWallet?: () => void;
  /** "Use a different wallet" in the last-used wallet block. */
  onOtherWallet?: () => void;
  onForgot?: () => void;
  onSendReset?: () => void;
  onBackToSignIn?: () => void;
  /** Back to the email step ("Back" / "Change"). */
  onBack?: () => void;
  onClose?: () => void;
  last?: LastUsed;
  /** False where passkeys do not work (some in-app wallet browsers): the buttons are hidden. */
  passkeysAvailable?: boolean;
  /** Error under the password field, e.g. "Wrong password. 4 tries left before a 15-minute pause." */
  error?: string;
  busy?: boolean;
  /** Seconds until "Send again" unlocks on the sent step. */
  resendIn?: number;
  title?: string;
  overlay?: string;
}

const lastBlock = "rounded-xl border-2 border-green-600 bg-green-50 p-3 flex flex-col gap-2.5";

export function SignInModal(p: SignInModalProps) {
  const { step, email, passkeysAvailable = true } = p;
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const shell = (title: string, children: ReactNode, back = false) => (
    <ModalShell title={title} onClose={p.onClose} onBack={back ? p.onBack : undefined} overlay={p.overlay}>
      {children}
    </ModalShell>
  );

  const emailChip = (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="font-semibold truncate">{email}</span>
      <LinkButton onClick={p.onBack} className="self-auto">Change</LinkButton>
    </div>
  );

  if (step === "password") {
    return shell("Welcome back", (
      <>
        {emailChip}
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); p.onSubmitPassword?.(pw); }}>
          <Field label="Password" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          {p.error && <Notice tone="error">{p.error}</Notice>}
          <PrimaryButton type="submit" disabled={p.busy || !pw}>Sign in</PrimaryButton>
        </form>
        <LinkButton onClick={p.onForgot}>Forgot password?</LinkButton>
      </>
    ), true);
  }

  if (step === "create") {
    const tooShort = pw.length > 0 && pw.length < 8;
    const mismatch = pw2.length > 0 && pw !== pw2;
    return shell("Create your account", (
      <>
        <StepIndicator step={1} />
        {emailChip}
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); p.onCreateAccount?.(pw); }}>
          <Field label="Create a password" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} hint="At least 8 characters." />
          <Field label="Repeat password" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          {(p.error || mismatch || tooShort) && <Notice tone="error">{p.error ?? (mismatch ? "The passwords don't match." : "Use at least 8 characters.")}</Notice>}
          <PrimaryButton type="submit" disabled={p.busy || pw.length < 8 || pw !== pw2}>Create account</PrimaryButton>
        </form>
        {passkeysAvailable && (
          <>
            <Divider />
            <OutlineButton onClick={p.onPasskey}><KeyIcon /> Use a passkey instead</OutlineButton>
            <p className="text-xs text-gray-500 text-center -mt-1">Face ID or fingerprint, no password. You can add this email later.</p>
          </>
        )}
      </>
    ), true);
  }

  if (step === "forgot") {
    return shell("Reset your password", (
      <>
        <p className="text-sm text-gray-600">We&apos;ll email you a link to set a new one.</p>
        <Field label="Email" type="email" value={email} onChange={(e) => p.onEmailChange(e.target.value)} />
        <PrimaryButton onClick={p.onSendReset} disabled={p.busy || !email.includes("@")}>Send reset link</PrimaryButton>
        <p className="text-xs text-gray-500 text-center">Have a passkey or wallet on this account? Sign in with it and change the password on the Account page.</p>
      </>
    ), true);
  }

  if (step === "sent") {
    const wait = p.resendIn ?? 0;
    return shell("Reset your password", (
      <div className="flex flex-col items-center text-center gap-3 py-2">
        <span className="w-14 h-14 rounded-full bg-green-100 text-green-700 flex items-center justify-center"><MailIcon className="w-7 h-7" /></span>
        <h3 className="text-lg font-bold">Check your email</h3>
        <p className="text-sm text-gray-600">We sent a reset link to <b className="text-gray-900">{email}</b>. It works for 30 minutes.</p>
        <PrimaryButton onClick={p.onBackToSignIn}>Back to sign in</PrimaryButton>
        {wait > 0 ? (
          <p className="text-xs text-gray-500">Didn&apos;t get it? Send again (in {wait} s)</p>
        ) : (
          <LinkButton onClick={p.onSendReset}>Didn&apos;t get it? Send again</LinkButton>
        )}
      </div>
    ));
  }

  // start
  const last = p.last;
  const passkeyBtn = (primary: boolean) =>
    primary ? (
      <PrimaryButton onClick={p.onPasskey}><KeyIcon /> Continue with passkey</PrimaryButton>
    ) : (
      <OutlineButton onClick={p.onPasskey}><KeyIcon /> Continue with passkey</OutlineButton>
    );

  const passkeySection =
    passkeysAvailable &&
    (last?.kind === "passkey" ? (
      <div className={lastBlock}>
        <div className="flex items-center gap-3">
          <TeamAvatar name={last.team} />
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-[15px] truncate">{last.team}</div>
            <div className="text-[13px] text-gray-500">{last.device ?? "Passkey on this device"}</div>
          </div>
          <Pill tone="green">Last used</Pill>
        </div>
        {passkeyBtn(true)}
        <LinkButton onClick={p.onOtherPasskey}>Not you? Use another passkey</LinkButton>
      </div>
    ) : (
      passkeyBtn(false)
    ));

  const walletSection =
    last?.kind === "wallet" ? (
      <div className={lastBlock}>
        <div className="flex items-center gap-3">
          <WalletIcon id={last.walletId} />
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-[15px] truncate">{last.team ?? shortAddress(last.address)}</div>
            <div className="text-[13px] text-gray-500 truncate">{shortAddress(last.address)} · {last.walletName}</div>
          </div>
          <Pill tone="green">Last used</Pill>
        </div>
        <PrimaryButton onClick={p.onWallet}><WalletGlyph /> Continue with wallet</PrimaryButton>
        <LinkButton onClick={p.onOtherWallet}>Use a different wallet</LinkButton>
      </div>
    ) : (
      <BlackButton onClick={p.onWallet}><WalletGlyph /> Continue with crypto wallet</BlackButton>
    );

  return shell("Sign in or create account", (
    <>
      {/* Order: the last-used block goes first, wherever it is. */}
      {last?.kind === "passkey" && passkeySection}
      {last?.kind === "passkey" && <Divider />}
      {last?.kind === "wallet" && walletSection}
      {last?.kind === "wallet" && <Divider />}
      {p.error && <Notice tone="error">{p.error}</Notice>}
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); p.onContinue(); }}>
        <div className="relative">
          <Field label="Email" type="email" inputMode="email" autoComplete="email webauthn" placeholder="you@example.com" value={email} onChange={(e) => p.onEmailChange(e.target.value)} />
          {last?.kind === "email" && email === last.email && <Pill tone="green" className="absolute right-2 top-[2.1rem]">Last used</Pill>}
        </div>
        <OutlineButton type="submit" className={cx(email.includes("@") && "border-green-600")} disabled={p.busy || !email.includes("@")}>Continue</OutlineButton>
      </form>
      {last?.kind !== "passkey" && passkeysAvailable && <Divider />}
      {last?.kind !== "passkey" && passkeySection}
      {last?.kind !== "wallet" && walletSection}
    </>
  ));
}
