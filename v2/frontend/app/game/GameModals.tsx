'use client';

// The full-screen popups of the match page: loading, error, the final result and the
// "waiting for the opponent" notice.

import { formatRatingDelta, nsToMs, GameStatus, Side, type GameView } from '@/lib/backend';

export function LoadingModal({ gameIdText }: { gameIdText: string }) {
    return (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 animate-in fade-in duration-300">
                    <div className="bg-white rounded-lg p-8 shadow-2xl max-w-md mx-4 animate-in zoom-in-95 duration-300">
                        <div className="text-center">
                            <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-green-600 mx-auto mb-4"></div>
                            <h3 className="text-xl font-semibold text-gray-800 mb-2">Loading Game</h3>
                            <p className="text-gray-600">Loading game {gameIdText}...</p>
                        </div>
                    </div>
                </div>
    );
}

export function ErrorModal({ error, gameIdText, onRetry }: { error: string; gameIdText: string; onRetry: () => void }) {
    return (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 animate-in fade-in duration-300">
                    <div className="bg-white rounded-lg p-8 shadow-2xl max-w-md mx-4 animate-in zoom-in-95 duration-300">
                        <div className="text-center">
                            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                                <svg className="w-8 h-8 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.732 16.5c-.77.833.192 2.5 1.732 2.5z" />
                                </svg>
                            </div>
                            <h3 className="text-xl font-semibold text-gray-800 mb-2">
                                {error.includes('Game not found') ? 'Game Not Found' : 'Error Loading Game'}
                            </h3>
                            <p className="text-gray-600 mb-6">
                                {error.includes('Game not found')
                                    ? `The game with ID ${gameIdText} was not found.`
                                    : error
                                }
                            </p>
                            <div className="flex gap-3 justify-center">
                                <button
                                    onClick={() => window.location.href = '/'}
                                    className="px-6 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700 transition-colors"
                                >
                                    Go Back
                                </button>
                                <button
                                    onClick={onRetry}
                                    className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                                >
                                    Try Again
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
    );
}

const finishReason = (g: GameView) => {
    switch (g.status) {
        case GameStatus.Finished:
            return 'Maximum moves reached';
        case GameStatus.FinishedByTimeout:
            return 'Opponent missed the move deadline; win claimed';
        case GameStatus.Surrendered:
            return 'A team gave up';
        case GameStatus.Abandoned:
            return 'Nobody moved in time (not counted)';
        default:
            return '';
    }
};

export function ResultModal({ game, mySide, gameIdText, onClose, onViewFinal }: { game: GameView; mySide?: Side; gameIdText: string; onClose: () => void; onViewFinal: () => void }) {
    return (
                <div
                    className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 animate-in fade-in duration-300"
                    onClick={onClose}
                >
                    <div
                        className="bg-white rounded-lg p-8 shadow-2xl max-w-md mx-4 animate-in zoom-in-95 duration-300"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="text-center">
                            {/* Trophy Icon */}
                            <div className="w-20 h-20 bg-yellow-100 rounded-full flex items-center justify-center mx-auto mb-6">
                                <svg className="w-12 h-12 text-yellow-600" fill="currentColor" viewBox="0 0 24 24">
                                    <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                                </svg>
                            </div>

                            {/* Game Finished Title */}
                            <h2 className="text-2xl font-bold text-gray-800 mb-4">Game Finished!</h2>

                            {/* Winner Display */}
                            {game.winner === undefined ? (
                                <div className="mb-6">
                                    <div className="text-xl font-semibold text-gray-600 mb-2">{game.status === GameStatus.Abandoned ? 'No result' : "It's a Draw!"}</div>
                                    <div className="text-sm text-gray-500">{game.status === GameStatus.Abandoned ? 'Neither team moved in time' : 'Both teams played equally well'}</div>
                                </div>
                            ) : (
                                <div className="mb-6">
                                    <div className="text-xl font-semibold text-gray-800 mb-2">🏆 Winner:</div>
                                    <div className={`text-2xl font-bold animate-pulse ${game.winner === Side.Team1 ? 'text-blue-600' : 'text-red-600'}`}>
                                        {game.winner === Side.Team1 ? game.team1.name : game.team2.name}
                                    </div>
                                    {game.winner === mySide && (
                                        <div className="text-sm text-green-600 font-semibold mt-2">🎉 Congratulations! You won!</div>
                                    )}
                                </div>
                            )}

                            {/* Final Score */}
                            <div className="bg-gray-50 rounded-lg p-4 mb-6">
                                <div className="text-sm text-gray-600 mb-2">Final Score</div>
                                <div className="flex justify-center items-center gap-4">
                                    <div className="text-center">
                                        <div className="text-lg font-semibold text-blue-600">{game.team1.name}</div>
                                        <div className="text-2xl font-bold text-blue-600">{game.score1}</div>
                                        <div className="text-xs text-gray-500">{formatRatingDelta(game.team1)}</div>
                                    </div>
                                    <div className="text-gray-400 text-xl">-</div>
                                    <div className="text-center">
                                        <div className="text-lg font-semibold text-red-600">{game.team2.name}</div>
                                        <div className="text-2xl font-bold text-red-600">{game.score2}</div>
                                        <div className="text-xs text-gray-500">{formatRatingDelta(game.team2)}</div>
                                    </div>
                                </div>
                            </div>

                            {/* Finish Reason */}
                            <div className="mb-6">
                                <div className="text-sm text-gray-600 mb-1">Game ended by:</div>
                                <div className="text-lg font-medium text-gray-800">{finishReason(game)}</div>
                            </div>

                            {/* Game Info */}
                            <div className="text-sm text-gray-500 mb-6">
                                Game #{gameIdText}{game.finished_at !== undefined && <> • {new Date(nsToMs(game.finished_at)).toLocaleString()}</>}
                            </div>

                            {/* Action Buttons */}
                            <div className="flex gap-3 justify-center">
                                <button
                                    onClick={onViewFinal}
                                    className="px-6 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
                                >
                                    View Final State
                                </button>
                                <button
                                    onClick={onClose}
                                    className="px-6 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700 transition-colors"
                                >
                                    Close
                                </button>
                                <button
                                    onClick={() => window.location.href = '/'}
                                    className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                                >
                                    Back to Home
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
    );
}

export function WaitingModal({ state, secondsLeft, claiming, onClaim }: { state: 'committing' | 'waiting'; secondsLeft: number; claiming: boolean; onClaim: () => void }) {
    const COMMITTING = state === 'committing';
    const WAITING = state === 'waiting';
    return (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 animate-in fade-in duration-300">
                    <div className="bg-white rounded-lg p-8 shadow-2xl max-w-md mx-4 animate-in zoom-in-95 duration-300">
                        <div className="text-center">
                            {COMMITTING && (
                                <>
                                    <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-blue-600 mx-auto mb-4"></div>
                                    <h3 className="text-xl font-semibold text-gray-800 mb-2">Committing Your Moves</h3>
                                    <p className="text-gray-600">Sending your moves to the game canister...</p>
                                </>
                            )}
                            {WAITING && (
                                <>
                                    <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-yellow-600 mx-auto mb-4"></div>
                                    <h3 className="text-xl font-semibold text-gray-800 mb-2">Your Moves Submitted!</h3>
                                    <p className="text-gray-600">Your moves are locked in. Waiting for your opponent to make moves...</p>

                                    {secondsLeft > 0 ? (
                                        <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
                                            <div className="text-yellow-800 font-medium mb-1">⏱️ Timeout Warning</div>
                                            <p className="text-yellow-600 text-sm">
                                                Opponent has {secondsLeft}s left. If they miss it, you can claim a 3:0 win.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="mt-4 p-4 bg-red-50 border border-red-200 rounded-lg">
                                            <div className="text-red-800 font-medium mb-2">⏰ Opponent out of time</div>
                                            <p className="text-red-600 text-sm mb-3">
                                                Your opponent missed the move deadline. You can claim a 3:0 win now, or keep waiting for their move.
                                            </p>
                                            <button
                                                onClick={onClaim}
                                                disabled={claiming}
                                                className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors text-sm font-medium disabled:opacity-50"
                                            >
                                                {claiming ? 'Claiming...' : 'Claim victory'}
                                            </button>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                </div>
    );
}
