// The site is a static export, so a game page is one file that reads the id
// from the query string: /game/?id=42.
export const gameUrl = (id: bigint | number) => `/game/?id=${id}`;

// Lobby links are one static page too: /lobby/?code=abcde23456.
export const lobbyPath = (code: string) => `/lobby/?code=${encodeURIComponent(code)}`;
export const lobbyUrl = (code: string) => `${window.location.origin}${lobbyPath(code)}`;
