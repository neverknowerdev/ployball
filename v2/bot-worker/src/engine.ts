// The shared Rust bot, as WASM. Wrangler compiles the imported .wasm file to a
// `WebAssembly.Module`, which wasm-bindgen's `init` accepts.
import init, { botMoves, botSeed } from './engine-pkg/engine.js';
import wasm from './engine-pkg/engine_bg.wasm';
import type { Board, Move, Side } from './bindings/backend';

let ready: Promise<unknown> | null = null;

export async function loadEngine() {
  ready ??= init({ module_or_path: wasm }).catch((e) => {
    ready = null;
    throw e;
  });
  await ready;
  return {
    seed: (gameId: bigint, turn: number, side: Side): bigint => botSeed(gameId, turn, side),
    moves: (board: Board, side: Side, level: number, seed: bigint): Move[] => botMoves(board, side, level, seed),
  };
}
