//! Passkey sign-up, sign-in, add and step-up. The browser runs the WebAuthn
//! ceremony; the canister issues the challenge and checks the result with
//! `crate::webauthn`.
//!
//! Challenges are 32 bytes, valid 5 minutes, single use, and bound to the
//! caller's session principal and the purpose. Like sign-in nonces they come
//! from the private entropy pool that is refreshed from `raw_rand`.

use crate::account;
use crate::auth::{self, require_user};
use crate::state::{Stored, Store};
use crate::types::*;
use crate::webauthn::{self, b64url};
use candid::Principal;
use sha2::{Digest, Sha256};

pub const CHALLENGE_SECS: u64 = 5 * 60;
/// Open challenges kept per session key (tabs share the key).
const MAX_OPEN: usize = 4;

pub fn passkey_identity(credential_id: &[u8]) -> String {
    format!("passkey:{}", b64url(credential_id))
}

fn random_bytes(s: &mut Store, caller: &Principal, now: Timestamp, tag: &[u8], len: usize) -> Vec<u8> {
    let (counter, entropy) = s.update_meta(|m| {
        m.nonce_counter += 1;
        (m.nonce_counter, m.entropy.clone())
    });
    let mut h = Sha256::new();
    h.update(tag);
    h.update(&entropy);
    h.update(counter.to_be_bytes());
    h.update(now.to_be_bytes());
    h.update(caller.as_slice());
    h.finalize()[..len].to_vec()
}

fn configured_rp_id(s: &Store) -> Option<String> {
    s.settings().passkey_rp_id.filter(|r| !r.is_empty())
}

fn user_credential_ids(user: &User) -> Vec<serde_bytes::ByteBuf> {
    user.identities.iter().filter_map(|i| i.strip_prefix("passkey:")).filter_map(webauthn::b64url_decode).map(serde_bytes::ByteBuf::from).collect()
}

fn not_anonymous(caller: &Principal) -> Res<()> {
    if *caller == Principal::anonymous() {
        return Err("sign-in must be called with a session key, not anonymously".into());
    }
    Ok(())
}

pub fn begin(s: &mut Store, caller: Principal, now: Timestamp, purpose: PasskeyPurpose) -> Res<PasskeyOptions> {
    not_anonymous(&caller)?;
    let user = match purpose {
        PasskeyPurpose::Add | PasskeyPurpose::StepUp => Some(require_user(s, &caller, now).map_err(|_| "sign in first".to_string())?),
        _ => None,
    };
    let challenge = random_bytes(s, &caller, now, b"ployball-passkey-challenge", 32);
    let user_handle = match purpose {
        PasskeyPurpose::SignUp => Some(random_bytes(s, &caller, now, b"ployball-user-handle", 16)),
        PasskeyPurpose::Add => user.as_ref().map(|u| u.user_handle.clone().unwrap_or_else(|| random_bytes(s, &caller, now, b"ployball-user-handle", 16))),
        _ => None,
    };
    let expires_at = now + CHALLENGE_SECS * SECOND;
    let mut open: Vec<PasskeyChallenge> = s.passkey_challenges.get(&caller).map(|p| p.0).unwrap_or_default();
    open.retain(|c| c.expires_at > now);
    open.push(PasskeyChallenge { challenge: challenge.clone(), purpose, expires_at, user_id: user.as_ref().map(|u| u.id), user_handle: user_handle.clone() });
    if open.len() > MAX_OPEN {
        open.drain(..open.len() - MAX_OPEN);
    }
    s.passkey_challenges.insert(caller, Stored(open));
    let ids = user.as_ref().map(user_credential_ids).unwrap_or_default();
    let (exclude, allow) = match purpose {
        PasskeyPurpose::Add => (ids, vec![]),
        PasskeyPurpose::StepUp => (vec![], ids),
        _ => (vec![], vec![]),
    };
    Ok(PasskeyOptions { challenge, rp_id: configured_rp_id(s), expires_at, user_handle, exclude_credentials: exclude, allow_credentials: allow })
}

/// Finds the caller's open challenge equal to `presented` for `purpose` and
/// consumes it (single use).
fn take_challenge(s: &mut Store, caller: &Principal, now: Timestamp, purpose: PasskeyPurpose, presented: &[u8]) -> Res<PasskeyChallenge> {
    let mut open: Vec<PasskeyChallenge> = s.passkey_challenges.get(caller).map(|p| p.0).unwrap_or_default();
    let had_any = open.iter().any(|c| c.purpose == purpose && c.challenge == presented);
    open.retain(|c| c.expires_at > now);
    let found = open.iter().position(|c| c.purpose == purpose && c.challenge == presented);
    let result = match found {
        Some(i) => Ok(open.remove(i)),
        None if had_any => Err("passkey request expired, please try again".to_string()),
        None => Err("no passkey request in progress for this session key".to_string()),
    };
    if open.is_empty() {
        s.passkey_challenges.remove(caller);
    } else {
        s.passkey_challenges.insert(*caller, Stored(open));
    }
    result
}

/// Checks a registration against the caller's open challenge.
fn verify_new(s: &mut Store, caller: &Principal, now: Timestamp, purpose: PasskeyPurpose, reg: &PasskeyRegistration) -> Res<(webauthn::Verified, PasskeyChallenge)> {
    let cd = webauthn::parse_client_data(&reg.client_data_json, "webauthn.create")?;
    let ch = take_challenge(s, caller, now, purpose, &cd.challenge)?;
    let settings = s.settings();
    let v = webauthn::verify_registration(&reg.client_data_json, &reg.attestation_object, &reg.credential_id, &ch.challenge, &settings.allowed_domains, configured_rp_id(s).as_deref())?;
    if s.passkeys.contains_key(&v.credential_id) {
        return Err("this passkey is already registered".into());
    }
    Ok((v, ch))
}

fn transports(raw: &[String]) -> Vec<String> {
    raw.iter().filter(|t| !t.is_empty() && t.len() <= 16 && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).take(6).cloned().collect()
}

fn new_credential(user_id: UserId, v: &webauthn::Verified, reg: &PasskeyRegistration, name: String, now: Timestamp) -> PasskeyCredential {
    PasskeyCredential {
        user_id,
        rp_id: v.rp_id.clone(),
        public_key: v.cose_key.clone(),
        alg: v.alg,
        sign_count: v.counter,
        aaguid: v.aaguid.clone(),
        backup_eligible: v.backup_eligible,
        transports: transports(&reg.transports),
        name,
        created_at: now,
        last_used_at: now,
    }
}

fn default_name(device: &Option<String>) -> String {
    device.as_deref().and_then(|d| account::clean_label(&format!("{d} passkey"), account::NAME_MAX).ok()).unwrap_or_else(|| "Passkey".to_string())
}

/// Creates an account with only this passkey and signs the caller in.
pub fn sign_up(s: &mut Store, caller: Principal, now: Timestamp, reg: PasskeyRegistration, device: Option<String>) -> Res<SessionInfo> {
    not_anonymous(&caller)?;
    let (v, ch) = verify_new(s, &caller, now, PasskeyPurpose::SignUp, &reg)?;
    let identity = passkey_identity(&v.credential_id);
    let mut user = auth::create_user(s, now, &identity, "passkey", String::new());
    if let Some(handle) = ch.user_handle {
        s.user_handles.insert(handle.clone(), user.id);
        user.user_handle = Some(handle);
    }
    s.put_user(user.clone());
    let name = default_name(&device);
    s.passkeys.insert(v.credential_id.clone(), Stored(new_credential(user.id, &v, &reg, name, now)));
    let expires_at = now + auth::session_ttl(s, Some(&user)) * SECOND;
    let info = auth::start_session(s, caller, now, user, identity, 0, expires_at, true);
    account::set_device(s, caller, now, device).ok();
    Ok(info)
}

/// Checks an assertion for the credential it names. `purpose` picks the
/// challenge. Updates the stored counter and last-used time.
fn verify_existing(s: &mut Store, caller: &Principal, now: Timestamp, purpose: PasskeyPurpose, a: &PasskeyAssertion) -> Res<(PasskeyCredential, PasskeyChallenge)> {
    let mut cred = s.passkeys.get(&a.credential_id).map(|c| c.0).ok_or("this passkey is not registered")?;
    let settings = s.settings();
    let mut taken = None;
    let asserted = webauthn::verify_assertion(&a.client_data_json, &a.authenticator_data, &a.signature, &cred.public_key, &cred.rp_id, cred.sign_count, &settings.allowed_domains, |presented| {
        taken = Some(take_challenge(s, caller, now, purpose, presented)?);
        Ok(())
    })?;
    if let Some(h) = a.user_handle.as_ref().filter(|h| !h.is_empty()) {
        if s.user_handles.get(h) != Some(cred.user_id) {
            return Err("this passkey belongs to a different account".into());
        }
    }
    cred.sign_count = asserted.counter;
    cred.last_used_at = now;
    s.passkeys.insert(a.credential_id.clone(), Stored(cred.clone()));
    Ok((cred, taken.expect("challenge was checked")))
}

pub fn login(s: &mut Store, caller: Principal, now: Timestamp, a: PasskeyAssertion, device: Option<String>) -> Res<SessionInfo> {
    not_anonymous(&caller)?;
    let (cred, _) = verify_existing(s, &caller, now, PasskeyPurpose::Login, &a)?;
    let user = s.user(cred.user_id).ok_or("account not found")?;
    let expires_at = now + auth::session_ttl(s, Some(&user)) * SECOND;
    let info = auth::start_session(s, caller, now, user, passkey_identity(&a.credential_id), 0, expires_at, false);
    account::set_device(s, caller, now, device).ok();
    Ok(info)
}

/// Adds a new passkey to the signed-in account.
pub fn add(s: &mut Store, caller: Principal, now: Timestamp, reg: PasskeyRegistration, name: String) -> Res<AddResult> {
    let mut user = require_user(s, &caller, now)?;
    let name = account::clean_label(&name, account::NAME_MAX)?;
    let (v, ch) = verify_new(s, &caller, now, PasskeyPurpose::Add, &reg)?;
    if ch.user_id != Some(user.id) {
        return Err("this request was started from another account, please try again".into());
    }
    let identity = passkey_identity(&v.credential_id);
    account::attach_identity(s, now, &mut user, &identity, None)?;
    if user.user_handle.is_none() {
        if let Some(handle) = ch.user_handle {
            s.user_handles.insert(handle.clone(), user.id);
            user.user_handle = Some(handle);
            s.put_user(user.clone());
        }
    }
    s.passkeys.insert(v.credential_id.clone(), Stored(new_credential(user.id, &v, &reg, name, now)));
    Ok(AddResult::Added(user))
}

/// Adds a passkey that is already registered, by proving it with a signature
/// from it (an `Add` challenge, `navigator.credentials.get`). One that
/// belongs to another account offers a merge.
pub fn link_existing(s: &mut Store, caller: Principal, now: Timestamp, a: PasskeyAssertion) -> Res<AddResult> {
    let user = require_user(s, &caller, now)?;
    let (cred, ch) = verify_existing(s, &caller, now, PasskeyPurpose::Add, &a)?;
    if ch.user_id != Some(user.id) {
        return Err("this request was started from another account, please try again".into());
    }
    if cred.user_id == user.id {
        return Err("this passkey is already on your account".into());
    }
    account::offer_merge(s, caller, now, &user, cred.user_id, &passkey_identity(&a.credential_id))
}

pub fn rename(s: &mut Store, caller: Principal, now: Timestamp, credential_id: &[u8], name: &str) -> Res<()> {
    let user = require_user(s, &caller, now)?;
    let mut cred = s.passkeys.get(&credential_id.to_vec()).map(|c| c.0).filter(|c| c.user_id == user.id).ok_or("passkey not found")?;
    cred.name = account::clean_label(name, account::NAME_MAX)?;
    s.passkeys.insert(credential_id.to_vec(), Stored(cred));
    Ok(())
}

/// "Confirm it's you" with one of the account's passkeys.
pub fn step_up(s: &mut Store, caller: Principal, now: Timestamp, a: PasskeyAssertion) -> Res<()> {
    let user = require_user(s, &caller, now)?;
    if s.passkeys.get(&a.credential_id).is_none_or(|c| c.0.user_id != user.id) {
        return Err("this passkey is not on your account".into());
    }
    let (_, ch) = verify_existing(s, &caller, now, PasskeyPurpose::StepUp, &a)?;
    if ch.user_id != Some(user.id) {
        return Err("this request was started from another account, please try again".into());
    }
    account::mark_verified(s, caller, now, &user, &passkey_identity(&a.credential_id));
    Ok(())
}

/// Drops expired passkey challenges and merge proofs.
pub fn cleanup(s: &mut Store, now: Timestamp) {
    let stale: Vec<Principal> = s.passkey_challenges.iter().filter(|e| e.value().0.iter().all(|c| c.expires_at <= now)).map(|e| *e.key()).collect();
    for p in stale {
        s.passkey_challenges.remove(&p);
    }
    let stale: Vec<Principal> = s.pending_merges.iter().filter(|e| e.value().0.expires_at <= now).map(|e| *e.key()).collect();
    for p in stale {
        s.pending_merges.remove(&p);
    }
}
