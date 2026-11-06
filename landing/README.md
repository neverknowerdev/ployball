# PloyBall landing page

The landing page served from Cloudflare Pages at https://ployball.fun.
No build step: `index.html` + `assets/`.

## Layout

One responsive page: full-width colour bands (brown hero, then white and green
in turn), each with a centred 1180px column that stacks to one column on phones.
The pixel font `ployball-font` is used for all text.

Sections: hero, five feature rows (football × chess, simultaneous turns,
onchain randomness, mobile, rating + sign-in), our story, coming next, social and play.

## Media

`assets/media/*.mp4` are short muted loops cut from recordings of real matches
on preview.ployball.fun, each with a `.webp` poster. They autoplay only while on
screen, and show controls instead when the visitor has reduced motion on.
To recut a clip (H.264, no audio):

```sh
ffmpeg -ss <start> -t <seconds> -i match.webm -an -vf "crop=1088:900:0:0,scale=760:-2,fps=30" \
  -c:v libx264 -preset slow -crf 27 -pix_fmt yuv420p -movflags +faststart assets/media/clip.mp4
```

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
