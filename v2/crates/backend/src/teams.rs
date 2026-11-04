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

/// Teams ordered by rating (then fewer games, then older). A full scan is fine
/// for a PoC; a sorted index can replace it when the pool grows.
pub fn leaderboard(s: &Store, offset: u64, limit: u64) -> Vec<TeamView> {
    let mut teams: Vec<Team> = s.teams.values().map(|t| t.0).collect();
    teams.sort_by(|a, b| b.rating.cmp(&a.rating).then(b.wins.cmp(&a.wins)).then(a.id.cmp(&b.id)));
    teams.iter().skip(offset as usize).take(limit.min(100) as usize).map(|t| view_of(s, t)).collect()
}

/// 1-based place on the leaderboard (same order as `leaderboard`).
pub fn rank(s: &Store, team_id: TeamId) -> Option<u64> {
    let me = s.team(team_id)?;
    let ahead = s
        .teams
        .values()
        .filter(|t| {
            let t = &t.0;
            (t.rating, t.wins, std::cmp::Reverse(t.id)) > (me.rating, me.wins, std::cmp::Reverse(me.id))
        })
        .count() as u64;
    Some(ahead + 1)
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
        return leaderboard(s, 0, limit as u64);
    }
    let mut hits: Vec<TeamView> = s
        .team_names
        .iter()
        .filter(|e| e.key().contains(&q))
        .filter_map(|e| team_view(s, e.value()))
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
