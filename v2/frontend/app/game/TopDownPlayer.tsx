// Players seen from above, matching the pitch, which is also drawn from
// above. You see the head (mostly hair), the shoulders in the shirt, arms
// and boots. Roles differ by build, arms and shirt pattern:
//   goalkeeper  arms spread wide with big gloves, long sleeves, chevron
//   defender    broad shoulders, hoops across them, arms tight
//   midfielder  stripe along the back, arms mid-swing
//   forward     leaning into a sprint (head ahead), sash, headband, long stride
// Drawn facing right; `facing="left"` mirrors.

import { memo, type CSSProperties } from 'react';
import { Role, ROLE_NAMES, type TeamKit } from '@/lib/kits';

const OUTLINE = '#0f172a';
const SKIN = '#f1c27d';
const HAIR = '#3f2a1d';
const BOOT = '#111827';

function Boot({ x, y }: { x: number; y: number }) {
    return <ellipse cx={x} cy={y} rx={3.4} ry={2.2} fill={BOOT} stroke={OUTLINE} strokeWidth={0.6} />;
}

/** An arm from the shoulder (sx, sy) to the hand (hx, hy): sleeve then skin. */
function Arm({ sx, sy, hx, hy, sleeve, kit, long }: { sx: number; sy: number; hx: number; hy: number; sleeve?: string; kit: TeamKit; long?: boolean }) {
    const mx = sx + (hx - sx) * 0.45;
    const my = sy + (hy - sy) * 0.45;
    return (
        <>
            <path d={`M${sx} ${sy} L${hx} ${hy}`} stroke={OUTLINE} strokeWidth={6.2} strokeLinecap="round" />
            <path d={`M${sx} ${sy} L${hx} ${hy}`} stroke={long ? sleeve ?? kit.shirt : SKIN} strokeWidth={4.2} strokeLinecap="round" />
            {!long && <path d={`M${sx} ${sy} L${mx} ${my}`} stroke={sleeve ?? kit.shirt} strokeWidth={4.2} strokeLinecap="round" />}
        </>
    );
}

/** Head from above: hair, with a bit of face at the front. */
function Head({ x, y, r = 6.4, band }: { x: number; y: number; r?: number; band?: string }) {
    return (
        <g>
            <circle cx={x} cy={y} r={r} fill={SKIN} stroke={OUTLINE} strokeWidth={1.1} />
            {/* from above you see mostly hair; a sliver of forehead at the front */}
            <circle cx={x - r * 0.2} cy={y} r={r * 0.8} fill={HAIR} />
            {band && <circle cx={x} cy={y} r={r - 0.9} fill="none" stroke={band} strokeWidth={1.8} />}
            {/* nose, to show which way they look */}
            <circle cx={x + r - 0.3} cy={y} r={1.1} fill={SKIN} stroke={OUTLINE} strokeWidth={0.6} />
        </g>
    );
}

/** Shoulders and upper back: a rounded shape `depth` deep (along facing) and `width` wide. */
function Torso({ id, cx, cy, depth, width, kit, pattern, tilt = 0 }: { id: string; cx: number; cy: number; depth: number; width: number; kit: TeamKit; pattern?: React.ReactNode; tilt?: number }) {
    return (
        <g transform={tilt ? `rotate(${tilt} ${cx} ${cy})` : undefined}>
            <clipPath id={id}>
                <rect x={cx - depth / 2} y={cy - width / 2} width={depth} height={width} rx={depth / 2} />
            </clipPath>
            <rect x={cx - depth / 2} y={cy - width / 2} width={depth} height={width} rx={depth / 2} fill={kit.shirt} />
            {pattern && <g clipPath={`url(#${id})`}>{pattern}</g>}
            <rect x={cx - depth / 2} y={cy - width / 2} width={depth} height={width} rx={depth / 2} fill="none" stroke={OUTLINE} strokeWidth={1.2} />
        </g>
    );
}

function Goalkeeper({ kit, uid }: { kit: TeamKit; uid: string }) {
    const sleeve = kit.shorts;
    return (
        <g>
            <Boot x={27} y={17} />
            <Boot x={27} y={31} />
            <Arm sx={22} sy={13} hx={30} hy={4.5} kit={kit} sleeve={sleeve} long />
            <Arm sx={22} sy={35} hx={30} hy={43.5} kit={kit} sleeve={sleeve} long />
            <Torso
                id={`${uid}-t`}
                cx={21}
                cy={24}
                depth={12}
                width={26}
                kit={kit}
                pattern={
                    <>
                        <rect x={10} y={8} width={30} height={5} fill={sleeve} />
                        <rect x={10} y={35} width={30} height={5} fill={sleeve} />
                        <path d="M16 13 L25 24 L16 35" stroke={kit.trim} strokeWidth={2.4} fill="none" />
                    </>
                }
            />
            <circle cx={31} cy={4.5} r={4.3} fill={kit.gloves} stroke={OUTLINE} strokeWidth={1.1} />
            <circle cx={31} cy={43.5} r={4.3} fill={kit.gloves} stroke={OUTLINE} strokeWidth={1.1} />
            <Head x={22} y={24} />
        </g>
    );
}

function Defender({ kit, uid }: { kit: TeamKit; uid: string }) {
    return (
        <g>
            <Boot x={29} y={17} />
            <Boot x={29} y={31} />
            <Arm sx={22} sy={10} hx={28} hy={7.5} kit={kit} />
            <Arm sx={22} sy={38} hx={28} hy={40.5} kit={kit} />
            <Torso
                id={`${uid}-t`}
                cx={22}
                cy={24}
                depth={14}
                width={32}
                kit={kit}
                pattern={
                    <>
                        <rect x={17} y={6} width={3.2} height={36} fill={kit.trim} />
                        <rect x={23.5} y={6} width={3.2} height={36} fill={kit.trim} />
                    </>
                }
            />
            <Head x={23} y={24} r={6.8} />
        </g>
    );
}

function Midfielder({ kit, uid }: { kit: TeamKit; uid: string }) {
    return (
        <g>
            <Boot x={32} y={19} />
            <Boot x={18} y={30} />
            <Arm sx={22} sy={12} hx={30} hy={9} kit={kit} />
            <Arm sx={22} sy={36} hx={15} hy={40} kit={kit} />
            <Torso
                id={`${uid}-t`}
                cx={22}
                cy={24}
                depth={12}
                width={27}
                kit={kit}
                tilt={-8}
                pattern={<rect x={10} y={22} width={24} height={4.2} fill={kit.trim} />}
            />
            <Head x={23} y={24} />
        </g>
    );
}

function Forward({ kit, uid }: { kit: TeamKit; uid: string }) {
    return (
        <g>
            {/* long stride: front boot far ahead, back boot far behind */}
            <Boot x={38} y={20} />
            <Boot x={10} y={29} />
            <Arm sx={21} sy={13} hx={13} hy={9} kit={kit} />
            <Arm sx={21} sy={35} hx={30} hy={40} kit={kit} />
            <Torso
                id={`${uid}-t`}
                cx={21}
                cy={24}
                depth={12}
                width={26}
                kit={kit}
                tilt={10}
                pattern={<path d="M14 12 L28 36" stroke={kit.trim} strokeWidth={4} />}
            />
            {/* head ahead of the shoulders: leaning into the sprint */}
            <Head x={28} y={24} band={kit.trim} />
        </g>
    );
}

const BODY: Record<Role, (p: { kit: TeamKit; uid: string }) => JSX.Element> = {
    [Role.Goalkeeper]: Goalkeeper,
    [Role.Defender]: Defender,
    [Role.Midfielder]: Midfielder,
    [Role.Forward]: Forward,
};

export interface TopDownPlayerProps {
    role: Role;
    kit: TeamKit;
    facing: 'left' | 'right';
    uid: string;
    showRole?: boolean;
    /** Shirt number: the badge then reads "6 MF". */
    number?: number;
    /** Where the role tag sits: in front of the player (default) or behind, e.g. on the outer side in a shared cell. */
    rolePlacement?: 'front' | 'back';
    className?: string;
    style?: CSSProperties;
}

export const TopDownPlayer = memo(function TopDownPlayer({ role, kit, facing, uid, showRole, rolePlacement = 'front', number, className, style }: TopDownPlayerProps) {
    const Body = BODY[role];
    const tagRight = (facing === 'right') === (rolePlacement === 'front');
    return (
        <svg viewBox="0 0 48 48" className={className} style={style} role="img" aria-label={ROLE_NAMES[role]}>
            <g transform={facing === 'left' ? 'translate(48 0) scale(-1 1)' : undefined}>
                <g transform="translate(24 24) scale(1.12) translate(-24 -24)">
                    <Body kit={kit} uid={uid} />
                </g>
            </g>
            {showRole && (
                <g>
                    <rect x={tagRight ? (number !== undefined ? 26 : 33.5) : 0.5} y={38} width={number !== undefined ? 21.5 : 14} height={9} rx={2.5} fill={OUTLINE} opacity={0.85} />
                    <text x={tagRight ? (number !== undefined ? 36.75 : 40.5) : (number !== undefined ? 11.25 : 7.5)} y={45} textAnchor="middle" fontSize={7} fontWeight={800} fill="#fff" fontFamily="system-ui, sans-serif">
                        {number !== undefined ? `${number} ${role}` : role}
                    </text>
                </g>
            )}
        </svg>
    );
});
