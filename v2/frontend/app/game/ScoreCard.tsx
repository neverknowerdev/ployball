// The two teams and the score above the pitch. Each team shows the kit it
// wears in this game: team 1 is at home in its own colour, team 2 is away
// and switches to its away kit when the two colours are too alike.

import { Side, type GameTeam } from '@/lib/backend';
import type { TeamKit } from '@/lib/kits';
import { ChainBadge } from '@/app/components/ChainBadge';
import { KitBadge } from './KitBadge';

export interface ScoreCardProps {
    team1: Pick<GameTeam, 'name' | 'home_chain'>;
    team2: Pick<GameTeam, 'name' | 'home_chain'>;
    score1: number;
    score2: number;
    kits: Record<Side, TeamKit>;
    team2Away: boolean;
    mySide?: Side;
}

function TeamScore({ team, score, kit, away, mine, note }: { team: ScoreCardProps['team1']; score: number; kit: TeamKit; away: boolean; mine: boolean; note?: string }) {
    return (
        <div className={`text-center ${mine ? 'ring-4 ring-yellow-400 ring-opacity-75 rounded-lg p-3' : ''}`}>
            <div className="mb-1"><KitBadge kit={kit} away={away} title={note} /></div>
            <div className="text-lg font-semibold text-gray-900">{team.name} <ChainBadge chain={team.home_chain} /></div>
            <div className="text-3xl font-bold text-gray-900">{score}</div>
            {mine && <div className="text-xs text-yellow-600 font-semibold mt-1">YOUR TEAM</div>}
        </div>
    );
}

export function ScoreCard({ team1, team2, score1, score2, kits, team2Away, mySide }: ScoreCardProps) {
    return (
        <div className="flex justify-center gap-6 sm:gap-12 mb-4" data-testid="score-card">
            <TeamScore team={team1} score={score1} kit={kits[Side.Team1]} away={false} mine={mySide === Side.Team1} />
            <TeamScore
                team={team2}
                score={score2}
                kit={kits[Side.Team2]}
                away
                mine={mySide === Side.Team2}
                note={team2Away ? 'Away kit: the two team colours are too alike' : undefined}
            />
        </div>
    );
}
