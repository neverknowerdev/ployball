// The signed-in player's team: shirt in the home colour, name, rating,
// coach, country and record, with the Settings button.

import type { ReactNode } from 'react';
import { formatRating, nsToMs, Side, type TeamView } from '@/lib/backend';
import { countryFlag, countryName } from '@/lib/countries';
import { homeChainName } from '@/lib/chains';
import { DEFAULT_TEAM_COLOR, kitFromColor, teamColorHex } from '@/lib/kits';
import { ChainBadge } from './ChainBadge';
import { KitShirt } from '@/app/game/KitBadge';

export function TeamCard({ team, coach, onSettings }: { team: TeamView; coach: ReactNode; onSettings?: () => void }) {
  const teamAgeDays = Math.floor((Date.now() - nsToMs(team.created_at)) / 86_400_000);
  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Your Team</h3>
        {onSettings && (
          <button
            onClick={onSettings}
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 px-2 py-1 rounded-md"
            aria-label="Team and pitch settings"
          >
            <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.53 1.53 0 01-2.29.95c-1.37-.84-2.94.73-2.1 2.1.54.89.06 2.04-.95 2.29-1.56.38-1.56 2.6 0 2.98 1.01.25 1.49 1.4.95 2.29-.84 1.37.73 2.94 2.1 2.1a1.53 1.53 0 012.29.95c.38 1.56 2.6 1.56 2.98 0a1.53 1.53 0 012.29-.95c1.37.84 2.94-.73 2.1-2.1a1.53 1.53 0 01.95-2.29c1.56-.38 1.56-2.6 0-2.98a1.53 1.53 0 01-.95-2.29c.84-1.37-.73-2.94-2.1-2.1a1.53 1.53 0 01-2.29-.95zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" />
            </svg>
            Settings
          </button>
        )}
      </div>
      <div className="flex items-start gap-4">
        {/* Team shirt in the team colour */}
        <div className="h-16 w-16 bg-gray-50 rounded-lg border border-gray-200 flex items-center justify-center" title="Team colour">
          <KitShirt kit={kitFromColor(teamColorHex(team.color, DEFAULT_TEAM_COLOR[Side.Team1]))} className="w-12 h-12" />
        </div>
        <div className="flex-1">
          <div className="flex justify-between items-start mb-2">
            <h2 className="text-xl font-bold text-black">{team.name}</h2>
            <div className="flex flex-col items-end gap-1">
              <span className="text-sm font-semibold text-white bg-blue-600 px-2 py-1 rounded-md">Rating {formatRating(team)}</span>
            </div>
          </div>

          {/* Player info */}
          <div className="flex justify-between items-center mb-2">
            {coach}
            <div className="text-xs text-gray-600 bg-gray-100 px-2 py-1 rounded flex items-center gap-1" title={`${countryName(team.country)} · plays from ${homeChainName(team.home_chain)}`}>
              {countryFlag(team.country)} <ChainBadge chain={team.home_chain} />
            </div>
          </div>

          {/* League and matches */}
          <div className="text-sm text-black">
            {String(team.games)} matches played · {String(team.wins)}W {String(team.draws)}D {String(team.losses)}L · {teamAgeDays === 0 ? "just created" : `${teamAgeDays} days old`}
          </div>

          {/* Active game indicator */}
          {team.active_game !== undefined && (
            <div className="mt-2">
              <div className="inline-flex items-center space-x-2 bg-yellow-100 text-yellow-800 px-3 py-1 rounded-full text-xs font-medium">
                <div className="w-2 h-2 bg-yellow-500 rounded-full animate-pulse"></div>
                <span>Active Game #{String(team.active_game)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
