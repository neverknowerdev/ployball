//! Team ratings: Glicko-2 via the `skillratings` crate, on the familiar
//! 1500 scale.
//!
//! Every team has a rating, a rating deviation (RD: how unsure the rating is)
//! and a volatility (how erratic its results are). New teams start at
//! 1500 ± 350 and settle in a handful of games; RD grows again while a team
//! is idle. Each finished game is rated as its own rating period, the way
//! Lichess does it, so there are no batch jobs.
//!
//! Only the result counts (win, draw, loss), not the goal margin: Glicko has
//! no notion of margin.

use serde::{Deserialize, Serialize};
use skillratings::glicko2::{expected_score, glicko2, Glicko2Config, Glicko2Rating};
use skillratings::Outcomes;

pub const DEFAULT_RATING: f64 = 1500.0;
pub const DEFAULT_DEVIATION: f64 = 350.0;
pub const DEFAULT_VOLATILITY: f64 = 0.06;
/// RD never grows past the starting value.
pub const MAX_DEVIATION: f64 = 350.0;
/// RD never drops below this, so a veteran's rating can still move.
pub const MIN_DEVIATION: f64 = 30.0;
/// Teams above this RD are provisional (same threshold as Lichess).
pub const PROVISIONAL_DEVIATION: f64 = 110.0;
/// System constant limiting how fast volatility changes. Glickman suggests
/// 0.3 to 1.2; lower is more conservative.
pub const TAU: f64 = 0.5;
/// Length of an idle rating period, for RD growth between games.
pub const RATING_PERIOD_NS: u64 = 24 * 60 * 60 * 1_000_000_000;

/// Glicko-2 scale factor between the 1500 scale and the internal one.
const SCALE: f64 = 173.7178;
const MIN_VOLATILITY: f64 = 0.01;
const MAX_VOLATILITY: f64 = 0.2;
const MAX_RATING: f64 = 5000.0;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "candid", derive(candid::CandidType))]
pub struct Rating {
    pub rating: f64,
    pub deviation: f64,
    pub volatility: f64,
}

impl Default for Rating {
    fn default() -> Self {
        Rating { rating: DEFAULT_RATING, deviation: DEFAULT_DEVIATION, volatility: DEFAULT_VOLATILITY }
    }
}

impl Rating {
    /// Whole-number rating for display, sorting and lobby filters.
    pub fn display(&self) -> u64 {
        self.rating.round().max(0.0) as u64
    }

    /// Whole-number RD for display ("1620 ± 40").
    pub fn deviation_display(&self) -> u64 {
        self.deviation.round().max(0.0) as u64
    }

    pub fn is_provisional(&self) -> bool {
        self.deviation > PROVISIONAL_DEVIATION
    }

    /// Clamps every field into a sane, finite range. The volatility solver
    /// in Glicko-2 loops until it converges, so it must never see NaN or
    /// infinities; anything non-finite falls back to the default.
    pub fn sanitized(self) -> Rating {
        let d = Rating::default();
        let pick = |v: f64, fallback: f64, lo: f64, hi: f64| if v.is_finite() { v.clamp(lo, hi) } else { fallback };
        Rating {
            rating: pick(self.rating, d.rating, 0.0, MAX_RATING),
            deviation: pick(self.deviation, d.deviation, MIN_DEVIATION, MAX_DEVIATION),
            volatility: pick(self.volatility, d.volatility, MIN_VOLATILITY, MAX_VOLATILITY),
        }
    }

    /// RD after `idle_ns` without games: φ' = √(φ² + n·σ²) for n idle
    /// periods (the closed form of applying Glicko-2's decay n times),
    /// capped at the starting RD.
    pub fn decayed(self, idle_ns: u64) -> Rating {
        let r = self.sanitized();
        let periods = idle_ns as f64 / RATING_PERIOD_NS as f64;
        let phi = r.deviation / SCALE;
        let phi = (phi * phi + periods * r.volatility * r.volatility).sqrt();
        Rating { deviation: (phi * SCALE).clamp(MIN_DEVIATION, MAX_DEVIATION), ..r }
    }

    fn to_lib(self) -> Glicko2Rating {
        Glicko2Rating { rating: self.rating, deviation: self.deviation, volatility: self.volatility }
    }

    fn from_lib(r: Glicko2Rating) -> Rating {
        Rating { rating: r.rating, deviation: r.deviation, volatility: r.volatility }.sanitized()
    }
}

fn config() -> Glicko2Config {
    Glicko2Config { tau: TAU, ..Glicko2Config::new() }
}

/// New ratings after a game between `r1` and `r2`. The winner is the side
/// with more goals; equal goals is a draw. Both ratings should already be
/// decayed to the time of the game.
pub fn rate_game(r1: Rating, r2: Rating, goals1: u8, goals2: u8) -> (Rating, Rating) {
    let outcome = match goals1.cmp(&goals2) {
        core::cmp::Ordering::Greater => Outcomes::WIN,
        core::cmp::Ordering::Less => Outcomes::LOSS,
        core::cmp::Ordering::Equal => Outcomes::DRAW,
    };
    let (a, b) = glicko2(&r1.sanitized().to_lib(), &r2.sanitized().to_lib(), &outcome, &config());
    (Rating::from_lib(a), Rating::from_lib(b))
}

/// Chance that `r1` beats `r2` (a draw counts as half), from 0 to 1.
pub fn win_probability(r1: Rating, r2: Rating) -> f64 {
    expected_score(&r1.sanitized().to_lib(), &r2.sanitized().to_lib()).0
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = RATING_PERIOD_NS;

    fn r(rating: f64, deviation: f64) -> Rating {
        Rating { rating, deviation, volatility: DEFAULT_VOLATILITY }
    }

    fn close(a: f64, b: f64, eps: f64) -> bool {
        (a - b).abs() < eps
    }

    #[test]
    fn new_team_defaults() {
        let t = Rating::default();
        assert_eq!((t.display(), t.deviation_display()), (1500, 350));
        assert!(t.is_provisional());
    }

    #[test]
    fn equal_new_teams_win_moves_symmetrically() {
        let (a, b) = rate_game(Rating::default(), Rating::default(), 1, 0);
        assert!(a.rating > 1500.0 && b.rating < 1500.0);
        assert!(close(a.rating - 1500.0, 1500.0 - b.rating, 1e-6));
        // Both teams are less unsure after a game.
        assert!(a.deviation < 350.0 && b.deviation < 350.0);
    }

    #[test]
    fn glickman_paper_example_matches() {
        // Single-game version of the example in Glickman's Glicko-2 paper
        // (player 1500 ± 200 beats 1400 ± 30), checked against the crate.
        let (a, _) = rate_game(r(1500.0, 200.0), r(1400.0, 30.0), 1, 0);
        assert!(a.rating > 1500.0 && a.rating < 1600.0, "{a:?}");
        assert!(a.deviation < 200.0);
    }

    #[test]
    fn newcomer_beating_veteran_moves_the_newcomer_far_more() {
        let (newbie, vet) = rate_game(r(1500.0, 350.0), r(1500.0, 50.0), 1, 0);
        let gained = newbie.rating - 1500.0;
        let lost = 1500.0 - vet.rating;
        assert!(gained > 150.0, "newcomer gained {gained}");
        assert!(lost > 0.0 && lost < 10.0, "veteran lost {lost}");
    }

    #[test]
    fn veterans_move_little() {
        let (a, b) = rate_game(r(1500.0, 50.0), r(1500.0, 50.0), 2, 1);
        assert!(close(a.rating - 1500.0, 7.3, 0.2), "{a:?}");
        assert!(close(1500.0 - b.rating, 7.3, 0.2), "{b:?}");
    }

    #[test]
    fn goal_margin_does_not_matter() {
        let base = (r(1600.0, 120.0), r(1450.0, 80.0));
        assert_eq!(rate_game(base.0, base.1, 1, 0), rate_game(base.0, base.1, 7, 0));
        assert_eq!(rate_game(base.0, base.1, 2, 2), rate_game(base.0, base.1, 0, 0));
    }

    #[test]
    fn draw_moves_toward_each_other() {
        let (strong, weak) = rate_game(r(1700.0, 80.0), r(1400.0, 80.0), 1, 1);
        assert!(strong.rating < 1700.0 && weak.rating > 1400.0);
        let (a, b) = rate_game(r(1500.0, 80.0), r(1500.0, 80.0), 0, 0);
        assert!(close(a.rating, 1500.0, 1e-9) && close(b.rating, 1500.0, 1e-9));
    }

    #[test]
    fn upset_pays_more_than_expected_win() {
        let (fav_win, _) = rate_game(r(1700.0, 80.0), r(1400.0, 80.0), 1, 0);
        let (_, dog_win) = rate_game(r(1700.0, 80.0), r(1400.0, 80.0), 0, 1);
        assert!(dog_win.rating - 1400.0 > 3.0 * (fav_win.rating - 1700.0));
    }

    #[test]
    fn ratings_stay_near_zero_sum_between_settled_teams() {
        // The old Elo port created points out of nothing on every game
        // between unequal teams. With equal RD, Glicko-2 is zero-sum.
        let (a, b) = rate_game(r(1650.0, 60.0), r(1500.0, 60.0), 0, 1);
        assert!(close((a.rating - 1650.0) + (b.rating - 1500.0), 0.0, 1e-6));
    }

    #[test]
    fn win_probability_is_sensible() {
        assert!(close(win_probability(Rating::default(), Rating::default()), 0.5, 1e-9));
        let p = win_probability(r(1700.0, 50.0), r(1500.0, 50.0));
        assert!(p > 0.7 && p < 0.8, "{p}");
        assert!(close(p + win_probability(r(1500.0, 50.0), r(1700.0, 50.0)), 1.0, 1e-9));
    }

    #[test]
    fn idle_teams_get_less_certain_up_to_the_cap() {
        let vet = r(1800.0, 50.0);
        assert_eq!(vet.decayed(0), vet);
        let month = vet.decayed(30 * DAY);
        assert!(month.deviation > 50.0 && month.deviation < 110.0, "{month:?}");
        assert_eq!(month.rating, 1800.0);
        assert_eq!(vet.decayed(100_000 * DAY).deviation, MAX_DEVIATION);
    }

    #[test]
    fn one_idle_period_matches_the_crate() {
        let vet = r(1800.0, 50.0);
        let lib = skillratings::glicko2::decay_deviation(&vet.to_lib());
        assert!(close(vet.decayed(DAY).deviation, lib.deviation, 1e-9));
    }

    #[test]
    fn provisional_threshold() {
        assert!(r(1500.0, 111.0).is_provisional());
        assert!(!r(1500.0, 110.0).is_provisional());
    }

    #[test]
    fn non_finite_input_is_sanitized() {
        let bad = Rating { rating: f64::NAN, deviation: f64::INFINITY, volatility: -1.0 };
        let s = bad.sanitized();
        assert_eq!((s.rating, s.deviation, s.volatility), (DEFAULT_RATING, DEFAULT_DEVIATION, MIN_VOLATILITY));
        let (a, b) = rate_game(bad, Rating::default(), 1, 0);
        assert!(a.rating.is_finite() && b.rating.is_finite());
    }

    #[test]
    fn settles_toward_true_strength() {
        // A newcomer who keeps beating 1700-rated veterans climbs past them
        // within ten games.
        let mut t = Rating::default();
        for _ in 0..10 {
            t = rate_game(t, r(1700.0, 50.0), 1, 0).0;
        }
        assert!(t.rating > 1700.0, "{t:?}");
        // One who wins half of 20 games against them ends near 1700 and is
        // no longer provisional.
        let mut t = Rating::default();
        for i in 0..20u8 {
            t = rate_game(t, r(1700.0, 50.0), i % 2, (i + 1) % 2).0;
        }
        assert!(close(t.rating, 1700.0, 60.0), "{t:?}");
        assert!(!t.is_provisional(), "{t:?}");
    }
}
