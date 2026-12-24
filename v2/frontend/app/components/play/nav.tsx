'use client';

// The Play flow lives in one modal over the home page. Each step still has its
// own URL (/play/, /lobbies/, /lobby/new/, /lobby/?code=) so links,
// reloads and the back button work, but moving between steps only swaps the
// modal's content: no page load.

import React, { createContext, useContext } from 'react';

export type PlayView = { kind: 'hub' } | { kind: 'browse' } | { kind: 'create'; invite?: string } | { kind: 'lobby'; code: string; quick?: boolean };

export const HUB: PlayView = { kind: 'hub' };
export const BROWSE: PlayView = { kind: 'browse' };
export const CREATE: PlayView = { kind: 'create' };
/** `quick`: the lobby Quick match opened and is waiting in. */
export const lobbyView = (code: string, quick?: boolean): PlayView => ({ kind: 'lobby', code, quick });

export function pathFor(view: PlayView | null): string {
    if (!view) return '/';
    switch (view.kind) {
        case 'hub':
            return '/play/';
        case 'browse':
            return '/lobbies/';
        case 'create':
            return view.invite ? `/lobby/new/?invite=${encodeURIComponent(view.invite)}` : '/lobby/new/';
        case 'lobby':
            return `/lobby/?code=${encodeURIComponent(view.code)}${view.quick ? '&quick=1' : ''}`;
    }
}

/** The step a URL stands for, or null for the plain home page. */
export function viewFromLocation(loc: Pick<Location, 'pathname' | 'search'>): PlayView | null {
    const path = loc.pathname.replace(/\/+$/, '') || '/';
    if (path === '/play') return HUB;
    if (path === '/lobbies') return BROWSE;
    if (path === '/lobby/new') {
        // A team id to invite, from "Invite to a game" on a team card.
        const invite = new URLSearchParams(loc.search).get('invite')?.trim();
        return invite && /^\d+$/.test(invite) ? { kind: 'create', invite } : CREATE;
    }
    if (path === '/lobby') {
        const q = new URLSearchParams(loc.search);
        return lobbyView(q.get('code')?.trim() ?? '', q.get('quick') === '1' || undefined);
    }
    return null;
}

type Nav = { go: (view: PlayView | null) => void };

// Outside the modal (tests, stray renders) a step change is a normal page load.
const PlayNavContext = createContext<Nav>({
    go: (view) => {
        window.location.href = pathFor(view);
    },
});

export const PlayNavProvider = PlayNavContext.Provider;
export const usePlayNav = () => useContext(PlayNavContext);

/**
 * A link to another step. It stays a real link (middle click, copy link),
 * but a plain click swaps the modal content instead of loading a page.
 */
export function NavLink({ to, className = '', children, ...rest }: { to: PlayView | null } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
    const { go } = usePlayNav();
    return (
        <a
            {...rest}
            href={pathFor(to)}
            className={className}
            onClick={(e) => {
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                go(to);
            }}
        >
            {children}
        </a>
    );
}
