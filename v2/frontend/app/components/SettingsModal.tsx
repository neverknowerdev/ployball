'use client';

// Settings: the team's home and away colours (stored on the team, everyone sees them) and
// how players are drawn on the pitch (this device only).

import { useEffect, useMemo, useState } from 'react';
import { Side, type Board } from '@/lib/backend';
import { defaultAwayColorId, DEFAULT_TEAM_COLOR_ID, resolveKits, TEAM_COLORS } from '@/lib/kits';
import { PITCH_THEMES, type PitchTheme } from '@/lib/pitchTheme';
import { Pitch } from '@/app/game/Pitch';
import { TeamColorsField } from './TeamColorPicker';

const p = (x: number, y: number) => ({ x, y });

/** A small slice of a pitch: your forward duelling an opponent's defender, plus a teammate. */
const PREVIEW: Board = {
    team1: [p(0, 0), p(0, 0), p(0, 0), p(9, 3), p(0, 0), p(10, 5)],
    team2: [p(0, 0), p(10, 5), p(0, 0), p(0, 0), p(0, 0), p(0, 0)],
    ball: p(10, 5),
    ball_owner: Side.Team1,
};

export interface SettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** The team's stored home and away colours; undefined if never picked. */
    teamColor?: number;
    teamAwayColor?: number;
    /** Saves new colours; undefined when there is no team yet. */
    onSaveColors?: (home: number, away: number) => Promise<void>;
    theme: PitchTheme;
    onTheme: (t: PitchTheme) => void;
}

export function SettingsModal({ isOpen, onClose, teamColor, teamAwayColor, onSaveColors, theme, onTheme }: SettingsModalProps) {
    const stored = teamColor ?? DEFAULT_TEAM_COLOR_ID[Side.Team1];
    const storedAway = teamAwayColor ?? defaultAwayColorId(stored);
    const [color, setColor] = useState(stored);
    const [away, setAway] = useState(storedAway);
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        if (isOpen) {
            setColor(stored);
            setAway(storedAway);
        }
    }, [isOpen, stored, storedAway]);

    // Preview against a red opponent (or blue when you pick red) so the kit is seen in a real matchup.
    const kits = useMemo(() => {
        const opponent = color === 1 ? TEAM_COLORS[0].hex : TEAM_COLORS[1].hex;
        return resolveKits(TEAM_COLORS[color].hex, opponent);
    }, [color]);

    if (!isOpen) return null;

    const save = async () => {
        if (onSaveColors && (color !== stored || away !== storedAway || teamColor === undefined)) {
            setSaving(true);
            try {
                await onSaveColors(color, away);
            } finally {
                setSaving(false);
            }
        }
        onClose();
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
            <div className="absolute inset-0 bg-black bg-opacity-50" onClick={() => !saving && onClose()} />
            <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto" data-testid="settings-modal">
                <div className="flex items-center justify-between p-5 border-b border-gray-200">
                    <h2 className="text-xl font-semibold text-gray-900">Settings</h2>
                    <button onClick={onClose} disabled={saving} className="text-gray-400 hover:text-gray-600 disabled:opacity-50" aria-label="Close">
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <div className="p-5 space-y-5">
                    {onSaveColors && (
                        <div>
                            <div className="text-sm font-medium text-gray-700 mb-2">Team colours</div>
                            <TeamColorsField
                                home={color}
                                away={away}
                                onHome={(id) => {
                                    setColor(id);
                                    if (id === away) setAway(defaultAwayColorId(id));
                                }}
                                onAway={setAway}
                                disabled={saving}
                                hint="Everyone sees these colours; games already running keep theirs."
                            />
                        </div>
                    )}

                    <div>
                        <div className="text-sm font-medium text-gray-700 mb-2">Player style</div>
                        <div className="flex gap-2" role="radiogroup" aria-label="Player style">
                            {PITCH_THEMES.map((t) => (
                                <button
                                    key={t.id}
                                    role="radio"
                                    aria-checked={theme === t.id}
                                    onClick={() => onTheme(t.id)}
                                    className={`flex-1 px-3 py-2 rounded-lg text-sm border ${theme === t.id ? 'bg-green-700 text-white border-green-700' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>
                        <p className="mt-1 text-xs text-gray-500">Only changes how the pitch looks to you, on this device.</p>
                    </div>

                    {/* live preview: a crop of the pitch around a duel */}
                    <div className="settings-preview rounded-lg overflow-hidden relative" style={{ height: 170 }}>
                        <div className="absolute" style={{ width: 800, height: 600, left: -300, top: -190, pointerEvents: 'none' }}>
                            <Pitch board={PREVIEW} kits={kits} theme={theme} idPrefix="settings" />
                        </div>
                    </div>
                </div>

                <div className="flex gap-3 p-5 pt-0">
                    <button onClick={onClose} disabled={saving} className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
                    <button onClick={save} disabled={saving} className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
                        {saving ? 'Saving...' : 'Save'}
                    </button>
                </div>
            </div>
        </div>
    );
}

