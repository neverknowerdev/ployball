'use client';

// Sign-in against the canister: email, passkey, or a wallet (EVM or Solana).
//
// Whichever way, the canister binds the browser's session key to the player's
// account, and calls are then signed by that key until the session expires
// (3 days by default), so playing needs no more wallet popups or passwords.
//
// Email: `emailStatus` tells whether the address has an account (password or
// create step), then `signInWithEmail`. Passkey: the browser ceremony runs in
// lib/passkey.ts and the canister verifies it. Wallet: the canister returns a
// sign-in message (SIWE, or SIWS for Solana) which the wallet signs once.
//
// One account can have several methods. The add* functions attach one to the
// signed-in account and report `owned` when it already belongs to another
// account (the UI then offers a merge, see MergeSheet and confirm_merge).
//
// A wallet that is already connected and has a team is signed in right away
// (one signature per page load), as before.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import {
  announceSessionChange, api, errorText, isWalletInvalidParams, ok, onSessionKeyChange, PasskeyPurpose, resetSessionKey,
  type AddResult, type EmailStatus, type MergePreview, type OwnedByOther, type SessionInfo, type Settings, type TeamView,
} from '@/lib/backend';
import { loadEngine } from '@/lib/engine';
import { normalizeEmail, passwordKey } from '@/lib/password';
import { createPasskey, credentialIdOf, deviceLabel, getPasskey, toB64 } from '@/lib/passkey';
import { caip2For, chipFor, connectWallet, disconnectWallets, evmWalletId, type WalletConnection } from '@/lib/walletConnect';
import { rememberWalletId, setLastSignIn, setLastWallet } from '@/lib/storage';
import { shortAddress, type ChainId } from '@/lib/wallets';

export type EmailMode = 'login' | 'signup';

/** What the wallet picker chose. */
export interface WalletChoice {
  chain: ChainId;
  walletId: string;
}

/** Progress of a wallet attempt, for the "Open your wallet" / "Sign to continue" screens. */
export type WalletStage = { stage: 'connecting' } | { stage: 'signing'; address: string };

export type AddOutcome = { kind: 'added' } | { kind: 'owned'; other: OwnedByOther };

interface SessionState {
  settings: Settings | null;
  /** The connected EVM wallet, if any. */
  address?: `0x${string}`;
  isConnected: boolean;
  /** The player's team: the signed-in account's, else the connected wallet's. */
  team: TeamView | null;
  teamLoading: boolean;
  /** Set once the player has signed in on this browser. */
  session: SessionInfo | null;
  /** False until the first read of the session has finished. */
  ready: boolean;
  /** The signed-in account's email login, if it has one. */
  email: string | null;
  /** Signs in with the connected wallet if needed (one signature) and returns the session. */
  ensureSignedIn: () => Promise<SessionInfo>;
  /**
   * Forgets a sign-in that is still waiting, so the next attempt asks again.
   * Wallets such as MetaMask can leave a request pending forever when their
   * popup is closed.
   */
  cancelSignIn: () => void;
  emailStatus: (email: string) => Promise<EmailStatus>;
  signInWithEmail: (mode: EmailMode, email: string, password: string) => Promise<SessionInfo>;
  requestPasswordReset: (email: string) => Promise<void>;
  resetPassword: (token: string, email: string, password: string) => Promise<SessionInfo>;
  passkeySignIn: (opts?: { credentialId?: string }) => Promise<SessionInfo>;
  passkeySignUp: () => Promise<SessionInfo>;
  walletSignIn: (choice: WalletChoice, onStage?: (s: WalletStage) => void) => Promise<SessionInfo>;
  addPasskey: () => Promise<AddOutcome>;
  /** Signs with a passkey that belongs to another account, to join it. */
  linkExistingPasskey: () => Promise<AddOutcome>;
  addWallet: (choice: WalletChoice, onStage?: (s: WalletStage) => void) => Promise<AddOutcome>;
  addEmail: (email: string, password: string) => Promise<AddOutcome>;
  /** "Confirm it's you". */
  stepUpPasskey: () => Promise<void>;
  stepUpWallet: (choice: WalletChoice, onStage?: (s: WalletStage) => void) => Promise<void>;
  stepUpPassword: (email: string, password: string) => Promise<void>;
  mergePreview: () => Promise<MergePreview>;
  confirmMerge: () => Promise<SessionInfo>;
  /** Marks the "add a passkey" nudge as seen. */
  dismissNudge: () => Promise<void>;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  error: string | null;
}

const SessionContext = createContext<SessionState | null>(null);

export function useSession(): SessionState {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
}

const emailOf = (s: SessionInfo | null) => s?.user.identities.find((i) => i.startsWith('email:'))?.slice('email:'.length) ?? null;

/** `session_expires_at` is in nanoseconds, like every canister timestamp. */
function isExpired(s: SessionInfo): boolean {
  return s.session_expires_at <= BigInt(Date.now()) * 1_000_000n;
}

const cancelled = () => new Error('Wallet request cancelled.');

/** Result of an add call, as the UI needs it. */
function addOutcome(r: AddResult): AddOutcome {
  return r.__kind__ === 'Added' ? { kind: 'added' } : { kind: 'owned', other: r.OwnedByOther };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { address, isConnected, chainId, connector } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [ready, setReady] = useState(false);
  const [team, setTeam] = useState<TeamView | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signingIn = useRef<Promise<SessionInfo> | null>(null);
  const signInGeneration = useRef(0);
  // Calls that change who the session principal is signed in as run one at a
  // time, in the order they were started (see serializeAuth).
  const authQueue = useRef<Promise<unknown>>(Promise.resolve());
  // The wallet address `team` was looked up for, so the auto sign-in below
  // never acts on a lookup that belongs to a previous wallet.
  const teamFor = useRef<string | undefined>(undefined);
  const autoSignInTried = useRef(false);
  // The session check in flight (whoami). An action right after a page load
  // waits for it instead of failing with "Sign in first" while it's out.
  const sessionCheck = useRef<Promise<SessionInfo | null | undefined> | null>(null);

  useEffect(() => {
    loadEngine().catch((e) => setError(`Game engine failed to load: ${errorText(e)}`));
    (async () => setSettings(await api().get_settings()))().catch((e) => setError(`Cannot reach the game server: ${errorText(e)}`));
  }, []);

  // Bumped by every refresh and every accepted sign-in, so a slow refresh
  // that started earlier never overwrites what came after it.
  const sessionEpoch = useRef(0);

  const refresh = useCallback(async () => {
    const epoch = ++sessionEpoch.current;
    setTeamLoading(true);
    // Async, so a throw from api() (no canister configured) lands in the catch below.
    const who$ = Promise.resolve().then(() => api().whoami());
    const check = who$.then((w) => (epoch === sessionEpoch.current ? w : undefined), () => undefined);
    sessionCheck.current = check;
    check.finally(() => {
      if (sessionCheck.current === check) sessionCheck.current = null;
    });
    try {
      const [who, byWallet] = await Promise.all([who$, address ? api().team_by_wallet(address) : null]);
      if (epoch !== sessionEpoch.current) return;
      setSession(who);
      setTeam(who ? (who.team ?? null) : byWallet ? (ok(byWallet) ?? null) : null);
      teamFor.current = address;
      setError(null);
    } catch (e) {
      if (epoch === sessionEpoch.current) setError(errorText(e));
    } finally {
      if (epoch === sessionEpoch.current) {
        setTeamLoading(false);
        setReady(true);
      }
    }
  }, [address]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const accept = useCallback((info: SessionInfo) => {
    sessionEpoch.current += 1;
    announceSessionChange();
    setSession(info);
    setTeam(info.team ?? null);
    setTeamLoading(false);
    setReady(true);
    return info;
  }, []);

  // Open tabs share the session key (it lives in localStorage), so the queue
  // is also a Web Lock: one sign-in call at a time across all tabs. Without
  // Web Locks it falls back to this tab only.
  const serializeAuth = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const locked = () => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('ployball-auth', task) : task());
    const run = authQueue.current.then(locked, locked);
    authQueue.current = run.catch(() => {});
    return run;
  }, []);

  /** Names this browser on the Account page. Best effort. */
  const labelDevice = useCallback(() => {
    api().set_session_device(deviceLabel()).catch(() => {});
  }, []);

  /** Accepts a finished sign-in and remembers how, for "Last used". */
  const signedIn = useCallback(
    (info: SessionInfo, last: Parameters<typeof setLastSignIn>[0]) => {
      setLastSignIn({ ...last, label: info.team?.name ?? last.label });
      return accept(info);
    },
    [accept],
  );

  /** The chain an automatic sign-in names: the wallet's own if enabled, else the first enabled. No chain switch. */
  const signInChain = useCallback((): number => {
    if (!settings) throw new Error('Still connecting to the game server');
    const enabled = settings.chains.filter((c) => c.enabled && !c.caip2).map((c) => Number(c.chain_id));
    const useChain = chainId && enabled.includes(chainId) ? chainId : enabled[0];
    if (useChain === undefined) throw new Error('No sign-in chain is enabled');
    return useChain;
  }, [settings, chainId]);

  const ensureSignedIn = useCallback(async (): Promise<SessionInfo> => {
    if (session && !isExpired(session)) return session;
    const checked = sessionCheck.current && (await sessionCheck.current);
    if (checked && !isExpired(checked)) return checked;
    if (!address) throw new Error('Sign in first');
    if (signingIn.current) return signingIn.current;

    // Cancelling, or signing in another way, bumps the generation; a stale
    // attempt must not change the challenge or the login under our principal.
    const generation = ++signInGeneration.current;
    const stale = () => generation !== signInGeneration.current;
    const run = async () => {
      const useChain = signInChain();
      const prepared = await serializeAuth(async () => {
        if (stale()) throw cancelled();
        return ok(await api().auth_prepare({ address, chain: `eip155:${useChain}`, domain: window.location.host }));
      });
      // Cancelled while the challenge was on its way: don't open the wallet.
      if (stale()) throw cancelled();
      let signature: string;
      try {
        signature = await signMessageAsync({ message: prepared.message });
      } catch (err) {
        // The wallet rejected the request as malformed: usually a connection
        // restored from an earlier visit that the wallet itself no longer has
        // (seen with smart wallets on phones). Drop it so the next try opens
        // the wallet picker and connects fresh.
        if (isWalletInvalidParams(err)) await disconnectWallets();
        throw err;
      }
      const info = await serializeAuth(async () => {
        if (stale()) throw cancelled();
        const info = ok(await api().auth_login(signature));
        if (stale()) {
          // Cancelled while the login was in flight: undo it before any
          // newer sign-in queued behind this one runs.
          await api().sign_out().catch(() => {});
          throw cancelled();
        }
        return info;
      });
      if (stale()) throw cancelled();
      const walletId = connector ? evmWalletId(connector) : undefined;
      const chain: ChainId = chipFor(`eip155:${useChain}`) ?? 'base';
      if (walletId) {
        setLastWallet({ chain, walletId, address });
        rememberWalletId(address, walletId);
      }
      labelDevice();
      return signedIn(info, { method: 'wallet', label: shortAddress(address), address, chain, walletId });
    };
    const attempt: Promise<SessionInfo> = run().finally(() => {
      // A cancelled attempt that settles late must not clear a newer one.
      if (signingIn.current === attempt) signingIn.current = null;
    });
    signingIn.current = attempt;
    return attempt;
  }, [session, address, connector, signInChain, signMessageAsync, signedIn, serializeAuth, labelDevice]);

  const cancelSignIn = useCallback(() => {
    signInGeneration.current++;
    signingIn.current = null;
  }, []);

  /** Wallet flow shared by sign-in, add and step-up: connect, get the message, sign, finish. */
  const walletFlow = useCallback(
    async <T,>(
      purpose: 'login' | 'link' | 'step',
      choice: WalletChoice,
      onStage: ((s: WalletStage) => void) | undefined,
      finish: (signature: string, wallet: WalletConnection, caip2: string) => Promise<T>,
    ): Promise<T> => {
      if (!settings) throw new Error('Still connecting to the game server');
      const caip2 = caip2For(choice.chain, settings.chains);
      if (!caip2) throw new Error('That chain is not enabled right now.');
      const generation = ++signInGeneration.current;
      signingIn.current = null;
      const stale = () => generation !== signInGeneration.current;
      onStage?.({ stage: 'connecting' });
      const wallet = await connectWallet(choice.chain, choice.walletId);
      if (stale()) throw cancelled();
      onStage?.({ stage: 'signing', address: wallet.address });
      const req = { address: wallet.address, chain: caip2, domain: window.location.host };
      const prepared = await serializeAuth(async () => {
        if (stale()) throw cancelled();
        const call = purpose === 'login' ? api().auth_prepare(req) : purpose === 'link' ? api().auth_prepare_link(req) : api().auth_prepare_step_up(req);
        return ok(await call);
      });
      if (stale()) throw cancelled();
      const signature = await wallet.sign(prepared.message);
      return serializeAuth(async () => {
        if (stale()) throw cancelled();
        const result = await finish(signature, wallet, caip2);
        if (stale() && purpose === 'login') {
          await api().sign_out().catch(() => {});
          throw cancelled();
        }
        return result;
      });
    },
    [settings, serializeAuth],
  );

  const rememberWallet = (choice: WalletChoice, wallet: WalletConnection) => {
    setLastWallet({ chain: choice.chain, walletId: choice.walletId, address: wallet.address });
    rememberWalletId(wallet.address, choice.walletId);
  };

  const walletSignIn = useCallback(
    async (choice: WalletChoice, onStage?: (s: WalletStage) => void): Promise<SessionInfo> => {
      const info = await walletFlow('login', choice, onStage, async (sig, wallet) => {
        const info = ok(await api().auth_login(sig));
        rememberWallet(choice, wallet);
        signedIn(info, { method: 'wallet', label: shortAddress(wallet.address), address: wallet.address, chain: choice.chain, walletId: choice.walletId });
        return info;
      });
      labelDevice();
      return info;
    },
    [walletFlow, signedIn, labelDevice],
  );

  const addWallet = useCallback(
    async (choice: WalletChoice, onStage?: (s: WalletStage) => void): Promise<AddOutcome> => {
      const r = await walletFlow('link', choice, onStage, async (sig, wallet) => {
        const r = ok(await api().auth_link(sig));
        if (r.__kind__ === 'Added') rememberWallet(choice, wallet);
        return r;
      });
      if (r.__kind__ === 'Added') await refresh();
      return addOutcome(r);
    },
    [walletFlow, refresh],
  );

  const stepUpWallet = useCallback(
    async (choice: WalletChoice, onStage?: (s: WalletStage) => void) => {
      await walletFlow('step', choice, onStage, async (sig) => ok(await api().step_up_wallet(sig)));
    },
    [walletFlow],
  );

  const emailStatus = useCallback(async (email: string) => ok(await api().email_status(normalizeEmail(email))), []);

  const signInWithEmail = useCallback(
    async (mode: EmailMode, email: string, password: string): Promise<SessionInfo> => {
      cancelSignIn();
      const creds = { email: normalizeEmail(email), password_key: await passwordKey(email, password) };
      const result = await serializeAuth(() => (mode === 'signup' ? api().auth_email_sign_up(creds) : api().auth_email_login(creds)));
      const info = signedIn(ok(result), { method: 'email', label: creds.email, email: creds.email });
      labelDevice();
      return info;
    },
    [signedIn, cancelSignIn, serializeAuth, labelDevice],
  );

  const addEmail = useCallback(
    async (email: string, password: string): Promise<AddOutcome> => {
      const r = ok(await api().auth_link_email({ email: normalizeEmail(email), password_key: await passwordKey(email, password) }));
      if (r.__kind__ === 'Added') await refresh();
      return addOutcome(r);
    },
    [refresh],
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    ok(await api().request_password_reset(normalizeEmail(email), window.location.host));
  }, []);

  const resetPassword = useCallback(
    async (token: string, email: string, password: string): Promise<SessionInfo> => {
      cancelSignIn();
      const key = await passwordKey(email, password);
      const info = ok(await serializeAuth(() => api().reset_password(token, key, deviceLabel())));
      return signedIn(info, { method: 'email', label: normalizeEmail(email), email: normalizeEmail(email) });
    },
    [signedIn, cancelSignIn, serializeAuth],
  );

  const passkeySignIn = useCallback(
    async (opts?: { credentialId?: string }): Promise<SessionInfo> => {
      cancelSignIn();
      const options = ok(await serializeAuth(() => api().passkey_begin(PasskeyPurpose.Login)));
      const allow = opts?.credentialId ? [credentialIdOf(`passkey:${opts.credentialId}`)] : [];
      const assertion = await getPasskey(options, allow);
      const info = ok(await serializeAuth(() => api().passkey_login(assertion, deviceLabel())));
      return signedIn(info, { method: 'passkey', label: 'Passkey', credentialId: toB64(assertion.credential_id) });
    },
    [signedIn, cancelSignIn, serializeAuth],
  );

  const passkeySignUp = useCallback(async (): Promise<SessionInfo> => {
    cancelSignIn();
    const options = ok(await serializeAuth(() => api().passkey_begin(PasskeyPurpose.SignUp)));
    const registration = await createPasskey(options, 'PloyBall player');
    const info = ok(await serializeAuth(() => api().passkey_sign_up(registration, deviceLabel())));
    return signedIn(info, { method: 'passkey', label: 'Passkey', credentialId: toB64(registration.credential_id) });
  }, [signedIn, cancelSignIn, serializeAuth]);

  const addPasskey = useCallback(async (): Promise<AddOutcome> => {
    const options = ok(await api().passkey_begin(PasskeyPurpose.Add));
    const registration = await createPasskey(options, team?.name ?? emailOf(session) ?? 'PloyBall player');
    const r = ok(await api().passkey_add(registration, `${deviceLabel()} passkey`));
    if (r.__kind__ === 'Added') await refresh();
    return addOutcome(r);
  }, [team, session, refresh]);

  const linkExistingPasskey = useCallback(async (): Promise<AddOutcome> => {
    const options = ok(await api().passkey_begin(PasskeyPurpose.Add));
    const assertion = await getPasskey(options, []);
    const r = ok(await api().passkey_link_existing(assertion));
    if (r.__kind__ === 'Added') await refresh();
    return addOutcome(r);
  }, [refresh]);

  const stepUpPasskey = useCallback(async () => {
    const options = ok(await api().passkey_begin(PasskeyPurpose.StepUp));
    const assertion = await getPasskey(options);
    ok(await api().step_up_passkey(assertion));
  }, []);

  const stepUpPassword = useCallback(async (email: string, password: string) => {
    ok(await api().step_up_password(await passwordKey(email, password)));
  }, []);

  const mergePreview = useCallback(async () => ok(await api().merge_preview()), []);

  const confirmMerge = useCallback(async (): Promise<SessionInfo> => {
    const info = ok(await serializeAuth(() => api().confirm_merge()));
    return accept(info);
  }, [accept, serializeAuth]);

  const dismissNudge = useCallback(async () => {
    ok(await api().dismiss_backup_nudge());
  }, []);

  const signOut = useCallback(async () => {
    cancelSignIn();
    try {
      await serializeAuth(() => api().sign_out());
    } catch {
      // The session key is dropped below either way.
    }
    resetSessionKey();
    setSession(null);
    setTeam(null);
    // A wallet that stays connected would sign the player in again on the
    // next page load.
    await disconnectWallets();
    await refresh();
  }, [refresh, cancelSignIn, serializeAuth]);

  // A connected wallet that already has a team is signed in right away: one
  // signature request per page load. If the player rejects it, the next
  // action that needs a session asks again.
  useEffect(() => {
    if (session || !team || !address || !settings || teamLoading || teamFor.current !== address || autoSignInTried.current) return;
    autoSignInTried.current = true;
    ensureSignedIn().catch(() => {});
  }, [session, team, address, settings, teamLoading, ensureSignedIn]);

  // The session ran out while the tab was open: re-read it (the canister now
  // reports no session) so the UI asks to sign in again, and let a connected
  // wallet with a team ask for its signature once more.
  useEffect(() => {
    if (!session) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      const ms = Number(session.session_expires_at / 1_000_000n) - Date.now();
      // setTimeout overflows past ~24.8 days; longer sessions check again then.
      timer = setTimeout(check, Math.min(Math.max(ms, 0) + 1000, 2 ** 31 - 1));
    };
    const check = () => {
      if (!isExpired(session)) return arm();
      autoSignInTried.current = false;
      setSession(null);
      refresh();
    };
    arm();
    return () => clearTimeout(timer);
  }, [session, refresh]);

  // Another tab signed out or signed in to another account, which changes the
  // session all tabs share: drop ours and re-read what the canister has now.
  // The automatic wallet sign-in stays off afterwards, so two tabs with
  // different wallets don't keep taking the shared session from each other;
  // taking it back needs a click on Sign in.
  useEffect(
    () =>
      onSessionKeyChange(() => {
        signInGeneration.current += 1;
        signingIn.current = null;
        autoSignInTried.current = true;
        setSession(null);
        refresh();
      }),
    [refresh],
  );

  const email = emailOf(session);

  const value = useMemo<SessionState>(
    () => ({
      settings, address, isConnected, team, teamLoading, session, ready, email, ensureSignedIn, cancelSignIn, emailStatus, signInWithEmail, requestPasswordReset, resetPassword,
      passkeySignIn, passkeySignUp, walletSignIn, addPasskey, linkExistingPasskey, addWallet, addEmail, stepUpPasskey, stepUpWallet, stepUpPassword, mergePreview, confirmMerge,
      dismissNudge, refresh, signOut, error,
    }),
    [
      settings, address, isConnected, team, teamLoading, session, ready, email, ensureSignedIn, cancelSignIn, emailStatus, signInWithEmail, requestPasswordReset, resetPassword,
      passkeySignIn, passkeySignUp, walletSignIn, addPasskey, linkExistingPasskey, addWallet, addEmail, stepUpPasskey, stepUpWallet, stepUpPassword, mergePreview, confirmMerge,
      dismissNudge, refresh, signOut, error,
    ],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
