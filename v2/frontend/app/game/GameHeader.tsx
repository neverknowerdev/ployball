'use client';

// The strip above the pitch: both teams, the score, the turn and its clock.

import { Side, type GameTeam } from '@/lib/backend';
import type { TeamKit } from '@/lib/kits';
import { BotChip } from '@/app/components/BotChip';

export interface HeaderTeam {
    side: Side;
    team: Pick<GameTeam, 'name' | 'bot_level'>;
    kit: TeamKit;
    score: number;
    /** "you", "ready", "thinking"... */
    status: string;
    ready: boolean;
    mine: boolean;
}

const initials = (name: string) => {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? '')).toUpperCase();
};

function Chip({ t }: { t: HeaderTeam }) {
    const home = t.side === Side.Team1;
    return (
        <span
            aria-hidden="true"
            style={{ width: 28, height: 28, borderRadius: '50%', background: t.kit.shirt, color: t.kit.trim, border: `2px solid ${home ? '#f8fafc' : t.kit.trim}`, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '700 11px var(--mf)', flex: 'none' }}
        >
            {initials(t.team.name)}
        </span>
    );
}

function TeamBlock({ t, right, desktop }: { t: HeaderTeam; right: boolean; desktop: boolean }) {
    const bot = t.team.bot_level !== undefined;
    // On a phone a bot's chip takes the status word's place (the dot still
    // shows whether it moved), and its block is a little wider to fit it.
    const width = desktop ? 260 : bot ? 124 : 112;
    return (
        <div data-testid={`team-${t.mine ? 'me' : 'opp'}`} style={{ display: 'flex', alignItems: 'center', gap: 8, width, flexDirection: right ? 'row-reverse' : 'row', minWidth: 0 }}>
            <Chip t={t} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: right ? 'flex-end' : 'flex-start', minWidth: 0 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, maxWidth: '100%', flexDirection: right ? 'row-reverse' : 'row' }}>
                    <span style={{ font: '600 13px/1.1 var(--mf)', color: '#fff', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.team.name}</span>
                    {desktop && <BotChip team={t.team} />}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, font: '500 11px/1 var(--mf)', color: '#c8c8d1', flexDirection: right ? 'row-reverse' : 'row' }}>
                    <span style={{ width: 9, height: 9, borderRadius: '50%', boxSizing: 'border-box', flex: 'none', background: t.ready ? '#4ade80' : 'transparent', border: `2px solid ${t.ready ? '#4ade80' : '#9a9aa3'}` }} />
                    {!desktop && bot ? <BotChip team={t.team} /> : t.status}
                </span>
            </div>
        </div>
    );
}

export interface GameHeaderProps {
    left: HeaderTeam;
    right: HeaderTeam;
    turnText: string;
    /** Seconds left in the turn, and the fraction of the turn that is left (0..1). */
    seconds: number;
    fraction: number;
    showClock: boolean;
    desktop: boolean;
}

export function GameHeader({ left, right, turnText, seconds, fraction, showClock, desktop }: GameHeaderProps) {
    const C = 2 * Math.PI * 16;
    const urgent = seconds <= 10;
    return (
        <div data-testid="game-header" style={{ height: desktop ? 56 : 50, flex: 'none', boxSizing: 'border-box', padding: desktop ? '0 24px' : '0 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#111', borderBottom: '1px solid #2e2e2e' }}>
            <TeamBlock t={left} right={false} desktop={desktop} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {showClock && (
                    <span data-testid="turn-clock" style={{ position: 'relative', width: 40, height: 40, flex: 'none', display: 'block' }}>
                        <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" style={{ transform: 'rotate(-90deg)' }}>
                            <circle cx="20" cy="20" r="16" fill="none" stroke="#2e2e2e" strokeWidth="4" />
                            <circle cx="20" cy="20" r="16" fill="none" stroke={urgent ? '#ef4444' : '#fff'} strokeWidth="4" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(0, Math.min(1, fraction)))} />
                        </svg>
                        <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', font: '700 12px var(--mf)', color: urgent ? '#fca5a5' : '#fff' }}>{seconds > 0 ? `${seconds}s` : '0s'}</span>
                    </span>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                    <span data-testid="score" style={{ font: '700 22px/1 var(--mf)', color: '#fff', letterSpacing: 1 }}>{left.score} : {right.score}</span>
                    <span data-testid="turn-text" style={{ font: '500 11px/1 var(--mf)', color: '#c8c8d1', whiteSpace: 'nowrap' }}>{turnText}</span>
                </div>
            </div>
            <TeamBlock t={right} right desktop={desktop} />
        </div>
    );
}
