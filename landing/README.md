# PloyBall landing page

Static copy of the Wix landing page (https://advocatstupak.wixsite.com/chessfootball,
built when the game was called TactiBall), served from Cloudflare Pages at https://ployball.fun.
The logo (`assets/logo-ployball-*.webp`) was redrawn as "PloyBall" on the same pixel grid as the original.

No build step, no Wix scripts: `index.html` + `assets/`.

## Layout

The page keeps Wix's two fixed layouts so it renders the same as the original:

| Layout  | Shown at       | Design canvas | Scaling                                  |
|---------|----------------|---------------|------------------------------------------|
| desktop | 768px and up   | 1440px wide   | 1:1 at 1440px and wider, scaled down below |
| mobile  | below 768px    | 320px wide    | fills the screen width (up to 1.5x)      |

Every element is absolutely placed with `--x/--y/--w/--h` in design pixels, and
`--u` turns a design pixel into a real length. To move or resize something,
edit those numbers on the element in the matching layout (`.d` or `.m`).

Fonts: `ployball-font` is the pixel font uploaded to the Wix site; `forum`
is the Wix default paragraph font (kept because it sets the line spacing).

## Run locally

```sh
cd landing && python3 -m http.server 8080
```

## Cloudflare Pages

Create a Pages project connected to this repo with:

- Production branch: `main`
- Root directory: `landing`
- Build command: *(empty)*
- Build output directory: `.`

Then add `ployball.fun` and `www.ployball.fun` as custom domains on the
project (this replaces the root A / www records that point to Wix).

Or deploy by hand: `npx wrangler pages deploy landing --project-name ployball-landing`.
