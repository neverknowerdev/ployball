# ployball-bot

The Cloudflare Worker that plays the bot opponents. The canister stays the
referee; the Worker only reads the bot games and sends the bot's moves, using
the same Rust bot as practice games (`../crates/bot`, built to WASM).

## How it works

- One Durable Object, `BotRunner`, runs an alarm loop: every 1.5 s it calls
  `bot_turns`, commits moves for turns where the bot has finished "thinking"
  (Easy 2-4 s, Medium 3-6 s, Hard 4-8 s after the turn started, fixed by the
  turn's seed, never later than 5 s before the deadline) and claims the win
  where `claimable`. It stops after 2 minutes without a bot game.
- `POST /wake` starts the loop (no auth; ignored while it runs). The frontend
  calls it when a bot game starts or the player moves.
- A cron trigger every minute polls once, and keeps going if there are games,
  in case a wake was missed.
- `GET /health` returns `{ running, lastTickAt, gamesSeen, lastError }`.
- CORS allows `https://play.ployball.fun`, `https://preview.ployball.fun` and
  `http://localhost:3000` (`src/http.ts`).

## Configuration

| Name | Kind | Value |
| --- | --- | --- |
| `CANISTER_ID` | var | backend canister, set per environment in `wrangler.jsonc` |
| `IC_HOST` | var | default `https://icp-api.io` |
| `BOT_KEY` | secret | Ed25519 secret key: base64 of the 32-byte seed (what `npm run keygen` prints), or a PKCS#8 `PRIVATE KEY` PEM |

## Build and test

Needs Node 22, and for the engine the Rust toolchain described in
`../scripts/build-engine-wasm.sh` (wasm32 target and `wasm-bindgen-cli`).

```sh
npm ci
npm test            # unit tests; no network or WASM needed
npm run typecheck   # builds the engine and canister bindings, then tsc
npm run build       # bundles for prod into dist/ without deploying
```

`npm run engine` runs `../scripts/build-engine-wasm.sh` (which writes
`../frontend/lib/engine/pkg`) and copies the package to `src/engine-pkg/`.
`npm run bindings` generates `src/bindings/` from the backend's Candid file.
Both are git-ignored. Wrangler compiles the imported `.wasm` to a
`WebAssembly.Module`, which `src/engine.ts` passes to wasm-bindgen's `init`.

For local runs, put `BOT_KEY=...` in `.dev.vars.preview` (git-ignored) and run
`npm run dev`. That talks to the **preview** canister.

## Deploy

```sh
npx wrangler login
npm run deploy:preview   # worker ployball-bot-preview
npm run deploy:prod      # worker ployball-bot
```

The Worker is not deployed by CI.

## Admin setup

Do this for `preview` first, then production. The backend with the bot
endpoints must be deployed there already (see `../DEPLOY.md`). Use a separate
key for each. Run the `icp` commands from `v2/`, with an identity that is a
controller or admin of the backend; `-e production` is the Worker's `prod`.

1. Make a key. It prints the principal and the secret and writes nothing to disk.
   Don't commit the secret.

   ```sh
   cd v2/bot-worker && npm run keygen
   ```

2. Deploy the Worker, then give it the secret (paste it at the prompt):

   ```sh
   npm run deploy:prod
   npx wrangler secret put BOT_KEY --env prod      # --env preview for preview
   ```

3. Register the principal. `bot_keys` replaces the whole list:

   ```sh
   cd ..
   icp canister call backend admin_update_settings \
     '(record { bot_keys = opt vec { principal "<principal>" } })' -e production
   ```

4. Create the three bots: `admin_create_bot(level, color, formation)`. Level is
   0 Easy, 1 Medium, 2 Hard; colour is 0-11 and formation 0-3 (0 = 2-2-1,
   1 = 3-1-1, 2 = 1-3-1, 3 = 2-1-2), and `null` keeps the default. Calling it
   again for a level changes that bot's colour and formation.

   ```sh
   icp canister call backend admin_create_bot '(0 : nat8, null, null)' -e production
   icp canister call backend admin_create_bot '(1 : nat8, null, null)' -e production
   icp canister call backend admin_create_bot '(2 : nat8, null, null)' -e production
   # with a colour and formation: '(2 : nat8, opt (3 : nat8), opt (2 : nat8))'
   ```

5. Point the frontend at the Worker: set `NEXT_PUBLIC_BOT_WORKER_URL` to its
   URL (for example `https://ployball-bot.<account>.workers.dev`) where the
   frontend is built for that environment. The app posts to `<url>/wake`.
   The release workflow reads it from the repository variables
   `BOT_WORKER_URL_PREVIEW` and `BOT_WORKER_URL_PROD`. Without it the bot
   still plays, found by the per-minute cron, just slower to start.

## Local runner

`npm run local` runs the same decisions and engine as a plain Node loop, with
`CANISTER_ID`, `IC_HOST` and `BOT_KEY` from the environment. CI uses it for
the bot end-to-end test against the local network; production uses the Worker.

6. Check: `curl <url>/health`, then start a bot game. `lastError` says what is
   wrong, e.g. `bot worker only` means the key isn't in `bot_keys`.
