"use client";

// The sign-in dialog and everything that opens from it, wired to the canister
// through the session: email first (password or create), passkeys, wallets
// (EVM and Solana), forgot password, the one-time passkey nudge, and the add /
// merge / "Confirm it's you" screens the Account page reuses.
//
// The screens themselves are the presentational components in ./auth, also
// shown with sample data at /design/.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnectors } from "wagmi";
import { useSession, type AddOutcome, type WalletChoice, type WalletStage } from "../session";
import { api, errorText, nsToMs, ok, type MergePreview, type OwnedByOther } from "@/lib/backend";
import { MIN_PASSWORD_LENGTH } from "@/lib/password";
import { isPasskeyCancel, passkeyErrorText, passkeysSupported } from "@/lib/passkey";
import { clearLast, getLastSignIn, getLastWallet, type LastSignIn, type LastWallet } from "@/lib/storage";
import { detectSolanaWallets, watchSolanaWallets, type SolanaWallet } from "@/lib/solana";
import { detectChip, detectedEvm, enabledChipChains, isMobileBrowser, walletConnectEnabled } from "@/lib/walletConnect";
import { walletInfo, type ChainId } from "@/lib/wallets";
import {
  ConfirmItsYou, FieldsSheet, StepIndicator, MergeBlocked, MergeSheet, PasskeyNudge, SignInModal, SignMessage, WalletConnecting, WalletPicker,
  type LastUsed, type SignInStep,
} from "./auth";
import { Notice, PrimaryButton, Sheet, LinkButton, ModalShell } from "./auth/ui";
import { TeamForm } from "./TeamForm";
import { clearPracticeTeam } from "@/lib/practiceTeam";

export type AddKind = "passkey" | "email" | "wallet";
/** What finished, for the caller's toast. */
export type FlowDone = "signin" | "signup" | "team" | "add" | "merge";

interface FlowOptions {
  step?: SignInStep;
  email?: string;
  onDone?: (kind: FlowDone) => void;
  onClose?: () => void;
  /** Continue to the "Your team" step when the account has no team (default true). The lobby's inline team form sets false. */
  team?: boolean;
}

interface AuthFlowApi {
  /** Opens the email-first sign-in dialog. */
  openSignIn: (opts?: FlowOptions) => void;
  /** Adds a method to the signed-in account (wallet picker, email form, or the passkey prompt). */
  startAdd: (kind: AddKind, opts?: Pick<FlowOptions, "onDone" | "onClose">) => void;
  /** "Confirm it's you" sheet. Resolves true once confirmed, false if cancelled. */
  requestStepUp: (action: string) => Promise<boolean>;
  /** Shows a merge or "can't add" screen for an add that found another account. */
  handleOwned: (other: OwnedByOther, what: { label: string; bringing: string; walletId?: string; address?: string }, opts?: Pick<FlowOptions, "onDone" | "onClose">) => void;
}

const AuthFlowContext = createContext<AuthFlowApi | null>(null);

export function useAuthFlow(): AuthFlowApi {
  const c = useContext(AuthFlowContext);
  if (!c) throw new Error("useAuthFlow outside AuthFlowProvider");
  return c;
}

type WalletPurpose = "signin" | "add" | "step";

type Flow =
  | { t: "signin"; step: SignInStep; email: string; error?: string; busy?: boolean; resendAt?: number }
  | { t: "nudge" }
  | { t: "team"; isNew: boolean; error?: string; busy?: boolean }
  | { t: "error"; title: string; message: string }
  | { t: "wallet"; purpose: WalletPurpose; chain: ChainId; error?: string; stage?: WalletStage; walletId?: string; chainPicked?: boolean }
  | { t: "addEmail"; error?: string; busy?: boolean }
  | { t: "merge"; preview: MergePreview; what: OwnedWhat }
  | { t: "blocked"; other: OwnedByOther; what: OwnedWhat }
  | { t: "stepup"; action: string; mode: "choose" | "password"; info?: StepUpInfo; error?: string; busy?: boolean };

interface OwnedWhat {
  label: string;
  bringing: string;
  walletId?: string;
  address?: string;
}

interface StepUpInfo {
  passkeyName?: string;
  wallet?: { address: string; walletId: string };
  email?: string;
}

const shortDate = (ns: bigint) => new Date(nsToMs(ns)).toLocaleDateString("en-US", { month: "short", year: "numeric" });

function lastUsedFrom(si: LastSignIn | null, lw: LastWallet | null): LastUsed | undefined {
  if (!si) return undefined;
  if (si.method === "passkey") return { kind: "passkey", team: si.label, device: "Passkey on this device" };
  if (si.method === "email" && si.email) return { kind: "email", email: si.email };
  if (si.method === "wallet" && si.address) {
    const walletId = si.walletId ?? lw?.walletId ?? "";
    return { kind: "wallet", team: si.label !== si.address ? si.label : undefined, address: si.address, walletId, walletName: walletInfo(walletId)?.name ?? "Wallet" };
  }
  return undefined;
}

const cancelledText = "Wallet request cancelled.";

function isCancel(e: unknown): boolean {
  return /cancel|reject|denied|closed/i.test(errorText(e)) || isPasskeyCancel(e);
}

export function AuthFlowProvider({ children }: { children: ReactNode }) {
  const s = useSession();
  const [flow, setFlow] = useState<Flow | null>(null);
  const opts = useRef<FlowOptions>({});
  const stepUpDone = useRef<((ok: boolean) => void) | null>(null);
  const attempt = useRef(0);
  // Set when the sign-in left an account without a team: step 2 comes next.
  const pendingTeam = useRef<{ isNew: boolean } | null>(null);
  const [last, setLast] = useState<{ si: LastSignIn | null; lw: LastWallet | null }>({ si: null, lw: null });
  const [resendIn, setResendIn] = useState(0);
  const [pk, setPk] = useState(false);

  // Wallets installed in this browser: EIP-6963 announcements and the Wallet Standard.
  const connectors = useConnectors();
  const [sol, setSol] = useState<SolanaWallet[]>([]);
  useEffect(() => {
    setPk(passkeysSupported());
    const update = () => setSol(detectSolanaWallets());
    update();
    return watchSolanaWallets(update);
  }, []);
  const evm = useMemo(() => detectedEvm(connectors), [connectors]);

  // The chain the user's wallet is on, so the picker opens on that chip.
  const [detected, setDetected] = useState<ChainId | undefined>();
  useEffect(() => {
    if (!s.settings) return;
    let live = true;
    detectChip(evm, sol.length, enabledChipChains(s.settings.chains)).then((c) => live && setDetected(c));
    return () => {
      live = false;
    };
  }, [evm, sol.length, s.settings]);

  const close = useCallback(() => {
    attempt.current++;
    s.cancelSignIn();
    setFlow(null);
    stepUpDone.current?.(false);
    stepUpDone.current = null;
    const cb = opts.current.onClose;
    opts.current = {};
    cb?.();
  }, [s]);

  const finish = useCallback((kind: FlowDone) => {
    const cb = opts.current.onDone;
    attempt.current++;
    setFlow(null);
    opts.current = {};
    cb?.(kind);
  }, []);

  // After the account step: on to "Your team" if it has none, else done.
  const proceed = useCallback((kind: FlowDone) => {
    const t = pendingTeam.current;
    pendingTeam.current = null;
    if (t) setFlow({ t: "team", isNew: t.isNew });
    else finish(kind);
  }, [finish]);

  const accountDone = useCallback((kind: FlowDone, info: unknown) => {
    const hasTeam = Boolean((info as { team?: unknown } | undefined)?.team);
    pendingTeam.current = !hasTeam && opts.current.team !== false ? { isNew: kind === "signup" } : null;
  }, []);

  const openSignIn = useCallback((o: FlowOptions = {}) => {
    pendingTeam.current = null;
    const si = getLastSignIn();
    const lw = getLastWallet();
    setLast({ si, lw });
    opts.current = o;
    setFlow({ t: "signin", step: o.step ?? "start", email: o.email ?? (si?.method === "email" ? (si.email ?? "") : "") });
  }, []);

  const handleOwned = useCallback<AuthFlowApi["handleOwned"]>(
    async (other, what, o) => {
      if (o) opts.current = { ...opts.current, ...o };
      if (!other.can_merge) return setFlow({ t: "blocked", other, what });
      try {
        setFlow({ t: "merge", preview: await s.mergePreview(), what });
      } catch (e) {
        setFlow({ t: "blocked", other: { ...other, reason: errorText(e) }, what });
      }
    },
    [s],
  );

  const after = useCallback(
    (r: AddOutcome, what: OwnedWhat) => {
      if (r.kind === "added") finish("add");
      else handleOwned(r.other, what);
    },
    [finish, handleOwned],
  );

  const addPasskeyNow = useCallback(
    async (kind: "add" | "nudge") => {
      const n = ++attempt.current;
      try {
        const r = await s.addPasskey();
        if (n !== attempt.current) return;
        if (kind === "nudge") {
          void r;
          proceed("signup");
        } else after(r, { label: "This passkey", bringing: "this passkey" });
      } catch (e) {
        if (n !== attempt.current) return;
        if (isPasskeyCancel(e)) return kind === "nudge" ? setFlow({ t: "nudge" }) : close();
        setFlow({ t: "error", title: kind === "nudge" ? "Passkey not added" : "Could not add the passkey", message: passkeyErrorText(e) });
      }
    },
    [s, after, finish, close, proceed],
  );

  const firstChain = useCallback((): ChainId => detected ?? (s.settings ? enabledChipChains(s.settings.chains)[0] : undefined) ?? "base", [s.settings, detected]);

  const startAdd = useCallback<AuthFlowApi["startAdd"]>(
    (kind, o = {}) => {
      opts.current = o;
      if (kind === "wallet") {
        setFlow({ t: "wallet", purpose: "add", chain: firstChain() });
      } else if (kind === "email") setFlow({ t: "addEmail" });
      else addPasskeyNow("add");
    },
    [firstChain, addPasskeyNow],
  );

  const requestStepUp = useCallback(
    (action: string) =>
      new Promise<boolean>((resolve) => {
        stepUpDone.current = resolve;
        setFlow({ t: "stepup", action, mode: "choose" });
        api()
          .my_account()
          .then((r) => {
            const a = ok(r);
            const pkm = a.methods.find((m) => m.passkey);
            const w = a.methods.find((m) => m.kind === "Wallet");
            const em = a.methods.find((m) => m.kind === "Email");
            const info: StepUpInfo = {
              passkeyName: pkm?.passkey?.name,
              wallet: w ? { address: w.identity.split(":").slice(-1)[0], walletId: "" } : undefined,
              email: em?.identity.slice("email:".length),
            };
            setFlow((f) => (f?.t === "stepup" ? { ...f, info } : f));
          })
          .catch((e) => setFlow((f) => (f?.t === "stepup" ? { ...f, error: errorText(e) } : f)));
      }),
    [],
  );

  const stepUpOk = useCallback(() => {
    stepUpDone.current?.(true);
    stepUpDone.current = null;
    setFlow(null);
  }, []);


  // Detection can finish after the picker opened: move to the detected chip
  // unless the user already picked one.
  useEffect(() => {
    if (detected) setFlow((f) => (f?.t === "wallet" && !f.chainPicked && !f.stage && !f.walletId && f.chain !== detected ? { ...f, chain: detected } : f));
  }, [detected]);

  // ---- sign-in screen -----------------------------------------------------

  const patch = (p: Partial<Extract<Flow, { t: "signin" }>>) => setFlow((f) => (f?.t === "signin" ? { ...f, ...p } : f));

  const signInStep = useCallback(
    async (task: () => Promise<unknown>, kind: FlowDone, afterOk?: (info: unknown) => void) => {
      const n = ++attempt.current;
      patch({ busy: true, error: undefined });
      try {
        const info = await task();
        if (n !== attempt.current) return;
        if (afterOk) afterOk(info);
        else {
          accountDone(kind, info);
          proceed(kind);
        }
      } catch (e) {
        if (n !== attempt.current) return;
        patch({ busy: false, error: isPasskeyCancel(e) ? "The passkey request was cancelled or timed out. No passkey yet? Enter your email to create an account." : errorText(e) });
      }
    },
    [accountDone, proceed],
  );

  const sendReset = useCallback(
    async (email: string) => {
      const n = ++attempt.current;
      patch({ busy: true, error: undefined });
      try {
        await s.requestPasswordReset(email);
        if (n !== attempt.current) return;
        setResendIn(60);
        patch({ step: "sent", busy: false });
      } catch (e) {
        if (n === attempt.current) patch({ busy: false, error: errorText(e) });
      }
    },
    [s],
  );

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => Math.max(0, n - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  // ---- wallet screens -----------------------------------------------------

  const wallet = flow?.t === "wallet" ? flow : null;
  const pickWallet = useCallback(
    async (walletId: string, purpose: WalletPurpose, chain: ChainId) => {
      const n = ++attempt.current;
      const choice: WalletChoice = { chain, walletId };
      const setStage = (stage: WalletStage) => n === attempt.current && setFlow({ t: "wallet", purpose, chain, walletId, stage });
      setStage({ stage: "connecting" });
      let address = "";
      const onStage = (st: WalletStage) => {
        if (st.stage === "signing") address = st.address;
        setStage(st);
      };
      try {
        if (purpose === "signin") {
          const info = await s.walletSignIn(choice, onStage);
          if (n === attempt.current) {
            accountDone("signin", info);
            proceed("signin");
          }
        } else if (purpose === "add") {
          const r = await s.addWallet(choice, onStage);
          if (n === attempt.current) after(r, { label: `Wallet ${address.slice(0, 6)}…${address.slice(-4)}`, bringing: "this wallet", walletId, address });
        } else {
          await s.stepUpWallet(choice, onStage);
          if (n === attempt.current) stepUpOk();
        }
      } catch (e) {
        if (n !== attempt.current) return;
        setFlow({ t: "wallet", purpose, chain, error: isCancel(e) ? cancelledText : errorText(e) });
      }
    },
    [s, finish, after, stepUpOk, accountDone, proceed],
  );

  const detectedFor = (chain: ChainId) => (chain === "solana" ? sol.map((w) => w.id) : evm.map((d) => d.id));
  const iconsFor = (chain: ChainId): Record<string, string> => Object.fromEntries((chain === "solana" ? sol.map((w) => [w.id, w.icon]) : evm.filter((d) => d.icon).map((d) => [d.id, d.icon as string])) as [string, string][]);

  // ---- render ---------------------------------------------------------------

  let screen: ReactNode = null;

  if (flow?.t === "signin") {
    const lastUsed = lastUsedFrom(last.si, last.lw);
    const email = flow.email;
    screen = (
      <SignInModal
        step={flow.step}
        email={email}
        onEmailChange={(v) => patch({ email: v, error: undefined })}
        last={lastUsed}
        passkeysAvailable={pk}
        error={flow.error}
        busy={flow.busy}
        resendIn={resendIn}
        onClose={close}
        onContinue={() =>
          signInStep(async () => {
            const status = await s.emailStatus(email);
            patch({ step: status === "Existing" ? "password" : "create", busy: false });
          }, "signin", () => {})
        }
        onBack={() => patch({ step: flow.step === "forgot" ? "password" : "start", error: undefined })}
        onSubmitPassword={(pw) => signInStep(() => s.signInWithEmail("login", email, pw), "signin")}
        onCreateAccount={(pw) => {
          if (pw.length < MIN_PASSWORD_LENGTH) return patch({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
          signInStep(() => s.signInWithEmail("signup", email, pw), "signup", (info) => {
            accountDone("signup", info);
            if (pk) setFlow({ t: "nudge" });
            else proceed("signup");
          });
        }}
        onPasskey={() => (flow.step === "create" ? signInStep(() => s.passkeySignUp(), "signup") : signInStep(() => s.passkeySignIn({ credentialId: last.si?.method === "passkey" ? last.si.credentialId : undefined }), "signin"))}
        onOtherPasskey={() => {
          clearLast();
          setLast({ si: null, lw: null });
          signInStep(() => s.passkeySignIn(), "signin");
        }}
        onWallet={() => {
          const lw = last.lw;
          if (lastUsed?.kind === "wallet" && lw) pickWallet(lw.walletId, "signin", lw.chain);
          else setFlow({ t: "wallet", purpose: "signin", chain: detected ?? lw?.chain ?? firstChain() });
        }}
        onOtherWallet={() => setFlow({ t: "wallet", purpose: "signin", chain: detected ?? last.lw?.chain ?? firstChain() })}
        onForgot={() => patch({ step: "forgot", error: undefined })}
        onSendReset={() => sendReset(email)}
        onBackToSignIn={() => patch({ step: "start", error: undefined })}
      />
    );
  } else if (flow?.t === "team") {
    const teamFlow = flow;
    screen = (
      <ModalShell title="Your team" onClose={teamFlow.busy ? undefined : close}>
        {teamFlow.isNew && <StepIndicator step={2} />}
        <TeamForm
          isLoading={teamFlow.busy}
          error={teamFlow.error}
          onSubmit={async (name, country, color, formation) => {
            const n = ++attempt.current;
            setFlow({ t: "team", isNew: teamFlow.isNew, busy: true });
            try {
              ok(await api().create_team(name, Number(country), color, formation));
              await s.refresh();
              clearPracticeTeam();
              if (n === attempt.current) finish("team");
            } catch (e) {
              if (n === attempt.current) setFlow({ t: "team", isNew: teamFlow.isNew, error: errorText(e) });
            }
          }}
        />
      </ModalShell>
    );
  } else if (flow?.t === "error") {
    screen = (
      <Sheet title={flow.title} onDismiss={close}>
        <Notice tone="error">{flow.message}</Notice>
        <PrimaryButton onClick={close}>OK</PrimaryButton>
      </Sheet>
    );
  } else if (flow?.t === "nudge") {
    screen = (
      <PasskeyNudge
        onAdd={() => addPasskeyNow("nudge")}
        onSkip={() => {
          s.dismissNudge().catch(() => {});
          proceed("signup");
        }}
      />
    );
  } else if (wallet && wallet.stage?.stage === "connecting" && wallet.walletId) {
    screen = <WalletConnecting walletId={wallet.walletId} onCancel={() => { attempt.current++; s.cancelSignIn(); setFlow({ t: "wallet", purpose: wallet.purpose, chain: wallet.chain, error: cancelledText }); }} />;
  } else if (wallet && wallet.stage?.stage === "signing" && wallet.walletId) {
    screen = (
      <SignMessage
        walletId={wallet.walletId}
        address={wallet.stage.address}
        chain={wallet.chain}
        domain={typeof window !== "undefined" ? window.location.host : undefined}
        onCancel={() => { attempt.current++; s.cancelSignIn(); setFlow({ t: "wallet", purpose: wallet.purpose, chain: wallet.chain, error: cancelledText }); }}
        onOtherWallet={() => { attempt.current++; s.cancelSignIn(); setFlow({ t: "wallet", purpose: wallet.purpose, chain: wallet.chain }); }}
      />
    );
  } else if (wallet) {
    const signInCtx = wallet.purpose === "signin";
    const mobile = isMobileBrowser() && evm.length === 0 && sol.length === 0;
    screen = (
      <WalletPicker
        title={wallet.purpose === "signin" ? "Connect a wallet" : wallet.purpose === "add" ? "Add a wallet" : "Confirm with a wallet"}
        chain={wallet.chain}
        onChainChange={(chain) => setFlow({ ...wallet, chain, error: undefined, chainPicked: true })}
        onPick={(id) => pickWallet(id, wallet.purpose, wallet.chain)}
        onBack={signInCtx ? () => setFlow({ t: "signin", step: "start", email: "" }) : undefined}
        onClose={close}
        signInContext={signInCtx}
        lastChain={last.lw?.chain}
        lastWalletId={last.lw?.walletId}
        lastAddress={last.lw?.address}
        detectedIds={detectedFor(wallet.chain)}
        icons={iconsFor(wallet.chain)}
        hiddenIds={walletConnectEnabled ? [] : ["walletconnect"]}
        mobile={mobile}
        enabledChains={s.settings ? enabledChipChains(s.settings.chains) : undefined}
        footer={wallet.error ? <Notice tone="error">{wallet.error}</Notice> : undefined}
      />
    );
  } else if (flow?.t === "addEmail") {
    screen = (
      <FieldsSheet
        title="Add email sign-in"
        intro="You'll be able to sign in with this email and password as well as your other ways in."
        fields={[
          { key: "email", label: "Email", type: "email", autoComplete: "email" },
          { key: "pw", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 8 characters." },
        ]}
        submit="Add email"
        validate={(v) => (v.pw.length < MIN_PASSWORD_LENGTH ? `Password must be at least ${MIN_PASSWORD_LENGTH} characters` : undefined)}
        busy={flow.busy}
        error={flow.error}
        onCancel={close}
        onSubmit={async (v) => {
          const n = ++attempt.current;
          setFlow({ t: "addEmail", busy: true });
          try {
            const r = await s.addEmail(v.email, v.pw);
            if (n === attempt.current) after(r, { label: `Email ${v.email}`, bringing: "this email" });
          } catch (e) {
            if (n === attempt.current) setFlow({ t: "addEmail", error: errorText(e) });
          }
        }}
      />
    );
  } else if (flow?.t === "merge") {
    const { preview, what } = flow;
    const side = preview.keep_mine ? preview.other : preview.other;
    if (preview.keep_mine) {
      // This account has the games: the other one is empty and folds into it.
      screen = (
        <Sheet title="Add this to your account?">
          <p className="text-sm text-gray-600">{what.label} belongs to another account with no games.</p>
          <Notice tone="warn">That account will be removed and {what.bringing} joins {preview.mine.team?.name ?? "your account"}.</Notice>
          <PrimaryButton onClick={async () => { try { await s.confirmMerge(); finish("merge"); } catch (e) { setFlow({ t: "blocked", other: { can_merge: false, games: side.games, rating: side.rating, team: side.team, reason: errorText(e) }, what }); } }}>Add and continue</PrimaryButton>
          <LinkButton onClick={close}>Cancel</LinkButton>
        </Sheet>
      );
    } else {
      screen = (
        <MergeSheet
          methodLabel={what.label}
          walletId={what.walletId}
          address={what.address}
          other={{ team: side.team?.name ?? "your other account", elo: Number(side.rating), games: Number(side.games), since: side.team ? shortDate(side.team.created_at) : "-" }}
          emptyTeam={preview.mine.team?.name}
          bringing={what.bringing}
          onSwitch={async () => {
            try {
              await s.confirmMerge();
              finish("merge");
            } catch (e) {
              setFlow({ t: "blocked", other: { can_merge: false, games: side.games, rating: side.rating, team: side.team, reason: errorText(e) }, what });
            }
          }}
          onDifferent={() => (what.address ? setFlow({ t: "wallet", purpose: "add", chain: firstChain() }) : close())}
        />
      );
    }
  } else if (flow?.t === "blocked") {
    const { other, what } = flow;
    screen = (
      <MergeBlocked
        methodLabel={what.label}
        walletId={what.walletId}
        address={what.address}
        other={{ team: other.team?.name ?? "another account", elo: Number(other.rating), games: Number(other.games), since: other.team ? shortDate(other.team.created_at) : "-" }}
        onDifferent={() => (what.address ? setFlow({ t: "wallet", purpose: "add", chain: firstChain() }) : close())}
        onBackToAccount={close}
      />
    );
  } else if (flow?.t === "stepup") {
    if (flow.mode === "password" && flow.info?.email) {
      const email = flow.info.email;
      screen = (
        <FieldsSheet
          title="Enter your password"
          fields={[{ key: "pw", label: "Password", type: "password", autoComplete: "current-password" }]}
          submit="Confirm"
          busy={flow.busy}
          error={flow.error}
          onCancel={() => setFlow({ ...flow, mode: "choose", error: undefined })}
          onSubmit={async (v) => {
            setFlow({ ...flow, busy: true, error: undefined });
            try {
              await s.stepUpPassword(email, v.pw);
              stepUpOk();
            } catch (e) {
              setFlow({ ...flow, busy: false, error: errorText(e) });
            }
          }}
        />
      );
    } else {
      const info = flow.info;
      const run = async (task: () => Promise<void>) => {
        setFlow({ ...flow, busy: true, error: undefined });
        try {
          await task();
          stepUpOk();
        } catch (e) {
          setFlow({ ...flow, busy: false, error: isCancel(e) ? undefined : errorText(e) });
        }
      };
      screen = (
        <>
          <ConfirmItsYou
            action={flow.action}
            passkeyName={info?.passkeyName}
            wallet={info?.wallet}
            hasPassword={Boolean(info?.email)}
            onPasskey={() => run(() => s.stepUpPasskey())}
            onWallet={() => setFlow({ t: "wallet", purpose: "step", chain: firstChain() })}
            onPassword={() => setFlow({ ...flow, mode: "password" })}
            onCancel={close}
          />
          {flow.error && <div className="fixed bottom-4 inset-x-4 z-[60] max-w-md mx-auto"><Notice tone="error">{flow.error}</Notice></div>}
        </>
      );
    }
  }

  const api_ = useMemo<AuthFlowApi>(() => ({ openSignIn, startAdd, requestStepUp, handleOwned }), [openSignIn, startAdd, requestStepUp, handleOwned]);

  return (
    <AuthFlowContext.Provider value={api_}>
      {children}
      {screen}
    </AuthFlowContext.Provider>
  );
}
