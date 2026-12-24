//! Prints win rates between the bot levels.
//!
//! `cargo run --release -p ployball_bot --example arena -- [games]`

use ployball_bot::{arena, Level};

fn main() {
    let games: u32 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(200);
    println!("{games} games per pair, sides and formations alternating, {} turns each", arena::TURNS);
    println!("{:<8} {:<8} {:>5} {:>5} {:>5} {:>7}  goals", "A", "B", "A won", "draw", "B won", "A share");
    for (a, b) in [(Level::Medium, Level::Easy), (Level::Hard, Level::Medium), (Level::Hard, Level::Easy), (Level::Easy, Level::Easy)] {
        let t = std::time::Instant::now();
        let m = arena::matchup(a, b, games, 1);
        println!(
            "{:<8} {:<8} {:>5} {:>5} {:>5} {:>6.0}%  {:.2}-{:.2}  ({:.1}s)",
            a.name(), b.name(), m.wins, m.draws, m.losses, m.share() * 100.0,
            m.goals_for as f64 / games as f64, m.goals_against as f64 / games as f64, t.elapsed().as_secs_f64()
        );
    }
}
