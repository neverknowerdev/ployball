'use client';

// Shared pieces of the Play, lobby and live screens: one dark palette, team
// lines, form dots, sheets and the time labels.

import React, { useEffect, useState, type ReactNode } from 'react';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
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
    [Outcome.Win]: { cls: 'bg-[#22C55E]', label: 'Win' },
    [Outcome.Draw]: { cls: 'bg-[#7C8B83]', label: 'Draw' },
    [Outcome.Loss]: { cls: 'bg-[#EF4444]', label: 'Loss' },
};

/** Last results as small dots, oldest on the left; hover explains. */
export function FormDots({ form, className = '' }: { form: Outcome[]; className?: string }) {
    if (!form.length) return <span className={`text-[11px] text-[#A9BCB1] ${className}`}>No games yet</span>;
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

export function Crest({ name, size = 40 }: { name: string; size?: number }) {
    return (
        <span
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#22C55E]/15 font-bold text-[#22C55E] ring-1 ring-[#22C55E]/40"
            style={{ width: size, height: size, fontSize: size * 0.36 }}
            aria-hidden="true"
        >
            {name.substring(0, 2).toUpperCase()}
        </span>
    );
}

/** Crest, name, rating inline and country; optional form dots underneath. */
export function TeamLine({ team, form = true, right, testId }: { team: TeamView; form?: boolean; right?: ReactNode; testId?: string }) {
    return (
        <div className="flex items-center gap-3" data-testid={testId}>
            <Crest name={team.name} />
            <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                    <span className="truncate font-semibold text-white">{team.name}</span>
                    <span className="shrink-0 text-xs text-[#A9BCB1]">Rating {formatRating(team)}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-[#A9BCB1]">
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
        <div className={`rounded-2xl border border-white/10 bg-[#16261D] p-4 ${className}`} data-testid={testId}>
            {children}
        </div>
    );
}

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger';
const BUTTON: Record<ButtonKind, string> = {
    primary: 'bg-[#22C55E] text-[#06240F] hover:bg-[#34D36C] font-semibold',
    secondary: 'bg-white/10 text-white hover:bg-white/15 font-medium',
    ghost: 'text-[#A9BCB1] hover:text-white',
    danger: 'bg-transparent text-[#FCA5A5] ring-1 ring-[#FCA5A5]/40 hover:bg-[#FCA5A5]/10 font-medium',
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
            className={`min-h-[44px] rounded-xl px-4 py-2.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${BUTTON[kind]} ${className}`}
        />
    );
}

export function LinkButton({ kind = 'primary', className = '', ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { kind?: ButtonKind }) {
    return (
        <a
            {...rest}
            className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 py-2.5 text-sm transition-colors ${BUTTON[kind]} ${className}`}
        />
    );
}

export function Label({ children }: { children: ReactNode }) {
    return <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#A9BCB1]">{children}</div>;
}

/** Page frame for the dark screens: back link, title, content column. */
export function Screen({ title, back = '/', backLabel = 'Back', children, right }: { title?: string; back?: string | null; backLabel?: string; children: ReactNode; right?: ReactNode }) {
    return (
        <div className="min-h-screen w-full bg-[#0E1A14] text-[15px] text-white">
            <div className="mx-auto w-full max-w-md px-4 pb-16 pt-4">
                <div className="mb-4 flex min-h-[44px] items-center justify-between gap-2">
                    {back !== null ? (
                        <a href={back} className="-ml-2 inline-flex min-h-[44px] items-center gap-1 px-2 text-sm text-[#A9BCB1] hover:text-white">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                                <path d="M15 18l-6-6 6-6" />
                            </svg>
                            {backLabel}
                        </a>
                    ) : (
                        <a href="/" className="text-sm font-bold tracking-wide text-white">
                            PloyBall
                        </a>
                    )}
                    {right}
                </div>
                {title && <h1 className="mb-4 text-2xl font-bold">{title}</h1>}
                {children}
            </div>
            <ToastContainer position="top-center" autoClose={4000} theme="dark" />
        </div>
    );
}

/** Bottom sheet on phones, centered dialog on wide screens. */
export function Sheet({ open, onClose, title, children, testId }: { open: boolean; onClose: () => void; title: string; children: ReactNode; testId?: string }) {
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);
    if (!open) return null;
    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
            <div
                role="dialog"
                aria-modal="true"
                aria-label={title}
                data-testid={testId}
                className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-white/10 bg-[#16261D] p-5 text-white sm:rounded-2xl"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-lg font-semibold">{title}</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 min-h-[44px] min-w-[44px] text-[#A9BCB1] hover:text-white">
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
export function HowToPlay({ compact = false }: { compact?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className={`flex w-full min-h-[44px] items-center justify-between rounded-xl border border-white/10 px-4 py-3 text-left text-sm hover:bg-white/5 ${compact ? '' : 'bg-[#16261D]'}`}
            >
                <span>
                    <span className="text-[#A9BCB1]">New to PloyBall?</span> <span className="font-semibold text-white">How to play</span>
                </span>
                <span aria-hidden="true" className="text-[#A9BCB1]">›</span>
            </button>
            <Sheet open={open} onClose={() => setOpen(false)} title="How to play" testId="how-to-play">
                {HOWTO_VIDEO && <video className="mb-4 w-full rounded-xl bg-black" src={HOWTO_VIDEO} controls playsInline preload="none" />}
                <ul className="mb-4 space-y-2 text-sm text-[#D5E2DA]">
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
