'use client';

import { kitFromColor, TEAM_COLORS } from '@/lib/kits';
import { KitShirt } from '@/app/game/KitBadge';

/** The team colour palette as round swatches; `value` is a palette index. */
export function TeamColorPicker({ value, onChange, disabled, exclude, label = 'Team colour' }: { value: number; onChange: (id: number) => void; disabled?: boolean; exclude?: number; label?: string }) {
    return (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
            {TEAM_COLORS.map((c, id) => (
                <button
                    key={c.hex}
                    type="button"
                    role="radio"
                    aria-checked={value === id}
                    aria-label={c.name}
                    title={c.name}
                    disabled={disabled || id === exclude}
                    onClick={() => onChange(id)}
                    className={`w-8 h-8 rounded-full border-2 transition-transform disabled:opacity-25 disabled:cursor-not-allowed ${value === id ? 'border-black scale-110 ring-2 ring-offset-1 ring-black' : 'border-gray-300 hover:scale-105'}`}
                    style={{ background: c.hex }}
                />
            ))}
        </div>
    );
}

/** Home and away colour pickers with the two shirts, for team creation and settings. */
export function TeamColorsField({ home, away, onHome, onAway, disabled, hint }: { home: number; away: number; onHome: (id: number) => void; onAway: (id: number) => void; disabled?: boolean; hint?: string }) {
    return (
        <div className="space-y-3" data-testid="team-colors">
            <div className="flex items-start gap-3">
                <div className="flex flex-col items-center w-14 shrink-0">
                    <KitShirt kit={kitFromColor(TEAM_COLORS[home].hex)} className="w-10 h-10" />
                    <span className="text-[11px] font-semibold uppercase text-gray-600">Home</span>
                </div>
                <TeamColorPicker value={home} onChange={onHome} disabled={disabled} label="Home colour" />
            </div>
            <div className="flex items-start gap-3">
                <div className="flex flex-col items-center w-14 shrink-0">
                    <KitShirt kit={kitFromColor(TEAM_COLORS[away].hex)} className="w-10 h-10" />
                    <span className="text-[11px] font-semibold uppercase text-gray-600">Away</span>
                </div>
                <TeamColorPicker value={away} onChange={onAway} disabled={disabled} exclude={home} label="Away colour" />
            </div>
            <p className="text-xs text-gray-500">
                Your players wear the home colour. When you play away against a team in a similar colour, they switch to the away one. {hint ?? 'You can change both later in Settings.'}
            </p>
        </div>
    );
}
