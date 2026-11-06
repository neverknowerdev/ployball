"use client";

import React, { useState } from 'react';

export default function RulesOfGame() {
    const [isTocExpanded, setIsTocExpanded] = useState(false);
    return (
        <div>
            <div className="flex justify-center mb-6 mt-6">
                <a href="/" className="cursor-pointer hover:opacity-80 transition-opacity">
                    <img src="/logo2.png" alt="PloyBall Logo" className="h-32" />
                </a>
            </div>

            <div className="max-w-4xl mx-auto p-6 bg-white shadow-md rounded-lg">
                <section className="mb-8">
                    <button
                        onClick={() => setIsTocExpanded(!isTocExpanded)}
                        className="flex items-center justify-between w-full text-left text-lg font-medium mb-3 hover:text-gray-600 transition-colors"
                    >
                        Table of Contents
                        <span className="text-lg transform transition-transform duration-200">
                            {isTocExpanded ? '−' : '+'}
                        </span>
                    </button>
                    {isTocExpanded && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-base text-gray-700">
                            <div>
                                <h3 className="font-semibold mb-2">Getting Started</h3>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li><a href="#how-to-play" className="text-blue-600 hover:text-blue-800">How to Play</a></li>
                                    <li><a href="#getting-started" className="text-blue-600 hover:text-blue-800">Getting Started</a></li>
                                    <li><a href="#making-moves" className="text-blue-600 hover:text-blue-800">Making Moves</a></li>
                                    <li><a href="#tips" className="text-blue-600 hover:text-blue-800">Tips</a></li>
                                    <li><a href="#game-progression" className="text-blue-600 hover:text-blue-800">Game Progression</a></li>
                                </ul>
                            </div>
                            <div>
                                <h3 className="font-semibold mb-2">Game Rules</h3>
                                <ul className="list-disc pl-5 space-y-1">
                                    <li><a href="#field-setup" className="text-blue-600 hover:text-blue-800">Field and Setup</a></li>
                                    <li><a href="#game-mechanics" className="text-blue-600 hover:text-blue-800">Game Mechanics</a></li>
                                    <li><a href="#conflict-resolution" className="text-blue-600 hover:text-blue-800">Conflict Resolution</a></li>
                                    <li><a href="#scoring-game-end" className="text-blue-600 hover:text-blue-800">Scoring and Game End</a></li>
                                    <li><a href="#rating-system" className="text-blue-600 hover:text-blue-800">Rating System</a></li>
                                    <li><a href="#strategy-tips" className="text-blue-600 hover:text-blue-800">Strategy Tips</a></li>
                                </ul>
                            </div>
                        </div>
                    )}
                </section>

                <section className="mb-8" id="how-to-play">
                    <h1 className="text-3xl font-semibold mb-4">How to Play</h1>
                    <p className="text-base text-gray-700 mb-4">
                        New here? <a href="/how-to-play/" className="text-blue-600 hover:text-blue-800 underline">Try the interactive lessons and a practice match</a>, no sign-up needed.
                    </p>

                    <h3 className="text-xl font-medium mt-4 mb-2" id="getting-started">Getting Started</h3>
                    <ol className="list-decimal pl-5 text-base text-gray-700">
                        <li><strong>Create or Join a Team</strong>: Register or log in to the PloyBall platform. Sign in with email, a passkey or a wallet, whichever you prefer.</li>
                        <li><strong>Find a Match</strong>: Click &quot;Play&quot; and choose Quick match (get paired with an opponent automatically), Browse lobbies (join an open game) or Create lobby (set your own game and wait for an opponent).</li>
                        <li><strong>Invite friends</strong>: Share game into your feed, send a link to your friends, to always have someone to play with.</li>
                        <li><strong>Start the Game</strong>: Once both teams accept the match, the game begins. Team 1 starts with possession of the ball.</li>
                    </ol>

                    <h3 className="text-xl font-medium mt-4 mb-2" id="making-moves">Making Moves</h3>
                    <ol className="list-decimal pl-5 text-base text-gray-700">
                        <li><strong>Plan Your Moves</strong>: During your turn, select up to 6 players to make moves. Click on a player to see available move options based on their position and whether they have the ball.</li>
                        <li><strong>Choose Move Types</strong>:
                            <ul className="list-circle pl-5">
                                <li>Click to player to see available cells to do action. Click to player again to change move action type:</li>
                                <li><strong>RUN</strong> (orange cells): Move a player up to 2 cells in a straight or diagonal line. If they have the ball, it moves with them.</li>
                                <li><strong>PASS</strong> (blue cells): If a player has the ball, pass it along a line. How far depends on the player&apos;s role.</li>
                                <li><strong>SHOT</strong> (blue cells): If a player has the ball, shoot along a line. How far depends on the role. Only a shot can score.</li>
                                <li><strong>TACKLE</strong> (red cells): If a player doesn’t have the ball, try to win it by moving 1 cell (defenders and the keeper sometimes 2) towards it. Forwards can&apos;t tackle.</li>
                                <li>A move always goes to another cell, never the one the player stands on. A player you give no move simply stays put and defends like a runner (30%).</li>
                            </ul>
                        </li>
                        <li><strong>Commit Moves</strong>: Once you've planned moves for your players, click the "Commit Moves" button. Your moves will be encrypted to ensure fairness.</li>
                        <li><strong>Wait for Opponent</strong>: After committing, wait for the opposing team to commit their moves. Both teams’ moves are revealed and resolved simultaneously.</li>
                        <li><strong>Review Results</strong>: Watch the animation of moves being executed. See the updated game state with new player and ball positions, and start your next move</li>
                    </ol>

                    <h3 className="text-xl font-medium mt-4 mb-2" id="tips">Tips</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Revert player move</strong>: Click on a moved player (more transparent) to revert back this player's action - works until you commit moves.</li>
                        <li>Click on any random cell to reset the player selection.</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2" id="game-progression">Game Progression</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Turn Continuation</strong>: Repeat the move planning and commitment process for each turn until the game ends.</li>
                        <li><strong>Time Limit</strong>: Commit your moves within 1 minute per turn. If you don&apos;t and your opponent has moved, they can claim a 3:0 victory by timeout. Until they claim it, your late move still counts.</li>
                        <li><strong>Game End</strong>: The game concludes after 45 moves, when a player gives up, or when a player claims a victory by timeout. The team with the most goals wins, or it’s a draw if scores are tied.</li>
                    </ul>
                </section>

                <section className="mb-8" id="game-rules">
                    <h1 className="text-3xl font-semibold mb-4">Game Rules</h1>
                    <p className="text-base text-gray-700">PloyBall is a strategic turn-based soccer game that combines football and chess mechanics. Two teams of 6 players each compete on a 15x11 grid field, with the objective of scoring goals by getting the ball into the opponent&apos;s goal area.</p>
                </section>

                <section className="mb-8" id="field-setup">
                    <h2 className="text-2xl font-semibold mb-4">Field and Setup</h2>

                    <h3 className="text-xl font-medium mt-4 mb-2">Field Dimensions</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Field Size</strong>: 15 cells wide × 11 cells high</li>
                        <li><strong>Goal Areas</strong>:
                            <ul className="list-circle pl-5">
                                <li>Team 1 goal: x=0, y=3-7 (left side)</li>
                                <li>Team 2 goal: x=16, y=3-7 (right side)</li>
                            </ul>
                        </li>
                        <li><strong>Field Coordinates</strong>: players move on x=1-15, y=0-10. The goals sit just outside the pitch on the goal lines x=0 and x=16 (y=3-7)</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2 scroll-mt-4" id="formations">Team Formation</h3>
                    <p className="text-base text-gray-700">Each team has 6 players. A player&apos;s role comes from the team&apos;s formation (defenders-midfielders-forwards) and decides how far each of its moves reaches. Player 0 is always the goalkeeper, and player 5 is always a forward who takes the kick-off.</p>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>2-2-1 Balanced</strong> (default): 2 defenders, 2 midfielders, 1 forward</li>
                        <li><strong>3-1-1 Wall</strong>: 3 defenders, 1 midfielder, 1 forward</li>
                        <li><strong>1-3-1 Diamond</strong>: 1 defender, 3 midfielders, 1 forward</li>
                        <li><strong>2-1-2 Twin strikers</strong>: 2 defenders, 1 midfielder, 2 forwards</li>
                    </ul>
                    <p className="text-base text-gray-700 mt-2">Each role has its own strengths, so the formation changes how your team plays:</p>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Goalkeeper (G)</strong>: guards the goal and makes saves along its goal line. Cannot shoot.</li>
                        <li><strong>Defender (D)</strong>: the best tackler (1 or 2 cells), with a short shot.</li>
                        <li><strong>Midfielder (M)</strong>: the longest pass (5 cells) and a good shot (4).</li>
                        <li><strong>Forward (F)</strong>: the longest shot (5 cells), but cannot tackle.</li>
                    </ul>
                    <p className="text-base text-gray-700 mt-2">More defenders make you harder to score against; more forwards give you more players who can score from far. The full distances are under <a href="#game-mechanics" className="text-blue-600 underline">Move Types</a>.</p>
                    <p className="text-base text-gray-700 mt-2">You pick a formation when you create your team and can change it any time in Team settings. It applies from your next game. The starting positions below are for 2-2-1; other formations place their players to match.</p>

                    <h3 className="text-xl font-medium mt-4 mb-2">Starting Positions</h3>
                    <p className="text-base text-gray-700"><strong>Team 1 (Left side):</strong></p>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Goalkeeper: (1, 5)</li>
                        <li>Defenders: (4, 2), (4, 8)</li>
                        <li>Midfielders: (6, 3), (6, 7)</li>
                        <li>Forward: (8, 5) - starts with ball</li>
                    </ul>
                    <p className="text-base text-gray-700 mt-2"><strong>Team 2 (Right side):</strong></p>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Goalkeeper: (15, 5)</li>
                        <li>Defenders: (13, 2), (13, 8)</li>
                        <li>Midfielders: (11, 3), (11, 7)</li>
                        <li>Forward: (10, 5)</li>
                    </ul>
                </section>

                <section className="mb-8" id="game-mechanics">
                    <h2 className="text-2xl font-semibold mb-4">Game Mechanics</h2>

                    <h3 className="text-xl font-medium mt-4 mb-2">Turn Structure</h3>
                    <ol className="list-decimal pl-5 text-base text-gray-700">
                        <li><strong>Simultaneous Move Planning</strong>: Both teams plan their moves simultaneously</li>
                        <li><strong>Move Commitment</strong>: Teams commit their encrypted moves</li>
                        <li><strong>Move Resolution</strong>: Game engine processes all moves and resolves conflicts</li>
                        <li><strong>State Update</strong>: New game state is calculated and broadcast</li>
                    </ol>

                    <h3 className="text-xl font-medium mt-4 mb-2">Move Types</h3>

                    <p className="text-base text-gray-700">Every move is a straight or diagonal line. How far a move reaches depends on the player&apos;s role:</p>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Forward</strong>: shot 5, pass 3, run 2, cannot tackle</li>
                        <li><strong>Midfielder</strong>: shot 4, pass 5, run 2, tackle 1</li>
                        <li><strong>Defender</strong>: shot 2, pass 3, run 2, tackle 1 or 2</li>
                        <li><strong>Goalkeeper</strong>: cannot shoot, pass 2, run 2, tackle 1 (or 2, straight up or down along its own goal line only). A keeper tackle that ends on its own goal line is called a <strong>Save</strong>; any other keeper tackle is a tackle</li>
                    </ul>

                    <h4 className="text-lg font-medium mt-3 mb-1">1. RUN</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Distance</strong>: up to 2 cells (straight or diagonal), for every role</li>
                        <li><strong>Purpose</strong>: Move a player to a new position</li>
                        <li><strong>Ball Interaction</strong>: If player has ball, ball moves with player</li>
                        <li><strong>Availability</strong>: All players can always run</li>
                    </ul>

                    <h4 className="text-lg font-medium mt-3 mb-1">2. PASS</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Distance</strong>: by role (see above)</li>
                        <li><strong>Purpose</strong>: Pass the ball to a teammate or an open cell</li>
                        <li><strong>Requirements</strong>: Player must have possession of the ball</li>
                        <li><strong>Ball Movement</strong>: Ball travels to target position, player stays in place</li>
                        <li><strong>Limit</strong>: A pass can never go into the goal</li>
                        <li><strong>Availability</strong>: Only when player has ball</li>
                    </ul>

                    <h4 className="text-lg font-medium mt-3 mb-1">3. TACKLE</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Distance</strong>: 1 cell for midfielders, 1 or 2 for defenders, 1 for the keeper (2 only straight up or down along its own goal line). Forwards cannot tackle</li>
                        <li><strong>Purpose</strong>: Try to win the ball</li>
                        <li><strong>Requirements</strong>: Player must not have the ball</li>
                        <li><strong>Off balance</strong>: A midfielder is off balance for the next turn after any tackle, and a defender after a 2-cell tackle. An off-balance player can run but not tackle (shown with a red dot on the player&apos;s cell)</li>
                        <li><strong>Availability</strong>: Only when player doesn&apos;t have ball</li>
                    </ul>

                    <h4 className="text-lg font-medium mt-3 mb-1">4. SHOT</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Distance</strong>: by role (see above). The keeper cannot shoot</li>
                        <li><strong>Target</strong>: Only a cell of the opponent&apos;s goal. You cannot shoot at a field cell, so a shot is available only when a goal cell is within the player&apos;s reach along a straight or diagonal line</li>
                        <li><strong>Purpose</strong>: Shoot the ball into the goal</li>
                        <li><strong>Requirements</strong>: Player must have possession of the ball</li>
                        <li><strong>Ball Movement</strong>: Ball travels to target position, player stays in place</li>
                        <li><strong>Goal Scoring</strong>: Only a shot can score. If it reaches the goal area, the team scores</li>
                        <li><strong>Availability</strong>: Only when player has ball</li>
                    </ul>

                    <h4 className="text-lg font-medium mt-3 mb-1">Players you don&apos;t move</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>A player with no move stays on the current cell. You can commit a turn with no moves at all and everyone stays</li>
                        <li>A player who stays defends like a runner: 30% to win the ball (20% against a shot). Even a ball carrier who stays is no different from one who runs</li>
                        <li>To defend with 80%, tackle (forwards cannot tackle)</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">Movement Rules</h3>

                    <h4 className="text-lg font-medium mt-3 mb-1">Path Calculation</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>All moves follow straight-line paths (including diagonals)</li>
                        <li>Path is calculated step-by-step from origin to destination</li>
                        <li>Movement stops if path goes out of bounds</li>
                        <li>Only a shot can enter the goal</li>
                    </ul>

                    <h4 className="text-lg font-medium mt-3 mb-1">Sharing Cells</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Players of both teams can end up on the same cell. When that cell holds the ball, they duel for it (see Conflict Resolution)</li>
                        <li>Two players from the same team cannot move to the same cell</li>
                        <li>Ball and player can occupy the same cell (possession)</li>
                    </ul>

                    <h4 className="text-lg font-medium mt-3 mb-1">Ball Possession</h4>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Only one player can have the ball at any time</li>
                        <li>Ball moves with the player who has it</li>
                        <li>Ball changes possession when:
                            <ul className="list-circle pl-5">
                                <li>A pass reaches a teammate (PASS)</li>
                                <li>An opponent wins the ball in a duel (TACKLE or RUN onto the ball)</li>
                                <li>An opponent intercepts a pass or shot</li>
                            </ul>
                        </li>
                    </ul>
                </section>

                <section className="mb-8" id="conflict-resolution">
                    <h2 className="text-2xl font-semibold mb-4">Conflict Resolution</h2>

                    <h3 className="text-xl font-medium mt-4 mb-2">Ball Contests</h3>
                    <p className="text-base text-gray-700">Winning the ball is a dice roll. The same odds apply to a duel (players of both teams on the ball&apos;s cell) and to an interception (a defender standing in the path of a pass or shot).</p>
                    <ol className="list-decimal pl-5 text-base text-gray-700">
                        <li><strong>Odds</strong>: A player who tackled takes the ball 80% of the time. A player who ran takes it 30%, and so does a player with no move (who stays put)</li>
                        <li><strong>Against a shot</strong>: 10 less, so 70% and 20%. The keeper&apos;s save is an interception too: 70% when the keeper is in the shot&apos;s path</li>
                        <li><strong>Duel against the ball carrier</strong>: The other player rolls with those odds, whatever the carrier does (run, pass, or stay put); if the roll fails, the carrier keeps the ball</li>
                        <li><strong>Loose ball</strong>: Two equal moves are 50/50. A tackle beats a run 80/20</li>
                        <li><strong>The roll</strong>: Every contest is one roll from 0 to 99. The player who needs the odds (the challenger) wins when the roll is below the chance: with 70% the challenger needs a roll under 70. The roll and the chance are shown when the turn is played and in History, e.g. &quot;roll 41, needed under 70&quot;. A penalty save has no roll</li>
                        <li><strong>Missed interception</strong>: The ball carries on along its path, and the next defender in the way rolls again. If the ball would have stopped on that defender&apos;s cell, it rolls one cell further</li>
                    </ol>

                    <h3 className="text-xl font-medium mt-4 mb-2">Move Validation</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>All moves must be within field bounds</li>
                        <li>Two teammates cannot move to the same cell</li>
                        <li>Move distances must match the player&apos;s role and move type</li>
                        <li>An off-balance player cannot tackle</li>
                        <li>A move must end on another cell (only the keeper&apos;s penalty save may stay put) and a shot must end in the opponent&apos;s goal</li>
                        <li>Each player can only make one move per turn, and a turn with no moves is allowed</li>
                    </ul>
                </section>

                <section className="mb-8" id="scoring-game-end">
                    <h2 className="text-2xl font-semibold mb-4">Scoring and Game End</h2>

                    <h3 className="text-xl font-medium mt-4 mb-2">Goal Scoring</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Goal Condition</strong>: A shot reaches opponent&apos;s goal area (a pass cannot go into the goal)</li>
                        <li><strong>Goal Areas</strong>:
                            <ul className="list-circle pl-5">
                                <li>Team 1 goal: x=0, y=3-7</li>
                                <li>Team 2 goal: x=16, y=3-7</li>
                            </ul>
                        </li>
                        <li><strong>After Goal</strong>: Teams reset to starting positions, scoring team gets ball</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">Game End Conditions</h3>
                    <ol className="list-decimal pl-5 text-base text-gray-700">
                        <li><strong>Maximum Moves</strong>: Game ends after 45 moves total</li>
                        <li><strong>Timeout</strong>: If a team doesn&apos;t commit moves within 1 minute, a team that did can claim the win. Claiming is optional, and the game never ends on time by itself</li>
                        <li><strong>Winner Determination</strong>:
                            <ul className="list-circle pl-5">
                                <li>Most goals scored wins</li>
                                <li>If tied after 45 moves, game is a draw</li>
                                <li>A timeout win goes to the team that moved in time and claimed it</li>
                            </ul>
                        </li>
                    </ol>

                    <h3 className="text-xl font-medium mt-4 mb-2">Scoring System</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li><strong>Normal Goal</strong>: 1 point</li>
                        <li><strong>Timeout Win</strong>: 3 points (technical victory)</li>
                        <li><strong>Draw</strong>: 0 points for both teams</li>
                    </ul>
                </section>

                <section className="mb-8" id="line-up-penalty">
                    <h2 className="text-2xl font-semibold mb-4">Line-up Penalty</h2>
                    <div className="text-base text-gray-700">
                        <p className="mb-2">
                            If 3 or more players of one team stand next to each other in a row or column at the end of a turn, that team fouled and the other team gets a penalty. If both teams lined up, the fouls cancel and play goes on.
                        </p>
                        <ul className="list-disc pl-5">
                            <li>All players move to the penalty positions. The next turn is the penalty kick.</li>
                            <li>The kicker (your forward, player 5) stands on the penalty spot and shoots at one of 3 gate cells. The keeper of the team that fouled makes a Save: a tackle onto one of 3 goal-line cells (staying in the centre counts too).</li>
                            <li>If the keeper picks the same lane as the shot, it is always a save (no 70% roll on a penalty). The keeper holds the ball and play goes on from the penalty positions.</li>
                            <li>If the shot goes in, it is a goal. The game restarts from the centre with the team that fouled on the ball.</li>
                            <li>Penalty kicks do not count toward the turn limit.</li>
                        </ul>
                    </div>
                </section>

                <section className="mb-8" id="rating-system">
                    <h2 className="text-2xl font-semibold mb-4">Rating System</h2>
                    <p className="text-base text-gray-700 mb-2">
                        Teams are rated with Glicko-2, the system Lichess uses. Every team has a rating and a
                        rating deviation that says how sure the rating is, shown as &quot;1620 ± 40&quot;.
                    </p>

                    <h3 className="text-xl font-medium mt-4 mb-2">Rating Updates</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>New teams start at 1500 ± 350 and settle within a handful of games</li>
                        <li>A rating with a &quot;?&quot; is provisional: it is still settling (deviation above 110)</li>
                        <li>Only the result counts (win, draw or loss), not the goal margin</li>
                        <li>Beating a stronger team gains more than beating a weaker one</li>
                        <li>Unsure ratings move more: a new team that beats a veteran gains a lot, while the veteran loses little</li>
                        <li>The deviation grows again while a team doesn&apos;t play, so a returning team catches up quickly</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">Which Games Are Rated</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Finished games, timeout wins and surrenders are all rated</li>
                        <li>Surrendering before the first turn is played is not rated</li>
                        <li>Only the first 3 games between the same two teams in 24 hours are rated</li>
                    </ul>
                </section>

                <section className="mb-8">
                    <h2 className="text-2xl font-semibold mb-4">Game Flow</h2>

                    <h3 className="text-xl font-medium mt-4 mb-2">1. Game Creation</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Team 1 creates game request</li>
                        <li>Team 2 accepts request</li>
                        <li>Game starts with Team 1 having ball</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">2. Turn Sequence</h3>
                    <ol className="list-decimal pl-5 text-base text-gray-700">
                        <li>Both teams plan moves simultaneously</li>
                        <li>Teams commit encrypted moves</li>
                        <li>Game engine processes moves</li>
                        <li>New state is calculated and broadcast</li>
                        <li>Process repeats until game end</li>
                    </ol>

                    <h3 className="text-xl font-medium mt-4 mb-2">3. Move Planning</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Teams can plan multiple player moves per turn</li>
                        <li>Each player can make one move per turn</li>
                        <li>Moves are encrypted until both teams commit</li>
                        <li>Teams cannot see opponent&apos;s moves until resolution</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">4. State Broadcasting</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Game state changes are broadcast in real-time</li>
                        <li>Includes player positions, ball position, scores</li>
                        <li>Move animations show step-by-step movement</li>
                        <li>Goal celebrations and position resets are shown</li>
                    </ul>
                </section>

                <section className="mb-8" id="strategy-tips">
                    <h2 className="text-2xl font-semibold mb-4">Strategy Tips</h2>

                    <h3 className="text-xl font-medium mt-4 mb-2">Offensive Strategy</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Use RUN to advance players toward goal</li>
                        <li>Midfielders pass the farthest (5), forwards shoot the farthest (5)</li>
                        <li>SHOT when in range of goal area, but remember a defender in the path may intercept it</li>
                        <li>Coordinate multiple players for complex plays</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">Defensive Strategy</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>TACKLE wins the ball 80% of the time, RUN only 30% (and a player you don&apos;t move counts as running). Defend by tackling, not running</li>
                        <li>Tackling leaves midfielders off balance (and defenders after a 2-cell tackle), so don&apos;t count on tackling again next turn</li>
                        <li>Stand in passing and shooting lanes to intercept</li>
                        <li>Anticipate opponent&apos;s moves</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">Ball Control</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>A carrier who is challenged keeps the ball if the challenger&apos;s roll fails, so running past defenders is a gamble</li>
                        <li>Pass around defenders: every defender in the path gets a roll</li>
                        <li>Long midfielder passes (5) for quick attacks</li>
                        <li>Shots for direct goal attempts</li>
                    </ul>
                </section>

                <details className="mb-8">
                    <summary className="text-2xl font-semibold mb-4 cursor-pointer">For the curious: how moves are kept secret</summary>

                    <h3 className="text-xl font-medium mt-4 mb-2">Move Encryption</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>All moves are encrypted before commitment</li>
                        <li>Encryption key is generated at game start</li>
                        <li>Moves are decrypted only during processing</li>
                        <li>Ensures fair play and prevents cheating</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">Move Serialization</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Moves are serialized as 10-digit sequences</li>
                        <li>Format: PlayerID + MoveType + OldX + OldY + NewX + NewY</li>
                        <li>Maximum 6 moves per team per turn</li>
                        <li>All moves must be valid before processing</li>
                    </ul>

                    <h3 className="text-xl font-medium mt-4 mb-2">Error Handling</h3>
                    <ul className="list-disc pl-5 text-base text-gray-700">
                        <li>Invalid moves result in team penalty</li>
                        <li>Move validation errors skip the offending team&apos;s turn</li>
                        <li>Game continues with valid moves only</li>
                        <li>Error details are logged for debugging</li>
                    </ul>
                </details>

                <p className="text-base text-gray-700 mt-6">This comprehensive rule set covers all the mechanics of PloyBall, providing players with a complete understanding of how to play strategically and effectively.</p>
            </div>
        </div>
    );
}
