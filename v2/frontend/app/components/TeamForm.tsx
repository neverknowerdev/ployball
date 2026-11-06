"use client";

// The team fields (name, country, colour, formation) and the create button,
// shared by the sign-up's "Your team" step and the Create Team modal.

import { useEffect, useState, type ReactNode } from "react";
import countriesData from "../../public/countryList.json";
import { TeamColorField } from "./TeamColorPicker";
import { DEFAULT_FORMATION, homeKit, randomTeamColor, TEAM_COLORS } from "@/lib/kits";
import { FormationPicker } from "./FormationPicker";
import { TeamNameHint, useTeamNameCheck } from "./TeamNameCheck";
import { detectCountryIndex } from "@/lib/detectCountry";
import { readPracticeTeam } from "@/lib/practiceTeam";

interface Country {
    index: number;
    name: string;
    code: string;
}

const countries: Country[] = countriesData;

export interface TeamFormProps {
    onSubmit: (teamName: string, countryIndex: string, colorId: number, formation: number) => void;
    isLoading?: boolean;
    defaultTeamName?: string;
    /** Extra control beside the primary button (the modal's Cancel). */
    secondary?: ReactNode;
    /** An error from the create call, shown above the button. */
    error?: string;
}

/** Mount it when it is shown: it picks its starting values on mount. */
export function TeamForm({ onSubmit, isLoading = false, defaultTeamName, secondary, error }: TeamFormProps) {
    const [teamName, setTeamName] = useState(defaultTeamName || "");
    const [selectedCountry, setSelectedCountry] = useState("");
    const [detected, setDetected] = useState(false);
    const [colorId, setColorId] = useState(0);
    const [formation, setFormation] = useState(DEFAULT_FORMATION);
    const [errors, setErrors] = useState<{ teamName?: string; country?: string }>({});
    const nameCheck = useTeamNameCheck();

    // Prefill after mount so the static HTML and the browser agree: the team
    // from the practice match if there is one, else a random colour; the
    // country from the browser's language or time zone.
    useEffect(() => {
        const practice = readPracticeTeam();
        setColorId(practice?.color !== undefined && practice.color < TEAM_COLORS.length ? practice.color : randomTeamColor());
        setFormation(practice?.formation ?? DEFAULT_FORMATION);
        if (practice?.name) setTeamName(practice.name);
        const guess = detectCountryIndex();
        if (guess) {
            setSelectedCountry(guess);
            setDetected(true);
        }
    }, []);

    // The default name can arrive after mount (a wallet's name loads late).
    useEffect(() => {
        if (defaultTeamName) setTeamName((n) => n || defaultTeamName);
    }, [defaultTeamName]);

    const validateForm = () => {
        const newErrors: { teamName?: string; country?: string } = {};
        if (!teamName.trim()) {
            newErrors.teamName = "Team name is required";
        } else if (teamName.trim().length < 2) {
            newErrors.teamName = "Team name must be at least 2 characters";
        } else if (teamName.trim().length > 30) {
            newErrors.teamName = "Team name must be less than 30 characters";
        }
        if (!selectedCountry || parseInt(selectedCountry) <= 0) {
            newErrors.country = "Please select a country";
        }
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (validateForm()) onSubmit(teamName.trim(), selectedCountry.toString(), colorId, formation);
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6" data-testid="team-form">
            <div>
                <label htmlFor="teamName" className="block text-sm font-medium text-gray-700 mb-2">
                    Team Name
                </label>
                <input
                    type="text"
                    id="teamName"
                    value={teamName}
                    onChange={(e) => { setTeamName(e.target.value); nameCheck.reset(); }}
                    onBlur={(e) => nameCheck.check(e.target.value)}
                    placeholder="Enter your team name"
                    className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent ${errors.teamName ? "border-red-300" : "border-gray-300"}`}
                    disabled={isLoading}
                />
                {!errors.teamName && <TeamNameHint status={nameCheck.status} />}
                {errors.teamName && <p className="mt-1 text-sm text-red-600">{errors.teamName}</p>}
            </div>

            <div>
                <label htmlFor="country" className="block text-sm font-medium text-gray-700 mb-2">
                    Country/League
                </label>
                <select
                    id="country"
                    value={selectedCountry}
                    onChange={(e) => setSelectedCountry(e.target.value)}
                    className={`w-full px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent ${errors.country ? "border-red-300" : "border-gray-300"}`}
                    disabled={isLoading}
                >
                    <option value="">Select a country</option>
                    {countries.map((country) => (
                        <option key={country.index} value={country.index}>
                            {country.name}
                        </option>
                    ))}
                </select>
                {errors.country && <p className="mt-1 text-sm text-red-600">{errors.country}</p>}
                {detected && !errors.country && (
                    <p className="mt-1 text-xs text-gray-500" data-testid="country-hint">
                        Your team plays under this flag on the leaderboard. You can change it.
                    </p>
                )}
            </div>

            <div>
                <span className="block text-sm font-medium text-gray-700 mb-2">Team Colour</span>
                <TeamColorField value={colorId} onChange={setColorId} disabled={isLoading} />
            </div>

            <div>
                <span className="block text-sm font-medium text-gray-700 mb-2">Formation</span>
                <FormationPicker value={formation} onChange={setFormation} disabled={isLoading} color={homeKit(TEAM_COLORS[colorId].hex).shirt} />
            </div>

            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}

            <div className="flex gap-3 pt-4">
                {secondary}
                <button
                    type="submit"
                    disabled={isLoading}
                    className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                    {isLoading ? (
                        <div className="flex items-center justify-center">
                            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                            Creating...
                        </div>
                    ) : (
                        "Create team"
                    )}
                </button>
            </div>
        </form>
    );
}
