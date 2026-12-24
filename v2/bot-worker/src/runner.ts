import { DurableObject } from 'cloudflare:workers';
import type { Backend, BotTurn } from './bindings/backend';
import { connect } from './canister';
import { loadEngine } from './engine';
import { IDLE_MS, isIdle, nextDelayMs, plan, type Action } from './logic';

export interface Env {
  BOT_RUNNER: DurableObjectNamespace<BotRunner>;
  CANISTER_ID: string;
  IC_HOST?: string;
  BOT_KEY?: string;
}

export interface Status {
  running: boolean;
  lastTickAt: string | null;
  gamesSeen: number;
  lastError: { at: string; message: string } | null;
}

type Saved = Omit<Status, 'running'>;
type Engine = Awaited<ReturnType<typeof loadEngine>>;

/** A canister call that hasn't answered by now is given up and retried. */
const CALL_TIMEOUT_MS = 60_000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('canister call timed out')), CALL_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** The single instance that polls the canister while bot games are active. */
export class BotRunner extends DurableObject<Env> {
  private backend: Backend | null = null;
  private ticking = false;
  private failures = 0;
  /** Calls under way, and calls that succeeded for turns still listed. */
  private inFlight = new Set<string>();
  private done = new Set<string>();
  private saved: Saved = { lastTickAt: null, gamesSeen: 0, lastError: null };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.saved = (await ctx.storage.get<Saved>('status')) ?? this.saved;
    });
  }

  /**
   * Starts the loop unless it is running. A browser's `hint` keeps polling for
   * the whole idle window, since its game may only just be starting; the cron
   * polls once and carries on only if there are games.
   */
  async wake(source: 'hint' | 'cron'): Promise<void> {
    const running = this.ticking || (await this.ctx.storage.getAlarm()) !== null;
    const idleSince = source === 'hint' ? Date.now() : Date.now() - IDLE_MS;
    if (running) {
      // A hint that lands during the cron's single poll still gets its window.
      const since = (await this.ctx.storage.get<number>('idleSince')) ?? 0;
      if (source === 'hint' && isIdle(since, Date.now())) await this.ctx.storage.put('idleSince', idleSince);
      return;
    }
    await this.ctx.storage.put('idleSince', idleSince);
    await this.ctx.storage.setAlarm(Date.now());
  }

  async status(): Promise<Status> {
    const running = this.ticking || (await this.ctx.storage.getAlarm()) !== null;
    return { running, ...this.saved };
  }

  async alarm(): Promise<void> {
    this.ticking = true;
    let keepGoing = true;
    try {
      keepGoing = await this.tick();
    } catch (e) {
      this.failures++;
      this.fail('tick', e);
      keepGoing = !isIdle((await this.ctx.storage.get<number>('idleSince')) ?? 0, Date.now());
    } finally {
      if (keepGoing) await this.ctx.storage.setAlarm(Date.now() + nextDelayMs(this.failures));
      else await this.save();
      this.ticking = false;
    }
  }

  /** One poll. Returns whether to schedule another. */
  private async tick(): Promise<boolean> {
    const engine = await loadEngine();
    this.backend ??= connect(this.env);
    const res = await withTimeout(this.backend.bot_turns());
    if (res.__kind__ === 'Err') throw new Error(`bot_turns: ${res.Err}`);
    const turns = res.Ok;
    this.failures = 0;

    const now = Date.now();
    this.saved.lastTickAt = new Date(now).toISOString();
    if (turns.length !== this.saved.gamesSeen) {
      this.saved.gamesSeen = turns.length;
      await this.save();
    }

    // Forget finished calls for turns the canister no longer lists.
    const listed = new Set(turns.flatMap((t) => [`commit:${t.game_id}:${t.turn}`, `claim:${t.game_id}:${t.turn}`]));
    for (const key of this.done) if (!listed.has(key)) this.done.delete(key);

    const actions = plan(
      turns,
      now,
      (t) => engine.seed(t.game_id, t.turn, t.side),
      new Set([...this.inFlight, ...this.done]),
      (t, e) => this.fail(`game ${t.game_id}`, e),
    );
    // Not awaited: a slow or failing call must not hold up other games.
    for (const action of actions) void this.run(engine, action);

    if (turns.length > 0) {
      await this.ctx.storage.put('idleSince', now);
      return true;
    }
    return !isIdle((await this.ctx.storage.get<number>('idleSince')) ?? 0, now);
  }

  private async run(engine: Engine, action: Action<BotTurn>): Promise<void> {
    const t = action.turn;
    this.inFlight.add(action.key);
    try {
      const backend = this.backend!;
      const res =
        action.kind === 'claim'
          ? await withTimeout(backend.bot_claim_timeout_win(t.game_id))
          : await withTimeout(
              backend.bot_commit_moves(t.game_id, t.turn, engine.moves(t.board, t.side, t.level, action.seed)),
            );
      if (res.__kind__ === 'Err') throw new Error(res.Err);
      this.done.add(action.key);
    } catch (e) {
      this.fail(`${action.kind} game ${t.game_id} turn ${t.turn}`, e);
      await this.save();
    } finally {
      this.inFlight.delete(action.key);
    }
  }

  private fail(what: string, e: unknown): void {
    const text = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    console.error(`${what}: ${text}`);
    this.saved.lastError = { at: new Date().toISOString(), message: `${what}: ${text}` };
  }

  private async save(): Promise<void> {
    await this.ctx.storage.put('status', this.saved);
  }
}
