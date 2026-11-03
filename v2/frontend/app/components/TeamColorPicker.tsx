'use client';

import { awayKit, homeKit, TEAM_COLORS } from '@/lib/kits';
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

/** The team colour picker with the two kits it gives: light at home, dark away. */
export function TeamColorField({ value, onChange, disabled, hint }: { value: number; onChange: (id: number) => void; disabled?: boolean; hint?: string }) {
    const hex = TEAM_COLORS[value].hex;
    return (
        <div className="space-y-3" data-testid="team-colors">
            <TeamColorPicker value={value} onChange={onChange} disabled={disabled} label="Team colour" />
            <div className="flex items-center gap-4">
                {[
                    { label: 'Home', kit: homeKit(hex) },
                    { label: 'Away', kit: awayKit(hex) },
                ].map((k) => (
                    <div key={k.label} className="flex items-center gap-1.5">
                        <KitShirt kit={k.kit} className="w-9 h-9" />
                        <span className="text-[11px] font-semibold uppercase text-gray-600">{k.label}</span>
                    </div>
                ))}
            </div>
            <p className="text-xs text-gray-500">
                At home your players wear a light shade of your colour, away a dark one, so both sides are always easy to tell apart. {hint ?? 'You can change it later in Settings.'}
            </p>
        </div>
    );
}
