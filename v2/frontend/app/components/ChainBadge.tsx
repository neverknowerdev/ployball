import { chainBadge } from '@/lib/chains';

/** Small pill naming the chain a team's player signed up from. */
export function ChainBadge({ chain, className = '' }: { chain: string; className?: string }) {
  // Email and passkey accounts have no chain: show nothing rather than an "Email" pill.
  if (!chain) return null;
  const b = chainBadge(chain);
  return (
    <span className={`inline-block align-middle whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${b.className} ${className}`} title={`Plays from ${b.label}`}>
      {b.label}
    </span>
  );
}
