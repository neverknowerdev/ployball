//! Bot-vs-bot games: every move legal, every game finished, and each level
//! clearly stronger than the one below. `cargo test -p ployball_bot --release
//! -- --ignored` runs the long version (500 games per pair).

use ployball_bot::{arena, Level};

#[test]
fn every_game_finishes_with_legal_moves() {
    for a in Level::ALL {
        for b in Level::ALL {
            arena::matchup(a, b, 4, 11);
        }
    }
}

#[test]
fn medium_beats_easy() {
    let m = arena::matchup(Level::Medium, Level::Easy, 60, 2);
    assert!(m.share() >= 0.8, "Medium vs Easy: {m:?}");
}

#[test]
fn hard_beats_medium() {
    let m = arena::matchup(Level::Hard, Level::Medium, 40, 3);
    assert!(m.share() >= 0.6, "Hard vs Medium: {m:?}");
}

#[test]
#[ignore]
fn long_arena() {
    let me = arena::matchup(Level::Medium, Level::Easy, 500, 100);
    let hm = arena::matchup(Level::Hard, Level::Medium, 500, 200);
    println!("Medium vs Easy {me:?} share {:.2}\nHard vs Medium {hm:?} share {:.2}", me.share(), hm.share());
    assert!(me.share() >= 0.85);
    assert!(hm.share() >= 0.65);
}
