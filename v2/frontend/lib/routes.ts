// The site is a static export, so a game page is one file that reads the id
// from the query string: /game/?id=42.
export const gameUrl = (id: bigint | number) => `/game/?id=${id}`;

// Challenge links are one static page too: /challenge/?code=abcde23456.
export const challengePath = (code: string) => `/challenge/?code=${encodeURIComponent(code)}`;
export const challengeUrl = (code: string) => `${window.location.origin}${challengePath(code)}`;
