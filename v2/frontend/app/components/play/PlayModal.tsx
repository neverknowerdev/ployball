'use client';

// The Play modal: whichever step the URL names, over the home page.

import type { Lobby } from '@/lib/backend';
import { BrowseLobbies } from './BrowseLobbies';
import { CreateLobby } from './CreateLobby';
import { LiveGames } from './LiveGames';
import { LobbyRoom } from './LobbyRoom';
import { PlayHub } from './PlayHub';
import type { PlayView } from './nav';

export function PlayModal({ view, lobby, reload }: { view: PlayView | null; lobby: Lobby | null; reload: () => void }) {
    if (!view) return null;
    switch (view.kind) {
        case 'hub':
            return <PlayHub lobby={lobby} reload={reload} />;
        case 'browse':
            return <BrowseLobbies />;
        case 'create':
            return <CreateLobby />;
        case 'live':
            return <LiveGames />;
        case 'lobby':
            return <LobbyRoom key={view.code} code={view.code} />;
    }
}
