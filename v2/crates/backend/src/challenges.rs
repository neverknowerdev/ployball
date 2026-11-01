//! Share-link challenges ("open challenge rooms"): a host team publishes a
//! short unguessable code; the first eligible team to accept starts a game.

use crate::auth::require_user;
use crate::games;
use crate::lobby::check_policy;
use crate::state::{Store, Stored};
use crate::teams::team_view;
use crate::types::*;
use candid::Principal;

pub const CODE_LEN: usize = 10;
const ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
/// Challenges stay open for a day.
pub const TTL_SECS: u64 = DAY_SECS;
/// Finished records are kept this long past their expiry so a host's polling
/// and a guest reopening the link still see what happened.
const KEEP_SECS: u64 = DAY_SECS;

fn normalize(code: &str) -> Option<String> {
    let c = code.trim().to_lowercase();
    (c.len() == CODE_LEN && c.bytes().all(|b| ALPHABET.contains(&b))).then_some(c)
}

fn encode(bytes: &[u8]) -> String {
    bytes.iter().take(CODE_LEN).map(|b| ALPHABET[(b & 31) as usize] as char).collect()
}

/// Status as of `now`: an open challenge past its deadline reads as expired.
fn effective(c: &Challenge, now: Timestamp) -> ChallengeStatus {
    if c.status == ChallengeStatus::Open && c.expires_at <= now {
        ChallengeStatus::Expired
    } else {
        c.status
    }
}

fn view(s: &Store, c: &Challenge, now: Timestamp) -> Option<ChallengeView> {
    Some(ChallengeView {
        code: c.code.clone(),
        host: team_view(s, c.host_team)?,
        min_elo: c.min_elo,
        public: c.public,
        created_at: c.created_at,
        expires_at: c.expires_at,
        status: effective(c, now),
        game_id: c.game_id,
    })
}

fn finish(s: &mut Store, mut c: Challenge, status: ChallengeStatus) {
    c.status = status;
    if s.challenge_by_team.get(&c.host_team).as_deref() == Some(c.code.as_str()) {
        s.challenge_by_team.remove(&c.host_team);
    }
    s.challenges.insert(c.code.clone(), Stored(c));
}

/// Cancels the team's open challenge, if any. Called whenever a team enters a game.
pub fn cancel_for_team(s: &mut Store, team: TeamId) {
    if let Some(code) = s.challenge_by_team.get(&team) {
        match s.challenges.get(&code) {
            Some(c) if c.0.status == ChallengeStatus::Open => finish(s, c.0, ChallengeStatus::Cancelled),
            _ => {
                s.challenge_by_team.remove(&team);
            }
        }
    }
}

/// `random` is fresh `raw_rand` output (32 bytes); the code uses the first
/// bytes that don't collide with an existing code.
pub fn create(s: &mut Store, caller: Principal, now: Timestamp, opts: ChallengeOpts, random: &[u8]) -> Res<ChallengeView> {
    let user = require_user(s, &caller, now)?;
    check_policy(s, &user, GameMode::Invite)?;
    let mine = user.team_id.and_then(|id| s.team(id)).ok_or("create a team first")?;
    if mine.active_game.is_some() {
        return Err("finish your current game first".into());
    }
    let code = random
        .chunks_exact(CODE_LEN)
        .map(encode)
        .find(|c| !s.challenges.contains_key(c))
        .ok_or("could not allocate a challenge code, try again")?;
    cancel_for_team(s, mine.id);
    // A challenge is an invitation: it replaces a pending direct request and quick-match wait.
    if let Some(r) = mine.outgoing_request {
        crate::lobby::close_request(s, now, r, "replaced");
    }
    s.queue.remove(&mine.id);
    let c = Challenge {
        code: code.clone(),
        host_team: mine.id,
        min_elo: opts.min_elo.filter(|e| *e > 0),
        public: opts.public,
        created_at: now,
        expires_at: now + TTL_SECS * SECOND,
        status: ChallengeStatus::Open,
        game_id: None,
    };
    s.challenges.insert(code.clone(), Stored(c.clone()));
    s.challenge_by_team.insert(mine.id, code);
    Ok(view(s, &c, now).expect("team exists"))
}

pub fn get(s: &Store, code: &str, now: Timestamp) -> Option<ChallengeView> {
    let c = s.challenges.get(&normalize(code)?)?.0;
    view(s, &c, now)
}

/// The team's open challenge, for the lobby.
pub fn of_team(s: &Store, team: TeamId, now: Timestamp) -> Option<ChallengeView> {
    let c = s.challenges.get(&s.challenge_by_team.get(&team)?)?.0;
    (effective(&c, now) == ChallengeStatus::Open).then(|| view(s, &c, now)).flatten()
}

/// Public, open, unexpired challenges, newest first.
pub fn open_public(s: &Store, now: Timestamp, limit: u64) -> Vec<ChallengeView> {
    let mut v: Vec<Challenge> = s.challenges.values().map(|c| c.0).filter(|c| c.public && effective(c, now) == ChallengeStatus::Open).collect();
    v.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(a.code.cmp(&b.code)));
    v.iter().take(limit.min(50) as usize).filter_map(|c| view(s, c, now)).collect()
}

pub fn accept(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<GameId> {
    let user = require_user(s, &caller, now)?;
    check_policy(s, &user, GameMode::Invite)?;
    let mine = user.team_id.and_then(|id| s.team(id)).ok_or("create a team first")?;
    let c = normalize(code).and_then(|k| s.challenges.get(&k)).ok_or("challenge not found")?.0;
    match effective(&c, now) {
        ChallengeStatus::Open => {}
        ChallengeStatus::Accepted => return Err("this challenge was already accepted".into()),
        ChallengeStatus::Cancelled => return Err("this challenge was cancelled".into()),
        ChallengeStatus::Expired => return Err("this challenge expired".into()),
    }
    if c.host_team == mine.id {
        return Err("you cannot accept your own challenge".into());
    }
    if let Some(min) = c.min_elo {
        if mine.elo < min {
            return Err(format!("this challenge needs ELO {min} or more"));
        }
    }
    let host = s.team(c.host_team).ok_or("host team not found")?;
    if host.active_game.is_some() || mine.active_game.is_some() {
        return Err(if mine.active_game.is_some() { "finish your current game first" } else { "the host is playing right now" }.into());
    }
    if let Some(own) = mine.outgoing_request {
        crate::lobby::close_request(s, now, own, "started another game");
    }
    // start_game cancels both teams' open challenges (including this one); record the result afterwards.
    let game_id = games::start_game(s, now, host.id, mine.id, GameMode::Invite);
    let mut done = c;
    done.status = ChallengeStatus::Accepted;
    done.game_id = Some(game_id);
    s.challenges.insert(done.code.clone(), Stored(done));
    Ok(game_id)
}

pub fn cancel(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<()> {
    let user = require_user(s, &caller, now)?;
    let c = normalize(code).and_then(|k| s.challenges.get(&k)).ok_or("challenge not found")?.0;
    if user.team_id != Some(c.host_team) {
        return Err("this challenge is not yours".into());
    }
    match effective(&c, now) {
        ChallengeStatus::Open => finish(s, c, ChallengeStatus::Cancelled),
        ChallengeStatus::Expired => finish(s, c, ChallengeStatus::Expired),
        _ => {}
    }
    Ok(())
}

/// Timer job: marks overdue challenges expired and purges old records.
pub fn expire(s: &mut Store, now: Timestamp) {
    let due: Vec<Challenge> = s.challenges.values().map(|c| c.0).filter(|c| c.expires_at <= now).collect();
    for c in due {
        if c.expires_at + KEEP_SECS * SECOND <= now {
            s.challenges.remove(&c.code);
            if s.challenge_by_team.get(&c.host_team).as_deref() == Some(c.code.as_str()) {
                s.challenge_by_team.remove(&c.host_team);
            }
        } else if c.status == ChallengeStatus::Open {
            finish(s, c, ChallengeStatus::Expired);
        }
    }
}
