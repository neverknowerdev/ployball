'use client';

// Design preview of the pitch: player models per role, team colours and
// shared cells, without a game or a canister. Not linked from the app.

import { useMemo, useState } from 'react';
import { Side, type Board } from '@/lib/backend';
import { Pitch } from '@/app/game/Pitch';
import { PlayerFigure } from '@/app/game/PlayerFigure';
import { TopDownPlayer } from '@/app/game/TopDownPlayer';
import { TokenPlayer } from '@/app/game/TokenPlayer';
import { PITCH_THEMES, PitchTheme, usePitchTheme } from '@/lib/pitchTheme';
import { DEFAULT_TEAM_COLOR, resolveKits, Role, ROLE_NAMES, TEAM_COLORS } from '@/lib/kits';

const p = (x: number, y: number) => ({ x, y });

const SCENES: Record<string, { label: string; board: Board }> = {
    kickoff: {
        label: 'Kick-off',
        board: {
            team1: [p(1, 5), p(4, 2), p(4, 8), p(6, 3), p(6, 7), p(8, 5)],
            team2: [p(15, 5), p(12, 2), p(12, 8), p(10, 2), p(10, 8), p(10, 5)],
            ball: p(8, 5),
            ball_owner: Side.Team1,
        },
    },
    duels: {
        label: 'Shared cells',
        board: {
            // forward vs defender on the ball, midfielders sharing a cell, keeper duel at the box
            team1: [p(1, 5), p(4, 2), p(4, 8), p(9, 3), p(8, 7), p(12, 5)],
            team2: [p(15, 5), p(12, 5), p(13, 8), p(9, 3), p(10, 2), p(8, 7)],
            ball: p(12, 5),
            ball_owner: Side.Team2,
        },
    },
};

function ColorPicker({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
    return (
        <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold w-16">{label}</span>
            {TEAM_COLORS.map((c) => (
                <button
                    key={c}
                    onClick={() => onChange(c)}
                    aria-label={c}
                    className={`w-7 h-7 rounded-full border-2 ${value === c ? 'border-black scale-110' : 'border-gray-300'}`}
                    style={{ background: c }}
                />
            ))}
            <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="w-8 h-8" />
        </div>
    );
}

export default function PitchPreview() {
    const [c1, setC1] = useState(DEFAULT_TEAM_COLOR[Side.Team1]);
    const [c2, setC2] = useState(DEFAULT_TEAM_COLOR[Side.Team2]);
    const [scene, setScene] = useState<keyof typeof SCENES>('duels');
    const kits = useMemo(() => resolveKits(c1, c2), [c1, c2]);
    const [theme, setTheme] = usePitchTheme();

    return (
        <div className="min-h-screen bg-gray-100 p-4">
            <div className="max-w-[800px] mx-auto space-y-4">
                <h1 className="text-2xl font-bold">Pitch preview</h1>

                <div className="bg-white rounded-lg p-3 space-y-2 shadow">
                    <ColorPicker label="Team 1" value={c1} onChange={setC1} />
                    <ColorPicker label="Team 2" value={c2} onChange={setC2} />
                    <div className="flex gap-2 pt-1">
                        {PITCH_THEMES.map((t) => (
                            <button key={t.id} onClick={() => setTheme(t.id)} className={`px-3 py-1 rounded ${theme === t.id ? 'bg-green-700 text-white' : 'bg-gray-200'}`}>
                                {t.label}
                            </button>
                        ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                        {Object.entries(SCENES).map(([k, s]) => (
                            <button key={k} onClick={() => setScene(k)} className={`px-3 py-1 rounded ${scene === k ? 'bg-black text-white' : 'bg-gray-200'}`}>
                                {s.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="bg-white rounded-lg p-3 shadow" data-testid="lineup">
                    {[Side.Team1, Side.Team2].map((side) => (
                        <div key={side} className="flex justify-around">
                            {Object.values(Role).map((role) => (
                                <div key={role} className="flex flex-col items-center">
                                    {theme === PitchTheme.Figures ? (
                                        <PlayerFigure uid={`lineup-${side}-${role}`} role={role} kit={kits[side]} facing={side === Side.Team1 ? 'right' : 'left'} className="w-24 h-24" />
                                    ) : theme === PitchTheme.TopDown ? (
                                        <TopDownPlayer uid={`lineup-${side}-${role}`} role={role} kit={kits[side]} facing={side === Side.Team1 ? 'right' : 'left'} className="w-24 h-24" />
                                    ) : (
                                        <TokenPlayer role={role} kit={kits[side]} facing={side === Side.Team1 ? 'right' : 'left'} className="w-24 h-24" />
                                    )}
                                    <span className="text-xs text-gray-600">{ROLE_NAMES[role]}</span>
                                </div>
                            ))}
                        </div>
                    ))}
                </div>

                <div data-testid="pitch">
                    <Pitch board={SCENES[scene].board} kits={kits} idPrefix="preview" theme={theme} />
                </div>
            </div>
        </div>
    );
}
