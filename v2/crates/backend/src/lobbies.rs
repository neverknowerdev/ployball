//! Lobbies: a host team opens a lobby (public or private, optional rating range,
//! optionally for one invited team) and shares its link. A guest takes the
//! free seat; then either player asks to start and the other confirms within
//! `start_request_secs`. An unanswered request just lapses: both stay seated
//! and can ask again.
//!
//! Nothing here runs on a timer. Expiry, the Browse listing window and start
//! requests are all deadlines checked when a lobby is read; the periodic
//! cleanup only purges old records.

use crate::auth::require_user;
use crate::games;
use crate::lobby::check_policy;
use crate::state::Store;
use crate::teams::team_view;
use crate::types::*;
use candid::Principal;

pub const CODE_LEN: usize = 10;
const ALPHABET: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";
/// A lobby stays open for a day.
pub const TTL_SECS: u64 = DAY_SECS;
/// Closed, started and expired records are kept this long past their expiry,
/// so a link opened later still says what happened.
const KEEP_SECS: u64 = DAY_SECS;
const LIST_LIMIT: usize = 50;

fn normalize(code: &str) -> Option<String> {
    let c = code.trim().to_lowercase();
    (c.len() == CODE_LEN && c.bytes().all(|b| ALPHABET.contains(&b))).then_some(c)
}

fn encode(bytes: &[u8]) -> String {
    bytes.iter().take(CODE_LEN).map(|b| ALPHABET[(b & 31) as usize] as char).collect()
}

/// Status as of `now`: an open lobby past its deadline reads as expired.
pub fn effective(l: &GameLobby, now: Timestamp) -> LobbyStatus {
    if l.status == LobbyStatus::Open && l.expires_at <= now {
        LobbyStatus::Expired
    } else {
        l.status
    }
}

fn live_request(l: &GameLobby, now: Timestamp) -> Option<StartRequest> {
    l.start_request.filter(|r| r.expires_at > now && l.guest_team.is_some())
}

fn is_listed(l: &GameLobby, now: Timestamp) -> bool {
    l.public && l.guest_team.is_none() && l.invited_team.is_none() && l.listed_until > now && effective(l, now) == LobbyStatus::Open
}

fn rating_fits(l: &GameLobby, rating: u64) -> bool {
    l.min_rating.is_none_or(|m| rating >= m) && l.max_rating.is_none_or(|m| rating <= m)
}

pub fn view(s: &Store, l: &GameLobby, now: Timestamp) -> Option<LobbyView> {
    Some(LobbyView {
        code: l.code.clone(),
        host: team_view(s, l.host_team)?,
        guest: l.guest_team.and_then(|t| team_view(s, t)),
        invited: l.invited_team.and_then(|t| team_view(s, t)),
        public: l.public,
        min_rating: l.min_rating,
        max_rating: l.max_rating,
        created_at: l.created_at,
        listed_until: l.listed_until,
        expires_at: l.expires_at,
        listed: is_listed(l, now),
        status: effective(l, now),
        game_id: l.game_id,
        start_request: if effective(l, now) == LobbyStatus::Open { live_request(l, now) } else { None },
    })
}

/// Removes the host and guest index entries that point at this lobby.
fn drop_indexes(s: &mut Store, l: &GameLobby) {
    if s.lobby_by_host.get(&l.host_team).as_deref() == Some(l.code.as_str()) {
        s.lobby_by_host.remove(&l.host_team);
    }
    if let Some(g) = l.guest_team {
        if s.lobby_by_guest.get(&g).as_deref() == Some(l.code.as_str()) {
            s.lobby_by_guest.remove(&g);
        }
    }
}

fn finish(s: &mut Store, mut l: GameLobby, status: LobbyStatus) {
    drop_indexes(s, &l);
    l.status = status;
    l.start_request = None;
    s.put_lobby(l);
}

fn my_team(s: &Store, user: &User) -> Res<Team> {
    user.team_id.and_then(|id| s.team(id)).ok_or_else(|| "create a team first".to_string())
}

/// Loads an open lobby by code or explains why it can't be used.
fn open_lobby(s: &Store, code: &str, now: Timestamp) -> Res<GameLobby> {
    let l = normalize(code).and_then(|k| s.lobby(&k)).ok_or("lobby not found")?;
    match effective(&l, now) {
        LobbyStatus::Open => Ok(l),
        LobbyStatus::Started => Err("this lobby's game has already started".into()),
        LobbyStatus::Closed => Err("this lobby was closed".into()),
        LobbyStatus::Expired => Err("this lobby expired".into()),
    }
}

/// The open lobby `team` hosts, if any.
pub fn hosted_by(s: &Store, team: TeamId, now: Timestamp) -> Option<GameLobby> {
    let l = s.lobby(&s.lobby_by_host.get(&team)?)?;
    (effective(&l, now) == LobbyStatus::Open && l.host_team == team).then_some(l)
}

/// The open lobby `team` sits in as the guest, if any.
pub fn joined_by(s: &Store, team: TeamId, now: Timestamp) -> Option<GameLobby> {
    let l = s.lobby(&s.lobby_by_guest.get(&team)?)?;
    (effective(&l, now) == LobbyStatus::Open && l.guest_team == Some(team)).then_some(l)
}

/// Closes the lobby a team hosts and gives up a seat it holds elsewhere.
/// Called when the team enters a game, and before an account merge deletes
/// the team, so no lobby points at a team that no longer exists.
pub fn release_team(s: &mut Store, team: TeamId) {
    if let Some(code) = s.lobby_by_host.get(&team) {
        match s.lobby(&code) {
            Some(l) if l.status == LobbyStatus::Open => finish(s, l, LobbyStatus::Closed),
            _ => {
                s.lobby_by_host.remove(&team);
            }
        }
    }
    if let Some(code) = s.lobby_by_guest.get(&team) {
        s.lobby_by_guest.remove(&team);
        if let Some(mut l) = s.lobby(&code) {
            if l.guest_team == Some(team) && l.status == LobbyStatus::Open {
                l.guest_team = None;
                l.start_request = None;
                s.put_lobby(l);
            }
        }
    }
}

fn leave_seat(s: &mut Store, team: TeamId, now: Timestamp) {
    if let Some(mut l) = joined_by(s, team, now) {
        l.guest_team = None;
        l.start_request = None;
        s.put_lobby(l);
    }
    s.lobby_by_guest.remove(&team);
}

fn validate_opts(s: &Store, mine: &Team, opts: &LobbyOpts) -> Res<()> {
    if let (Some(min), Some(max)) = (opts.min_rating, opts.max_rating) {
        if min > max {
            return Err("the minimum rating is above the maximum".into());
        }
    }
    if let Some(t) = opts.invited_team {
        if t == mine.id {
            return Err("you cannot invite your own team".into());
        }
        match s.team(t) {
            None => return Err("the invited team does not exist".into()),
            Some(t) if t.bot_level.is_some() => return Err("bots can't be invited; use Play vs bot".into()),
            Some(_) => {}
        }
    }
    Ok(())
}

/// `random` is fresh `raw_rand` output (32 bytes); the code uses the first
/// chunk that doesn't collide with an existing code.
pub fn create(s: &mut Store, caller: Principal, now: Timestamp, opts: LobbyOpts, random: &[u8]) -> Res<LobbyView> {
    let user = require_user(s, &caller, now)?;
    check_policy(s, &user, GameMode::Invite)?;
    let mine = my_team(s, &user)?;
    if mine.active_game.is_some() {
        return Err("finish your current game first".into());
    }
    validate_opts(s, &mine, &opts)?;
    let code = random
        .chunks_exact(CODE_LEN)
        .map(encode)
        .find(|c| !s.lobbies.contains_key(c))
        .ok_or("could not allocate a lobby code, try again")?;
    // One hosted lobby per team: a new one replaces the old.
    if let Some(old) = hosted_by(s, mine.id, now) {
        finish(s, old, LobbyStatus::Closed);
    }
    let settings = s.settings();
    let l = GameLobby {
        code: code.clone(),
        host_team: mine.id,
        public: opts.public && opts.invited_team.is_none(),
        min_rating: opts.min_rating.filter(|e| *e > 0),
        max_rating: opts.max_rating,
        invited_team: opts.invited_team,
        guest_team: None,
        start_request: None,
        created_at: now,
        listed_until: now + settings.lobby_listed_secs() * SECOND,
        expires_at: now + TTL_SECS * SECOND,
        status: LobbyStatus::Open,
        game_id: None,
    };
    s.put_lobby(l.clone());
    s.lobby_by_host.insert(mine.id, code);
    Ok(view(s, &l, now).expect("team exists"))
}

pub fn get(s: &Store, code: &str, now: Timestamp) -> Option<LobbyView> {
    let l = s.lobby(&normalize(code)?)?;
    view(s, &l, now)
}

/// Public lobbies with a free seat (newest first) and the caller's invites.
/// Anyone may list; invites need a signed-in caller with a team.
pub fn list(s: &Store, caller: Principal, now: Timestamp) -> LobbyList {
    let me = require_user(s, &caller, now).ok().and_then(|u| u.team_id);
    let mut open: Vec<GameLobby> = Vec::new();
    let mut invites: Vec<GameLobby> = Vec::new();
    for l in s.lobbies.values().map(|l| l.0) {
        if effective(&l, now) != LobbyStatus::Open || Some(l.host_team) == me {
            continue;
        }
        if me.is_some() && l.invited_team == me && l.guest_team.is_none_or(|g| Some(g) == me) {
            invites.push(l);
        } else if is_listed(&l, now) {
            open.push(l);
        }
    }
    let newest = |a: &GameLobby, b: &GameLobby| b.created_at.cmp(&a.created_at).then(a.code.cmp(&b.code));
    open.sort_by(newest);
    invites.sort_by(newest);
    let views = |v: Vec<GameLobby>| v.iter().take(LIST_LIMIT).filter_map(|l| view(s, l, now)).collect();
    LobbyList { lobbies: views(open), invites: views(invites) }
}

/// Takes the free seat. Joining again is a no-op; a seat held in another
/// lobby is given up.
pub fn join(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<LobbyView> {
    let user = require_user(s, &caller, now)?;
    check_policy(s, &user, GameMode::Invite)?;
    let mine = my_team(s, &user)?;
    let mut l = open_lobby(s, code, now)?;
    if l.host_team == mine.id {
        return Err("this is your own lobby".into());
    }
    if l.guest_team == Some(mine.id) {
        return Ok(view(s, &l, now).expect("lobby teams exist"));
    }
    if l.guest_team.is_some() {
        return Err("someone already took the seat in this lobby".into());
    }
    if l.invited_team.is_some_and(|t| t != mine.id) {
        return Err("this lobby is for an invited team only".into());
    }
    if !rating_fits(&l, mine.rating) {
        return Err("your rating is outside this lobby's range".into());
    }
    if mine.active_game.is_some() {
        return Err("finish your current game first".into());
    }
    leave_seat(s, mine.id, now);
    l.guest_team = Some(mine.id);
    l.start_request = None;
    s.put_lobby(l.clone());
    s.lobby_by_guest.insert(mine.id, l.code.clone());
    Ok(view(s, &l, now).expect("lobby teams exist"))
}

/// The guest gives up the seat. The host closes the lobby instead.
pub fn leave(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<()> {
    let user = require_user(s, &caller, now)?;
    let mine = my_team(s, &user)?;
    let l = normalize(code).and_then(|k| s.lobby(&k)).ok_or("lobby not found")?;
    if l.host_team == mine.id {
        return Err("you host this lobby: close it instead".into());
    }
    // Only this lobby's seat: a stale Leave for an old lobby must not
    // release the seat the team holds somewhere else now.
    let seated_here = s.lobby_by_guest.get(&mine.id).is_some_and(|k| Some(k) == normalize(code));
    if l.guest_team == Some(mine.id) && seated_here {
        leave_seat(s, mine.id, now);
    }
    Ok(())
}

/// "Start game". With no request waiting, this asks the other player. When
/// the other player has asked, this confirms and the game starts at once.
/// Asking twice changes nothing.
pub fn start(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<LobbyView> {
    let user = require_user(s, &caller, now)?;
    let mine = my_team(s, &user)?;
    let mut l = open_lobby(s, code, now)?;
    let guest = l.guest_team.ok_or("wait for an opponent to join")?;
    if mine.id != l.host_team && mine.id != guest {
        return Err("you are not in this lobby".into());
    }
    let host_team = s.team(l.host_team).ok_or("host team not found")?;
    let guest_team = s.team(guest).ok_or("guest team not found")?;
    if host_team.active_game.is_some() || guest_team.active_game.is_some() {
        let me_playing = (mine.id == host_team.id && host_team.active_game.is_some()) || (mine.id == guest && guest_team.active_game.is_some());
        return Err(if me_playing { "finish your current game first" } else { "your opponent is playing another game right now" }.into());
    }
    match live_request(&l, now) {
        Some(r) if r.by == mine.id => {}
        Some(_) => {
            check_policy(s, &user, GameMode::Invite)?;
            // start_game closes both teams' lobbies, this one included; record the result after.
            let game_id = games::start_game(s, now, l.host_team, guest, GameMode::Invite);
            l.status = LobbyStatus::Started;
            l.game_id = Some(game_id);
            l.start_request = None;
            drop_indexes(s, &l);
            s.put_lobby(l.clone());
        }
        None => {
            l.start_request = Some(StartRequest { by: mine.id, expires_at: now + s.settings().start_request_secs() * SECOND });
            s.put_lobby(l.clone());
        }
    }
    Ok(view(s, &l, now).expect("lobby teams exist"))
}

/// Cancels a waiting start request: the asker takes it back, or the other
/// player says "not now". Both stay seated.
pub fn cancel_start(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<LobbyView> {
    let user = require_user(s, &caller, now)?;
    let mine = my_team(s, &user)?;
    let mut l = open_lobby(s, code, now)?;
    if mine.id != l.host_team && l.guest_team != Some(mine.id) {
        return Err("you are not in this lobby".into());
    }
    if l.start_request.is_some() {
        l.start_request = None;
        s.put_lobby(l.clone());
    }
    Ok(view(s, &l, now).expect("lobby teams exist"))
}

pub fn close(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<()> {
    let user = require_user(s, &caller, now)?;
    let l = normalize(code).and_then(|k| s.lobby(&k)).ok_or("lobby not found")?;
    if user.team_id != Some(l.host_team) {
        return Err("only the host can close this lobby".into());
    }
    match effective(&l, now) {
        LobbyStatus::Open => finish(s, l, LobbyStatus::Closed),
        LobbyStatus::Expired => finish(s, l, LobbyStatus::Expired),
        _ => {}
    }
    Ok(())
}

/// Puts a public lobby back in Browse for another listing window.
pub fn relist(s: &mut Store, caller: Principal, now: Timestamp, code: &str) -> Res<LobbyView> {
    let user = require_user(s, &caller, now)?;
    let mut l = open_lobby(s, code, now)?;
    if user.team_id != Some(l.host_team) {
        return Err("only the host can list this lobby".into());
    }
    if !l.public {
        return Err("private lobbies are never listed".into());
    }
    l.listed_until = now + s.settings().lobby_listed_secs() * SECOND;
    s.put_lobby(l.clone());
    Ok(view(s, &l, now).expect("lobby teams exist"))
}

/// The best listed lobby for `team`: closest rating, then newest.
fn best_match(s: &Store, team: &Team, now: Timestamp) -> Option<GameLobby> {
    s.lobbies
        .values()
        .map(|l| l.0)
        .filter(|l| is_listed(l, now) && l.host_team != team.id && rating_fits(l, team.rating))
        .filter_map(|l| {
            let host = s.team(l.host_team)?;
            host.active_game.is_none().then(|| (host.rating.abs_diff(team.rating), std::cmp::Reverse(l.created_at), l))
        })
        .min_by(|a, b| (a.0, a.1).cmp(&(b.0, b.1)))
        .map(|(_, _, l)| l)
}

/// Quick match: sit in the best fitting public lobby and ask to start, or,
/// when none fits, open (or keep) the caller's own public lobby.
pub fn quick_match(s: &mut Store, caller: Principal, now: Timestamp, random: &[u8]) -> Res<QuickMatch> {
    let user = require_user(s, &caller, now)?;
    let mine = my_team(s, &user)?;
    if mine.active_game.is_some() {
        return Err("finish your current game first".into());
    }
    if let Some(l) = best_match(s, &mine, now) {
        join(s, caller, now, &l.code)?;
        return Ok(QuickMatch::Joined(start(s, caller, now, &l.code)?));
    }
    // Keep the caller's own lobby only if others can find it (or someone
    // already sits in it). An unlisted public one is listed again; a private
    // one is replaced by a public lobby below.
    if let Some(mut own) = hosted_by(s, mine.id, now) {
        if own.guest_team.is_some() || is_listed(&own, now) {
            return Ok(QuickMatch::Created(view(s, &own, now).expect("team exists")));
        }
        if own.public && own.invited_team.is_none() {
            own.listed_until = now + s.settings().lobby_listed_secs() * SECOND;
            s.put_lobby(own.clone());
            return Ok(QuickMatch::Created(view(s, &own, now).expect("team exists")));
        }
    }
    Ok(QuickMatch::Created(create(s, caller, now, LobbyOpts { public: true, ..Default::default() }, random)?))
}

/// Cleanup job: marks overdue lobbies expired and purges old records.
pub fn expire(s: &mut Store, now: Timestamp) {
    let due: Vec<GameLobby> = s.lobbies.values().map(|l| l.0).filter(|l| l.expires_at <= now).collect();
    for l in due {
        if l.expires_at + KEEP_SECS * SECOND <= now {
            drop_indexes(s, &l);
            s.lobbies.remove(&l.code);
        } else if l.status == LobbyStatus::Open {
            finish(s, l, LobbyStatus::Expired);
        }
    }
}

/// Results between `a` and `b`, from `a`'s side. Walks the game list of the
/// team with fewer games; no extra index needed.
pub fn head_to_head(s: &Store, a: TeamId, b: TeamId) -> HeadToHead {
    let (Some(ta), Some(tb)) = (s.team(a), s.team(b)) else { return HeadToHead::default() };
    let scan = if ta.games <= tb.games { a } else { b };
    let mut ids: Vec<GameId> = s.team_games.range((scan, 0)..=(scan, u64::MAX)).map(|e| e.key().1).collect();
    ids.reverse();
    let mut h = HeadToHead::default();
    for g in ids.into_iter().filter_map(|id| s.game(id)) {
        if matches!(g.status, GameStatus::Active | GameStatus::Abandoned) {
            continue;
        }
        let side = if g.team1.team_id == a && g.team2.team_id == b {
            ployball_engine::Side::Team1
        } else if g.team2.team_id == a && g.team1.team_id == b {
            ployball_engine::Side::Team2
        } else {
            continue;
        };
        let outcome = match g.winner {
            None => Outcome::Draw,
            Some(w) if w == side => Outcome::Win,
            Some(_) => Outcome::Loss,
        };
        h.played += 1;
        match outcome {
            Outcome::Win => h.wins += 1,
            Outcome::Draw => h.draws += 1,
            Outcome::Loss => h.losses += 1,
        }
        if h.last.len() < 5 {
            h.last.push(outcome);
        }
    }
    h
}
