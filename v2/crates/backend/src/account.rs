//! Account management on top of the identity list: per-method info, the
//! "Confirm it's you" step-up, removing methods, changing the email, devices,
//! the main wallet, merging an empty account into another, and the
//! `email_status` rate limit. Passkeys themselves live in `crate::passkey`.
//!
//! Safety rules enforced here (the UI only mirrors them):
//! - the last sign-in method can never be removed;
//! - removing a method, changing the email, and signing out other devices
//!   need a proof from the last `STEP_UP_SECS`;
//! - removing a method ends every other session that signed in with it;
//! - a method belongs to one account; adding one that belongs to another
//!   offers a merge, which only works when one of the two has no history.

use crate::auth::{self, require_user, session_user};
use crate::email;
use crate::state::{Stored, Store};
use crate::types::*;
use candid::Principal;
use sha2::{Digest, Sha256};

pub const STEP_UP_SECS: u64 = 10 * 60;
pub const MERGE_PROOF_SECS: u64 = 5 * 60;
pub const MAX_PASSKEYS: usize = 10;
pub const MAX_WALLETS: usize = 10;
pub const MAX_EMAILS: usize = 1;
pub const MAX_SESSIONS: usize = 20;
pub const NAME_MAX: usize = 40;
pub const EMAIL_STATUS_PER_MIN: u32 = 20;
/// Error prefix the app looks for to open "Confirm it's you".
pub const STEP_UP_REQUIRED: &str = "step_up_required: confirm it's you first";

// ---------------------------------------------------------------- identity kinds

pub fn kind_of(identity: &str) -> Option<MethodKind> {
    if identity.starts_with("passkey:") {
        Some(MethodKind::Passkey)
    } else if identity.starts_with("email:") {
        Some(MethodKind::Email)
    } else if identity.starts_with("eip155:") || identity.starts_with("solana:") {
        Some(MethodKind::Wallet)
    } else {
        None
    }
}

fn kind_name(k: MethodKind) -> &'static str {
    match k {
        MethodKind::Passkey => "passkey",
        MethodKind::Email => "email",
        MethodKind::Wallet => "wallet",
    }
}

fn count(identities: &[String], kind: MethodKind) -> usize {
    identities.iter().filter(|i| kind_of(i) == Some(kind)).count()
}

/// Checks the per-account limits for `identities` after adding `new`.
fn check_limits(identities: &[String], new: &str) -> Res<()> {
    let n = count(identities, kind_of(new).ok_or("unknown sign-in method")?) + 1;
    match kind_of(new) {
        Some(MethodKind::Passkey) if n > MAX_PASSKEYS => Err(format!("an account can have up to {MAX_PASSKEYS} passkeys")),
        Some(MethodKind::Wallet) if n > MAX_WALLETS => Err(format!("an account can have up to {MAX_WALLETS} wallets")),
        Some(MethodKind::Email) if n > MAX_EMAILS => Err("your account already has an email login".into()),
        _ => Ok(()),
    }
}

/// Trims a user-supplied label and rejects control characters.
pub fn clean_label(raw: &str, max: usize) -> Res<String> {
    let s = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.is_empty() || s.chars().count() > max || s.chars().any(|c| c.is_control()) {
        return Err(format!("name must be 1-{max} characters"));
    }
    Ok(s)
}

// ---------------------------------------------------------------- identity info

fn default_info(user: &User) -> IdentityInfo {
    IdentityInfo { added_at: user.created_at, last_used_at: user.last_login_at, label: None }
}

pub fn info_of(s: &Store, user: &User, identity: &str) -> IdentityInfo {
    s.identity_info.get(&identity.to_string()).map(|i| i.0).unwrap_or_else(|| default_info(user))
}

/// Records a use of `identity`, creating its row if it predates this feature.
pub fn touch_identity(s: &mut Store, user: &User, identity: &str, now: Timestamp) {
    let mut info = info_of(s, user, identity);
    info.last_used_at = now;
    s.identity_info.insert(identity.to_string(), Stored(info));
}

// ---------------------------------------------------------------- adding methods

/// Attaches an already proven `identity` to `user`. Callers store any extra
/// record (password, passkey) themselves.
pub fn attach_identity(s: &mut Store, now: Timestamp, user: &mut User, identity: &str, label: Option<String>) -> Res<()> {
    check_limits(&user.identities, identity)?;
    s.identities.insert(identity.to_string(), user.id);
    user.identities.push(identity.to_string());
    s.identity_info.insert(identity.to_string(), Stored(IdentityInfo { added_at: now, last_used_at: now, label }));
    s.put_user(user.clone());
    Ok(())
}

// ---------------------------------------------------------------- history & merge

/// A team that has played, is playing, is waiting in the queue or has an open
/// lobby request or challenge counts as history.
pub fn has_history(s: &Store, user: &User, now: Timestamp) -> bool {
    let Some(team) = user.team_id.and_then(|t| s.team(t)) else {
        return false;
    };
    let ttl = s.settings().request_ttl_secs;
    team.games > 0
        || team.active_game.is_some()
        || team.outgoing_request.and_then(|r| s.request(r)).is_some_and(|r| r.expires_at > now)
        || s.queue.get(&team.id).is_some_and(|at| crate::lobby::queue_entry_live(at, ttl, now))
        || s.requests.values().any(|r| r.0.to_team == team.id && r.0.expires_at > now)
        || s.team_games.range((team.id, 0)..=(team.id, u64::MAX)).next().is_some()
}

fn side_of(s: &Store, user: &User) -> MergeSide {
    let team = user.team_id.and_then(|t| s.team(t));
    MergeSide {
        team: team.as_ref().map(|t| crate::teams::view_of(s, t)),
        rating: team.as_ref().map_or(0, |t| t.rating),
        games: team.as_ref().map_or(0, |t| t.games),
        methods: user.identities.iter().filter_map(|i| kind_of(i)).map(|k| kind_name(k).to_string()).collect(),
    }
}

/// Who survives a merge of `mine` and `other`: the one with history, else the older.
/// `Err` says why the accounts cannot merge.
fn merge_plan(s: &Store, now: Timestamp, mine: &User, other: &User) -> Res<(UserId, UserId)> {
    let (hm, ho) = (has_history(s, mine, now), has_history(s, other, now));
    if hm && ho {
        return Err("both accounts have played games, so they can't be merged".into());
    }
    let mine_survives = match (hm, ho) {
        (true, false) => true,
        (false, true) => false,
        _ => (mine.created_at, mine.id) <= (other.created_at, other.id),
    };
    let (keep, fold) = if mine_survives { (mine, other) } else { (other, mine) };
    let all: Vec<String> = keep.identities.iter().chain(&fold.identities).cloned().collect();
    for (kind, max, what) in [(MethodKind::Passkey, MAX_PASSKEYS, "passkeys"), (MethodKind::Wallet, MAX_WALLETS, "wallets"), (MethodKind::Email, MAX_EMAILS, "emails")] {
        if count(&all, kind) > max {
            return Err(format!("the merged account would have more than {max} {what}"));
        }
    }
    Ok((keep.id, fold.id))
}

/// The add flow proved ownership of `identity`, which belongs to `other_id`.
pub fn offer_merge(s: &mut Store, caller: Principal, now: Timestamp, mine: &User, other_id: UserId, identity: &str) -> Res<AddResult> {
    let other = s.user(other_id).ok_or("account not found")?;
    let side = side_of(s, &other);
    let plan = merge_plan(s, now, mine, &other);
    if plan.is_ok() {
        s.pending_merges.insert(caller, Stored(PendingMerge { user_id: mine.id, other_user_id: other_id, identity: identity.to_string(), expires_at: now + MERGE_PROOF_SECS * SECOND }));
    } else {
        s.pending_merges.remove(&caller);
    }
    Ok(AddResult::OwnedByOther(OwnedByOther { team: side.team, rating: side.rating, games: side.games, can_merge: plan.is_ok(), reason: plan.err() }))
}

fn live_merge(s: &Store, caller: &Principal, now: Timestamp, user: &User) -> Res<PendingMerge> {
    let p = s.pending_merges.get(caller).map(|p| p.0).filter(|p| p.expires_at > now && p.user_id == user.id);
    p.ok_or_else(|| "no merge is waiting (it may have expired), add the method again".to_string())
}

pub fn merge_preview(s: &Store, caller: Principal, now: Timestamp) -> Res<MergePreview> {
    let mine = require_user(s, &caller, now)?;
    let p = live_merge(s, &caller, now, &mine)?;
    let other = s.user(p.other_user_id).ok_or("account not found")?;
    let (keep, _) = merge_plan(s, now, &mine, &other)?;
    Ok(MergePreview { identity: p.identity, mine: side_of(s, &mine), other: side_of(s, &other), keep_mine: keep == mine.id, expires_at: p.expires_at })
}

pub fn confirm_merge(s: &mut Store, caller: Principal, now: Timestamp) -> Res<SessionInfo> {
    let (session, mine) = session_user(s, &caller, now).ok_or("not signed in (or the session expired)")?;
    let p = live_merge(s, &caller, now, &mine)?;
    let other = s.user(p.other_user_id).ok_or("account not found")?;
    // The accounts may have changed since the proof: decide again.
    let (keep, fold) = merge_plan(s, now, &mine, &other)?;
    s.pending_merges.remove(&caller);
    fold_into(s, keep, fold);
    let user = s.user(keep).expect("survivor exists");
    let team = user.team_id.and_then(|t| crate::teams::team_view(s, t));
    Ok(SessionInfo { user, team, session_expires_at: session.expires_at, new_user: false })
}

/// Moves everything of `fold` (which has no history) into `keep` and removes it.
fn fold_into(s: &mut Store, keep_id: UserId, fold_id: UserId) {
    let mut keep = s.user(keep_id).expect("survivor exists");
    let fold = s.user(fold_id).expect("folded account exists");
    for identity in &fold.identities {
        s.identities.insert(identity.clone(), keep.id);
        if let Some(email) = identity.strip_prefix("email:") {
            if let Some(Stored(mut c)) = s.emails.get(&email.to_string()) {
                c.user_id = keep.id;
                s.emails.insert(email.to_string(), Stored(c));
            }
        }
        if let Some(id) = identity.strip_prefix("passkey:").and_then(crate::webauthn::b64url_decode) {
            if let Some(Stored(mut c)) = s.passkeys.get(&id) {
                c.user_id = keep.id;
                s.passkeys.insert(id, Stored(c));
            }
        }
        // Rows for the moved methods keep their history.
        let info = info_of(s, &fold, identity);
        s.identity_info.insert(identity.clone(), Stored(info));
        keep.identities.push(identity.clone());
    }
    // Sessions follow the methods.
    let moved: Vec<Principal> = s.sessions.iter().filter(|e| e.value().0.user_id == fold.id).map(|e| *e.key()).collect();
    for p in moved {
        if let Some(Stored(mut sess)) = s.sessions.get(&p) {
            sess.user_id = keep.id;
            s.sessions.insert(p, Stored(sess));
        }
    }
    // The empty team goes, and its name is free again.
    if let Some(team) = fold.team_id.and_then(|t| s.team(t)) {
        if let Some(r) = team.outgoing_request {
            s.requests.remove(&r);
        }
        let stale: Vec<RequestId> = s.requests.values().map(|r| r.0).filter(|r| r.to_team == team.id || r.from_team == team.id).map(|r| r.id).collect();
        for r in stale {
            s.requests.remove(&r);
        }
        s.queue.remove(&team.id);
        crate::lobbies::release_team(s, team.id);
        s.team_names.remove(&team.name.to_lowercase());
        s.teams.remove(&team.id);
    }
    if keep.user_handle.is_none() {
        keep.user_handle = fold.user_handle.clone();
    }
    // Passkeys made under the folded account's handle still resolve.
    if let Some(h) = &fold.user_handle {
        s.user_handles.insert(h.clone(), keep.id);
    }
    let nullifiers: Vec<String> = s.nullifiers.iter().filter(|e| e.value() == fold.id).map(|e| e.key().clone()).collect();
    for n in nullifiers {
        s.nullifiers.insert(n, keep.id);
    }
    let new_verifications: Vec<Verification> = fold.verifications.iter().filter(|v| !keep.verifications.iter().any(|k| k.nullifier == v.nullifier)).cloned().collect();
    keep.verifications.extend(new_verifications);
    if keep.main_wallet.is_none() && main_wallet(&keep).is_none() {
        keep.main_wallet = fold.main_wallet.clone();
        keep.home_chain = fold.home_chain.clone();
    }
    if keep.home_chain.is_empty() {
        keep.home_chain = fold.home_chain.clone();
    }
    keep.backup_nudge_seen = keep.backup_nudge_seen.or(fold.backup_nudge_seen);
    s.users.remove(&fold.id);
    s.put_user(keep.clone());
    cap_sessions(s, keep.id, None);
    // Any other merge that named the folded account is void.
    let void: Vec<Principal> = s.pending_merges.iter().filter(|e| e.value().0.other_user_id == fold.id || e.value().0.user_id == fold.id).map(|e| *e.key()).collect();
    for p in void {
        s.pending_merges.remove(&p);
    }
}

// ---------------------------------------------------------------- sessions & devices

/// A user's sessions, oldest first.
fn user_sessions(s: &Store, user_id: UserId) -> Vec<(Principal, Session)> {
    let mut v: Vec<(Principal, Session)> = s.sessions.iter().filter(|e| e.value().0.user_id == user_id).map(|e| (*e.key(), e.value().0)).collect();
    v.sort_by_key(|(_, sess)| sess.created_at);
    v
}

/// Ends every session of the user.
pub fn end_all_sessions(s: &mut Store, user_id: UserId) {
    for (p, _) in user_sessions(s, user_id) {
        s.sessions.remove(&p);
    }
}

/// Keeps at most `MAX_SESSIONS` sessions for the user, dropping the oldest
/// (never `keep`).
pub fn cap_sessions(s: &mut Store, user_id: UserId, keep: Option<Principal>) {
    let all = user_sessions(s, user_id);
    let excess = all.len().saturating_sub(MAX_SESSIONS);
    for (p, _) in all.into_iter().filter(|(p, _)| Some(*p) != keep).take(excess) {
        s.sessions.remove(&p);
    }
}

pub fn device_id(p: &Principal) -> String {
    let mut h = Sha256::new();
    h.update(b"ployball-device");
    h.update(p.as_slice());
    hex::encode(&h.finalize()[..6])
}

/// Sets the label of the caller's session ("iPhone · Safari").
pub fn set_device(s: &mut Store, caller: Principal, now: Timestamp, device: Option<String>) -> Res<()> {
    let (mut session, _) = session_user(s, &caller, now).ok_or("not signed in (or the session expired)")?;
    session.device = match device.map(|d| d.trim().to_string()).filter(|d| !d.is_empty()) {
        Some(d) => Some(clean_label(&d, NAME_MAX).map_err(|_| "invalid device name")?),
        None => None,
    };
    s.sessions.insert(caller, Stored(session));
    Ok(())
}

pub fn verified_at(session: &Session) -> Timestamp {
    session.verified_at.unwrap_or(session.created_at)
}

/// Requires a proof from the last `STEP_UP_SECS`.
fn require_recent(session: &Session, now: Timestamp) -> Res<()> {
    if verified_at(session) + STEP_UP_SECS * SECOND >= now {
        Ok(())
    } else {
        Err(STEP_UP_REQUIRED.to_string())
    }
}

/// The caller's user and session, after a recent-proof check.
fn recent_user(s: &Store, caller: &Principal, now: Timestamp) -> Res<(Session, User)> {
    let (session, user) = session_user(s, caller, now).ok_or("not signed in (or the session expired)")?;
    require_recent(&session, now)?;
    Ok((session, user))
}

/// Records a proof of identity for the caller's session.
pub fn mark_verified(s: &mut Store, caller: Principal, now: Timestamp, user: &User, identity: &str) {
    if let Some(Stored(mut session)) = s.sessions.get(&caller) {
        session.verified_at = Some(now);
        s.sessions.insert(caller, Stored(session));
    }
    touch_identity(s, user, identity, now);
}

pub fn list_devices(s: &Store, caller: Principal, now: Timestamp) -> Res<Vec<DeviceView>> {
    let user = require_user(s, &caller, now)?;
    Ok(user_sessions(s, user.id)
        .into_iter()
        .filter(|(_, sess)| sess.expires_at > now)
        .map(|(p, sess)| DeviceView {
            id: device_id(&p),
            device: sess.device.clone(),
            method: kind_of(&sess.identity).unwrap_or(MethodKind::Wallet),
            signed_in_at: sess.created_at,
            last_verified_at: verified_at(&sess),
            expires_at: sess.expires_at,
            current: p == caller,
        })
        .rev()
        .collect())
}

pub fn sign_out_device(s: &mut Store, caller: Principal, now: Timestamp, id: &str) -> Res<()> {
    let (session, user) = session_user(s, &caller, now).ok_or("not signed in (or the session expired)")?;
    let target = user_sessions(s, user.id).into_iter().find(|(p, _)| device_id(p) == id).ok_or("device not found")?.0;
    if target != caller {
        require_recent(&session, now)?;
    }
    s.sessions.remove(&target);
    Ok(())
}

pub fn sign_out_others(s: &mut Store, caller: Principal, now: Timestamp) -> Res<u64> {
    let (_, user) = recent_user(s, &caller, now)?;
    let others: Vec<Principal> = user_sessions(s, user.id).into_iter().map(|(p, _)| p).filter(|p| *p != caller).collect();
    for p in &others {
        s.sessions.remove(p);
    }
    Ok(others.len() as u64)
}

/// Ends every session of `user_id` that signed in with `identity`, except `except`.
fn end_sessions_of(s: &mut Store, user_id: UserId, identity: &str, except: Principal) {
    let gone: Vec<Principal> = user_sessions(s, user_id).into_iter().filter(|(p, sess)| sess.identity == identity && *p != except).map(|(p, _)| p).collect();
    for p in gone {
        s.sessions.remove(&p);
    }
}

// ---------------------------------------------------------------- step-up

/// "Confirm it's you" by wallet signature (SIWE purpose StepUp, prepared with
/// `auth_prepare_step_up`).
pub fn step_up_wallet(s: &mut Store, caller: Principal, now: Timestamp, signature: &str) -> Res<()> {
    step_up_wallet_with(s, caller, now, signature, None)
}

/// `smart`: see `auth::take_verified`.
pub fn step_up_wallet_with(s: &mut Store, caller: Principal, now: Timestamp, signature: &str, smart: Option<&str>) -> Res<()> {
    let user = require_user(s, &caller, now)?;
    let (pending, identity) = auth::take_verified(s, &caller, now, AuthPurpose::StepUp, signature, smart)?;
    if pending.user_id != Some(user.id) || !user.identities.contains(&identity) {
        return Err("this wallet is not on your account".into());
    }
    mark_verified(s, caller, now, &user, &identity);
    Ok(())
}

/// "Confirm it's you" by password; failures count toward the email lockout.
pub fn step_up_password(s: &mut Store, caller: Principal, now: Timestamp, key: &[u8]) -> Res<()> {
    let user = require_user(s, &caller, now)?;
    let email = email_of(&user).ok_or("your account has no email login")?;
    if key.len() != email::KEY_LEN {
        return Err("invalid password key".into());
    }
    email::verify(s, now, &email, key)?;
    mark_verified(s, caller, now, &user, &email::email_identity(&email));
    Ok(())
}

fn email_of(user: &User) -> Option<String> {
    user.identities.iter().find_map(|i| i.strip_prefix("email:")).map(str::to_string)
}

// ---------------------------------------------------------------- removing and changing methods

pub fn remove_identity(s: &mut Store, caller: Principal, now: Timestamp, identity: &str) -> Res<User> {
    let (_, mut user) = recent_user(s, &caller, now)?;
    let pos = user.identities.iter().position(|i| i == identity).ok_or("this method is not on your account")?;
    if user.identities.len() <= 1 {
        return Err("you can't remove your last sign-in method".into());
    }
    let was_main = main_wallet(&user).is_some_and(|m| m.identity == identity);
    user.identities.remove(pos);
    drop_identity_records(s, identity);
    end_sessions_of(s, user.id, identity, caller);
    if was_main || user.main_wallet.as_deref() == Some(identity) {
        reassign_main_wallet(s, &mut user);
    }
    s.put_user(user.clone());
    Ok(user)
}

/// Frees `identity` and deletes the data that belongs only to it.
fn drop_identity_records(s: &mut Store, identity: &str) {
    s.identities.remove(&identity.to_string());
    s.identity_info.remove(&identity.to_string());
    if let Some(email) = identity.strip_prefix("email:") {
        s.emails.remove(&email.to_string());
    }
    if let Some(id) = identity.strip_prefix("passkey:").and_then(crate::webauthn::b64url_decode) {
        s.passkeys.remove(&id);
    }
}

/// After the main wallet went away: the next wallet takes over, or none.
fn reassign_main_wallet(s: &Store, user: &mut User) {
    match user.identities.iter().find(|i| kind_of(i) == Some(MethodKind::Wallet)).cloned() {
        Some(next) => {
            user.home_chain = default_chain_for(s, &next, &user.home_chain);
            user.main_wallet = Some(next);
        }
        None => {
            user.main_wallet = None;
            user.home_chain = String::new();
        }
    }
}

/// The chain a wallet receives rewards on when the player hasn't chosen one.
fn default_chain_for(s: &Store, identity: &str, current: &str) -> String {
    if let Some(rest) = identity.strip_prefix("eip155:") {
        // Smart wallets name their chain; an EOA works on any EVM chain.
        if let Some((chain_id, _)) = rest.split_once(':') {
            return format!("eip155:{chain_id}");
        }
        if current.starts_with("eip155:") {
            return current.to_string();
        }
        return s.settings().chains.iter().find(|c| c.enabled && !c.testnet).map(|c| c.id()).unwrap_or_default();
    }
    if current.starts_with("solana:") {
        return current.to_string();
    }
    "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp".to_string()
}

/// Swaps the email in one step, so the account is never without one.
pub fn change_email(s: &mut Store, caller: Principal, now: Timestamp, creds: EmailCredentials) -> Res<User> {
    let (_, mut user) = recent_user(s, &caller, now)?;
    let new = email::check(&caller, &creds)?;
    let old = email_of(&user).ok_or("your account has no email login, add one instead")?;
    if new == old {
        return Err("this is already your email".into());
    }
    let identity = email::email_identity(&new);
    if s.identities.contains_key(&identity) || s.emails.contains_key(&new) {
        return Err("this email belongs to another PloyBall account".into());
    }
    let old_identity = email::email_identity(&old);
    let cred = email::credential(s, &caller, now, user.id, &creds.password_key);
    drop_identity_records(s, &old_identity);
    end_sessions_of(s, user.id, &old_identity, caller);
    user.identities.retain(|i| *i != old_identity);
    s.emails.insert(new, Stored(cred));
    s.identities.insert(identity.clone(), user.id);
    s.identity_info.insert(identity.clone(), Stored(IdentityInfo { added_at: now, last_used_at: now, label: None }));
    user.identities.push(identity);
    s.put_user(user.clone());
    Ok(user)
}

/// Sets a new password without the old one, after a recent proof (passkey or
/// wallet). Also clears an email lockout.
pub fn set_password_after_step_up(s: &mut Store, caller: Principal, now: Timestamp, new_key: &[u8]) -> Res<()> {
    let (_, user) = recent_user(s, &caller, now)?;
    let email = email_of(&user).ok_or("your account has no email login")?;
    if new_key.len() != email::KEY_LEN {
        return Err("invalid password key".into());
    }
    let mut cred = email::credential(s, &caller, now, user.id, new_key);
    if let Some(old) = s.emails.get(&email) {
        cred.created_at = old.0.created_at;
        cred.email_verified_at = old.0.email_verified_at;
    }
    s.emails.insert(email, Stored(cred));
    Ok(())
}

// ---------------------------------------------------------------- main wallet

/// The wallet that receives rewards: the chosen one, else (for accounts from
/// before this setting) the first wallet when a chain is set.
pub fn main_wallet(user: &User) -> Option<MainWallet> {
    let wallet = |i: &&String| kind_of(i) == Some(MethodKind::Wallet);
    let identity = user.main_wallet.clone().filter(|m| user.identities.contains(m)).or_else(|| if user.home_chain.is_empty() { None } else { user.identities.iter().find(wallet).cloned() })?;
    Some(MainWallet { identity, chain: user.home_chain.clone() })
}

pub fn set_main_wallet(s: &mut Store, caller: Principal, now: Timestamp, identity: &str, chain: &str) -> Res<User> {
    let mut user = require_user(s, &caller, now)?;
    if !user.identities.iter().any(|i| i == identity) || kind_of(identity) != Some(MethodKind::Wallet) {
        return Err("choose one of your wallets".into());
    }
    let ok = if let Some(rest) = identity.strip_prefix("eip155:") {
        let wanted = rest.split_once(':').map(|(id, _)| format!("eip155:{id}"));
        let enabled = s.settings().chains.iter().any(|c| c.enabled && c.id() == chain);
        enabled && wanted.is_none_or(|w| w == chain)
    } else {
        chain.starts_with("solana:") && s.settings().chains.iter().any(|c| c.enabled && c.id() == chain)
    };
    if !ok {
        return Err(format!("chain {chain} is not supported for this wallet"));
    }
    user.main_wallet = Some(identity.to_string());
    user.home_chain = chain.to_string();
    s.put_user(user.clone());
    Ok(user)
}

pub fn dismiss_backup_nudge(s: &mut Store, caller: Principal, now: Timestamp) -> Res<()> {
    let mut user = require_user(s, &caller, now)?;
    user.backup_nudge_seen = Some(true);
    s.put_user(user);
    Ok(())
}

// ---------------------------------------------------------------- Account page

pub fn my_account(s: &Store, caller: Principal, now: Timestamp) -> Res<AccountView> {
    let (session, user) = session_user(s, &caller, now).ok_or("not signed in (or the session expired)")?;
    let main = main_wallet(&user);
    let methods = user
        .identities
        .iter()
        .filter_map(|identity| {
            let kind = kind_of(identity)?;
            let info = info_of(s, &user, identity);
            let passkey = identity.strip_prefix("passkey:").and_then(crate::webauthn::b64url_decode).and_then(|id| s.passkeys.get(&id)).map(|p| PasskeyView {
                name: p.0.name,
                aaguid: p.0.aaguid,
                backup_eligible: p.0.backup_eligible,
                transports: p.0.transports,
            });
            Some(MethodView {
                identity: identity.clone(),
                kind,
                added_at: info.added_at,
                last_used_at: info.last_used_at,
                label: info.label,
                passkey,
                this_session: *identity == session.identity,
                is_main_wallet: main.as_ref().is_some_and(|m| m.identity == *identity),
            })
        })
        .collect();
    let has_email = email_of(&user).is_some();
    let fresh_until = verified_at(&session) + STEP_UP_SECS * SECOND;
    Ok(AccountView {
        user_id: user.id,
        created_at: user.created_at,
        team: user.team_id.and_then(|t| crate::teams::team_view(s, t)),
        methods,
        devices: list_devices(s, caller, now)?,
        main_wallet: main,
        session_ttl_secs: user.session_ttl_secs,
        default_session_ttl_secs: s.settings().default_session_ttl_secs,
        session_expires_at: session.expires_at,
        verified_until: (fresh_until > now).then_some(fresh_until),
        has_email,
        show_backup_nudge: !has_email && user.backup_nudge_seen != Some(true),
        max_passkeys: MAX_PASSKEYS as u32,
        max_wallets: MAX_WALLETS as u32,
        max_devices: MAX_SESSIONS as u32,
    })
}

// ---------------------------------------------------------------- email_status

/// Allows `max` calls per `window_secs` per caller and `key`.
pub fn rate_limit(s: &mut Store, caller: Principal, key: &'static str, now: Timestamp, max: u32, window_secs: u64) -> Res<()> {
    let now_s = now / SECOND;
    let entry = s.rate.entry((caller, key)).or_insert((now_s, 0));
    if now_s >= entry.0 + window_secs {
        *entry = (now_s, 0);
    }
    if entry.1 >= max {
        return Err("too many requests, try again in a minute".into());
    }
    entry.1 += 1;
    Ok(())
}

pub fn email_status(s: &mut Store, caller: Principal, now: Timestamp, raw: &str) -> Res<EmailStatus> {
    if caller == Principal::anonymous() {
        return Err("must be called with a session key, not anonymously".into());
    }
    rate_limit(s, caller, "email_status", now, EMAIL_STATUS_PER_MIN, 60)?;
    let email = email::normalize(raw)?;
    let exists = s.emails.contains_key(&email) || s.identities.contains_key(&email::email_identity(&email));
    Ok(if exists { EmailStatus::Existing } else { EmailStatus::New })
}

/// Drops rate-limit windows that have ended.
pub fn cleanup_rates(s: &mut Store, now: Timestamp) {
    let now_s = now / SECOND;
    s.rate.retain(|_, (start, _)| now_s < *start + 3600);
}
