//! Forgot password: a one-time link sent by email.
//!
//! The token is 32 random bytes from `raw_rand` (the endpoint fetches them and
//! passes them in, keeping this module free of IC calls). Only its SHA-256 is
//! stored. A token lives 30 minutes and works once. A new request cancels the
//! older tokens of that email. At most 3 requests per email per hour and 60
//! seconds apart; over the limit the request still answers "ok" so the answer
//! never tells whether an address has an account.

use crate::state::{Stored, Store};
use crate::types::*;
use crate::{account, auth, email, mail};
use candid::{CandidType, Principal};
use serde::Deserialize;
use sha2::{Digest, Sha256};

pub const TOKEN_TTL_SECS: u64 = 30 * 60;
pub const MAX_PER_HOUR: usize = 3;
pub const MIN_GAP_SECS: u64 = 60;
/// Requests per caller and hour (any email), to bound abuse of the mail queue.
const CALLER_PER_HOUR: u32 = 10;

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct ResetToken {
    pub user_id: UserId,
    pub email: String,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
    pub used: bool,
    /// Replaced by a newer request.
    pub cancelled: bool,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct ResetInfo {
    pub email: String,
    pub team_name: Option<String>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub enum ResetLookup {
    Valid(ResetInfo),
    /// Unknown, used, replaced or past its 30 minutes.
    Expired,
}

pub fn token_text(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().fold(0u32, |a, b| a << 8 | *b as u32) << (8 * (3 - chunk.len()));
        for i in 0..=chunk.len() {
            out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

fn hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.trim().as_bytes()).to_vec()
}

fn host_ok(s: &Store, host: &str) -> Res<String> {
    let host = host.trim().to_ascii_lowercase();
    if !auth::valid_domain(&host) {
        return Err("invalid host".into());
    }
    let allowed = s.settings().allowed_domains;
    if !allowed.is_empty() && !allowed.iter().any(|d| d.eq_ignore_ascii_case(&host)) {
        return Err(format!("domain {host} is not allowed"));
    }
    Ok(host)
}

fn email_user(s: &Store, email: &str) -> Option<User> {
    let id = s.emails.get(&email.to_string()).map(|c| c.0.user_id).or_else(|| s.identities.get(&email::email_identity(email)))?;
    s.user(id)
}

/// Checks that need no randomness, run before it is fetched. `Ok(true)`: go on.
pub fn precheck(s: &mut Store, caller: Principal, now: Timestamp, raw_email: &str, host: &str) -> Res<bool> {
    if caller == Principal::anonymous() {
        return Err("must be called with a session key, not anonymously".into());
    }
    account::rate_limit(s, caller, "password_reset", now, CALLER_PER_HOUR, 3600)?;
    host_ok(s, host)?;
    let email = email::normalize(raw_email)?;
    Ok(email_user(s, &email).is_some() && allowed_now(s, &email, now))
}

/// Within the per-email limits?
fn allowed_now(s: &Store, email: &str, now: Timestamp) -> bool {
    let recent: Vec<Timestamp> = s.resets.iter().filter(|e| e.value().0.email == email && e.value().0.created_at + 3600 * SECOND > now).map(|e| e.value().0.created_at).collect();
    recent.len() < MAX_PER_HOUR && recent.iter().all(|t| t + MIN_GAP_SECS * SECOND <= now)
}

/// Creates a token for a known email, cancels older ones and queues the mail.
/// Returns the token (for tests), or `None` when nothing was queued: unknown
/// address or over the limits. Callers answer "ok" either way.
pub fn create(s: &mut Store, now: Timestamp, raw_email: &str, host: &str, random: &[u8; 32]) -> Res<Option<String>> {
    let host = host_ok(s, host)?;
    let email = email::normalize(raw_email)?;
    let Some(user) = email_user(s, &email) else {
        return Ok(None);
    };
    if !allowed_now(s, &email, now) {
        return Ok(None);
    }
    let older: Vec<(Vec<u8>, ResetToken)> = s.resets.iter().filter(|e| e.value().0.email == email && !e.value().0.used && !e.value().0.cancelled).map(|e| (e.key().clone(), e.value().0)).collect();
    for (k, mut t) in older {
        t.cancelled = true;
        s.resets.insert(k, Stored(t));
    }
    let token = token_text(random);
    s.resets.insert(hash(&token), Stored(ResetToken { user_id: user.id, email: email.clone(), created_at: now, expires_at: now + TOKEN_TTL_SECS * SECOND, used: false, cancelled: false }));
    let team = user.team_id.and_then(|t| s.team(t)).map(|t| t.name);
    mail::enqueue(s, now, &email, mail::MailTemplate::PasswordReset { link: format!("https://{host}/reset/#{token}") }, team);
    mail::trim(s);
    Ok(Some(token))
}

/// The still-usable token for `token`, if any.
fn open_token(s: &Store, now: Timestamp, token: &str) -> Option<ResetToken> {
    let t = s.resets.get(&hash(token))?.0;
    (!t.used && !t.cancelled && t.expires_at > now).then_some(t)
}

pub fn info(s: &Store, now: Timestamp, token: &str) -> ResetLookup {
    let Some(t) = open_token(s, now, token) else {
        return ResetLookup::Expired;
    };
    match email_user(s, &t.email) {
        Some(u) if u.id == t.user_id => ResetLookup::Valid(ResetInfo { email: t.email, team_name: u.team_id.and_then(|id| s.team(id)).map(|t| t.name) }),
        _ => ResetLookup::Expired,
    }
}

/// Sets a new password from a reset link, ends every session of the account,
/// signs the caller in and queues the "password changed" mail.
pub fn reset_password(s: &mut Store, caller: Principal, now: Timestamp, token: &str, new_key: &[u8], device: Option<String>) -> Res<SessionInfo> {
    if caller == Principal::anonymous() {
        return Err("must be called with a session key, not anonymously".into());
    }
    account::rate_limit(s, caller, "reset_password", now, 20, 60)?;
    if new_key.len() != email::KEY_LEN {
        return Err("invalid password key".into());
    }
    const GONE: &str = "this reset link has expired or was already used";
    let t = open_token(s, now, token).ok_or(GONE)?;
    let user = email_user(s, &t.email).filter(|u| u.id == t.user_id).ok_or(GONE)?;
    let mut used = t.clone();
    used.used = true;
    s.resets.insert(hash(token), Stored(used));

    let mut cred = email::credential(s, &caller, now, user.id, new_key);
    if let Some(old) = s.emails.get(&t.email) {
        cred.created_at = old.0.created_at;
    }
    // The link reached this inbox, so the address is proven.
    cred.email_verified_at = Some(now);
    s.emails.insert(t.email.clone(), Stored(cred));

    account::end_all_sessions(s, user.id);
    let expires_at = now + auth::session_ttl(s, Some(&user)) * SECOND;
    let info = auth::start_session(s, caller, now, user.clone(), email::email_identity(&t.email), 0, expires_at, false);
    account::set_device(s, caller, now, device).ok();
    let team = user.team_id.and_then(|id| s.team(id)).map(|t| t.name);
    mail::enqueue(s, now, &t.email, mail::MailTemplate::PasswordChanged, team);
    mail::trim(s);
    Ok(info)
}

/// Drops tokens an hour after they were made (past expiry and past the rate window).
pub fn cleanup(s: &mut Store, now: Timestamp) {
    let old: Vec<Vec<u8>> = s.resets.iter().filter(|e| e.value().0.created_at + 3600 * SECOND <= now).map(|e| e.key().clone()).collect();
    for k in old {
        s.resets.remove(&k);
    }
}
