// The bot runner as a plain Node process, for a local network and the CI
// end-to-end tests: the same decisions (`plan`) and engine as the Worker,
// without Durable Objects. Never used in production.
//
//   CANISTER_ID=... IC_HOST=http://localhost:8000 BOT_KEY=... npm run local
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connect } from './canister';
import init, { botMoves, botSeed } from './engine-pkg/engine.js';
import { nextDelayMs, plan } from './logic';

const env = { CANISTER_ID: process.env.CANISTER_ID ?? '', IC_HOST: process.env.IC_HOST, BOT_KEY: process.env.BOT_KEY };
await init({ module_or_path: readFileSync(fileURLToPath(new URL('./engine-pkg/engine_bg.wasm', import.meta.url))) });
const backend = connect(env);
const busy = new Set<string>();
const done = new Set<string>();
let failures = 0;

for (;;) {
  try {
    const res = await backend.bot_turns();
    if (res.__kind__ === 'Err') throw new Error(`bot_turns: ${res.Err}`);
    failures = 0;
    const listed = new Set(res.Ok.flatMap((t) => [`commit:${t.game_id}:${t.turn}`, `claim:${t.game_id}:${t.turn}`]));
    for (const k of done) if (!listed.has(k)) done.delete(k);
    for (const a of plan(res.Ok, Date.now(), (t) => botSeed(t.game_id, t.turn, t.side), new Set([...busy, ...done]))) {
      busy.add(a.key);
      const t = a.turn;
      const call = a.kind === 'claim' ? backend.bot_claim_timeout_win(t.game_id) : backend.bot_commit_moves(t.game_id, t.turn, botMoves(t.board, t.side, t.level, a.seed));
      call
        .then((r) => {
          if (r.__kind__ === 'Err') throw new Error(r.Err);
          done.add(a.key);
          console.log(`${a.kind} game ${t.game_id} turn ${t.turn}`);
        })
        .catch((e) => console.error(`${a.key}: ${e instanceof Error ? e.message : e}`))
        .finally(() => busy.delete(a.key));
    }
  } catch (e) {
    failures++;
    console.error(String(e instanceof Error ? e.message : e).split("\n").slice(0, 4).join(" "));
  }
  await new Promise((r) => setTimeout(r, nextDelayMs(failures)));
}
