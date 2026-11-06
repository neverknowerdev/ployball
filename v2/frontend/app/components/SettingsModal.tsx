'use client';

// Team settings: the team name, colour and formation (stored on the team,
// everyone sees them) and how players are drawn on the pitch (this device
// only). Opened from the team card and from the account menu.

import { useEffect, useMemo, useState } from 'react';
import { Side, type Board } from '@/lib/backend';
import { DEFAULT_FORMATION, DEFAULT_TEAM_COLOR_ID, homeKit, resolveKits, TEAM_COLORS } from '@/lib/kits';
import { PITCH_THEMES, type PitchTheme } from '@/lib/pitchTheme';
import { Pitch } from '@/app/game/Pitch';
import { TeamColorField } from './TeamColorPicker';
import { FormationPicker } from './FormationPicker';
import { cleanTeamName, TEAM_NAME_MAX, teamNameProblem } from '@/lib/teamName';
import { TeamNameHint, useTeamNameCheck } from './TeamNameCheck';

const p = (x: number, y: number) => ({ x, y });

/** A small slice of a pitch: your forward duelling an opponent's defender, plus a teammate. */
const PREVIEW: Board = {
    team1: [p(0, 0), p(0, 0), p(0, 0), p(9, 3), p(0, 0), p(10, 5)],
    team2: [p(0, 0), p(10, 5), p(0, 0), p(0, 0), p(0, 0), p(0, 0)],
    ball: p(10, 5),
    ball_owner: Side.Team1,
};

/** The crop of the 800x600 preview pitch: the duel's centre (x, px), the top
 *  edge (px) and the zoom, so figures show at about match size (~58px cells). */
const PREVIEW_CROP = { centerX: 467, top: 164, scale: 1.3, height: 236 };

export interface SettingsModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** The team's current name; undefined when there is no team yet. */
    teamName?: string;
    /** The team's stored colour; undefined if never picked. */
    teamColor?: number;
    /** The team's stored formation id; undefined if never picked (2-2-1). */
    teamFormation?: number;
    /** Saves what changed; undefined when there is no team yet. Rejects with
     *  a message to show in the form (e.g. a taken name). */
    onSaveTeam?: (changes: { name?: string; color?: number; formation?: number }) => Promise<void>;
    theme: PitchTheme;
    onTheme: (t: PitchTheme) => void;
}

export function SettingsModal({ isOpen, onClose, teamName, teamColor, teamFormation, onSaveTeam, theme, onTheme }: SettingsModalProps) {
    const stored = teamColor ?? DEFAULT_TEAM_COLOR_ID[Side.Team1];
    const [color, setColor] = useState(stored);
    const storedFormation = teamFormation ?? DEFAULT_FORMATION;
    const [formation, setFormation] = useState(storedFormation);
    const [name, setName] = useState(teamName ?? '');
    const [error, setError] = useState<string | undefined>();
    const nameCheck = useTeamNameCheck(teamName);
    const resetNameCheck = nameCheck.reset;
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        if (isOpen) {
            setName(teamName ?? '');
            setError(undefined);
            resetNameCheck();
            setColor(stored);
            setFormation(storedFormation);
        }
    }, [isOpen, teamName, stored, storedFormation, resetNameCheck]);

    // Preview: your team at home (light) against a team in the same colour away (dark).
    const kits = useMemo(() => resolveKits(TEAM_COLORS[color].hex, TEAM_COLORS[color].hex), [color]);

    if (!isOpen) return null;

    const save = async () => {
        const newName = cleanTeamName(name);
        const renamed = teamName !== undefined && newName !== teamName;
        if (renamed) {
            const problem = teamNameProblem(newName);
            if (problem) return setError(problem);
        }
        const changes = {
            name: renamed ? newName : undefined,
            color: color !== stored || teamColor === undefined ? color : undefined,
            formation: formation !== storedFormation ? formation : undefined,
        };
        if (onSaveTeam && (changes.name !== undefined || changes.color !== undefined || changes.formation !== undefined)) {
            setSaving(true);
            setError(undefined);
            try {
                await onSaveTeam(changes);
            } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
                return;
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
                    <h2 className="text-xl font-semibold text-gray-900">{onSaveTeam ? 'Team settings' : 'Settings'}</h2>
                    <button onClick={onClose} disabled={saving} className="text-gray-400 hover:text-gray-600 disabled:opacity-50" aria-label="Close">
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <div className="p-5 space-y-5">
                    {onSaveTeam && teamName !== undefined && (
                        <div>
                            <label htmlFor="settingsTeamName" className="block text-sm font-medium text-gray-700 mb-2">Team name</label>
                            <input
                                id="settingsTeamName"
                                type="text"
                                value={name}
                                onChange={(e) => { setName(e.target.value); setError(undefined); nameCheck.reset(); }}
                                onBlur={(e) => nameCheck.check(e.target.value)}
                                maxLength={TEAM_NAME_MAX + 8}
                                disabled={saving}
                                className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent ${error ? 'border-red-300' : 'border-gray-300'}`}
                            />
                            <TeamNameHint status={nameCheck.status} />
                            <p className="mt-1 text-xs text-gray-500">Games already played keep the name the team had then.</p>
                        </div>
                    )}

                    {onSaveTeam && (
                        <div>
                            <div className="text-sm font-medium text-gray-700 mb-2">Team colour</div>
                            <TeamColorField
                                value={color}
                                onChange={setColor}
                                disabled={saving}
                                hint="Everyone sees it; games already running keep theirs."
                            />
                        </div>
                    )}

                    {onSaveTeam && (
                        <div>
                            <div className="text-sm font-medium text-gray-700 mb-2">Formation</div>
                            <FormationPicker
                                value={formation}
                                onChange={setFormation}
                                disabled={saving}
                                color={homeKit(TEAM_COLORS[color].hex).shirt}
                                hint="It applies from your next game."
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

                    {/* live preview: a zoomed crop of the pitch around the duel. The
                        pitch keeps its full desktop size here (see .settings-preview in
                        game.css) so phone breakpoints can't squash it out of the crop. */}
                    <div className="settings-preview rounded-lg overflow-hidden relative" style={{ height: PREVIEW_CROP.height }}>
                        <div
                            className="absolute"
                            style={{
                                width: 800,
                                height: 600,
                                left: '50%',
                                marginLeft: -PREVIEW_CROP.centerX * PREVIEW_CROP.scale,
                                top: -PREVIEW_CROP.top * PREVIEW_CROP.scale,
                                transform: `scale(${PREVIEW_CROP.scale})`,
                                transformOrigin: '0 0',
                                pointerEvents: 'none',
                            }}
                        >
                            <Pitch board={PREVIEW} kits={kits} theme={theme} idPrefix="settings" />
                        </div>
                    </div>
                </div>

                {error && <p className="px-5 pb-3 text-sm text-red-600" role="alert" data-testid="settings-error">{error}</p>}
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

