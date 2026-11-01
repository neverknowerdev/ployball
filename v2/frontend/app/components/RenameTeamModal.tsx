"use client";

import { useState, useEffect } from "react";

const NAME_MIN = 3;
const NAME_MAX = 24;

interface RenameTeamModalProps {
    isOpen: boolean;
    currentName: string;
    onClose: () => void;
    /** Resolves on success; throws (or rejects) with the canister's error to show it in the form. */
    onSubmit: (teamName: string) => Promise<void>;
}

// Mirrors the canister's clean_name; the canister stays the authority.
function validate(raw: string, current: string): string | undefined {
    const name = raw.split(/\s+/).filter(Boolean).join(" ");
    if (!name) return "Team name is required";
    if (name.length < NAME_MIN || name.length > NAME_MAX) return `Team name must be ${NAME_MIN}-${NAME_MAX} characters`;
    if (!/^[\p{L}\p{N} _.'-]+$/u.test(name)) return "Team name may use letters, numbers, spaces and - _ . '";
    if (name === current) return "This is already your team name";
    return undefined;
}

export function RenameTeamModal({ isOpen, currentName, onClose, onSubmit }: RenameTeamModalProps) {
    const [teamName, setTeamName] = useState(currentName);
    const [error, setError] = useState<string | undefined>();
    const [isLoading, setIsLoading] = useState(false);

    // Prefill with the current name each time the modal opens
    useEffect(() => {
        if (isOpen) {
            setTeamName(currentName);
            setError(undefined);
        }
    }, [isOpen, currentName]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const problem = validate(teamName, currentName);
        setError(problem);
        if (problem) return;
        setIsLoading(true);
        try {
            await onSubmit(teamName.trim());
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setIsLoading(false);
        }
    };

    const handleClose = () => {
        if (!isLoading) onClose();
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
            <div className="absolute inset-0 bg-black bg-opacity-50 transition-opacity" onClick={handleClose} />

            <div className="modal relative bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto">
                <div className="flex items-center justify-between p-6 border-b border-gray-200">
                    <h2 className="text-xl font-semibold text-gray-900">Rename Team</h2>
                    <button
                        onClick={handleClose}
                        disabled={isLoading}
                        aria-label="Close"
                        className="text-gray-400 hover:text-gray-600 transition-colors disabled:opacity-50"
                    >
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="p-6 space-y-6">
                    <div>
                        <label htmlFor="renameTeamName" className="block text-sm font-medium text-gray-700 mb-2">
                            New team name
                        </label>
                        <input
                            type="text"
                            id="renameTeamName"
                            value={teamName}
                            onChange={(e) => setTeamName(e.target.value)}
                            maxLength={NAME_MAX + 8}
                            autoFocus
                            className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent ${error ? "border-red-300" : "border-gray-300"}`}
                            disabled={isLoading}
                        />
                        {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
                        <p className="mt-2 text-xs text-gray-500">Games already played keep the name the team had then.</p>
                    </div>

                    <div className="flex gap-3 pt-4">
                        <button
                            type="button"
                            onClick={handleClose}
                            disabled={isLoading}
                            className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={isLoading}
                            className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                        >
                            {isLoading ? (
                                <div className="flex items-center justify-center">
                                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                                    Saving...
                                </div>
                            ) : (
                                "Rename"
                            )}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
