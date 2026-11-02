//! Teams: one per user, names unique across every chain (case-insensitive).

use crate::auth::require_user;
use crate::state::Store;
use crate::types::*;
use candid::Principal;
use ployball_engine::rating::DEFAULT_RATING;
use ployball_engine::Side;

pub const NAME_MIN: usize = 3;
pub const NAME_MAX: usize = 24;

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

pub fn create_team(s: &mut Store, caller: Principal, now: Timestamp, name: String, country: u16) -> Res<TeamView> {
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
        elo: DEFAULT_RATING,
        created_at: now,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goals_for: 0,
        goals_against: 0,
        active_game: None,
        outgoing_request: None,
    };
    s.put_team(team);
    s.team_names.insert(key, id);
    user.team_id = Some(id);
    s.put_user(user.clone());
    s.emit(now, EventKind::TeamCreated { team_id: id, user_id: user.id, name });
    Ok(team_view(s, id).expect("team just created"))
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
        elo: t.elo,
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

/// Teams ordered by ELO (then fewer games, then older). A full scan is fine
/// for a PoC; a sorted index can replace it when the pool grows.
pub fn leaderboard(s: &Store, offset: u64, limit: u64) -> Vec<TeamView> {
    let mut teams: Vec<Team> = s.teams.values().map(|t| t.0).collect();
    teams.sort_by(|a, b| b.elo.cmp(&a.elo).then(b.wins.cmp(&a.wins)).then(a.id.cmp(&b.id)));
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
            (t.elo, t.wins, std::cmp::Reverse(t.id)) > (me.elo, me.wins, std::cmp::Reverse(me.id))
        })
        .count() as u64;
    Some(ahead + 1)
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
