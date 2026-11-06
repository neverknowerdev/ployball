// Match page helpers that do not need React: action metadata, shirt numbers,
// how the pitch is oriented for the viewer, and the dynamic goal nets.
// The rules themselves (targets, modes, validation) come from lib/engine.

import { MoveType, Side, type Board, type Pos } from '@/lib/backend';
import { Role } from '@/lib/kits';
import { ballHolder, roleOf as engineRoleOf, team, type Role as EngineRole } from '@/lib/engine';

// ---------------------------------------------------------------- actions

export type Act = 'run' | 'tackle' | 'pass' | 'shot';

/** The fixed order a player's action cycles through, and the strip shows. */
export const ACT_ORDER: Act[] = ['run', 'tackle', 'pass', 'shot'];

export const ACT_MOVE: Record<Act, MoveType> = {
    run: MoveType.Run,
    tackle: MoveType.Tackle,
    pass: MoveType.Pass,
    shot: MoveType.Shot,
};

export const actOf = (m: MoveType): Act | undefined => ACT_ORDER.find((a) => ACT_MOVE[a] === m);

export const ACT_COLOR: Record<Act, string> = {
    run: '#facc15',
    tackle: '#ef4444',
    pass: '#60a5fa',
    shot: '#f472b6',
};

export const ACT_NAME: Record<Act, string> = { run: 'Run', tackle: 'Tackle', pass: 'Pass', shot: 'Shot' };
export const ACT_SHORT: Record<Act, string> = { run: 'RUN', tackle: 'TKL', pass: 'PAS', shot: 'SHT' };

/** Icon paths (24x24 viewBox, stroked) for the action strip. */
export const ACT_ICON: Record<Act, string> = {
    run: 'M5 12h14M13 6l6 6-6 6',
    tackle: 'M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z',
    pass: 'M4 19C6 11 11 7 20 7M15 3l5 4-4 5',
    shot: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 9a3 3 0 1 0 .01 0',
};

/** The tackle colour doubles as the off-balance colour. */
export const OFF_BALANCE_COLOR = ACT_COLOR.tackle;

// ------------------------------------------------------------------ roles

const ROLE_OF_ENGINE: Record<EngineRole, Role> = { Keeper: Role.Goalkeeper, Defender: Role.Defender, Midfielder: Role.Midfielder, Forward: Role.Forward };
export const toKitRole = (r: EngineRole): Role => ROLE_OF_ENGINE[r];

export const ROLE_FULL: Record<Role, string> = {
    [Role.Goalkeeper]: 'Goalkeeper',
    [Role.Defender]: 'Defender',
    [Role.Midfielder]: 'Midfielder',
    [Role.Forward]: 'Forward',
};

/** How far a role reaches with each action (mirrors `reach` in crates/engine). */
export const REACH: Record<Role, Record<Act, number>> = {
    [Role.Goalkeeper]: { run: 2, tackle: 2, pass: 2, shot: 0 },
    [Role.Defender]: { run: 2, tackle: 2, pass: 3, shot: 2 },
    [Role.Midfielder]: { run: 2, tackle: 1, pass: 5, shot: 4 },
    [Role.Forward]: { run: 2, tackle: 0, pass: 3, shot: 5 },
};

/** Shirt number by role, in slot order within the role: GK 1, DF 2-4, MF 6-8, FW 9-11. */
const SHIRTS: Record<Role, number[]> = {
    [Role.Goalkeeper]: [1],
    [Role.Defender]: [2, 3, 4],
    [Role.Midfielder]: [6, 7, 8],
    [Role.Forward]: [9, 10, 11],
};

/** Shirt numbers of a team from the roles of its player slots. */
export function shirtNumbers(roles: Role[]): number[] {
    const seen: Record<string, number> = {};
    return roles.map((r) => {
        const i = seen[r] ?? 0;
        seen[r] = i + 1;
        return SHIRTS[r][i] ?? 12 + i;
    });
}

/** Roles of every slot of a side on this board. */
export function rolesOf(board: Board, side: Side): Role[] {
    return team(board, side).map((_, id) => toKitRole(engineRoleOf(board, side, id)));
}

// ------------------------------------------------------------ orientation

export interface View {
    vertical: boolean;
    /** The side drawn at the bottom (vertical) or left (horizontal). */
    mine: Side;
}

/** Field length in cells between the two net lines (engine x = 1..15). */
export const FIELD_LEN = 15;
/** Field breadth in cells (engine y = 0..10). */
export const FIELD_BREADTH = 11;
/** The engine columns of a net (gate) and the rows its mouth covers. */
export const NET_X = { [Side.Team1]: 0, [Side.Team2]: 16 } as const;
export const NET_Y_FROM = 3;
export const NET_Y_TO = 7;

/**
 * Cell of a position in the viewer's picture. `along` runs from the viewer's
 * own goal (0) to the opponent's (14); it is -1 / 15 on the net lines.
 * `across` runs left to right on a phone, top to bottom on a desktop.
 */
export function along(view: View, p: Pos): { along: number; across: number } {
    return view.mine === Side.Team1 ? { along: p.x - 1, across: p.y } : { along: 15 - p.x, across: 10 - p.y };
}

/** Column and row of a position inside the field box (before nets). */
export function cellOf(view: View, p: Pos): { col: number; row: number } {
    const { along: a, across: b } = along(view, p);
    return view.vertical ? { col: b, row: FIELD_LEN - 1 - a } : { col: a, row: b };
}

// ------------------------------------------------------------------- nets

/** How far a role shoots (same table as `REACH`). */
export const shotReach = (role: Role) => REACH[role].shot;

/** Whether a straight line of at most `reach` cells from `from` ends in the net that `defender` guards. */
export function canShootAtNet(from: Pos, reach: number, defender: Side): boolean {
    if (reach <= 0) return false;
    const nx = NET_X[defender];
    const dx = nx - from.x;
    if (dx === 0) return false;
    const steps = Math.abs(dx);
    if (steps > reach) return false;
    for (const dy of [-steps, 0, steps]) {
        const y = from.y + dy;
        if (y >= NET_Y_FROM && y <= NET_Y_TO) return true;
    }
    return false;
}

/**
 * The side whose net is under threat: the team on the ball has a player
 * within his role's shot reach of the other net. Undefined when nobody is.
 */
export function threatenedNet(board: Board): Side | undefined {
    const holder = ballHolder(board);
    const attacker = holder?.side;
    if (attacker === undefined) return undefined;
    const defender = attacker === Side.Team1 ? Side.Team2 : Side.Team1;
    const roles = rolesOf(board, attacker);
    const players = team(board, attacker);
    return players.some((p, id) => canShootAtNet(p, shotReach(roles[id]), defender)) ? defender : undefined;
}

// ---------------------------------------------------------- trail styles

export enum TrailStyle {
    Taper = 'taper',
    Footsteps = 'footsteps',
    Chevrons = 'chevrons',
    Off = 'off',
}

export const TRAIL_STYLES: { id: TrailStyle; label: string }[] = [
    { id: TrailStyle.Taper, label: 'Taper' },
    { id: TrailStyle.Footsteps, label: 'Footsteps' },
    { id: TrailStyle.Chevrons, label: 'Chevrons' },
    { id: TrailStyle.Off, label: 'Off' },
];

export const DEFAULT_TRAIL_STYLE = TrailStyle.Taper;
