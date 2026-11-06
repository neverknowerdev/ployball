"use client";

// "/account/": ways to sign in, devices, session length. Everything comes from
// `my_account`; the screens are the presentational AccountPage. Actions that
// need a recent "Confirm it's you" run, get `step_up_required` from the
// canister, show the confirm sheet and run again.

import { passkeyProvider } from "@/lib/passkeyProviders";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast, ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import "../theme.css";
import { AccountPage, FieldsSheet, type AccountDevice, type AccountMethod, type AccountView as View } from "../components/auth";
import { Card, LinkButton, PrimaryButton } from "../components/auth/ui";
import { useAuthFlow, type AddKind } from "../components/AuthFlow";
import { useSession } from "../session";
import { api, errorText, MethodKind, nsToMs, ok, type AccountView, type DeviceView, type MethodView } from "@/lib/backend";
import { MIN_PASSWORD_LENGTH, normalizeEmail, passwordKey } from "@/lib/password";
import { credentialIdOf, isPasskeyCancel, passkeyErrorText } from "@/lib/passkey";
import { walletIdFor } from "@/lib/storage";
import { caip2For, chipFor } from "@/lib/walletConnect";
import { walletInfo, type ChainId } from "@/lib/wallets";

const DAY_MS = 86_400_000;
const dateText = (ns: bigint) => new Date(nsToMs(ns)).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });

function ago(ns: bigint): string {
  const days = Math.floor((Date.now() - nsToMs(ns)) / DAY_MS);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 30 ? `${days} days ago` : dateText(ns);
}

const isStepUp = (e: unknown) => /step_up_required/i.test(errorText(e));
const fail = (e: unknown) => toast.error(errorText(e), { position: "top-center", autoClose: 5000 });
const KIND_LABEL: Record<MethodKind, string> = { [MethodKind.Email]: "email", [MethodKind.Passkey]: "a passkey", [MethodKind.Wallet]: "a wallet" };

type Prompt = "changePw" | "setPw" | "changeEmail";

export default function AccountRoute() {
  const s = useSession();
  const flow = useAuthFlow();
  const router = useRouter();
  const [acct, setAcct] = useState<AccountView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ name: "list" });
  const [banner, setBanner] = useState<string | undefined>();
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [promptError, setPromptError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const known = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const a = ok(await api().my_account());
      const ids = new Set(a.methods.map((m) => m.identity));
      // Methods that appeared since the last read are marked "New".
      if (known.current.size > 0) setFresh(new Set([...ids].filter((i) => !known.current.has(i))));
      known.current = ids;
      setAcct(a);
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);

  useEffect(() => {
    if (s.session) load();
    else setAcct(null);
  }, [s.session, load]);

  /** Runs `fn`; on `step_up_required` asks "Confirm it's you" and runs it once more. */
  const guarded = useCallback(
    async (action: string, fn: () => Promise<unknown>): Promise<boolean> => {
      try {
        await fn();
        return true;
      } catch (e) {
        if (!isStepUp(e)) return fail(e), false;
        if (!(await flow.requestStepUp(action))) return false;
        try {
          await fn();
          return true;
        } catch (e2) {
          return fail(e2), false;
        }
      }
    },
    [flow],
  );

  const afterChange = useCallback(
    async (text?: string) => {
      setBanner(text);
      await load();
      await s.refresh();
    },
    [load, s],
  );

  if (!s.ready) return <Shell><p className="text-gray-300 text-sm">Loading…</p></Shell>;

  if (!s.session) {
    return (
      <Shell>
        <Card className="max-w-md">
          <div className="p-6 flex flex-col gap-3 text-center">
            <h1 className="text-xl font-bold">Account and sign-in</h1>
            <p className="text-sm text-gray-600">Sign in to see your account.</p>
            <PrimaryButton onClick={() => flow.openSignIn()}>Sign in</PrimaryButton>
            <LinkButton onClick={() => router.push("/")}>Back to home</LinkButton>
          </div>
        </Card>
      </Shell>
    );
  }

  if (!acct) {
    return <Shell>{loadError ? <p className="text-red-300 text-sm">{loadError}</p> : <p className="text-gray-300 text-sm">Loading…</p>}</Shell>;
  }

  const chains = s.settings?.chains ?? [];
  const emailMethod = acct.methods.find((m) => m.kind === MethodKind.Email);
  const email = emailMethod?.identity.slice("email:".length);

  const toMethod = (m: MethodView): AccountMethod => {
    const isNew = fresh.has(m.identity);
    if (m.kind === MethodKind.Passkey) {
      return {
        kind: "passkey", id: m.identity, name: m.passkey?.name ?? m.label ?? "Passkey", used: ago(m.last_used_at), thisDevice: m.this_session, isNew,
        added: dateText(m.added_at), lastUsed: ago(m.last_used_at), provider: passkeyProvider(m.passkey?.aaguid),
        storedIn: passkeyProvider(m.passkey?.aaguid) ?? (m.passkey?.backup_eligible ? "A synced passkey (iCloud, Google or a password manager)" : "This device only"),
      };
    }
    if (m.kind === MethodKind.Email) return { kind: "email", id: m.identity, email: m.identity.slice("email:".length), isNew };
    const parts = m.identity.split(":");
    const address = parts[parts.length - 1];
    const solana = m.identity.startsWith("solana:");
    const walletId = walletIdFor(address) ?? "";
    const evmChips = (["base", "robinhood"] as ChainId[]).filter((c) => caip2For(c, chains));
    const own = parts.length === 3 ? chipFor(`${parts[0]}:${parts[1]}`) : undefined;
    return {
      kind: "wallet", id: m.identity, address, walletId, walletName: walletInfo(walletId)?.name ?? (solana ? "Solana wallet" : "Wallet"),
      chains: solana ? ["solana"] : own ? [own] : evmChips, main: m.is_main_wallet,
      rewardsChain: m.is_main_wallet && acct.main_wallet ? chipFor(acct.main_wallet.chain) : undefined,
      added: dateText(m.added_at), used: ago(m.last_used_at), isNew,
    };
  };

  const toDevice = (d: DeviceView): AccountDevice => ({
    id: d.id,
    name: d.device ?? "Browser",
    detail: `${d.current ? "This device · " : ""}Signed in with ${KIND_LABEL[d.method]} · ${ago(d.signed_in_at)}`,
    current: d.current,
  });

  const methods = acct.methods.map(toMethod);
  const main = acct.methods.find((m) => m.is_main_wallet);
  const sessionDays = Math.round(Number(acct.session_ttl_secs ?? acct.default_session_ttl_secs) / 86_400) || 3;

  const run = async (task: () => Promise<void>) => {
    try {
      await task();
    } catch (e) {
      if (isPasskeyCancel(e)) toast.error(passkeyErrorText(e), { position: "top-center" });
      else fail(e);
    }
  };

  const wallets = acct.methods.filter((m) => m.kind === MethodKind.Wallet);
  const mainChain = (id: string, chip?: ChainId): string | undefined => (id.startsWith("solana:") ? caip2For("solana", chains) : caip2For(chip ?? "base", chains) ?? caip2For("robinhood", chains));

  const submitPrompt = async (v: Record<string, string>) => {
    setBusy(true);
    setPromptError(undefined);
    try {
      if (prompt === "changePw") {
        if (!email) return;
        ok(await api().auth_change_password(await passwordKey(email, v.old), await passwordKey(email, v.pw)));
        setPrompt(null);
        setView({ name: "list" });
        await afterChange("Password changed.");
      } else if (prompt === "setPw") {
        if (!email) return;
        const key = await passwordKey(email, v.pw);
        setPrompt(null);
        if (await guarded("set a new password", async () => ok(await api().set_password_after_step_up(key)))) {
          setView({ name: "list" });
          await afterChange("Password changed.");
        }
      } else if (prompt === "changeEmail") {
        const creds = { email: normalizeEmail(v.email), password_key: await passwordKey(v.email, v.pw) };
        setPrompt(null);
        if (await guarded("change your email", async () => ok(await api().change_email(creds)))) {
          setView({ name: "list" });
          await afterChange("Email changed.");
        }
      }
    } catch (e) {
      setPromptError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const mismatch = (v: Record<string, string>) => (v.pw.length < MIN_PASSWORD_LENGTH ? `Use at least ${MIN_PASSWORD_LENGTH} characters.` : v.pw2 !== undefined && v.pw !== v.pw2 ? "The passwords don't match." : undefined);

  return (
    <Shell>
      <AccountPage
        team={{ name: acct.team?.name ?? "No team yet", elo: Number(acct.team?.rating ?? 0) }}
        rewardsTo={main ? main.identity.split(":").pop() : undefined}
        methods={methods}
        devices={acct.devices.map(toDevice)}
        sessionDays={sessionDays}
        view={view}
        banner={banner}
        onView={(v) => { setView(v); if (v.name !== "list") setBanner(undefined); }}
        onHome={() => router.push("/")}
        onAdd={(kind: AddKind) =>
          flow.startAdd(kind, {
            onDone: () => {
              setView({ name: "list" });
              afterChange(kind === "passkey" ? "Passkey added. You can now sign in with it on this device." : kind === "email" ? "Email sign-in added." : "Wallet added.");
            },
          })
        }
        onRename={(id, name) => run(async () => { ok(await api().passkey_rename(credentialIdOf(id), name)); setView({ name: "list" }); await afterChange(`Renamed to "${name}".`); })}
        onRemove={(id) =>
          run(async () => {
            if (await guarded("remove this sign-in method", async () => ok(await api().remove_identity(id)))) {
              setView({ name: "list" });
              await afterChange("Sign-in method removed.");
            }
          })
        }
        onUseForRewards={(id, on) =>
          run(async () => {
            const target = on ? id : wallets.find((w) => w.identity !== id)?.identity;
            if (!target) return void toast.info("Add another wallet first, then switch rewards to it.", { position: "top-center" });
            const chain = mainChain(target, chipFor(acct.main_wallet?.chain ?? ""));
            if (!chain) return void toast.error("No chain is enabled for rewards.", { position: "top-center" });
            ok(await api().set_main_wallet(target, chain));
            await afterChange();
          })
        }
        onRewardsChain={(id, chip) =>
          run(async () => {
            const chain = mainChain(id, chip);
            if (chain) ok(await api().set_main_wallet(id, chain));
            await afterChange();
          })
        }
        onChangePassword={() => setPrompt("changePw")}
        onSetPasswordWithoutOld={() => setPrompt("setPw")}
        onChangeEmail={() => setPrompt("changeEmail")}
        onSignOutDevice={(id) => run(async () => { ok(await api().sign_out_device(id)); await afterChange(); })}
        onSignOutOthers={() =>
          run(async () => {
            let n = 0n;
            if (await guarded("sign out your other devices", async () => { n = ok(await api().sign_out_others()); })) await afterChange(`Signed out ${n} other ${n === 1n ? "device" : "devices"}.`);
          })
        }
        onSessionDays={(days) => run(async () => { ok(await api().set_session_length(BigInt(days) * 86_400n)); await afterChange(); })}
      />

      {view.name === "list" && (
        <button
          type="button"
          className="mt-4 text-sm text-gray-300 underline"
          onClick={() =>
            run(async () => {
              const r = await s.linkExistingPasskey();
              if (r.kind === "added") await afterChange("Passkey added.");
              else flow.handleOwned(r.other, { label: "This passkey", bringing: "this passkey" }, { onDone: () => afterChange("Accounts joined.") });
            })
          }
        >
          Have a passkey from another account? Join it
        </button>
      )}

      {prompt === "changePw" && (
        <FieldsSheet
          title="Change password"
          fields={[
            { key: "old", label: "Current password", type: "password", autoComplete: "current-password" },
            { key: "pw", label: "New password", type: "password", autoComplete: "new-password", hint: "At least 8 characters." },
            { key: "pw2", label: "Repeat new password", type: "password", autoComplete: "new-password" },
          ]}
          submit="Change password" validate={mismatch} busy={busy} error={promptError} onSubmit={submitPrompt} onCancel={() => setPrompt(null)}
        />
      )}
      {prompt === "setPw" && (
        <FieldsSheet
          title="Set a new password"
          intro="You'll confirm it's you first. Use this if you forgot the old password."
          fields={[
            { key: "pw", label: "New password", type: "password", autoComplete: "new-password", hint: "At least 8 characters." },
            { key: "pw2", label: "Repeat new password", type: "password", autoComplete: "new-password" },
          ]}
          submit="Continue" validate={mismatch} busy={busy} error={promptError} onSubmit={submitPrompt} onCancel={() => setPrompt(null)}
        />
      )}
      {prompt === "changeEmail" && (
        <FieldsSheet
          title="Change email"
          intro="Enter the new email and the password to use with it."
          fields={[
            { key: "email", label: "New email", type: "email", autoComplete: "email" },
            { key: "pw", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 8 characters." },
          ]}
          submit="Continue" validate={mismatch} busy={busy} error={promptError} onSubmit={submitPrompt} onCancel={() => setPrompt(null)}
        />
      )}
      <ToastContainer position="top-center" autoClose={4000} />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen w-full flex flex-col items-center p-4 font-sans mini-app-theme">{children}</div>;
}
