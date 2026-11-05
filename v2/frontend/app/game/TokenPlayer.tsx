// The simplest theme: each player is a disc in the team colour with the
// role inside, like a board-game token. A notch on the rim points the way the
// team attacks; the goalkeeper's disc has a double rim.

import { memo, type CSSProperties } from 'react';
import { Role, ROLE_NAMES, type TeamKit } from '@/lib/kits';

const OUTLINE = '#0f172a';

const LABEL: Record<Role, string> = {
    [Role.Goalkeeper]: 'GK',
    [Role.Defender]: 'D',
    [Role.Midfielder]: 'M',
    [Role.Forward]: 'F',
};

export interface TokenPlayerProps {
    role: Role;
    kit: TeamKit;
    facing: 'left' | 'right';
    /** Shirt number: shown big, with the role small below it. */
    number?: number;
    className?: string;
    style?: CSSProperties;
}

export const TokenPlayer = memo(function TokenPlayer({ role, kit, facing, number, className, style }: TokenPlayerProps) {
    const keeper = role === Role.Goalkeeper;
    return (
        <svg viewBox="0 0 48 48" className={className} style={style} role="img" aria-label={ROLE_NAMES[role]}>
            <g transform={facing === 'left' ? 'translate(48 0) scale(-1 1)' : undefined}>
                {/* attack-direction notch */}
                <path d="M40 18 L47 24 L40 30 Z" fill={kit.trim} stroke={OUTLINE} strokeWidth={1.2} strokeLinejoin="round" />
            </g>
            <circle cx={24} cy={24} r={18.5} fill={kit.shirt} stroke={OUTLINE} strokeWidth={2} />
            <circle cx={24} cy={24} r={15} fill="none" stroke={kit.trim} strokeWidth={keeper ? 2.6 : 1.4} />
            {keeper && <circle cx={24} cy={24} r={11.6} fill="none" stroke={kit.trim} strokeWidth={1.4} />}
            {number !== undefined ? (
                <>
                    <text x={24} y={22} dy="0.36em" textAnchor="middle" fontSize={number > 9 ? 15 : 17} fontWeight={900} fill={kit.trim} fontFamily="system-ui, sans-serif">
                        {number}
                    </text>
                    <text x={24} y={34.5} textAnchor="middle" fontSize={6.5} fontWeight={800} fill={kit.trim} fontFamily="system-ui, sans-serif">
                        {role}
                    </text>
                </>
            ) : (
                <text x={24} y={24} dy="0.36em" textAnchor="middle" fontSize={LABEL[role].length > 1 ? 10.5 : 14} fontWeight={900} fill={kit.trim} fontFamily="system-ui, sans-serif">
                    {LABEL[role]}
                </text>
            )}
        </svg>
    );
});
