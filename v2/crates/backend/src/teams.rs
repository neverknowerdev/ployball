//! Teams: one per user, names unique across every chain (case-insensitive).

use crate::auth::require_user;
use crate::state::Store;
use crate::types::*;
use candid::Principal;
use ployball_engine::rating::Rating;
use ployball_engine::{Side, FORMATIONS};

pub const NAME_MIN: usize = 3;
pub const NAME_MAX: usize = 24;
/// Size of the kit colour palette; the frontend owns the actual colours.
pub const TEAM_COLORS: u8 = 12;

fn check_color(color: Option<u8>) -> Res<()> {
    match color {
        Some(c) if c >= TEAM_COLORS => Err(format!("team colour must be below {TEAM_COLORS}")),
        _ => Ok(()),
    }
}

fn check_formation(formation: Option<u8>) -> Res<()> {
    match formation {
        Some(f) if f >= FORMATIONS => Err(format!("formation must be below {FORMATIONS}")),
        _ => Ok(()),
    }
}

pub fn clean_name(name: &str) -> Res<String> {
    let collapsed = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let len = collapsed.chars().count();
    if !(NAME_MIN..=NAME_MAX).contains(&len) {
        return Err(format!("team name must be {NAME_MIN}-{NAME_MAX} characters"));
    }
    if !collapsed.chars().all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '\'')) {
        return Err("team name may use letters, numbers, spaces and - _ . '".into());
    }
    Ok(collapsed)
}

pub fn create_team(s: &mut Store, caller: Principal, now: Timestamp, name: String, country: u16, color: Option<u8>, formation: Option<u8>) -> Res<TeamView> {
    check_color(color)?;
    check_formation(formation)?;
    let mut user = require_user(s, &caller, now)?;
    if user.team_id.is_some() {
        return Err("you already have a team".into());
    }
    let name = clean_name(&name)?;
    let key = name.to_lowercase();
    if s.team_names.contains_key(&key) {
        return Err("this team name is taken".into());
    }
    let id = s.update_meta(|m| {
        let id = m.next_team_id;
        m.next_team_id += 1;
        id
    });
    let team = Team {
        id,
        owner: user.id,
        name: name.clone(),
        country,
        rating: Rating::default().display(),
        created_at: now,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goals_for: 0,
        goals_against: 0,
        active_game: None,
        outgoing_request: None,
        glicko: None,
        rated_at: None,
        color,
        formation,
        month: None,
        bot_level: None,
    };
    s.put_team(team);
    s.team_names.insert(key, id);
    user.team_id = Some(id);
    s.put_user(user.clone());
    s.emit(now, EventKind::TeamCreated { team_id: id, user_id: user.id, name });
    Ok(team_view(s, id).expect("team just created"))
}

pub fn set_color(s: &mut Store, caller: Principal, now: Timestamp, color: u8) -> Res<TeamView> {
    check_color(Some(color))?;
    let user = require_user(s, &caller, now)?;
    let id = user.team_id.ok_or("you have no team")?;
    let mut team = s.team(id).ok_or("team not found")?;
    team.color = Some(color);
    s.put_team(team);
    Ok(team_view(s, id).expect("team exists"))
}

pub fn set_formation(s: &mut Store, caller: Principal, now: Timestamp, formation: u8) -> Res<TeamView> {
    check_formation(Some(formation))?;
    let user = require_user(s, &caller, now)?;
    let id = user.team_id.ok_or("you have no team")?;
    let mut team = s.team(id).ok_or("team not found")?;
    team.formation = Some(formation);
    s.put_team(team);
    Ok(team_view(s, id).expect("team exists"))
}

/// Renames the caller's team. Only the team record and the name index change;
/// finished games keep the name they were played under (`GameTeam.name`).
pub fn rename_team(s: &mut Store, caller: Principal, now: Timestamp, name: String) -> Res<TeamView> {
    let user = require_user(s, &caller, now)?;
    let team_id = user.team_id.ok_or_else(|| "you don't have a team".to_string())?;
    let mut team = s.team(team_id).ok_or_else(|| "you don't have a team".to_string())?;
    let name = clean_name(&name)?;
    if name == team.name {
        return Err("this is already your team name".into());
    }
    let key = name.to_lowercase();
    // The same team may change only the capitalisation of its own name.
    if s.team_names.get(&key).is_some_and(|id| id != team_id) {
        return Err("this team name is taken".into());
    }
    s.team_names.remove(&team.name.to_lowercase());
    s.team_names.insert(key, team_id);
    team.name = name;
    s.put_team(team);
    Ok(team_view(s, team_id).expect("team just renamed"))
}

pub fn view_of(s: &Store, t: &Team) -> TeamView {
    let owner = s.user(t.owner);
    TeamView {
        id: t.id,
        name: t.name.clone(),
        country: t.country,
        rating: t.rating,
        rating_deviation: t.glicko.unwrap_or_default().deviation_display(),
        provisional: t.glicko.unwrap_or_default().is_provisional(),
        home_chain: owner.as_ref().map(|u| u.home_chain.clone()).unwrap_or_default(),
        verified_human: owner.map(|u| !u.verifications.is_empty()).unwrap_or(false),
        games: t.games,
        wins: t.wins,
        draws: t.draws,
        losses: t.losses,
        goals_for: t.goals_for,
        goals_against: t.goals_against,
        active_game: t.active_game,
        created_at: t.created_at,
        form: form(s, t.id),
        color: t.color,
        formation: t.formation,
        bot_level: t.bot_level,
    }
}

pub const FORM_GAMES: usize = 5;

/// Last finished games of a team, newest first. Abandoned games don't count.
pub fn form(s: &Store, team_id: TeamId) -> Vec<Outcome> {
    s.team_games
        .range((team_id, 0)..=(team_id, u64::MAX))
        .map(|e| e.key().1)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .filter_map(|id| s.game(id))
        .filter(|g| !matches!(g.status, GameStatus::Active | GameStatus::Abandoned))
        .take(FORM_GAMES)
        .map(|g| {
            let side = if g.team1.team_id == team_id { Side::Team1 } else { Side::Team2 };
            match g.winner {
                None => Outcome::Draw,
                Some(w) if w == side => Outcome::Win,
                Some(_) => Outcome::Loss,
            }
        })
        .collect()
}

/// The team of the user who signed in with this EVM address, if any.
pub fn by_wallet(s: &Store, address: &str) -> Res<Option<TeamView>> {
    let address = crate::eth::normalize_address(address)?.to_lowercase();
    let team = s
        .identities
        .get(&crate::auth::evm_identity(&address))
        .and_then(|user_id| s.user(user_id))
        .and_then(|u| u.team_id)
        .and_then(|id| team_view(s, id));
    Ok(team)
}

pub fn team_view(s: &Store, id: TeamId) -> Option<TeamView> {
    s.team(id).map(|t| view_of(s, &t))
}

/// A team is ranked once its rating has settled (no "?", RD at most 110)
/// and it played a rated game in the last `RANKED_ACTIVE_DAYS`. Unplayed,
/// still-settling and idle teams keep their rating but get no place, so one
/// lucky win, never playing or stopping playing can't hold a spot.
pub const RANKED_ACTIVE_DAYS: u64 = 30;

pub fn is_ranked(t: &Team, now: Timestamp) -> bool {
    is_settled(t, now) && is_active(t, now)
}

/// Rating settled as of now: RD grows while a team is idle.
pub fn is_settled(t: &Team, now: Timestamp) -> bool {
    t.glicko.is_some() && !t.rating_at(now).is_provisional()
}

/// A rated game in the last `RANKED_ACTIVE_DAYS`.
pub fn is_active(t: &Team, now: Timestamp) -> bool {
    t.rated_at.is_some_and(|at| now.saturating_sub(at) <= RANKED_ACTIVE_DAYS * 86_400 * 1_000_000_000)
}

/// Settled and active only: the strict board.
pub const RANKED: BoardFilter = BoardFilter { settled_only: true, active_only: true };

fn passes(t: &Team, now: Timestamp, f: BoardFilter) -> bool {
    // Bots are never on a board.
    t.bot_level.is_none() && (!f.settled_only || is_settled(t, now)) && (!f.active_only || is_active(t, now))
}

type BoardKey = (bool, std::cmp::Reverse<u64>, std::cmp::Reverse<u64>, std::cmp::Reverse<u64>, u64, u64, TeamId);

/// Board order: teams that have played come first, then rating, then the
/// record (more wins, more draws, fewer losses), then the surer rating
/// (lower RD as of now), then the older team.
fn board_key(t: &Team, now: Timestamp) -> BoardKey {
    use std::cmp::Reverse;
    (t.games == 0, Reverse(t.rating), Reverse(t.wins), Reverse(t.draws), t.losses, t.rating_at(now).deviation_display(), t.id)
}

/// The all-time board: teams that pass `filter`, in board order, each
/// marked settled/active. A full scan is fine for a PoC; a sorted index can
/// replace it when the pool grows.
pub fn leaderboard(s: &Store, now: Timestamp, filter: BoardFilter, offset: u64, limit: u64) -> TeamBoard {
    let mut teams: Vec<Team> = s.teams.values().map(|t| t.0).filter(|t| passes(t, now, filter)).collect();
    teams.sort_by_key(|t| board_key(t, now));
    let entries = teams
        .iter()
        .enumerate()
        .skip(offset as usize)
        .take(limit.min(100) as usize)
        .map(|(i, t)| BoardEntry { team: view_of(s, t), rank: i as u64 + 1, settled: is_settled(t, now), active: is_active(t, now) })
        .collect();
    TeamBoard { total: teams.len() as u64, entries }
}

/// 1-based place on the board with `filter` (same order as `leaderboard`);
/// `None` for an unknown team or one the filter leaves out.
pub fn rank(s: &Store, now: Timestamp, filter: BoardFilter, team_id: TeamId) -> Option<u64> {
    let me = s.team(team_id)?;
    if !passes(&me, now, filter) {
        return None;
    }
    let key = board_key(&me, now);
    let ahead = s.teams.values().filter(|t| passes(&t.0, now, filter) && board_key(&t.0, now) < key).count() as u64;
    Some(ahead + 1)
}

/// Rated games a team needs in a month to appear on the monthly board.
pub const MONTHLY_MIN_GAMES: u32 = 5;

/// `yyyymm` of a timestamp (UTC).
pub fn month_of(now: Timestamp) -> u32 {
    // Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
    let z = (now / (86_400 * 1_000_000_000)) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y * 100 + m) as u32
}

/// This month's stats of a team (zero if it hasn't played a rated game yet).
pub fn month_stats(t: &Team, now: Timestamp) -> MonthStats {
    let month = month_of(now);
    t.month.filter(|m| m.month == month).unwrap_or(MonthStats { month, ..Default::default() })
}

/// Adds one rated game to the team's month. `settled` is whether the team's
/// rating had settled before the game; only then does the change count.
pub fn record_month(t: &mut Team, now: Timestamp, outcome: Outcome, settled: bool, before: u64, after: u64) {
    let mut m = month_stats(t, now);
    m.games += 1;
    match outcome {
        Outcome::Win => m.wins += 1,
        Outcome::Draw => m.draws += 1,
        Outcome::Loss => m.losses += 1,
    }
    if settled {
        m.gain += after as i64 - before as i64;
    }
    t.month = Some(m);
}

type MonthKey = (std::cmp::Reverse<i64>, std::cmp::Reverse<u32>, std::cmp::Reverse<u32>, u32, std::cmp::Reverse<u32>, std::cmp::Reverse<u64>, TeamId);

/// Monthly order: rating gained, then this month's record (more wins, more
/// draws, fewer losses), then more games, then rating, then older team.
fn month_key(t: &Team, m: &MonthStats) -> MonthKey {
    use std::cmp::Reverse;
    (Reverse(m.gain), Reverse(m.wins), Reverse(m.draws), m.losses, Reverse(m.games), Reverse(t.rating), t.id)
}

fn monthly_rows(s: &Store, now: Timestamp) -> Vec<(Team, MonthStats)> {
    let mut rows: Vec<(Team, MonthStats)> = s
        .teams
        .values()
        .map(|t| {
            let m = month_stats(&t.0, now);
            (t.0, m)
        })
        .filter(|(t, m)| m.games >= MONTHLY_MIN_GAMES && t.bot_level.is_none())
        .collect();
    rows.sort_by_key(|(t, m)| month_key(t, m));
    rows
}

pub fn monthly_leaderboard(s: &Store, now: Timestamp, offset: u64, limit: u64) -> MonthlyBoard {
    let rows = monthly_rows(s, now);
    MonthlyBoard {
        month: month_of(now),
        min_games: MONTHLY_MIN_GAMES,
        total: rows.len() as u64,
        entries: rows
            .iter()
            .skip(offset as usize)
            .take(limit.min(100) as usize)
            .map(|(t, m)| MonthlyEntry { team: view_of(s, t), games: m.games, wins: m.wins, draws: m.draws, losses: m.losses, gain: m.gain })
            .collect(),
    }
}

pub fn monthly_standing(s: &Store, now: Timestamp, team_id: TeamId) -> Option<MonthlyStanding> {
    let me = s.team(team_id)?;
    let m = month_stats(&me, now);
    let rank = (m.games >= MONTHLY_MIN_GAMES && me.bot_level.is_none()).then(|| {
        let key = month_key(&me, &m);
        let ahead = s
            .teams
            .values()
            .filter(|t| {
                let o = month_stats(&t.0, now);
                o.games >= MONTHLY_MIN_GAMES && t.0.bot_level.is_none() && month_key(&t.0, &o) < key
            })
            .count() as u64;
        ahead + 1
    });
    Some(MonthlyStanding { rank, games: m.games, wins: m.wins, draws: m.draws, losses: m.losses, gain: m.gain })
}

/// Whether a team name can be used, for the live check in the name fields.
/// `Yours` means the name (in any capitalisation) already belongs to the
/// caller's own team. The real check stays in create/rename.
pub fn name_status(s: &Store, caller: &Principal, now: Timestamp, name: &str) -> TeamNameStatus {
    let name = match clean_name(name) {
        Ok(n) => n,
        Err(e) => return TeamNameStatus::Invalid(e),
    };
    let mine = crate::auth::session_user(s, caller, now).and_then(|(_, u)| u.team_id);
    match s.team_names.get(&name.to_lowercase()) {
        None => TeamNameStatus::Free,
        Some(id) if Some(id) == mine => TeamNameStatus::Yours,
        Some(_) => TeamNameStatus::Taken,
    }
}

pub fn search(s: &Store, query: &str, limit: u64) -> Vec<TeamView> {
    let q = query.trim().to_lowercase();
    let limit = limit.min(50) as usize;
    if q.is_empty() {
        // No query: every team (ranked or not) by rating, for the invite picker.
        let mut teams: Vec<Team> = s.teams.values().map(|t| t.0).filter(|t| t.bot_level.is_none()).collect();
        teams.sort_by_key(|t| board_key(t, 0)); // order only; RD as of the last game is fine here
        return teams.iter().take(limit).map(|t| view_of(s, t)).collect();
    }
    let mut hits: Vec<TeamView> = s
        .team_names
        .iter()
        .filter(|e| e.key().contains(&q))
        .filter_map(|e| team_view(s, e.value()))
        .filter(|t| t.bot_level.is_none())
        .collect();
    hits.sort_by_key(|t| (!t.name.to_lowercase().starts_with(&q), t.name.len()));
    hits.truncate(limit);
    hits
}

/// Puts every team that has no Glicko-2 state yet (teams from before the
/// switch, whose `elo` is on the old ×100 Elo scale) at the 1500 start.
/// Runs on every upgrade; it is a no-op once all teams are converted.
pub fn reset_unrated_ratings(s: &mut Store) {
    let start = Rating::default().display();
    let stale: Vec<Team> = s.teams.iter().map(|e| e.value().0).filter(|t| t.glicko.is_none() && t.rating != start).collect();
    for mut t in stale {
        t.rating = start;
        s.put_team(t);
    }
    // Games in progress across the switch hold the old ×100 snapshot in
    // `rating_before`; put them on the new scale so their record isn't mixed.
    let legacy: Vec<Game> = s
        .active_games
        .iter()
        .filter_map(|e| s.game(*e.key()))
        .filter(|g| g.team1.glicko2.is_none() || g.team2.glicko2.is_none())
        .collect();
    for mut g in legacy {
        for gt in [&mut g.team1, &mut g.team2] {
            gt.rating_before = s.team(gt.team_id).map(|t| t.rating).unwrap_or(start);
            gt.glicko2 = Some(true);
        }
        s.put_game(g);
    }
}
