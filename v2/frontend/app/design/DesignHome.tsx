"use client";

// Static copy of the home page look with sample data, for the design preview.
// The real page is app/page.tsx; this one has no session, wallet or backend.

import type { ReactNode } from "react";
import { HeaderAccountMenu } from "../components/auth";

const ROWS = [
  { rank: 1, name: "Red Comets", elo: 1412, flag: "🇵🇹" },
  { rank: 2, name: "FC Lisbon Owls", elo: 1240, flag: "🇵🇹" },
  { rank: 3, name: "Night Strikers", elo: 1181, flag: "🇧🇷" },
  { rank: 4, name: "Blue Harbour", elo: 1120, flag: "🇬🇧" },
];

export function DesignHome({
  signedIn,
  onSignIn,
  onAccount,
  onSignOut,
  menuOpen,
  children,
}: {
  signedIn: boolean;
  onSignIn?: () => void;
  onAccount?: () => void;
  onSignOut?: () => void;
  menuOpen?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="w-full flex flex-col items-center p-4 font-sans mini-app-theme relative">
      <div className="absolute top-4 right-4 z-20">
        {signedIn ? (
          <HeaderAccountMenu key={String(menuOpen)} label="FC Lisbon Owls" defaultOpen={menuOpen} onAccount={onAccount} onSignOut={onSignOut} />
        ) : (
          <button onClick={onSignIn} className="bg-black text-white px-4 py-2 rounded-lg hover:bg-gray-800 transition-colors font-semibold">Sign in</button>
        )}
      </div>

      <div className="w-full flex justify-center items-center">
        <div className="flex flex-col items-center w-[200px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo2.png" alt="PloyBall Logo" className="h-42 w-full" />
        </div>
      </div>

      <div className="w-full max-w-md flex justify-end mb-3">
        <span className="text-sm text-gray-300 underline">How to Play?</span>
      </div>

      <div className="w-full max-w-md">
        {signedIn ? (
          <div className="w-full max-w-md mb-6 bg-white rounded-lg shadow-sm border border-gray-200">
            <div className="p-4">
              <h3 className="mb-3 text-sm font-semibold text-gray-700 uppercase tracking-wide">Your Team</h3>
              <div className="flex items-start gap-4">
                <div className="h-16 w-16 bg-yellow-400 rounded-lg border-2 border-black flex items-center justify-center">
                  <div className="text-black text-lg font-bold">FC</div>
                </div>
                <div className="flex-1">
                  <div className="flex justify-between items-start mb-2">
                    <h2 className="text-xl font-bold text-black">FC Lisbon Owls</h2>
                    <span className="text-sm font-semibold text-white bg-blue-600 px-2 py-1 rounded-md">Rating 1,240</span>
                  </div>
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-sm text-gray-700 truncate max-w-[180px]">owls@mail.com</span>
                    <div className="text-xs text-gray-600 bg-gray-100 px-2 py-1 rounded flex items-center gap-1">🇵🇹 <span className="rounded-full px-1.5 py-0.5 text-[10px] font-bold bg-[#0052ff] text-white">Base</span></div>
                  </div>
                  <div className="text-sm text-black">34 matches played · 19W 6D 9L · 12 days old</div>
                </div>
              </div>
            </div>
            <div className="px-4 py-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
              <span>Signed in with passkey</span>
              <button onClick={onAccount} className="text-blue-600 hover:underline">Manage sign-in</button>
            </div>
          </div>
        ) : (
          <div className="w-full max-w-md mb-6 bg-white rounded-lg shadow-sm border border-gray-200">
            <div className="p-6 text-center">
              <h3 className="mb-3 text-sm font-semibold text-gray-700 uppercase tracking-wide">Your Team</h3>
              <p className="text-sm text-gray-500 mb-4">Sign in with a wallet or email to view your team</p>
              <button onClick={onSignIn} className="bg-black text-white px-6 py-2 rounded-lg hover:bg-gray-800 transition-colors font-semibold">Sign in</button>
            </div>
          </div>
        )}

        <div className="flex justify-center mb-6">
          {signedIn ? (
            <button className="px-8 text-base py-3 rounded-lg font-medium bg-green-600 text-white hover:bg-green-700">Play Now</button>
          ) : (
            <div className="flex flex-col items-center">
              <button disabled className="px-8 text-base py-3 rounded-lg font-medium bg-gray-400 text-gray-200 cursor-not-allowed">Play Now</button>
              <p className="text-xs text-gray-300 mt-2">Sign in to play</p>
            </div>
          )}
        </div>

        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-700 uppercase tracking-wide">Leaderboard</h3>
          <ul className="divide-y divide-gray-100">
            {ROWS.map((r) => (
              <li key={r.rank} className={`flex items-center gap-3 py-2 text-sm text-black ${signedIn && r.rank === 2 ? "bg-yellow-50 -mx-2 px-2 rounded" : ""}`}>
                <span className="w-5 text-gray-500">{r.rank}</span>
                <span>{r.flag}</span>
                <span className="flex-1 font-medium">{r.name}</span>
                <span className="text-gray-600">{r.elo.toLocaleString("en-US")}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {children}
      <div className="w-full max-w-md mt-6 text-center text-xs text-gray-500">v design preview</div>
    </div>
  );
}
