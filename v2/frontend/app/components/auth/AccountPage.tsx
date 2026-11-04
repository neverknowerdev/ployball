"use client";

import { useState, type ReactNode } from "react";
import { CHAINS, chainInfo, shortAddress, walletInfo, type ChainId } from "@/lib/wallets";
import {
  BackIcon, Card, ChainIcon, ChevronDown, ChevronRight, DangerButton, Field, KeyIcon, LinkButton, MailIcon, Notice, OutlineButton, Pill, PlusIcon, PrimaryButton, SectionTitle, TeamAvatar, WalletIcon, cx,
} from "./ui";

export type AccountMethod =
  | { kind: "passkey"; id: string; name: string; used: string; thisDevice?: boolean; isNew?: boolean; added: string; lastUsed: string; storedIn: string; provider?: string }
  | { kind: "email"; id: string; email: string; passwordChanged?: string; isNew?: boolean }
  | { kind: "wallet"; id: string; address: string; walletId: string; walletName: string; chains: ChainId[]; main?: boolean; rewardsChain?: ChainId; added: string; used: string; isNew?: boolean };

export interface AccountDevice {
  id: string;
  name: string;
  detail: string;
  current?: boolean;
}

export type AccountView = { name: "list" } | { name: "add" } | { name: "method"; id: string };

export type AddKind = "passkey" | "email" | "wallet";

export interface AccountPageProps {
  team: { name: string; elo: number };
  /** Shown as "Rewards to <address>" in the team header. */
  rewardsTo?: string;
  methods: AccountMethod[];
  devices: AccountDevice[];
  sessionDays: number;
  view: AccountView;
  onView: (v: AccountView) => void;
  /** Green banner at the top of the list ("Passkey added. ..."). */
  banner?: string;
  onHome?: () => void;
  onAdd?: (kind: AddKind) => void;
  onRename?: (id: string, name: string) => void;
  /** Remove asks "Confirm it's you" first: the parent shows ConfirmItsYou. */
  onRemove?: (id: string) => void;
  onUseForRewards?: (id: string, on: boolean) => void;
  onRewardsChain?: (id: string, chain: ChainId) => void;
  onChangePassword?: (id: string) => void;
  onSetPasswordWithoutOld?: (id: string) => void;
  onChangeEmail?: (id: string) => void;
  onSignOutDevice?: (id: string) => void;
  onSignOutOthers?: () => void;
  onSessionDays?: (days: number) => void;
}

const SESSION_OPTIONS = [1, 3, 7, 30];

function methodRow(m: AccountMethod): { title: string; sub: string; icon: ReactNode; pills: ReactNode } {
  if (m.kind === "passkey") {
    return {
      // Say it's a passkey first; the name (by default the device it was made on) goes below.
      title: m.provider ? `Passkey · ${m.provider}` : "Passkey",
      sub: m.isNew ? `${m.name} · added just now` : m.name,
      icon: <IconTile><KeyIcon className="w-5 h-5" /></IconTile>,
      pills: (
        <>
          {m.isNew && <Pill tone="amber">New</Pill>}
          {m.thisDevice && <Pill tone="green">This device</Pill>}
        </>
      ),
    };
  }
  if (m.kind === "email") {
    return { title: m.email, sub: "Email and password", icon: <IconTile><MailIcon className="w-5 h-5" /></IconTile>, pills: m.isNew ? <Pill tone="amber">New</Pill> : null };
  }
  return {
    title: shortAddress(m.address),
    sub: `${m.walletName} · ${m.chains.map((c) => chainInfo(c).short).join(", ")}`,
    icon: <WalletIcon id={m.walletId} size={40} />,
    pills: (
      <>
        {m.isNew && <Pill tone="amber">New</Pill>}
        {m.main && <Pill tone="blue">Main</Pill>}
      </>
    ),
  };
}

function IconTile({ children }: { children: ReactNode }) {
  return <span className="w-10 h-10 rounded-lg bg-gray-100 text-gray-700 flex items-center justify-center shrink-0">{children}</span>;
}

const rowCls = "w-full flex items-center gap-3 px-4 py-3 text-left border-t border-gray-100 first:border-t-0";

function PageTop({ left, title, onLeft }: { left: string; title: string; onLeft?: () => void }) {
  return (
    <div className="flex items-center justify-between mb-3 text-white">
      <button type="button" onClick={onLeft} className="flex items-center gap-1 text-sm font-medium hover:underline">
        <BackIcon /> {left}
      </button>
      <h1 className="text-lg font-bold">{title}</h1>
      <span className="w-16" />
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-sm py-2 border-t border-gray-100 first:border-t-0">
      <span className="text-gray-500">{label}</span>
      <span className="font-medium text-right">{value}</span>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange?: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange?.(!on)} className={cx("w-11 h-6 rounded-full relative transition-colors shrink-0", on ? "bg-green-600" : "bg-gray-300")}>
      <span className={cx("absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all", on ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}

/** Content of the /account/ page. No session or backend: everything comes in as props. */
export function AccountPage(p: AccountPageProps) {
  const hasEmail = p.methods.some((m) => m.kind === "email");
  const onlyOne = p.methods.length <= 1;

  if (p.view.name === "add") {
    return (
      <div className="w-full max-w-md">
        <PageTop left="Account" title="Add a way to sign in" onLeft={() => p.onView({ name: "list" })} />
        <Card>
          <AddRow icon={<IconTile><KeyIcon /></IconTile>} title="Passkey" sub="This device or a phone nearby" onClick={() => p.onAdd?.("passkey")} />
          {!hasEmail && <AddRow icon={<IconTile><MailIcon /></IconTile>} title="Email and password" sub="One email per account" onClick={() => p.onAdd?.("email")} />}
          <AddRow icon={<span className="w-10 h-10 rounded-lg bg-black text-white flex items-center justify-center shrink-0"><WalletGlyphLocal /></span>} title="Crypto wallet" sub="Base, Robinhood Chain, Solana" onClick={() => p.onAdd?.("wallet")} />
          <div className={cx(rowCls, "opacity-60")}>
            <span className="w-10 h-10 rounded-lg bg-gray-200 text-gray-600 font-bold flex items-center justify-center shrink-0">W</span>
            <span className="flex-1"><span className="block font-semibold">World App</span></span>
            <Pill>Coming later</Pill>
          </div>
        </Card>
      </div>
    );
  }

  if (p.view.name === "method") {
    const id = p.view.id;
    const m = p.methods.find((x) => x.id === id);
    if (m) return <MethodDetails key={m.id} m={m} p={p} onlyOne={onlyOne} />;
  }

  return (
    <div className="w-full max-w-md">
      <PageTop left="Home" title="Account" onLeft={p.onHome} />

      {p.banner && <div className="mb-3"><Notice tone="ok"><span className="flex items-start gap-2"><span aria-hidden>✓</span>{p.banner}</span></Notice></div>}

      {!hasEmail && (
        <div className="mb-3">
          <Notice tone="warn">
            <b>No email sign-in yet.</b> Without one there&apos;s no way to reset access. If you lose {p.methods.length === 1 ? "this passkey" : "your passkeys"}, you lose this account. Add an email to be safe.
          </Notice>
        </div>
      )}

      <Card>
        <div className="flex items-center gap-3.5 p-4">
          <TeamAvatar name={p.team.name} size={44} />
          <div className="flex-1 min-w-0">
            <div className="text-[17px] font-bold truncate">{p.team.name}</div>
            <div className="text-[13px] text-gray-500">{[p.team.elo > 0 ? `Rating ${p.team.elo.toLocaleString("en-US")}` : "", p.rewardsTo ? `Rewards to ${shortAddress(p.rewardsTo)}` : ""].filter(Boolean).join(" · ")}</div>
          </div>
        </div>
      </Card>

      <SectionTitle>Ways to sign in</SectionTitle>
      <Card>
        {p.methods.map((m) => {
          const r = methodRow(m);
          return (
            <button key={m.id} type="button" onClick={() => p.onView({ name: "method", id: m.id })} className={cx(rowCls, "hover:bg-gray-50")}>
              {r.icon}
              <span className="flex-1 min-w-0">
                <span className="block font-semibold text-[15px] truncate">{r.title}</span>
                <span className="block text-[13px] text-gray-500 truncate">{r.sub}</span>
              </span>
              {r.pills}
              <ChevronRight />
            </button>
          );
        })}
        {hasEmail ? (
          <button type="button" onClick={() => p.onView({ name: "add" })} className={cx(rowCls, "text-blue-600 font-semibold text-sm hover:bg-gray-50 justify-center")}>
            <PlusIcon className="w-4 h-4" /> Add a way to sign in
          </button>
        ) : (
          <>
            <button type="button" onClick={() => p.onAdd?.("email")} className={cx(rowCls, "text-blue-600 font-semibold text-sm hover:bg-gray-50 justify-center")}>
              <PlusIcon className="w-4 h-4" /> Add email sign-in
            </button>
            <button type="button" onClick={() => p.onView({ name: "add" })} className={cx(rowCls, "text-blue-600 font-semibold text-sm hover:bg-gray-50 justify-center")}>
              <PlusIcon className="w-4 h-4" /> Add a way to sign in
            </button>
          </>
        )}
      </Card>

      <SectionTitle>Signed-in devices</SectionTitle>
      <Card>
        {p.devices.map((d) => (
          <div key={d.id} className={rowCls}>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-[15px]">{d.name}</span>
              <span className="block text-[13px] text-gray-500">{d.detail}</span>
            </span>
            {!d.current && <LinkButton onClick={() => p.onSignOutDevice?.(d.id)}>Sign out</LinkButton>}
          </div>
        ))}
        {p.devices.some((d) => !d.current) && (
          <div className={cx(rowCls, "justify-center")}>
            <LinkButton onClick={p.onSignOutOthers}>Sign out everywhere else</LinkButton>
          </div>
        )}
      </Card>

      <div className="mt-3">
        <Card>
          <label className="flex items-center gap-3 px-4 py-3">
            <span className="flex-1 font-semibold text-[15px]">Stay signed in for</span>
            <span className="relative flex items-center">
              <select
                value={p.sessionDays}
                onChange={(e) => p.onSessionDays?.(Number(e.target.value))}
                className="appearance-none bg-transparent pr-6 text-[15px] font-semibold text-gray-900 focus:outline-none"
              >
                {SESSION_OPTIONS.map((d) => <option key={d} value={d}>{d} {d === 1 ? "day" : "days"}</option>)}
              </select>
              <ChevronDown className="w-4 h-4 text-gray-400 absolute right-0 pointer-events-none" />
            </span>
          </label>
        </Card>
      </div>
    </div>
  );
}

function WalletGlyphLocal() {
  return (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden>
      <path d="M3 7a2 2 0 012-2h13a1 1 0 011 1v2M3 7v10a2 2 0 002 2h14a1 1 0 001-1v-3M3 7h16a1 1 0 011 1v3m0 0h-4a2 2 0 000 4h4m0-4v4" />
    </svg>
  );
}

function AddRow({ icon, title, sub, onClick }: { icon: ReactNode; title: string; sub: string; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cx(rowCls, "hover:bg-gray-50")}>
      {icon}
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-[15px]">{title}</span>
        <span className="block text-[13px] text-gray-500">{sub}</span>
      </span>
      <ChevronRight />
    </button>
  );
}

function MethodDetails({ m, p, onlyOne }: { m: AccountMethod; p: AccountPageProps; onlyOne: boolean }) {
  const [name, setName] = useState(m.kind === "passkey" ? m.name : "");
  const back = () => p.onView({ name: "list" });
  const heading = m.kind === "passkey" ? "Passkey" : m.kind === "email" ? "Email" : "Wallet";

  const remove = (label: string) => (
    <div className="flex flex-col gap-2 mt-1">
      <DangerButton disabled={onlyOne} onClick={() => p.onRemove?.(m.id)}>{label}</DangerButton>
      {onlyOne ? (
        <>
          <p className="text-sm text-gray-600 text-center">This is your only way to sign in. Add another one before you remove it.</p>
          <LinkButton onClick={() => p.onView({ name: "add" })} className="inline-flex items-center gap-1"><PlusIcon className="w-4 h-4" /> Add a way to sign in</LinkButton>
        </>
      ) : m.kind === "passkey" ? (
        <p className="text-xs text-gray-500 text-center">Removing it here does not delete it from your phone. You can delete it in your password manager.</p>
      ) : null}
    </div>
  );

  return (
    <div className="w-full max-w-md">
      <PageTop left="Account" title={heading} onLeft={back} />
      <Card>
        <div className="p-4 flex flex-col gap-3">
          {m.kind === "passkey" && (
            <>
              <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} />
              <div>
                <DetailRow label="Added" value={m.added} />
                <DetailRow label="Last used" value={m.lastUsed} />
                <DetailRow label="Stored in" value={m.storedIn} />
              </div>
              <PrimaryButton disabled={name.trim() === "" || name === m.name} onClick={() => p.onRename?.(m.id, name.trim())}>Save name</PrimaryButton>
              {remove("Remove passkey")}
            </>
          )}

          {m.kind === "email" && (
            <>
              <div className="flex items-center gap-3">
                <IconTile><MailIcon /></IconTile>
                <div className="min-w-0">
                  <div className="font-semibold truncate">{m.email}</div>
                  {m.passwordChanged && <div className="text-[13px] text-gray-500">Password changed {m.passwordChanged}</div>}
                </div>
              </div>
              <OutlineButton onClick={() => p.onChangePassword?.(m.id)}>Change password</OutlineButton>
              <OutlineButton onClick={() => p.onSetPasswordWithoutOld?.(m.id)}>Set a new password (without the old one)</OutlineButton>
              <OutlineButton onClick={() => p.onChangeEmail?.(m.id)}>Change email</OutlineButton>
              {remove("Remove email sign-in")}
            </>
          )}

          {m.kind === "wallet" && <WalletDetails m={m} p={p} remove={remove} />}
        </div>
      </Card>
    </div>
  );
}

function WalletDetails({ m, p, remove }: { m: Extract<AccountMethod, { kind: "wallet" }>; p: AccountPageProps; remove: (label: string) => ReactNode }) {
  const evm = m.chains.filter((c) => chainInfo(c).kind === "evm");
  const rewardsChain = m.rewardsChain ?? m.chains[0];
  return (
    <>
      <div className="flex items-center gap-3">
        <WalletIcon id={m.walletId} size={40} />
        <div className="min-w-0">
          <div className="font-semibold">{shortAddress(m.address)}</div>
          <div className="text-[13px] text-gray-500">{walletInfo(m.walletId)?.name ?? m.walletName} · Added {m.added} · used {m.used}</div>
        </div>
      </div>
      <div>
        <div className="text-sm font-semibold text-gray-700 mb-1.5">Main wallet</div>
        <div className="rounded-lg border border-gray-200 p-3 flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-[15px]">Use for rewards</div>
            <div className="text-[13px] text-gray-500">Game rewards will be sent here. Coming later.</div>
          </div>
          <Switch on={Boolean(m.main)} onChange={(v) => p.onUseForRewards?.(m.id, v)} label="Use for rewards" />
        </div>
      </div>
      {m.main && evm.length > 0 && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold text-gray-700">Receive rewards on</span>
          <span className="relative flex items-center h-12 rounded-lg border border-gray-300 bg-white px-3.5">
            <ChainIcon chain={rewardsChain} size={20} />
            <select
              value={rewardsChain}
              onChange={(e) => p.onRewardsChain?.(m.id, e.target.value as ChainId)}
              className="appearance-none flex-1 bg-transparent pl-2.5 pr-6 text-[15px] text-gray-900 focus:outline-none"
            >
              {CHAINS.filter((c) => evm.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <ChevronDown className="w-4 h-4 text-gray-400 absolute right-3 pointer-events-none" />
          </span>
        </label>
      )}
      {remove("Remove wallet")}
    </>
  );
}
