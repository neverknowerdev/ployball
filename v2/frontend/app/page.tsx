"use client";

import {
  useMiniKit,
  useAuthenticate,
  useAddFrame,
} from "@coinbase/onchainkit/minikit";
import {
  Name,
  Identity,
  Address,
  Avatar,
  EthBalance,
} from "@coinbase/onchainkit/identity";
import {
  ConnectWallet,
  Wallet,
  WalletDropdown,
  WalletDropdownDisconnect,
} from "@coinbase/onchainkit/wallet";
import { useEffect, useMemo, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CreateTeamModal } from "./components/CreateTeamModal";
import { clearPracticeTeam } from "@/lib/practiceTeam";
import { OpenLobbyCard, useMyLobby } from "./components/lobby/OpenLobbyCard";
import { PlayModal } from "./components/play/PlayModal";
import { HUB, PlayNavProvider, pathFor, viewFromLocation, type PlayView } from "./components/play/nav";
import { useAuthFlow, type FlowDone } from "./components/AuthFlow";
import { HeaderAccountMenu } from "./components/auth";
import { getName } from "@coinbase/onchainkit/identity";
import { base } from 'viem/chains';
import { toast, ToastContainer } from "react-toastify";
import 'react-toastify/dist/ReactToastify.css';
import React from "react";
import { Leaderboard } from './components/Leaderboard';
import { GlobalStats } from './components/GlobalStats';
import { api, errorText, ok } from '@/lib/backend';
import { gameUrl } from '@/lib/routes';
import { useSession } from './session';
import { SettingsModal } from './components/SettingsModal';
import { TeamCard } from './components/TeamCard';
import { usePitchTheme } from '@/lib/pitchTheme';

export default function App() {
  const { setFrameReady, isFrameReady, context } = useMiniKit();
  const [frameAdded, setFrameAdded] = useState(false);
  const { address, isConnected, team: teamInfo, teamLoading: loading, session, email, ensureSignedIn, signOut, refresh, error: sessionError } = useSession();
  const { openSignIn } = useAuthFlow();
  const router = useRouter();
  const signedIn = isConnected || Boolean(session);
  // A connected wallet with a team counts: Play Now asks it for the sign-in signature.
  const canPlay = Boolean(session) || Boolean(isConnected && teamInfo);
  const signInDone = useCallback((kind: FlowDone) => {
    toast.success(kind === "team" ? "Team created. Let's play!" : kind === "signup" ? "Account created. Now create your team!" : kind === "add" ? "Added to your account." : kind === "merge" ? "Accounts joined." : "Signed in.", { position: "top-center", autoClose: 3000 });
  }, []);
  const showSignIn = useCallback(() => openSignIn({ onDone: signInDone }), [openSignIn, signInDone]);
  const [isCreateTeamModalOpen, setIsCreateTeamModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [pitchTheme, setPitchTheme] = usePitchTheme();
  const saveTeam = useCallback(async ({ name, color, formation }: { name?: string; color?: number; formation?: number }) => {
    // A wallet owner who dismissed the automatic sign-in still sees their
    // team; saving asks for the signature then. Errors go back to the modal,
    // which shows them inline and stays open.
    try {
      await ensureSignedIn();
      // The name first: it is the change most likely to be refused (taken).
      if (name !== undefined) ok(await api().rename_team(name));
      if (color !== undefined) ok(await api().set_team_color(color));
      if (formation !== undefined) ok(await api().set_team_formation(formation));
      toast.success("Team settings saved", { position: "top-center", autoClose: 2000 });
    } catch (error) {
      throw new Error(errorText(error));
    } finally {
      await refresh();
    }
  }, [ensureSignedIn, refresh]);
  const [isCreatingTeam, setIsCreatingTeam] = useState(false);
  const { lobby, reload: reloadLobby } = useMyLobby();
  // The Play modal's step comes from the URL (/play/, /lobbies/, /lobby/?code=);
  // moving between steps pushes history instead of loading a page.
  const [play, setPlay] = useState<PlayView | null>(null);
  useEffect(() => {
    const sync = () => setPlay(viewFromLocation(window.location));
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const playNav = useMemo(
    () => ({
      go: (view: PlayView | null) => {
        const path = pathFor(view);
        if (path !== window.location.pathname + window.location.search) window.history.pushState(null, "", path);
        setPlay(view);
      },
    }),
    []
  );
  const [username, setUsername] = useState<string | null>(null);
  const error = sessionError;

  const addFrame = useAddFrame();

  // Fetch username from onchain identity
  const fetchUsername = useCallback(async (walletAddress: string) => {
    if (context?.user?.username) {
      setUsername(context?.user?.username);
      return;
    }

    const savedUsername = localStorage.getItem('user_basename');
    const savedAddress = localStorage.getItem('user_address');
    if (savedAddress && savedAddress === walletAddress.toLowerCase()) {
      setUsername(savedUsername);
      return;
    }

    try {
      let nameResult = await getName({ address: walletAddress as `0x${string}`, chain: base });
      // Trim .eth and .base suffixes if present
      if (nameResult && typeof nameResult === 'string') {
        nameResult = nameResult.replace(/\.eth$/i, '').replace(/\.base$/i, '');
      } else {
        // Fallback to shortened address if no name found
        nameResult = `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`;
      }
      setUsername(nameResult);
      localStorage.setItem('user_basename', nameResult);
      localStorage.setItem('user_address', walletAddress.toLowerCase());
    } catch (error) {
      console.error('Error fetching username:', error);
      setUsername(`${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`);
    }
  }, [context]);

  useEffect(() => {
    if (isConnected && address) {
      fetchUsername(address);
    } else {
      setUsername(null);
    }
  }, [isConnected, address, fetchUsername]);

  const handlePlayNow = useCallback(() => {
    if (!teamInfo) {
      // Signed in but no team yet (closed step 2): open it again.
      setIsCreateTeamModalOpen(true);
      return;
    }

    if (teamInfo.active_game !== undefined) {
      toast.error("You have an ongoing game! Please finish it first.", {
        position: "top-center",
        autoClose: 3000,
        hideProgressBar: false,
        draggable: true,
        progress: undefined,
      });
      return;
    }

    playNav.go(HUB);
  }, [teamInfo, playNav]);

  const handleCreateTeam = useCallback(async (teamName: string, countryIndex: string, colorId: number, formation: number) => {
    if (!address && !session) {
      showSignIn();
      return;
    }

    setIsCreatingTeam(true);
    try {
      const countryIndexNum = parseInt(countryIndex);
      if (isNaN(countryIndexNum) || countryIndexNum <= 0) {
        throw new Error("Invalid country selection");
      }

      // Signed in with email already, or one wallet signature starts the
      // session; the canister records the chain a wallet signed in from.
      await ensureSignedIn();
      ok(await api().create_team(teamName, countryIndexNum, colorId, formation));
      await refresh();

      toast.success(`Team "${teamName}" created successfully!`, {
        position: "top-center",
        autoClose: 3000,
        hideProgressBar: false,
        draggable: true,
        progress: undefined,
      });
      clearPracticeTeam();
      setIsCreateTeamModalOpen(false);
    } catch (error) {
      console.error("Error creating team:", error);
      toast.error("Failed to create team: " + errorText(error), {
        position: "top-center",
        autoClose: 5000,
        closeOnClick: true,
        hideProgressBar: false,
        draggable: true,
        progress: undefined,
      });
    } finally {
      setIsCreatingTeam(false);
    }
  }, [address, session, ensureSignedIn, refresh, showSignIn]);

  useEffect(() => {
    if (!isFrameReady) {
      setFrameReady();
    }
  }, [setFrameReady, isFrameReady]);


  const handleAddFrame = useCallback(async () => {
    const frameAdded = await addFrame();
    setFrameAdded(Boolean(frameAdded));
  }, [addFrame]);

  const saveFrameButton = useMemo(() => {
    if (context && !context.client.added) {
      return (
        <button
          onClick={handleAddFrame}
          className="text-[#0052FF] p-4 text-sm font-medium hover:bg-blue-50 rounded-lg transition-colors"
        >
          Save Frame
        </button>
      );
    }

    if (frameAdded) {
      return (
        <div className="flex items-center space-x-1 text-sm font-medium text-[#0052FF]">
          <span>✓ Saved</span>
        </div>
      );
    }

    return null;
  }, [context, frameAdded, handleAddFrame]);

  return (
    <PlayNavProvider value={playNav}>
    <div className="min-h-screen w-full flex flex-col items-center p-4 font-sans mini-app-theme relative">

      {/* Wallet connection - fixed to right corner */}
      <div className="absolute top-4 right-4 z-20">
        <div className="flex items-center space-x-2">
          {session && (
            <HeaderAccountMenu label={teamInfo?.name ?? "Player"} detail={email ?? (address ? `${address.slice(0, 6)}…${address.slice(-4)}` : undefined)} onAccount={() => router.push("/account/")} onTeamSettings={teamInfo ? () => setIsSettingsOpen(true) : undefined} onSignOut={() => signOut()} />
          )}
          {!session && !isConnected && (
            <button
              onClick={() => showSignIn()}
              className="bg-black text-white px-4 py-2 rounded-lg hover:bg-gray-800 transition-colors font-semibold"
            >
              Sign in
            </button>
          )}
          {isConnected && !session && (
          <Wallet className="z-10">
            <ConnectWallet
              className="bg-black text-white px-4 py-2 rounded-lg hover:bg-gray-800 transition-colors"
              disconnectedLabel="Connect Wallet"
            >
              <Name className="text-white" />
            </ConnectWallet>
            <WalletDropdown>
              <Identity className="px-4 pt-3 pb-2" hasCopyAddressOnClick>
                <Avatar />
                <Name />
                <Address />
                <EthBalance />
              </Identity>
              <WalletDropdownDisconnect />
            </WalletDropdown>
          </Wallet>
          )}
        </div>
      </div>

      {/* Logo - centered on page */}
      <div className="w-full flex justify-center items-center">
        <div className="flex flex-col items-center w-[200px]">
          <img src="/logo2.png" alt="PloyBall Logo" className="h-42 w-full" />
        </div>
      </div>

      {/* How to Play link */}
      <div className="w-full max-w-md flex justify-end mb-3">
        <Link
          href="/how-to-play/"
          className="flex items-center gap-1 text-sm text-gray-300 hover:text-white underline transition-colors"
        >
          <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-3a1 1 0 00-.867.5 1 1 0 11-1.731-1A3 3 0 0113 8a3.001 3.001 0 01-2 2.83V11a1 1 0 11-2 0v-1a1 1 0 011-1 1 1 0 100-2zm0 8a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
          </svg>
          How to Play?
        </Link>
      </div>

      {/* Main content */}
      <div className="w-full max-w-md">
        {/* Active Game Warning */}
        {teamInfo && teamInfo.active_game !== undefined && (
          <div className="w-full max-w-md mb-4 bg-yellow-500 text-yellow-900 rounded-lg shadow-sm border border-yellow-600">
            <div className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                  </svg>
                  <span className="font-medium">
                    You have an ongoing game! Please return to it immediately.
                  </span>
                </div>
                <a
                  href={gameUrl(teamInfo.active_game)}
                  className="bg-yellow-600 hover:bg-yellow-700 text-white px-4 py-2 rounded-lg font-medium transition-colors text-sm"
                >
                  Return
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Team info section */}
        {signedIn ? (
          <div className="w-full max-w-md mb-6 bg-white rounded-lg shadow-sm border border-gray-200">
            {loading ? (
              <div className="p-4 text-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-2"></div>
                <p className="text-sm text-gray-600">Loading team information...</p>
              </div>
            ) : error ? (
              <div className="p-4 text-center">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Your Team</h3>
                </div>
                <p className="text-red-500 text-sm mb-3">{error}</p>
                <button
                  onClick={() => refresh()}
                  className="bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors text-sm"
                >
                  Retry
                </button>
              </div>
            ) : teamInfo ? (
              <TeamCard
                team={teamInfo}
                onSettings={() => setIsSettingsOpen(true)}
              />
            ) : (
              <div className="p-4 text-center">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">Your Team</h3>
                </div>
                <div className="text-gray-500 mb-4">
                  <p className="text-sm">{session ? "No team on your account yet" : "No team found for this wallet address"}</p>
                  <p className="text-xs mt-1">{session ? "Create a team to get started." : "Create a team to get started. Your wallet signs one message to sign in; no transaction or gas."}</p>
                </div>
                <button
                  onClick={() => setIsCreateTeamModalOpen(true)}
                  className="bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 transition-colors text-sm"
                >
                  Create Team
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="w-full max-w-md mb-6 bg-white rounded-lg shadow-sm border border-gray-200" data-testid="new-player-card">
            <div className="p-5">
              <span className="inline-block text-xs font-bold tracking-wide text-green-700 bg-green-100 rounded-full px-2 py-0.5">NEW HERE?</span>
              <h3 className="text-xl font-bold mt-2">Football meets chess</h3>
              <p className="text-sm text-gray-600 mt-1">Both coaches plan their 6 players at the same time. Moves are revealed together. Outsmart, then score.</p>
              <div className="grid grid-cols-3 gap-2 mt-3 text-center text-xs text-slate-700">
                <div className="bg-slate-100 rounded-lg py-2"><b className="block text-lg">1</b>Plan moves</div>
                <div className="bg-slate-100 rounded-lg py-2"><b className="block text-lg">2</b>Reveal together</div>
                <div className="bg-slate-100 rounded-lg py-2"><b className="block text-lg">3</b>Win the clash</div>
              </div>
              <Link href="/learn/?lesson=1" data-testid="home-learn" className="mt-4 block text-center bg-green-600 hover:bg-green-700 text-white font-bold rounded-lg py-3">Learn to play · 5 short lessons</Link>
              <Link href="/practice/" data-testid="home-practice" className="mt-2 block text-center border-2 border-black text-black hover:bg-gray-50 font-bold rounded-lg py-2.5">Practice vs bot · no sign-up</Link>
              <div className="mt-4 pt-4 border-t border-gray-100 text-center">
                <p className="text-sm text-gray-600 mb-2">Ready for real opponents?</p>
                <button
                  onClick={() => showSignIn()}
                  className="bg-black text-white px-6 py-2 rounded-lg hover:bg-gray-800 transition-colors font-semibold"
                >
                  Sign in
                </button>
              </div>
            </div>
          </div>
        )}

        {/* The team's open lobby: waiting, opponent joined, or unlisted */}
        <OpenLobbyCard lobby={lobby} onChange={reloadLobby} />

        {/* Primary actions next to team block */}
        <div className="w-full max-w-md mt-2 mb-2">
          <div className="flex justify-center mb-6">
            {teamInfo && teamInfo.active_game !== undefined ? (
              <a
                href={gameUrl(teamInfo.active_game)}
                className="px-8 text-base py-3 bg-yellow-600 text-white rounded-lg hover:bg-yellow-700 transition-colors font-medium"
              >
                Return to Game
              </a>
            ) : (
              <div className="flex flex-col items-center">
                <button
                  onClick={handlePlayNow}
                  disabled={!canPlay}
                  title={canPlay ? undefined : "Sign in to play"}
                  className={`px-8 text-base py-3 rounded-lg transition-colors font-medium ${canPlay ? "bg-green-600 text-white hover:bg-green-700" : "bg-gray-400 text-gray-200 cursor-not-allowed"}`}
                >
                  Play Now
                </button>
                {!canPlay && <p className="text-xs text-gray-300 mt-2">Sign in to play</p>}
                <a href="/live/" className="mt-3 inline-flex items-center gap-2 rounded-full bg-black/40 px-3 py-1.5 text-sm text-white hover:bg-black/60">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
                  Watch live games
                </a>
              </div>
            )}
          </div>
          {/* <div className="flex items-center justify-between mt-2">
            <div className="text-sm text-gray-700">🔥 32 players online now</div>
            <button className="text-sm text-gray-600 hover:text-gray-800">Share to Feed</button>
          </div> */}
        </div>


        {/* Global game stats */}
        <GlobalStats className="mb-2" />

        {/* Leaderboard preview */}
        <Leaderboard
          limit={50}
          userTeam={teamInfo}
        />
      </div>

      {/* Team settings (also opened from the account menu) */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        teamName={teamInfo?.name}
        teamColor={teamInfo?.color}
        teamFormation={teamInfo?.formation}
        onSaveTeam={teamInfo ? saveTeam : undefined}
        theme={pitchTheme}
        onTheme={setPitchTheme}
      />
      <CreateTeamModal
        isOpen={isCreateTeamModalOpen}
        onClose={() => setIsCreateTeamModalOpen(false)}
        onSubmit={handleCreateTeam}
        isLoading={isCreatingTeam}
        defaultTeamName={username ? `${username}'s team` : undefined}
      />

      {/* Build version, set by CI at build time */}
      <div className="w-full max-w-md mt-6 text-center text-xs text-white/70">
        v{process.env.NEXT_PUBLIC_APP_VERSION || "dev"}
      </div>

      {/* Toast notifications container */}
      <ToastContainer
        position="top-center"
        autoClose={5000}
        hideProgressBar={false}
        newestOnTop={false}
        closeOnClick
        rtl={false}
        pauseOnFocusLoss
        draggable
        pauseOnHover
      />
      <PlayModal view={play} lobby={lobby} reload={reloadLobby} />
    </div>
    </PlayNavProvider>
  );
}
