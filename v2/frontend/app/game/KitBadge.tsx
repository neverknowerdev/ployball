// A small shirt in a team's kit colours with "Home" or "Away", shown next to
// the team in the score card so players know which colours are whose.

import type { TeamKit } from '@/lib/kits';

export function KitShirt({ kit, className = 'w-6 h-6' }: { kit: TeamKit; className?: string }) {
    return (
        <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
            <path d="M11 4 L6 6.5 L1.5 12 L6 15.5 L8 13.5 L8 28 L24 28 L24 13.5 L26 15.5 L30.5 12 L26 6.5 L21 4 Q16 8 11 4 Z" fill={kit.shirt} stroke="#0f172a" strokeWidth={1.6} strokeLinejoin="round" />
            <path d="M11 4 Q16 8 21 4" fill="none" stroke={kit.trim} strokeWidth={2} />
            <rect x={14.4} y={9} width={3.2} height={19} fill={kit.trim} opacity={0.9} />
        </svg>
    );
}

export function KitBadge({ kit, away, title }: { kit: TeamKit; away: boolean; title?: string }) {
    return (
        <span title={title} className="inline-flex items-center gap-1 rounded-full bg-gray-100 border border-gray-200 pl-1 pr-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600 align-middle">
            <KitShirt kit={kit} className="w-5 h-5" />
            {away ? 'Away' : 'Home'}
        </span>
    );
}
