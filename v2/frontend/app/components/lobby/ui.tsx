'use client';

// Shared pieces of the Play modal's steps: the dark grid frame, see-through
// cards, green buttons, the yellow team shield and the blue rating pill.
// Colours come from the ink/surface/line tokens (globals.css), so the same
// pieces also work in light on the home page.

import { BotChip } from '../BotChip';
import { RookieBadge } from '../RookieBadge';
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
    if (!form.length) return <span className={`text-[11px] text-ink-3 ${className}`}>No games yet</span>;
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

/** What a rating pill means, for its hover or tap explanation. */
export function ratingHelp(team: { rating: bigint | number; provisional: boolean }): string {
    const base = `Rating ${formatRatingValue(team.rating)}. Teams start at 1500; wins against stronger teams raise it most.`;
    return team.provisional ? `${base} The ? means it is still settling: it moves faster for the first games.` : base;
}

/**
 * The blue rating pill: just the number ("1500?"). Hover, or tap on a phone,
 * shows what it means.
 */
export function RatingPill({ team, className = '', interactive = true }: { team: { rating: bigint | number; provisional: boolean }; className?: string; interactive?: boolean }) {
    const help = ratingHelp(team);
    // Inside a button or link (interactive=false) the pill is not focusable itself; it still explains on hover.
    return (
        <span tabIndex={interactive ? 0 : undefined} aria-label={help} className={`group relative inline-flex shrink-0 cursor-help rounded-md bg-blue-600 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white outline-none focus-visible:ring-2 focus-visible:ring-white ${className}`} data-testid="rating-pill">
            {formatRating(team)}
            <span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-30 mt-1.5 hidden w-56 -translate-x-1/2 rounded-md bg-gray-900 px-2.5 py-2 text-left text-xs font-normal leading-snug text-white shadow-lg ring-1 ring-white/15 group-hover:block group-focus:block">
                {help}
            </span>
        </span>
    );
}

/**
 * Crest, name, rating and country; optional form dots underneath. A long name
 * wraps to a second line, then ends with "…", and the rating pill always stays
 * in view next to it.
 */
export function TeamLine({ team, form = true, right, testId }: { team: TeamView; form?: boolean; right?: ReactNode; testId?: string }) {
    return (
        <div className="flex items-center gap-3" data-testid={testId}>
            <Crest name={team.name} />
            <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                    <span className="line-clamp-2 min-w-0 break-words font-bold leading-snug text-ink" title={team.name}>{team.name}</span>
                    <BotChip team={team} className="mt-1" />
                    <RookieBadge team={team} className="mt-1" />
                    <RatingPill team={team} className="mt-0.5" />
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-ink-3">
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
        <div className={`rounded-lg border p-4 text-ink ${/(^|\s)bg-/.test(className) ? '' : 'bg-surface'} ${/(^|\s)border-[a-z]/.test(className) ? '' : 'border-line'} ${className}`} data-testid={testId}>
            {children}
        </div>
    );
}

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';
// The home page's buttons: green Play Now, outlined Cancel.
const BUTTON: Record<ButtonKind, string> = {
    primary: 'bg-green-600 text-white hover:bg-green-700 font-medium',
    secondary: 'border border-line bg-surface text-ink-2 hover:bg-surface-3 font-medium',
    ghost: 'text-ink-3 hover:text-ink',
    danger: 'border border-bad-line bg-surface text-bad hover:bg-bad-soft font-medium',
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

export function Label({ children }: { children: ReactNode }) {
    return <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-ink-2">{children}</div>;
}

/** The home page's grid, fainter and smaller, over a muted gradient of its brown. */
export const FIELD = [
    'linear-gradient(to right, rgba(255,255,255,0.06) 1px, transparent 1px) 0 0 / 30px 30px',
    'linear-gradient(to bottom, rgba(255,255,255,0.06) 1px, transparent 1px) 0 0 / 30px 30px',
    'radial-gradient(120% 90% at 50% 0%, rgba(34,197,94,0.14), transparent 60%)',
    'linear-gradient(180deg, #4f463c 0%, #332d27 100%)',
].join(', ');

/**
 * One step of the Play modal: the home page's modal (white, rounded, title
 * bar with a close button) over the home page, with a back arrow to the
 * previous step. Steps swap inside it without a page load.
 */
export function Screen({ title, back = HUB, children, right, testId }: { title?: string; back?: PlayView | null; children: ReactNode; right?: ReactNode; testId?: string }) {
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
            <div className="absolute inset-0 bg-black bg-opacity-50 backdrop-blur-md" onClick={() => go(null)} aria-hidden="true" />
            <div role="dialog" aria-modal="true" aria-label={title ?? 'Play'} data-testid={testId ?? 'play-modal'} className="modal theme-dark relative mx-5 flex max-h-[86vh] w-full max-w-md flex-col overflow-hidden rounded-xl text-ink shadow-2xl ring-2 ring-white/90"
                style={{ background: FIELD }}
            >
                <div className="flex min-h-[60px] items-center gap-2 border-b border-white/10 px-4 py-3">
                    {back !== null && (
                        <NavLink to={back} aria-label="Back" className="-ml-2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-ink-3 hover:bg-surface-3 hover:text-ink">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path d="M15 18l-6-6 6-6" />
                            </svg>
                        </NavLink>
                    )}
                    <h1 className="flex-1 truncate text-xl font-semibold text-ink">{title ?? 'Play'}</h1>
                    {right}
                    <button type="button" onClick={() => go(null)} aria-label="Close" className="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-white/80 hover:bg-white/15 hover:text-white">
                        <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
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
            <div className="theme-dark theme-page mx-auto w-full max-w-md">
                <a href="/" className="-ml-2 mb-2 inline-flex min-h-[44px] items-center gap-1 px-2 text-sm text-gray-200 hover:text-white">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M15 18l-6-6 6-6" />
                    </svg>
                    PloyBall
                </a>
                <h1 className="mb-4 text-2xl font-bold text-white">{title}</h1>
                <div className="text-ink">{children}</div>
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
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center" onClick={onClose} data-layer="top">
            <div
                role="dialog"
                aria-modal="true"
                aria-label={title}
                data-testid={testId}
                className="theme-dark max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-xl p-5 text-ink shadow-2xl ring-2 ring-white/90 sm:mx-3 sm:rounded-xl"
                style={{ background: FIELD }}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-lg font-semibold">{title}</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 min-h-[44px] min-w-[44px] text-ink-3 hover:text-ink-2">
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
                className="flex w-full min-h-[44px] items-center justify-between rounded-lg border border-line bg-surface-2 px-4 py-3 text-left text-sm hover:bg-surface-3"
            >
                <span>
                    <span className="text-ink-3">New to PloyBall?</span> <span className="font-semibold text-ink">How to play</span>
                </span>
                <span aria-hidden="true" className="text-ink-3">›</span>
            </button>
            <Sheet open={open} onClose={() => setOpen(false)} title="How to play" testId="how-to-play">
                {HOWTO_VIDEO && <video className="mb-4 w-full rounded-lg bg-black" src={HOWTO_VIDEO} controls playsInline preload="none" />}
                <ul className="mb-4 space-y-2 text-sm text-ink-2">
                    <li>Two teams of 6 players on a 15×11 grid. Both coaches plan their moves for the turn at the same time.</li>
                    <li>When both have committed, the turn plays out: runs, passes, tackles and shots.</li>
                    <li>Commit within a minute each turn. A match is a fixed number of turns; most goals wins and moves your rating.</li>
                </ul>
                <LinkButton href="/how-to-play/" kind="secondary" className="w-full">
                    How to play
                </LinkButton>
            </Sheet>
        </>
    );
}
