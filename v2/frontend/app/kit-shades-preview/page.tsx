'use client';

// Experiment preview: a light home shade and a dark away shade of each
// colour instead of a separately chosen away colour. Not linked from the app.

import { Side, type Board } from '@/lib/backend';
import { Pitch } from '@/app/game/Pitch';
import { PlayerFigure } from '@/app/game/PlayerFigure';
import { TokenPlayer } from '@/app/game/TokenPlayer';
import { KitShirt } from '@/app/game/KitBadge';
import { PitchTheme } from '@/lib/pitchTheme';
import { kitFromColor, Role, TEAM_COLORS } from '@/lib/kits';
import { darkKit, lightKit } from '@/lib/kitShades';

const p = (x: number, y: number) => ({ x, y });
const DUELS: Board = {
    team1: [p(1, 5), p(4, 2), p(4, 8), p(9, 3), p(8, 7), p(12, 5)],
    team2: [p(15, 5), p(12, 5), p(13, 8), p(9, 3), p(10, 2), p(8, 7)],
    ball: p(12, 5),
    ball_owner: Side.Team2,
};
const hex = (name: string) => TEAM_COLORS.find((c) => c.name === name)!.hex;

function Duel({ home, away, size = 64 }: { home: ReturnType<typeof lightKit>; away: ReturnType<typeof darkKit>; size?: number }) {
    return (
        <div className="relative rounded" style={{ width: size, height: size, background: '#2f9e44', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.35)' }}>
            <PlayerFigure uid={`d-${home.shirt}-h`} role={Role.Forward} kit={home} facing="right" showRole rolePlacement="back" className="absolute bottom-0" style={{ left: '-16%', width: '84%', height: '100%' }} />
            <PlayerFigure uid={`d-${away.shirt}-a`} role={Role.Defender} kit={away} facing="left" showRole rolePlacement="back" className="absolute bottom-0" style={{ left: '32%', width: '84%', height: '100%' }} />
        </div>
    );
}

function Pair({ title, k1, k2, marker = 'none', theme = PitchTheme.Figures, id }: { title: string; k1: ReturnType<typeof lightKit>; k2: ReturnType<typeof lightKit>; marker?: 'none' | 'outline' | 'podium'; theme?: PitchTheme; id: string }) {
    return (
        <div data-testid={id} className="bg-white rounded-lg p-3 shadow">
            <div className="font-semibold mb-2">{title}</div>
            <Pitch board={DUELS} kits={{ [Side.Team1]: k1, [Side.Team2]: k2 }} idPrefix={id} theme={theme} sideMarker={marker} />
        </div>
    );
}

export default function KitShadesPreview() {
    return (
        <div className="min-h-screen bg-gray-100 p-6 flex flex-col gap-6 max-w-[1100px] mx-auto">
            <h1 className="text-2xl font-bold">Light home / dark away experiment</h1>

            <div data-testid="shades" className="bg-white rounded-lg p-4 shadow grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {TEAM_COLORS.map((c) => {
                    const l = lightKit(c.hex);
                    const d = darkKit(c.hex);
                    return (
                        <div key={c.name} className="flex flex-col gap-1">
                            <div className="text-sm font-semibold">{c.name}</div>
                            <div className="flex items-center gap-2">
                                <KitShirt kit={kitFromColor(c.hex)} className="w-8 h-8" />
                                <KitShirt kit={l} className="w-8 h-8" />
                                <KitShirt kit={d} className="w-8 h-8" />
                                <Duel home={l} away={d} />
                                <div className="flex rounded p-1" style={{ background: '#2f9e44' }}>
                                    <TokenPlayer role={Role.Midfielder} kit={l} facing="right" className="w-7 h-7" />
                                    <TokenPlayer role={Role.Midfielder} kit={d} facing="left" className="w-7 h-7" />
                                </div>
                            </div>
                            <div className="text-[11px] text-gray-500">today · light · dark</div>
                        </div>
                    );
                })}
            </div>

            <div className="grid gap-4">
                <Pair id="red-red" title="Red vs Red: light home, dark away" k1={lightKit(hex('Red'))} k2={darkKit(hex('Red'))} />
                <Pair id="red-today" title="Today: Red vs Red with yellow away" k1={kitFromColor(hex('Red'))} k2={kitFromColor(hex('Yellow'))} />
                <Pair id="blue-navy" title="Blue (light) vs Navy (dark)" k1={lightKit(hex('Blue'))} k2={darkKit(hex('Navy'))} />
                <Pair id="blue-purple-light" title="If both stayed light: Blue vs Purple" k1={lightKit(hex('Blue'))} k2={lightKit(hex('Purple'))} />
                <Pair id="red-tokens" title="Red vs Red, tokens" k1={lightKit(hex('Red'))} k2={darkKit(hex('Red'))} theme={PitchTheme.Tokens} />
                <Pair id="red-topdown" title="Red vs Red, top view" k1={lightKit(hex('Red'))} k2={darkKit(hex('Red'))} theme={PitchTheme.TopDown} />
                <Pair id="marker-outline" title="Helper: white outline on away players" k1={kitFromColor(hex('Red'))} k2={kitFromColor(hex('Maroon'))} marker="outline" />
                <Pair id="marker-podium" title="Helper: white podium home, black podium away" k1={kitFromColor(hex('Red'))} k2={kitFromColor(hex('Maroon'))} marker="podium" />
                <Pair id="marker-none" title="No helper: Red vs Maroon" k1={kitFromColor(hex('Red'))} k2={kitFromColor(hex('Maroon'))} />
                <Pair id="shade-podium" title="Light/dark + podium: Red vs Red" k1={lightKit(hex('Red'))} k2={darkKit(hex('Red'))} marker="podium" />
            </div>
        </div>
    );
}
