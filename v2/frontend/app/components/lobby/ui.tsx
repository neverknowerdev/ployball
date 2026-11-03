'use client';

// Shared pieces of the Play modal's steps, in the home page's look: white
// cards, green buttons, the yellow team shield and the blue rating pill.

import React, { useEffect, useState, type ReactNode } from 'react';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { HUB, NavLink, usePlayNav, type PlayView } from '../play/nav';
import { formatRating, formatRatingValue, nsToMs, Outcome, type LobbyView, type TeamView } from '@/lib/backend';
import { countryFlag, countryName } from '@/lib/countries';

/** Whole minutes since `ns` (IC time), never negative. */
export function minutesSince(ns: bigint, now = Date.now()): number {
    return Math.max(0, Math.floor((now - nsToMs(ns)) / 60_000));
}

/** "just now", "5 min", "2 h 10 min", "1 day". */
export function durationLabel(minutes: number): string {
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min`;
    if (minutes < 24 * 60) {
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return m ? `${h} h ${m} min` : `${h} h`;
    }
    const d = Math.floor(minutes / (24 * 60));
    return d === 1 ? '1 day' : `${d} days`;
}

/** "Created 5 min ago" / "Created just now". */
export function createdAgo(ns: bigint, now = Date.now()): string {
    const m = minutesSince(ns, now);
    return m < 1 ? 'Created just now' : `Created ${durationLabel(m)} ago`;
}

/** Re-renders every `ms` so minute labels stay roughly current (no per-second ticking). */
export function useNow(ms = 30_000): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(t);
    }, [ms]);
    return now;
}

/** Seconds left until `ns`, ticking once a second while mounted (start dialogs only). */
export function useSecondsLeft(ns: bigint | undefined): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (ns === undefined) return;
        const t = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(t);
    }, [ns]);
    return ns === undefined ? 0 : Math.max(0, Math.ceil((nsToMs(ns) - now) / 1000));
}

export function ratingRangeLabel(l: Pick<LobbyView, 'min_rating' | 'max_rating'>): string {
    if (l.min_rating !== undefined && l.max_rating !== undefined) return `Rating ${formatRatingValue(l.min_rating)}–${formatRatingValue(l.max_rating)}`;
    if (l.min_rating !== undefined) return `Rating ${formatRatingValue(l.min_rating)}+`;
    if (l.max_rating !== undefined) return `Rating up to ${formatRatingValue(l.max_rating)}`;
    return 'Any rating';
}

export function ratingFits(l: Pick<LobbyView, 'min_rating' | 'max_rating'>, rating: bigint): boolean {
    return (l.min_rating === undefined || rating >= l.min_rating) && (l.max_rating === undefined || rating <= l.max_rating);
}

const OUTCOME = {
    [Outcome.Win]: { cls: 'bg-green-500', label: 'Win' },
    [Outcome.Draw]: { cls: 'bg-gray-400', label: 'Draw' },
    [Outcome.Loss]: { cls: 'bg-red-500', label: 'Loss' },
};

/** Last results as small dots, oldest on the left; hover explains. */
export function FormDots({ form, className = '' }: { form: Outcome[]; className?: string }) {
    if (!form.length) return <span className={`text-[11px] text-gray-500 ${className}`}>No games yet</span>;
    const oldestFirst = [...form].reverse();
    const title = `Last ${form.length}: ${oldestFirst.map((o) => OUTCOME[o].label).join(', ')} (newest on the right)`;
    return (
        <span className={`inline-flex items-center gap-[3px] ${className}`} title={title} aria-label={title} data-testid="form-dots">
            {oldestFirst.map((o, i) => (
                <span key={i} className={`h-[7px] w-[7px] rounded-full ${OUTCOME[o].cls}`} />
            ))}
        </span>
    );
}

/** The team shield from the home page: yellow, black border, two letters. */
export function Crest({ name, size = 40 }: { name: string; size?: number }) {
    return (
        <span
            className="inline-flex shrink-0 items-center justify-center rounded-lg border-2 border-black bg-yellow-400 font-bold text-black"
            style={{ width: size, height: size, fontSize: size * 0.36 }}
            aria-hidden="true"
        >
            {name.substring(0, 2).toUpperCase()}
        </span>
    );
}

/** The blue rating pill from the home page's team card. */
export function RatingPill({ team, className = '' }: { team: TeamView; className?: string }) {
    return <span className={`shrink-0 rounded-md bg-blue-600 px-1.5 py-0.5 text-[11px] font-semibold text-white ${className}`}>Rating {formatRating(team)}</span>;
}

/** Crest, name, rating and country; optional form dots underneath. */
export function TeamLine({ team, form = true, right, testId }: { team: TeamView; form?: boolean; right?: ReactNode; testId?: string }) {
    return (
        <div className="flex items-center gap-3" data-testid={testId}>
            <Crest name={team.name} />
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                    <span className="truncate font-bold text-black">{team.name}</span>
                    <RatingPill team={team} />
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-500">
                    <span title={countryName(team.country)}>{countryFlag(team.country)}</span>
                    {form && <FormDots form={team.form} />}
                </div>
            </div>
            {right}
        </div>
    );
}

export function Card({ children, className = '', testId }: { children: ReactNode; className?: string; testId?: string }) {
    return (
        <div className={`rounded-lg border p-4 ${/(^|\s)bg-/.test(className) ? '' : 'bg-white'} ${/(^|\s)border-[a-z]/.test(className) ? '' : 'border-gray-200'} ${className}`} data-testid={testId}>
            {children}
        </div>
    );
}

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';
// The home page's buttons: green Play Now, outlined Cancel.
const BUTTON: Record<ButtonKind, string> = {
    primary: 'bg-green-600 text-white hover:bg-green-700 font-medium',
    secondary: 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 font-medium',
    ghost: 'text-gray-500 hover:text-gray-900',
    danger: 'border border-red-200 bg-white text-red-600 hover:bg-red-50 font-medium',
};

export function Button({
    kind = 'primary',
    className = '',
    ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind }) {
    return (
        <button
            type="button"
            {...rest}
            className={`min-h-[44px] rounded-lg px-4 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON[kind]} ${className}`}
        />
    );
}

const linkCls = (kind: ButtonKind, className: string) => `inline-flex min-h-[44px] items-center justify-center rounded-lg px-4 py-2 text-sm transition-colors ${BUTTON[kind]} ${className}`;

/** A button-looking link to another page (the game page). */
export function LinkButton({ kind = 'primary', className = '', ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { kind?: ButtonKind }) {
    return <a {...rest} className={linkCls(kind, className)} />;
}

/** A button-looking link to another step of the Play modal. */
export function NavButton({ kind = 'primary', className = '', to, ...rest }: { to: PlayView | null; kind?: ButtonKind } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
    return <NavLink to={to} {...rest} className={linkCls(kind, className)} />;
}

const TONE = {
    blue: 'border-blue-200 bg-blue-50 hover:bg-blue-100 [&_.tone]:bg-blue-600',
    yellow: 'border-yellow-300 bg-yellow-50 hover:bg-yellow-100 [&_.tone]:bg-yellow-400',
};

/** A small coloured tile with an emoji that opens another step of the Play modal. */
export function NavLinkCard({ to, emoji, title, text, tone, disabled }: { to: PlayView; emoji: string; title: string; text: string; tone: keyof typeof TONE; disabled?: boolean }) {
    const inner = (
        <>
            <span className="tone mb-1 flex h-9 w-9 items-center justify-center rounded-lg text-lg" aria-hidden="true">
                {emoji}
            </span>
            <span className="block text-sm font-bold text-gray-900">{title}</span>
            <span className="block text-xs text-gray-600">{text}</span>
        </>
    );
    const cls = `flex flex-col items-start rounded-xl border p-3 text-left transition-colors ${TONE[tone]}`;
    return disabled ? (
        <div className={`${cls} cursor-not-allowed opacity-50`} aria-disabled="true">
            {inner}
        </div>
    ) : (
        <NavLink to={to} className={cls}>
            {inner}
        </NavLink>
    );
}

export function Label({ children }: { children: ReactNode }) {
    return <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-700">{children}</div>;
}

/**
 * One step of the Play modal: the home page's modal (white, rounded, title
 * bar with a close button) over the home page, with a back arrow to the
 * previous step. Steps swap inside it without a page load.
 */
export function Screen({ title, back = HUB, children, right, testId, banner }: { title?: string; back?: PlayView | null; children: ReactNode; right?: ReactNode; testId?: string; banner?: ReactNode }) {
    const { go } = usePlayNav();
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            // A sheet or dialog on top handles its own Escape.
            if (e.key === 'Escape' && !document.querySelector('[data-layer="top"]')) go(null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [go]);
    return (
        <div className="fixed inset-0 z-40 flex items-center justify-center text-[15px]">
            <div className="absolute inset-0 bg-black bg-opacity-50" onClick={() => go(null)} aria-hidden="true" />
            <div role="dialog" aria-modal="true" aria-label={title ?? 'Play'} data-testid={testId ?? 'play-modal'} className="modal relative mx-3 flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-xl bg-white text-gray-900 shadow-2xl">
                {banner ? (
                    <div className="relative shrink-0">
                        {banner}
                        <button type="button" onClick={() => go(null)} aria-label="Close" className="absolute right-2 top-2 inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/25 text-white hover:bg-black/40">
                            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                ) : (
                <div className="flex min-h-[60px] items-center gap-2 border-b border-gray-200 px-4 py-3">
                    {back !== null && (
                        <NavLink to={back} aria-label="Back" className="-ml-2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path d="M15 18l-6-6 6-6" />
                            </svg>
                        </NavLink>
                    )}
                    <h1 className="flex-1 truncate text-xl font-semibold text-gray-900">{title ?? 'Play'}</h1>
                    {right}
                    <button type="button" onClick={() => go(null)} aria-label="Close" className="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600">
                        <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
                )}
                <div className="overflow-y-auto p-4" data-scroll="play">
                    {children}
                </div>
            </div>
        </div>
    );
}

/** A page of its own on the home page's pitch background (Live games). */
export function Page({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="min-h-screen w-full p-4 text-[15px]">
            <div className="mx-auto w-full max-w-md">
                <a href="/" className="-ml-2 mb-2 inline-flex min-h-[44px] items-center gap-1 px-2 text-sm text-gray-200 hover:text-white">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M15 18l-6-6 6-6" />
                    </svg>
                    PloyBall
                </a>
                <h1 className="mb-4 text-2xl font-bold text-white">{title}</h1>
                <div className="text-gray-900">{children}</div>
            </div>
            <ToastContainer position="top-center" autoClose={4000} />
        </div>
    );
}

/** A smaller dialog on top of the Play modal (live game info, How to play). */
export function Sheet({ open, onClose, title, children, testId }: { open: boolean; onClose: () => void; title: string; children: ReactNode; testId?: string }) {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);
    if (!open) return null;
    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose} data-layer="top">
            <div
                role="dialog"
                aria-modal="true"
                aria-label={title}
                data-testid={testId}
                className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-xl bg-white p-5 text-gray-900 shadow-2xl sm:mx-3 sm:rounded-xl"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-lg font-semibold">{title}</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 min-h-[44px] min-w-[44px] text-gray-400 hover:text-gray-600">
                        ✕
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
}

// Optional demo video for the How to play sheet, set at build time.
const HOWTO_VIDEO = process.env.NEXT_PUBLIC_HOWTO_VIDEO_URL;

/** "New to PloyBall? How to play" row and its sheet: video and the short rules, never inline. */
export function HowToPlay() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="flex w-full min-h-[44px] items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-left text-sm hover:bg-gray-100"
            >
                <span>
                    <span className="text-gray-500">New to PloyBall?</span> <span className="font-semibold text-gray-900">How to play</span>
                </span>
                <span aria-hidden="true" className="text-gray-400">›</span>
            </button>
            <Sheet open={open} onClose={() => setOpen(false)} title="How to play" testId="how-to-play">
                {HOWTO_VIDEO && <video className="mb-4 w-full rounded-lg bg-black" src={HOWTO_VIDEO} controls playsInline preload="none" />}
                <ul className="mb-4 space-y-2 text-sm text-gray-700">
                    <li>Two teams of 6 players on a 15×11 grid. Both coaches plan their moves for the turn at the same time.</li>
                    <li>When both have committed, the turn plays out: runs, passes, tackles and shots.</li>
                    <li>Commit within a minute each turn. A match is a fixed number of turns; most goals wins and moves your rating.</li>
                </ul>
                <LinkButton href="/rules-of-game/" kind="secondary" className="w-full">
                    Full rules
                </LinkButton>
            </Sheet>
        </>
    );
}
