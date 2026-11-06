// The signed-in player's team: shirt in the team colour, name and flag,
// rating, home chain and record. The gear on the shirt opens Team settings
// (name, colour, formation, player style).

import { nsToMs, Side, type TeamView } from '@/lib/backend';
import { countryFlag, countryName } from '@/lib/countries';
import { homeChainName } from '@/lib/chains';
import { DEFAULT_TEAM_COLOR, kitFromColor, teamColorHex } from '@/lib/kits';
import { ChainBadge } from './ChainBadge';
import { RatingPill } from './lobby/ui';
import { RookieBadge } from './RookieBadge';
import { KitShirt } from '@/app/game/KitBadge';

export function TeamCard({ team, onSettings }: { team: TeamView; onSettings?: () => void }) {
  const teamAgeDays = Math.floor((Date.now() - nsToMs(team.created_at)) / 86_400_000);
  return (
    <div className="p-4">
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Your Team</h3>
      </div>
      <div className="flex items-start gap-4">
        {/* Team shirt in the team colour, with the Team settings gear on its corner */}
        <div className="relative h-16 w-16 shrink-0">
          <div className="h-16 w-16 bg-gray-50 rounded-lg border border-gray-200 flex items-center justify-center" title="Team colour">
            <KitShirt kit={kitFromColor(teamColorHex(team.color, DEFAULT_TEAM_COLOR[Side.Team1]))} className="w-12 h-12" />
          </div>
          {onSettings && (
            <button
              type="button"
              onClick={onSettings}
              title="Team settings"
              aria-label="Team settings"
              data-testid="team-settings"
              className="absolute -bottom-2 -right-2 flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 shadow-sm hover:bg-gray-100 hover:text-gray-900"
            >
              <svg className="w-[18px] h-[18px]" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.53 1.53 0 01-2.29.95c-1.37-.84-2.94.73-2.1 2.1.54.89.06 2.04-.95 2.29-1.56.38-1.56 2.6 0 2.98 1.01.25 1.49 1.4.95 2.29-.84 1.37.73 2.94 2.1 2.1a1.53 1.53 0 012.29.95c.38 1.56 2.6 1.56 2.98 0a1.53 1.53 0 012.29-.95c1.37.84 2.94-.73 2.1-2.1a1.53 1.53 0 01.95-2.29c1.56-.38 1.56-2.6 0-2.98a1.53 1.53 0 01-.95-2.29c.84-1.37-.73-2.94-2.1-2.1a1.53 1.53 0 01-2.29-.95zM10 13a3 3 0 100-6 3 3 0 000 6z" clipRule="evenodd" />
              </svg>
            </button>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex justify-between items-start mb-2">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-xl font-bold text-black min-w-0 break-words">
                {team.name}{' '}
                <span className="text-lg align-middle cursor-default" title={countryName(team.country)}>{countryFlag(team.country)}</span>
                {' '}<RookieBadge team={team} className="align-middle" />
              </h2>
            </div>
            <div className="flex flex-col items-end gap-1 shrink-0">
              <RatingPill team={team} className="px-2 py-1 text-sm" />
            </div>
          </div>

          {team.home_chain && (
            <div className="mb-2" title={`Plays from ${homeChainName(team.home_chain)}`}>
              <ChainBadge chain={team.home_chain} />
            </div>
          )}

          {/* League and matches */}
          <div className="text-sm text-black">
            {String(team.games)} matches played · {String(team.wins)}W {String(team.draws)}D {String(team.losses)}L · {teamAgeDays === 0 ? 'just created' : `${teamAgeDays} days old`}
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
