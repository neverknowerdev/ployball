'use client';

import { FORMATIONS, Role, ROLE_NAMES } from '@/lib/kits';

const COLUMN_X: Record<Role, number> = { [Role.Goalkeeper]: 7.5, [Role.Defender]: 25, [Role.Midfielder]: 43, [Role.Forward]: 60.5 };
/** One letter per role, drawn on the dots and explained in the legend. */
const LETTER: Record<Role, string> = { [Role.Goalkeeper]: 'G', [Role.Defender]: 'D', [Role.Midfielder]: 'M', [Role.Forward]: 'F' };
const W = 68;
const H = 46;

/** A tiny half pitch (own goal on the left) with one dot per player, by role. */
export function FormationDiagram({ roles, color = '#ffffff', letters = true, className }: { roles: Role[]; color?: string; letters?: boolean; className?: string }) {
    const columns = new Map<Role, number>();
    roles.forEach((r) => columns.set(r, (columns.get(r) ?? 0) + 1));
    const seen = new Map<Role, number>();
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className={className} aria-hidden="true">
            <rect x="0.5" y="0.5" width={W - 1} height={H - 1} rx="3" fill="#2f7d3b" stroke="#ffffff66" />
            <line x1={W - 0.5} y1="0" x2={W - 0.5} y2={H} stroke="#ffffffaa" />
            <rect x="0.5" y={H / 2 - 9} width="8" height="18" fill="none" stroke="#ffffff66" />
            {roles.map((role, i) => {
                const n = columns.get(role) ?? 1;
                const k = seen.get(role) ?? 0;
                seen.set(role, k + 1);
                const y = (H * (k + 1)) / (n + 1);
                return (
                    <g key={i}>
                        <circle cx={COLUMN_X[role]} cy={y} r="5.2" fill={color} stroke="#0f172a" strokeWidth="0.9" />
                        {letters && <text x={COLUMN_X[role]} y={y} dy="0.35em" textAnchor="middle" fontSize="6.2" fontWeight="700" fill="#0f172a" fontFamily="system-ui, sans-serif">
                            {LETTER[role]}
                        </text>}
                    </g>
                );
            })}
        </svg>
    );
}

/** The four formations as cards with a diagram; `value` is a formation id.
 *  `compact` (the quick sign-up on a lobby link) lays the cards out as
 *  diagram + name rows, two per line, and shortens the help text. */
export function FormationPicker({ value, onChange, disabled, color, hint, compact }: { value: number; onChange: (id: number) => void; disabled?: boolean; color?: string; hint?: string; compact?: boolean }) {
    const learnMore = (
        <a href="/rules-of-game/#formations" target="_blank" rel="noopener noreferrer" className="font-medium text-green-700 underline">Learn more</a>
    );
    return (
        <div className="space-y-2" data-testid="formations">
            <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`} role="radiogroup" aria-label="Formation">
                {FORMATIONS.map((f) => (
                    <button
                        key={f.id}
                        type="button"
                        role="radio"
                        aria-checked={value === f.id}
                        disabled={disabled}
                        onClick={() => onChange(f.id)}
                        className={`flex items-center rounded-lg border-2 text-gray-800 disabled:opacity-50 ${compact ? 'flex-row gap-1.5 p-1 pr-1.5' : 'flex-col gap-1 p-1.5'} ${value === f.id ? 'border-green-700 bg-green-50' : 'border-gray-200 hover:border-gray-400 bg-white'}`}
                    >
                        <FormationDiagram roles={f.roles} color={color} className={compact ? 'h-auto w-[56%] shrink-0' : 'w-full h-auto'} />
                        <span className={`flex flex-col items-center text-center ${compact ? 'min-w-0 flex-1 gap-0.5' : 'gap-1'}`}>
                            <span className="text-sm font-bold leading-none">{f.name}</span>
                            <span className="text-[11px] text-gray-500 leading-tight">{f.label}</span>
                        </span>
                    </button>
                ))}
            </div>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-600" data-testid="formation-legend">
                {Object.values(Role).map((r) => (
                    <span key={r} className="inline-flex items-center gap-1">
                        <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-900 bg-white text-[9px] font-bold text-slate-900">{LETTER[r]}</span>
                        {ROLE_NAMES[r]}
                    </span>
                ))}
            </p>
            {compact ? (
                <p className="text-xs text-gray-500">Each role has different abilities. {learnMore}</p>
            ) : (
                <p className="text-xs text-gray-500">
                    How your team lines up at kick-off. Each role has different abilities: forwards shoot furthest, midfielders pass furthest, defenders tackle best.{' '}
                    {learnMore}. {hint ?? 'You can change it later in Settings.'}
                </p>
            )}
        </div>
    );
}
