'use client';

// Pieces shared by the lessons, the practice match and the How to play hub:
// the dark card style of the match page, the banner above the pitch and the
// full-screen card shown after a lesson or a practice match.

import type { CSSProperties, ReactNode } from 'react';

export const card: CSSProperties = {
    width: 'min(420px, calc(100vw - 32px))', boxSizing: 'border-box', borderRadius: 18, background: '#151518',
    border: '1px solid #2c2c33', boxShadow: '0 20px 60px rgba(0,0,0,0.6)', color: '#fff', font: '500 14px var(--mf)', padding: 20,
};

export const button = (primary: boolean): CSSProperties => ({
    flex: 1, minHeight: 44, borderRadius: 12, border: primary ? 0 : '1px solid #3a3a42', background: primary ? '#16a34a' : 'transparent',
    color: '#fff', font: '700 14px var(--mf)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
    textDecoration: 'none', padding: '0 12px', boxSizing: 'border-box',
});

/** One line of goal and one hint above the pitch. */
export function Banner({ kicker, title, hint, right }: { kicker: string; title: string; hint?: string; right?: ReactNode }) {
    return (
        <div style={{ borderRadius: 12, background: '#16241a', border: '1px solid #245c36', padding: '10px 12px', color: '#fff', font: '500 13px/1.4 var(--mf)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ font: '700 11px/1 var(--mf)', letterSpacing: '0.06em', textTransform: 'uppercase', color: '#4ade80' }}>{kicker}</div>
                <div data-testid="banner-title" style={{ font: '700 15px/1.3 var(--mf)', marginTop: 4 }}>{title}</div>
                {hint && <div data-testid="banner-hint" style={{ color: '#c8d6cc', marginTop: 4 }}>{hint}</div>}
            </div>
            {right}
        </div>
    );
}

/** A full-screen card over the pitch. */
export function Overlay({ children, testId }: { children: ReactNode; testId: string }) {
    return (
        <div data-testid={testId} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div role="dialog" style={card}>{children}</div>
        </div>
    );
}

/** Progress dots, one per lesson. */
export function Dots({ total, done, current }: { total: number; done: number[]; current?: number }) {
    return (
        <div style={{ display: 'flex', gap: 4 }} aria-hidden="true">
            {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
                <span key={n} style={{ width: 18, height: 5, borderRadius: 3, background: n === current ? '#fff' : done.includes(n) ? '#4ade80' : '#3a3a42' }} />
            ))}
        </div>
    );
}
