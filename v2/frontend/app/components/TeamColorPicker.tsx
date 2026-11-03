'use client';

import { TEAM_COLORS } from '@/lib/kits';

/** The team colour palette as round swatches; `value` is a palette index. */
export function TeamColorPicker({ value, onChange, disabled }: { value: number; onChange: (id: number) => void; disabled?: boolean }) {
    return (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Team colour">
            {TEAM_COLORS.map((c, id) => (
                <button
                    key={c.hex}
                    type="button"
                    role="radio"
                    aria-checked={value === id}
                    aria-label={c.name}
                    title={c.name}
                    disabled={disabled}
                    onClick={() => onChange(id)}
                    className={`w-8 h-8 rounded-full border-2 transition-transform disabled:opacity-50 ${value === id ? 'border-black scale-110 ring-2 ring-offset-1 ring-black' : 'border-gray-300 hover:scale-105'}`}
                    style={{ background: c.hex }}
                />
            ))}
        </div>
    );
}
