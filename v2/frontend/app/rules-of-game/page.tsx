'use client';

// The rules now live on How to play, folded away under "All rules".
// Old links to /rules-of-game/ land there with the rules open.

import { useEffect } from 'react';

export default function RulesOfGame() {
    useEffect(() => {
        window.location.replace('/how-to-play/#rules');
    }, []);
    return (
        <main className="min-h-screen flex items-center justify-center p-6 text-white">
            <a href="/how-to-play/#rules" className="underline">The rules are on How to play</a>
        </main>
    );
}
