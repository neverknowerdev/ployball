// The contextual tip under the player cards: one tip at a time, the first rule that
// applies wins. No percentages anywhere while planning.

import { Side, type Board, type Move } from '@/lib/backend';
import { availableCells, ballHolder, isOffBalance, samePos } from '@/lib/engine';
import { ACT_MOVE, ACT_NAME, type Act } from '@/lib/match';

export interface Tip {
    id: string;
    text: string;
}

export interface TipInput {
    /** The turn's board before any planned move. */
    board: Board;
    side: Side;
    numbers: Record<Side, number[]>;
    planned: Move[];
    selected: { id: number; act: Act } | null;
    usable: Act[][];
    undoneByTap: boolean;
    dismissed: ReadonlySet<string>;
}

export function pickTip(t: TipInput): Tip | null {
    const { board, side, numbers, planned, selected, usable, undoneByTap, dismissed } = t;
    const opp = side === Side.Team1 ? Side.Team2 : Side.Team1;
    const mine = numbers[side];
    const n = planned.length;
    const holder = ballHolder(board);
    const candidates: (Tip | null)[] = [];

    // 1. A player is selected: how to change the action.
    if (selected) {
        const list = usable[selected.id] ?? [];
        const i = list.indexOf(selected.act);
        candidates.push(list.length > 1
            ? { id: 'cycle', text: `Tap again for ${ACT_NAME[list[(i + 1) % list.length]]}` }
            : { id: 'only', text: `#${mine[selected.id]} can only ${(ACT_NAME[list[0] ?? 'run']).toLowerCase()} now` });
    }
    // 2. The holder can shoot and has no move planned.
    if (holder && holder.side === side && (usable[holder.id] ?? []).includes('shot') && !planned.some((m) => m.player_id === holder.id)) {
        candidates.push({ id: 'shoot', text: `Your #${mine[holder.id]} can shoot: tap it, then tap again until Shot` });
    }
    // 3. Their carrier is in tackle reach of one of ours.
    if (holder && holder.side === opp) {
        const hit = mine.findIndex((_, id) => (usable[id] ?? []).includes('tackle') && availableCells(board, side, id, ACT_MOVE.tackle, planned).some((c) => samePos(c, board.ball)));
        if (hit >= 0) candidates.push({ id: 'tackle', text: `Their #${numbers[opp][holder.id]} has the ball in reach: a tackle can win it` });
    }
    // 4. An off-balance player.
    const off = mine.findIndex((_, id) => isOffBalance(board, side, id));
    if (off >= 0) candidates.push({ id: 'off', text: `#${mine[off]} is off balance (red dot): no tackle this turn · tap its card for details` });
    // 5. Something planned, and the viewer has not undone a move by tap yet.
    if (n > 0 && !undoneByTap) candidates.push({ id: 'undo', text: 'Tap a moved player to undo' });
    // 6. Nothing planned.
    if (n === 0) candidates.push({ id: 'start', text: 'Tap a player to see where it can go' });
    // 7. Default.
    candidates.push({ id: 'default', text: `${n} planned · players you don’t move stay put` });

    return candidates.find((c) => c && !dismissed.has(c.id)) ?? null;
}

