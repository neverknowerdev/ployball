'use client';

// Design preview of the pitch: player models per role, team colours and
// shared cells, without a game or a canister. Not linked from the app.

import { useMemo, useState } from 'react';
import { Side, type Board, type TeamView } from '@/lib/backend';
import { Pitch } from '@/app/game/Pitch';
import { PlayerFigure } from '@/app/game/PlayerFigure';
import { TopDownPlayer } from '@/app/game/TopDownPlayer';
import { TokenPlayer } from '@/app/game/TokenPlayer';
import { PITCH_THEMES, PitchTheme, usePitchTheme } from '@/lib/pitchTheme';
import { defaultAwayColorId, DEFAULT_TEAM_COLOR_ID, kitFromColor, resolveKits, Role, ROLE_NAMES, TEAM_COLORS } from '@/lib/kits';
import { TeamColorPicker } from '@/app/components/TeamColorPicker';
import { CreateTeamModal } from '@/app/components/CreateTeamModal';
import { TeamCard } from '@/app/components/TeamCard';
import { SettingsModal } from '@/app/components/SettingsModal';
import { ScoreCard } from '@/app/game/ScoreCard';
import { resolveKitsInfo } from '@/lib/kits';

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

function ColorPicker({ label, value, onChange, exclude }: { label: string; value: number; onChange: (c: number) => void; exclude?: number }) {
    return (
        <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold w-24">{label}</span>
            <TeamColorPicker value={value} onChange={onChange} exclude={exclude} label={label} />
        </div>
    );
}

export default function PitchPreview() {
    const [c1, setC1] = useState(DEFAULT_TEAM_COLOR_ID[Side.Team1]);
    const [c2, setC2] = useState(DEFAULT_TEAM_COLOR_ID[Side.Team2]);
    const [a1, setA1] = useState(defaultAwayColorId(DEFAULT_TEAM_COLOR_ID[Side.Team1]));
    const [a2, setA2] = useState(defaultAwayColorId(DEFAULT_TEAM_COLOR_ID[Side.Team2]));
    const [createOpen, setCreateOpen] = useState(false);
    const [autoAway, setAutoAway] = useState(true);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const team2Away = useMemo(() => resolveKitsInfo(TEAM_COLORS[c1].hex, TEAM_COLORS[c2].hex, TEAM_COLORS[a2].hex).team2Away, [c1, c2, a2]);
    const [scene, setScene] = useState<keyof typeof SCENES>('duels');
    const kits = useMemo(
        () => (autoAway
            ? resolveKits(TEAM_COLORS[c1].hex, TEAM_COLORS[c2].hex, TEAM_COLORS[a2].hex)
            : { [Side.Team1]: kitFromColor(TEAM_COLORS[c1].hex), [Side.Team2]: kitFromColor(TEAM_COLORS[c2].hex) }),
        [c1, c2, a2, autoAway],
    );
    const [theme, setTheme] = usePitchTheme();

    return (
        <div className="min-h-screen bg-gray-100 p-4">
            <div className="max-w-[800px] mx-auto space-y-4">
                <h1 className="text-2xl font-bold">Pitch preview</h1>

                <div className="bg-white rounded-lg p-3 space-y-2 shadow">
                    <ColorPicker label="Team 1 home" value={c1} onChange={(id) => { setC1(id); if (id === a1) setA1(defaultAwayColorId(id)); }} />
                    <ColorPicker label="Team 2 home" value={c2} onChange={(id) => { setC2(id); if (id === a2) setA2(defaultAwayColorId(id)); }} />
                    <ColorPicker label="Team 2 away" value={a2} onChange={setA2} exclude={c2} />
                    <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={autoAway} onChange={(e) => setAutoAway(e.target.checked)} data-testid="auto-away" />
                        Away kit when colours clash
                    </label>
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

                <div className="bg-white rounded-lg p-3 shadow">
                    <ScoreCard
                        team1={{ name: 'Lions FC', home_chain: 'eip155:8453' }}
                        team2={{ name: 'Night Owls', home_chain: 'eip155:4663' }}
                        score1={1}
                        score2={0}
                        kits={kits}
                        team2Away={autoAway && team2Away}
                        mySide={Side.Team1}
                    />
                </div>

                {/* The home-page team card and the modals, with made-up data */}
                <div className="max-w-md bg-white rounded-lg shadow-sm border border-gray-200" data-testid="team-card">
                    <TeamCard
                        team={{
                            id: BigInt(1), name: 'Lions FC', country: 1, rating: BigInt(1540), rating_deviation: BigInt(80), provisional: false,
                            home_chain: 'eip155:8453', verified_human: false, games: BigInt(12), wins: BigInt(7), draws: BigInt(2), losses: BigInt(3),
                            goals_for: BigInt(20), goals_against: BigInt(13), created_at: BigInt(Date.now() - 9 * 86_400_000) * BigInt(1_000_000),
                            form: [], color: c1, away_color: a1,
                        } as unknown as TeamView}
                        coach={<span className="text-sm text-gray-700">coach@example.com</span>}
                        onSettings={() => setSettingsOpen(true)}
                    />
                </div>
                <div className="flex gap-3">
                    <button onClick={() => setCreateOpen(true)} className="text-sm text-blue-600 hover:underline">Open Create Team</button>
                </div>
                <CreateTeamModal isOpen={createOpen} onClose={() => setCreateOpen(false)} onSubmit={() => setCreateOpen(false)} />
                <div>
                    <SettingsModal
                        isOpen={settingsOpen}
                        onClose={() => setSettingsOpen(false)}
                        teamColor={c1}
                        teamAwayColor={a1}
                        onSaveColors={async (home, away) => { setC1(home); setA1(away); }}
                        theme={theme}
                        onTheme={setTheme}
                    />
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

                <div className="rounded-lg p-3 shadow grid grid-cols-3 sm:grid-cols-4 gap-2" style={{ background: '#16a34a' }} data-testid="palette">
                    {TEAM_COLORS.map((c, id) => {
                        const kit = kitFromColor(c.hex);
                        return (
                            <div key={c.hex} className="flex flex-col items-center rounded p-1" style={{ background: 'rgba(34,197,94,0.3)' }}>
                                <div className="flex">
                                    {theme === PitchTheme.Figures
                                        ? [Role.Goalkeeper, Role.Forward].map((r) => <PlayerFigure key={r} uid={`pal-${id}-${r}`} role={r} kit={kit} facing="right" className="w-12 h-14" />)
                                        : theme === PitchTheme.TopDown
                                            ? [Role.Goalkeeper, Role.Forward].map((r) => <TopDownPlayer key={r} uid={`pal-${id}-${r}`} role={r} kit={kit} facing="right" className="w-12 h-12" />)
                                            : [Role.Goalkeeper, Role.Forward].map((r) => <TokenPlayer key={r} role={r} kit={kit} facing="right" className="w-12 h-12" />)}
                                </div>
                                <span className="text-xs text-white font-semibold">{c.name}</span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
