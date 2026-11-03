//! PloyBall game engine and Glicko-2 rating.
//!
//! Pure Rust with no Internet Computer dependencies, so the same crate can be
//! used by the backend canister, native tests and the browser WASM build in `crates/engine-wasm`.
//!
//! The rules are a port of `frontend/lib/game.ts` (v1); team ratings are
//! Glicko-2 (see `rating`).

pub mod engine;
pub mod pack;
pub mod penalty;
pub mod planning;
pub mod rating;

pub use engine::*;
pub use penalty::*;
pub use planning::*;
