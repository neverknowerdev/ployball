// One footballer drawn as an inline SVG, so the kit colours come from the
// team. Each role has its own body, pose and shirt pattern:
//   goalkeeper  long sleeves, big gloves, arms up in a ready stance
//   defender    broad build, wide stance, hooped shirt, shin guards
//   midfielder  upright passing stride, vertical centre stripe
//   forward     leaning sprint, diagonal sash, headband
// Figures face right (towards team 2's goal); `facing="left"` mirrors them.

import { memo, type CSSProperties } from 'react';
import { Role, ROLE_NAMES, type TeamKit } from '@/lib/kits';

const OUTLINE = '#0f172a';
const SKIN = '#f1c27d';
const HAIR = '#3f2a1d';
const BOOT = '#111827';

type Pt = [number, number];

/** A limb: a dark outline stroke under a coloured stroke, along the points. */
function Limb({ pts, color, width }: { pts: Pt[]; color: string; width: number }) {
    const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
    return (
        <>
            <path d={d} stroke={OUTLINE} strokeWidth={width + 2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <path d={d} stroke={color} strokeWidth={width} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </>
    );
}

const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Thigh (skin), shin with sock on its lower part, optional shin guard, boot. */
function Leg({ hip, knee, ankle, kit, width, toe, guard }: { hip: Pt; knee: Pt; ankle: Pt; kit: TeamKit; width: number; toe: number; guard?: boolean }) {
    const sockTop = lerp(knee, ankle, 0.35);
    return (
        <>
            <Limb pts={[hip, knee, ankle]} color={SKIN} width={width} />
            <path d={`M${sockTop[0]} ${sockTop[1]} L${ankle[0]} ${ankle[1]}`} stroke={guard ? '#f8fafc' : kit.socks} strokeWidth={width} strokeLinecap="round" />
            {guard && <path d={`M${lerp(knee, ankle, 0.8)[0]} ${lerp(knee, ankle, 0.8)[1]} L${ankle[0]} ${ankle[1]}`} stroke={kit.socks} strokeWidth={width} strokeLinecap="round" />}
            <ellipse cx={ankle[0] + toe} cy={ankle[1] + 1.4} rx={3.6} ry={2.1} fill={BOOT} stroke={OUTLINE} strokeWidth={0.8} />
        </>
    );
}

function Head({ x, y, r = 6.6, band }: { x: number; y: number; r?: number; band?: string }) {
    return (
        <g>
            <circle cx={x} cy={y} r={r} fill={SKIN} stroke={OUTLINE} strokeWidth={1.2} />
            {/* hair, swept back (left) */}
            <path d={`M${x - r} ${y - 0.5} A${r} ${r} 0 0 1 ${x + r * 0.85} ${y - r * 0.45} Q${x} ${y - r * 0.2} ${x - r * 0.55} ${y + r * 0.35} Z`} fill={HAIR} />
            {band && <path d={`M${x - r + 0.3} ${y - 1.6} Q${x} ${y - 3.6} ${x + r - 0.3} ${y - 2.4}`} stroke={band} strokeWidth={2.2} fill="none" strokeLinecap="round" />}
            {/* eye, looking ahead */}
            <circle cx={x + r * 0.5} cy={y + 0.6} r={0.95} fill={OUTLINE} />
        </g>
    );
}

/** Shirt as a polygon, with an optional pattern clipped to it. */
function Shirt({ id, pts, kit, pattern }: { id: string; pts: Pt[]; kit: TeamKit; pattern?: React.ReactNode }) {
    const d = 'M' + pts.map(([x, y]) => `${x} ${y}`).join(' L') + ' Z';
    return (
        <>
            <clipPath id={id}><path d={d} /></clipPath>
            <path d={d} fill={kit.shirt} />
            {pattern && <g clipPath={`url(#${id})`}>{pattern}</g>}
            <path d={d} fill="none" stroke={OUTLINE} strokeWidth={1.2} strokeLinejoin="round" />
        </>
    );
}

function Shorts({ pts, kit }: { pts: Pt[]; kit: TeamKit }) {
    const d = 'M' + pts.map(([x, y]) => `${x} ${y}`).join(' L') + ' Z';
    return <path d={d} fill={kit.shorts} stroke={OUTLINE} strokeWidth={1.2} strokeLinejoin="round" />;
}

function Goalkeeper({ kit, uid }: { kit: TeamKit; uid: string }) {
    const sleeve = kit.shorts;
    return (
        <g>
            <Leg hip={[29, 38]} knee={[23.5, 45]} ankle={[24.5, 53.5]} kit={kit} width={4.6} toe={-0.5} />
            <Leg hip={[35, 38]} knee={[40.5, 45]} ankle={[39.5, 53.5]} kit={kit} width={4.6} toe={1.5} />
            {/* long sleeves, arms up and wide */}
            <Limb pts={[[27, 24], [19, 21], [14.5, 13.5]]} color={sleeve} width={4.4} />
            <Limb pts={[[37, 24], [45, 21], [49.5, 13.5]]} color={sleeve} width={4.4} />
            <Shirt
                id={`${uid}-s`}
                pts={[[25, 22], [39, 22], [40, 38], [24, 38]]}
                kit={kit}
                pattern={
                    <>
                        {/* shoulder yoke in the sleeve colour, chevron of trim */}
                        <rect x={20} y={18} width={24} height={7} fill={sleeve} />
                        <path d="M24 30 L32 35 L40 30" stroke={kit.trim} strokeWidth={2.4} fill="none" />
                    </>
                }
            />
            <Shorts pts={[[24, 36], [40, 36], [41, 42], [33.5, 42], [32, 40], [30.5, 42], [23, 42]]} kit={kit} />
            {/* gloves */}
            <circle cx={14} cy={12} r={4.4} fill={kit.gloves} stroke={OUTLINE} strokeWidth={1.2} />
            <circle cx={50} cy={12} r={4.4} fill={kit.gloves} stroke={OUTLINE} strokeWidth={1.2} />
            <path d="M12 10.5 L16 10.5 M48 10.5 L52 10.5" stroke={OUTLINE} strokeWidth={0.8} />
            <Head x={32} y={14.5} />
        </g>
    );
}

function Defender({ kit, uid }: { kit: TeamKit; uid: string }) {
    return (
        <g>
            <Limb pts={[[24, 24], [18.5, 30.5], [18, 36.5]]} color={SKIN} width={4.6} />
            <Leg hip={[28, 38]} knee={[23.5, 46]} ankle={[21.5, 54]} kit={kit} width={5.4} toe={-0.5} guard />
            <Leg hip={[36, 38]} knee={[40.5, 46]} ankle={[42.5, 54]} kit={kit} width={5.4} toe={1.5} guard />
            <Shirt
                id={`${uid}-s`}
                pts={[[22, 21], [42, 21], [41, 38], [23, 38]]}
                kit={kit}
                pattern={
                    <>
                        <rect x={18} y={26} width={30} height={3.6} fill={kit.trim} />
                        <rect x={18} y={32} width={30} height={3.6} fill={kit.trim} />
                    </>
                }
            />
            <Limb pts={[[40, 24], [45.5, 30.5], [46, 36.5]]} color={SKIN} width={4.6} />
            {/* short sleeves */}
            <path d="M21.5 21.5 L18.8 27 L23.4 28.5 L25.5 23 Z M42.5 21.5 L45.2 27 L40.6 28.5 L38.5 23 Z" fill={kit.shirt} stroke={OUTLINE} strokeWidth={1.1} strokeLinejoin="round" />
            <Shorts pts={[[23, 36], [41, 36], [42.5, 42.5], [34, 42.5], [32, 40.5], [30, 42.5], [21.5, 42.5]]} kit={kit} />
            <Head x={32} y={13.5} r={7} />
        </g>
    );
}

function Midfielder({ kit, uid }: { kit: TeamKit; uid: string }) {
    return (
        <g>
            {/* back arm and back leg */}
            <Limb pts={[[27.5, 23.5], [22.5, 29.5], [22, 35]]} color={SKIN} width={4} />
            <Leg hip={[30, 38]} knee={[27, 46]} ankle={[24, 53.5]} kit={kit} width={4.6} toe={0.5} />
            <Shirt
                id={`${uid}-s`}
                pts={[[26, 21], [38, 21], [38.5, 38], [25.5, 38]]}
                kit={kit}
                pattern={<rect x={30} y={18} width={4.4} height={24} fill={kit.trim} />}
            />
            <Shorts pts={[[25.5, 36], [38.5, 36], [39.5, 42], [33, 42], [32, 40], [31, 42], [24.5, 42]]} kit={kit} />
            {/* front leg reaching forward for a pass */}
            <Leg hip={[34.5, 38]} knee={[39.5, 44.5]} ankle={[43, 51]} kit={kit} width={4.6} toe={2} />
            <Limb pts={[[36.5, 23.5], [41.5, 28.5], [44, 33.5]]} color={SKIN} width={4} />
            <path d="M25.5 21.5 L23 26.5 L27 27.5 L28.5 23 Z M38.5 21.5 L41 26.5 L37 27.5 L35.5 23 Z" fill={kit.shirt} stroke={OUTLINE} strokeWidth={1.1} strokeLinejoin="round" />
            <Head x={32.5} y={13.5} />
        </g>
    );
}

function Forward({ kit, uid }: { kit: TeamKit; uid: string }) {
    return (
        <g>
            {/* back arm swinging behind, back leg pushing off */}
            <Limb pts={[[29, 23], [23.5, 27.5], [19.5, 32]]} color={SKIN} width={4} />
            <Leg hip={[29.5, 37.5]} knee={[23.5, 44.5]} ankle={[17, 49.5]} kit={kit} width={4.6} toe={-1} />
            <Shirt
                id={`${uid}-s`}
                pts={[[28, 20.5], [40, 22], [37, 38], [26, 37]]}
                kit={kit}
                pattern={<path d="M26 22 L41 36" stroke={kit.trim} strokeWidth={4.2} />}
            />
            <Shorts pts={[[26, 35], [37.5, 36], [38, 41.5], [32.5, 41.5], [31, 39.5], [29.5, 41], [24.5, 40.5]]} kit={kit} />
            {/* front leg driving forward */}
            <Leg hip={[33.5, 38]} knee={[41, 42]} ankle={[39, 52.5]} kit={kit} width={4.6} toe={2} />
            <Limb pts={[[38.5, 23.5], [44, 28.5], [48, 24.5]]} color={SKIN} width={4} />
            <path d="M27.5 21 L24.8 25.8 L28.8 27 L30.5 22.5 Z M40.5 22.5 L43.5 27 L39.5 28.3 L37.8 23.6 Z" fill={kit.shirt} stroke={OUTLINE} strokeWidth={1.1} strokeLinejoin="round" />
            <Head x={37} y={13} band={kit.trim} />
        </g>
    );
}

const BODY: Record<Role, (p: { kit: TeamKit; uid: string }) => JSX.Element> = {
    [Role.Goalkeeper]: Goalkeeper,
    [Role.Defender]: Defender,
    [Role.Midfielder]: Midfielder,
    [Role.Forward]: Forward,
};

export interface PlayerFigureProps {
    role: Role;
    kit: TeamKit;
    facing: 'left' | 'right';
    /** Unique per player on the page; used for SVG clip ids. */
    uid: string;
    /** Small role letter on the base, for when figures are big enough to read it. */
    showRole?: boolean;
    /** Where the role tag sits: in front of the player (default) or behind, e.g. on the outer side in a shared cell. */
    rolePlacement?: 'front' | 'back';
    /** Shirt number, drawn on the shirt. */
    number?: number;
    /** Colour of the base disc; defaults to the shirt colour. */
    baseColor?: string;
    /** Rim of the podium; defaults to the figure outline. */
    baseStroke?: string;
    /** No podium: a soft shadow instead. */
    noBase?: boolean;
    className?: string;
    style?: CSSProperties;
}

/** A footballer standing on a disc in the team colour. */
export const PlayerFigure = memo(function PlayerFigure({ role, kit, facing, uid, showRole, rolePlacement = 'front', number, baseColor, baseStroke, noBase, className, style }: PlayerFigureProps) {
    const Body = BODY[role];
    const tagRight = (facing === 'right') === (rolePlacement === 'front');
    return (
        <svg viewBox="8 4 48 58" className={className} style={style} role="img" aria-label={ROLE_NAMES[role]}>
            {/* base disc in the team colour, so the side is visible even when tiny */}
            {noBase ? <ellipse cx={32} cy={57} rx={13} ry={3.2} fill="rgba(0,0,0,0.28)" /> : <ellipse cx={32} cy={56.5} rx={17} ry={5} fill={baseColor ?? kit.shirt} stroke={baseStroke ?? OUTLINE} strokeWidth={1.4} />}
            <ellipse cx={32} cy={56} rx={12} ry={3} fill="rgba(0,0,0,0.25)" />
            <g transform={facing === 'left' ? 'translate(64 0) scale(-1 1)' : undefined}>
                <Body kit={kit} uid={uid} />
            </g>
            {number !== undefined && (
                <text x={32} y={role === Role.Forward ? 33 : 32.5} textAnchor="middle" fontSize={number > 9 ? 8 : 9.5} fontWeight={900} fill="#fff" stroke={OUTLINE} strokeWidth={1.6} paintOrder="stroke" strokeLinejoin="round" fontFamily="system-ui, sans-serif">
                    {number}
                </text>
            )}
            {showRole && (
                <g>
                    <rect x={tagRight ? 41.5 : 8.5} y={51} width={14} height={9} rx={2.5} fill={OUTLINE} opacity={0.85} />
                    <text x={tagRight ? 48.5 : 15.5} y={58} textAnchor="middle" fontSize={7} fontWeight={800} fill="#fff" fontFamily="system-ui, sans-serif">
                        {role}
                    </text>
                </g>
            )}
        </svg>
    );
});
