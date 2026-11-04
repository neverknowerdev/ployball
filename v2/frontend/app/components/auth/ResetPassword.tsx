"use client";

import { useState } from "react";
import { Card, Field, LinkButton, Notice, PrimaryButton, WarnIcon } from "./ui";

export interface ResetPasswordProps {
  email: string;
  team?: string;
  onSubmit?: (password: string) => void;
  busy?: boolean;
  error?: string;
}

/** R: the /reset/ page, opened from the emailed link. */
export function ResetPassword({ email, team, onSubmit, busy, error }: ResetPasswordProps) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const mismatch = pw2.length > 0 && pw !== pw2;
  return (
    <Card className="p-5 modal">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); onSubmit?.(pw); }}>
        <div>
          <h1 className="text-xl font-bold">Set a new password</h1>
          <p className="text-sm text-gray-500">For {email}{team ? ` · ${team}` : ""}</p>
        </div>
        <Field label="New password" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} hint="At least 8 characters." />
        <Field label="Repeat new password" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        {(error || mismatch) && <Notice tone="error">{error ?? "The passwords don't match."}</Notice>}
        <PrimaryButton type="submit" disabled={busy || pw.length < 8 || pw !== pw2}>Save and sign in</PrimaryButton>
        <p className="text-xs text-gray-500 text-center">All devices signed in to this account will be signed out.</p>
      </form>
    </Card>
  );
}

/** S: used, expired or unknown link. */
export function ResetExpired({ onSendNew, onBack }: { onSendNew?: () => void; onBack?: () => void }) {
  return (
    <Card className="p-5">
      <div className="flex flex-col items-center text-center gap-3">
        <span className="w-14 h-14 rounded-full bg-yellow-100 text-yellow-700 flex items-center justify-center"><WarnIcon className="w-7 h-7" /></span>
        <h1 className="text-xl font-bold">This link has expired</h1>
        <p className="text-sm text-gray-600">Reset links work once, for 30 minutes. Ask for a new one.</p>
        <PrimaryButton onClick={onSendNew}>Send a new link</PrimaryButton>
        <LinkButton onClick={onBack}>Back to sign in</LinkButton>
      </div>
    </Card>
  );
}
