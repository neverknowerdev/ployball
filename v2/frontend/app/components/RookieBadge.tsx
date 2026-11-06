// Small "Rookie" chip shown next to a team name while its rating is still
// provisional (settling). It has its own light background, so it reads on both
// the light cards and the dark Play modal.

export function RookieBadge({ team, className = '' }: { team: { provisional: boolean }; className?: string }) {
    if (!team.provisional) return null;
    return (
        <span
            className={`inline-flex shrink-0 items-center rounded-md bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wide text-amber-950 ${className}`}
            title="New team: the rating is still settling"
            data-testid="rookie-badge"
        >
            Rookie
        </span>
    );
}
