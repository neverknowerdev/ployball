"use client";

import { TeamForm } from "./TeamForm";

interface CreateTeamModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSubmit: (teamName: string, countryIndex: string, colorId: number, formation: number) => void;
    isLoading?: boolean;
    defaultTeamName?: string;
}

export function CreateTeamModal({ isOpen, onClose, onSubmit, isLoading = false, defaultTeamName }: CreateTeamModalProps) {
    const handleClose = () => {
        if (!isLoading) onClose();
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
            <div className="absolute inset-0 bg-black bg-opacity-50 transition-opacity" onClick={handleClose} />
            <div className="modal relative bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto">
                <div className="flex items-center justify-between p-6 border-b border-gray-200">
                    <h2 className="text-xl font-semibold text-gray-900">Your team</h2>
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
                <div className="p-6">
                    <TeamForm
                        onSubmit={onSubmit}
                        isLoading={isLoading}
                        defaultTeamName={defaultTeamName}
                        secondary={
                            <button
                                type="button"
                                onClick={handleClose}
                                disabled={isLoading}
                                className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
                            >
                                Cancel
                            </button>
                        }
                    />
                </div>
            </div>
        </div>
    );
}
