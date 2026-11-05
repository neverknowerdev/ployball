'use client';

// The full-screen popups of the match page: loading, error and the final result.
// Sending moves and waiting for the opponent show in the page itself (Ready button, tip).

import type { CSSProperties } from 'react';
import { formatRatingDelta, nsToMs, GameStatus, Side, type GameView } from '@/lib/backend';

const card: CSSProperties = { width: 'min(400px, calc(100vw - 32px))', boxSizing: 'border-box', borderRadius: 18, background: '#151518', border: '1px solid #2c2c33', boxShadow: '0 20px 60px rgba(0,0,0,0.6)', color: '#fff', font: '500 14px var(--mf)', padding: 20 };
const btn = (primary: boolean): CSSProperties => ({ flex: 1, height: 44, borderRadius: 12, border: primary ? 0 : '1px solid #3a3a42', background: primary ? '#fff' : 'transparent', color: primary ? '#111' : '#e4e4ea', font: '700 14px var(--mf)', cursor: 'pointer' });

const overlay: CSSProperties = { position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'center', justifyContent: 'center' };

export function LoadingModal({ gameIdText }: { gameIdText: string }) {
    return (
        <div style={overlay}>
            <div style={{ ...card, textAlign: 'center' }}>
                <div className="animate-spin" style={{ width: 36, height: 36, margin: '4px auto 12px', borderRadius: '50%', border: '3px solid #3a3a42', borderTopColor: '#fff' }} />
                <div style={{ font: '700 17px var(--mf)' }}>Loading game {gameIdText}…</div>
            </div>
        </div>
    );
}

export function ErrorModal({ error, gameIdText, onRetry }: { error: string; gameIdText: string; onRetry: () => void }) {
    const notFound = error.includes('Game not found');
    return (
        <div style={overlay}>
            <div style={card}>
                <div style={{ font: '800 22px var(--mf)', color: '#f87171' }}>{notFound ? 'Game not found' : 'Could not load the game'}</div>
                <div style={{ font: '500 14px/1.4 var(--mf)', color: '#c8c8d1', margin: '6px 0 16px' }}>{notFound ? `There is no game #${gameIdText}.` : error}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" style={btn(false)} onClick={() => { window.location.href = '/'; }}>Go back</button>
                    <button type="button" style={btn(true)} onClick={onRetry}>Try again</button>
                </div>
            </div>
        </div>
    );
}

const finishReason = (g: GameView) => {
    switch (g.status) {
        case GameStatus.Finished:
            return 'Maximum moves reached';
        case GameStatus.FinishedByTimeout:
            return 'Opponent missed the move deadline; win claimed';
        case GameStatus.Surrendered:
            return 'A team gave up';
        case GameStatus.Abandoned:
            return 'Nobody moved in time (not counted)';
        default:
            return '';
    }
};

/** End of game: who won, the score with rating changes, why it ended. */
export function ResultModal({ game, mySide, gameIdText, kitColors, onClose, onViewFinal }: { game: GameView; mySide?: Side; gameIdText: string; kitColors: Record<Side, string>; onClose: () => void; onViewFinal: () => void }) {
    const abandoned = game.status === GameStatus.Abandoned;
    const won = mySide !== undefined && game.winner === mySide;
    const lost = mySide !== undefined && game.winner !== undefined && game.winner !== mySide;
    const title = abandoned ? 'No result' : game.winner === undefined ? 'Draw' : mySide === undefined ? `${game.winner === Side.Team1 ? game.team1.name : game.team2.name} won` : won ? 'You won!' : 'You lost';
    const accent = won ? '#22c55e' : lost ? '#f87171' : '#c8c8d1';
    const row = (s: Side) => {
        const t = s === Side.Team1 ? game.team1 : game.team2;
        const score = s === Side.Team1 ? game.score1 : game.score2;
        const delta = formatRatingDelta(t);
        const up = delta.startsWith('+');
        return (
            <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0' }}>
                <span style={{ width: 28, height: 28, flex: 'none', borderRadius: 8, background: kitColors[s], border: '2px solid rgba(255,255,255,0.15)' }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ font: '700 15px var(--mf)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}{s === mySide && <span style={{ color: '#8d8d99', fontWeight: 500 }}> · you</span>}</div>
                    {delta && <div style={{ font: '600 12px var(--mf)', color: up ? '#4ade80' : '#f87171' }}>Rating {delta}</div>}
                </div>
                <span style={{ font: '800 28px var(--mf)', color: game.winner === s ? '#fff' : '#8d8d99', minWidth: 28, textAlign: 'right' }}>{score}</span>
            </div>
        );
    };
    const order = mySide === Side.Team2 ? [Side.Team2, Side.Team1] : [Side.Team1, Side.Team2];
    return (
        <div data-testid="result-modal" onClick={onClose} style={overlay}>
            <div style={card} onClick={(e) => e.stopPropagation()}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ font: '600 11px var(--mf)', letterSpacing: '0.06em', color: '#8d8d99' }}>FULL TIME · GAME #{gameIdText}</span>
                    <button type="button" aria-label="Close" onClick={onClose} style={{ width: 32, height: 32, border: 0, background: 'transparent', color: '#c8c8d1', fontSize: 18, cursor: 'pointer' }}>×</button>
                </div>
                <div data-testid="result-title" style={{ font: '800 30px/1.1 var(--mf)', color: accent, margin: '6px 0 2px' }}>{title}</div>
                <div style={{ font: '500 13px var(--mf)', color: '#a1a1aa' }}>{finishReason(game)}{game.finished_at !== undefined && <> · {new Date(nsToMs(game.finished_at)).toLocaleString()}</>}</div>
                <div style={{ margin: '14px 0', borderTop: '1px solid #2c2c33', borderBottom: '1px solid #2c2c33' }}>{order.map(row)}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" data-testid="result-view-board" style={btn(false)} onClick={onViewFinal}>View board</button>
                    <button type="button" data-testid="result-play-again" style={btn(true)} onClick={() => { window.location.href = '/play/'; }}>Play again</button>
                </div>
                <button type="button" onClick={() => { window.location.href = '/'; }} style={{ width: '100%', marginTop: 8, height: 36, border: 0, background: 'transparent', color: '#a1a1aa', font: '600 13px var(--mf)', cursor: 'pointer' }}>Back to home</button>
            </div>
        </div>
    );
}
