//! Wallet sign-in (PoC: EVM EOAs on Base and Robinhood Chain), plus the
//! session helpers shared with email sign-in (`crate::email`).
//!
//! Flow:
//! 1. The browser makes an Ed25519 session key; its self-authenticating
//!    principal is the caller of every request.
//! 2. `auth_prepare` returns an EIP-4361 (SIWE) message that names that
//!    session principal, a one-time nonce, the chain and an expiry.
//! 3. The wallet signs it (personal_sign); `auth_login` is called by the same
//!    session principal with the signature. The canister recovers the signer
//!    with secp256k1, finds or creates the user, and binds the session
//!    principal to that user until the session expires (3 days by default).
//!
//! Because the message names the session principal and `auth_login` must come
//! from that principal, a captured signature is useless to anyone else.
//!
//! Also supported: Solana wallets (SIWS, ed25519 over the message text, see
//! `crate::solana`) and EVM smart wallets (ERC-1271 / ERC-6492, see
//! `crate::smart_wallet`). The smart-wallet check needs a call to another
//! canister, so the endpoint does it first (`smart_precheck`, async) and then
//! hands the result to the synchronous `take_verified`.

use crate::eth;
use crate::smart_wallet::{self, EvmRpc};
use crate::solana;
use crate::state::{Stored, Store};
use crate::types::*;
use candid::Principal;
use sha2::{Digest, Sha256};

pub const STATEMENT: &str = "Sign in to PloyBall. This starts a game session and does not send a transaction or cost gas.";

/// Identity key for an EOA: chain-agnostic, since one key controls the same
/// address on every EVM chain.
pub fn evm_identity(address_lower: &str) -> String {
    format!("eip155:{address_lower}")
}

pub fn caip2(chain_id: u64) -> String {
    format!("eip155:{chain_id}")
}

pub fn is_solana(chain: &str) -> bool {
    chain.starts_with("solana:")
}

/// Identity of a Solana wallet.
pub fn solana_identity(address: &str) -> String {
    format!("solana:{address}")
}

/// Identity of an EVM smart wallet: it exists on one chain only.
pub fn smart_identity(chain: &str, address_lower: &str) -> String {
    format!("{chain}:{address_lower}")
}

/// The CAIP-2 chain a challenge was made for.
pub fn chain_of(p: &PendingAuth) -> String {
    p.chain.clone().unwrap_or_else(|| caip2(p.chain_id))
}

/// The identities a signature for `address` on `chain` can prove.
fn identity_candidates(chain: &str, address: &str) -> Vec<String> {
    if is_solana(chain) {
        vec![solana_identity(address)]
    } else {
        vec![evm_identity(address), smart_identity(chain, address)]
    }
}

pub fn now_secs(now: Timestamp) -> u64 {
    now / SECOND
}

/// RFC 3339 / ISO 8601 UTC time from IC nanoseconds.
pub fn iso8601(now: Timestamp) -> String {
    let secs = now / SECOND;
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", y, m, d, rem / 3600, (rem % 3600) / 60, rem % 60)
}

#[allow(clippy::too_many_arguments)]
pub fn build_message(
    domain: &str,
    network: &str,
    address_display: &str,
    statement: &str,
    chain_field: &str,
    nonce: &str,
    issued_at: Timestamp,
    expires_at: Timestamp,
    session: &Principal,
    session_expires_at: Timestamp,
) -> String {
    format!(
        "{domain} wants you to sign in with your {network} account:\n\
         {address_display}\n\
         \n\
         {statement} Session valid until {session_until}.\n\
         \n\
         URI: https://{domain}\n\
         Version: 1\n\
         Chain ID: {chain_field}\n\
         Nonce: {nonce}\n\
         Issued At: {issued}\n\
         Expiration Time: {expires}\n\
         Resources:\n\
         - icp:session:{session}",
        session_until = iso8601(session_expires_at),
        issued = iso8601(issued_at),
        expires = iso8601(expires_at),
        session = session.to_text(),
    )
}

pub(crate) fn valid_domain(domain: &str) -> bool {
    !domain.is_empty()
        && domain.len() <= 253
        && domain.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'))
}

fn make_nonce(s: &mut Store, caller: &Principal, now: Timestamp) -> String {
    let (counter, entropy) = s.update_meta(|m| {
        m.nonce_counter += 1;
        (m.nonce_counter, m.entropy.clone())
    });
    let mut h = Sha256::new();
    h.update(&entropy);
    h.update(counter.to_be_bytes());
    h.update(now.to_be_bytes());
    h.update(caller.as_slice());
    let digest: [u8; 32] = h.finalize().into();
    hex::encode(&digest[..12])
}

pub fn session_user(s: &Store, caller: &Principal, now: Timestamp) -> Option<(Session, User)> {
    let session = s.sessions.get(caller)?.0;
    if session.expires_at <= now {
        return None;
    }
    let user = s.user(session.user_id)?;
    Some((session, user))
}

pub fn require_user(s: &Store, caller: &Principal, now: Timestamp) -> Res<User> {
    session_user(s, caller, now).map(|(_, u)| u).ok_or_else(|| "not signed in (or the session expired)".to_string())
}

pub fn prepare(s: &mut Store, caller: Principal, now: Timestamp, req: PrepareSignIn, purpose: AuthPurpose) -> Res<SignInMessage> {
    if caller == Principal::anonymous() {
        return Err("sign-in must be called with a session key, not anonymously".into());
    }
    let settings = s.settings();
    let chain_id_text = match (&req.chain, req.chain_id) {
        (Some(c), _) => c.trim().to_string(),
        (None, Some(id)) => caip2(id),
        (None, None) => return Err("chain is required".into()),
    };
    let chain = settings.chains.iter().find(|c| c.enabled && c.id() == chain_id_text).ok_or_else(|| format!("chain {chain_id_text} is not supported"))?;
    let solana = is_solana(&chain_id_text);
    let address = if solana { solana::normalize_address(&req.address)? } else { eth::normalize_address(&req.address)? };
    let candidates = identity_candidates(&chain_id_text, &address);
    let domain = req.domain.trim().to_ascii_lowercase();
    if !valid_domain(&domain) {
        return Err("invalid domain".into());
    }
    if !settings.allowed_domains.is_empty() && !settings.allowed_domains.iter().any(|d| d.eq_ignore_ascii_case(&domain)) {
        return Err(format!("domain {domain} is not allowed"));
    }

    let session_ttl = match purpose {
        AuthPurpose::Login => session_ttl(s, candidates.iter().find_map(|i| s.identities.get(i)).and_then(|uid| s.user(uid)).as_ref()),
        AuthPurpose::LinkWallet | AuthPurpose::StepUp => {
            let (session, user) = session_user(s, &caller, now).ok_or("sign in first")?;
            if purpose == AuthPurpose::StepUp && !candidates.iter().any(|i| user.identities.contains(i)) {
                return Err("this wallet is not on your account".into());
            }
            // Linking and confirming do not extend the current session.
            (session.expires_at.saturating_sub(now)) / SECOND
        }
    };
    let expires_at = now + settings.sign_in_ttl_secs * SECOND;
    let session_expires_at = now + session_ttl * SECOND;
    let nonce = make_nonce(s, &caller, now);
    let statement = match purpose {
        AuthPurpose::Login => STATEMENT.to_string(),
        AuthPurpose::LinkWallet => format!("Link this wallet to your PloyBall account. Signed in on {}.", chain.name),
        AuthPurpose::StepUp => "Confirm it's you on PloyBall. This does not send a transaction or cost gas.".to_string(),
    };
    let (network, shown, chain_field) = if solana {
        ("Solana", address.clone(), solana::cluster_name(chain_id_text.trim_start_matches("solana:")).to_string())
    } else {
        ("Ethereum", eth::to_checksum(&address), chain.chain_id.to_string())
    };
    let message = build_message(&domain, network, &shown, &statement, &chain_field, &nonce, now, expires_at, &caller, session_expires_at);

    let user_id = match purpose {
        AuthPurpose::Login => None,
        AuthPurpose::LinkWallet | AuthPurpose::StepUp => session_user(s, &caller, now).map(|(session, _)| session.user_id),
    };
    let mut open: Vec<PendingAuth> = s.pending_auth.get(&caller).map(|p| p.0).unwrap_or_default();
    open.retain(|p| p.expires_at > now);
    open.push(PendingAuth { purpose, address, chain_id: chain.chain_id, chain: Some(chain_id_text.clone()), message: message.clone(), expires_at, session_expires_at, user_id });
    if open.len() > MAX_OPEN_CHALLENGES {
        open.drain(..open.len() - MAX_OPEN_CHALLENGES);
    }
    s.pending_auth.insert(caller, Stored(open));
    Ok(SignInMessage { message, expires_at, session_expires_at })
}

/// Open challenges kept per session key. Tabs share the key, so a new
/// attempt must not replace one another tab is still signing.
const MAX_OPEN_CHALLENGES: usize = 4;

/// Which identity `signature` proves for challenge `p`, if it does. `smart`
/// is the message of a challenge whose smart-wallet signature the chain
/// already accepted (see `smart_precheck`).
fn proven_identity(p: &PendingAuth, signature: &str, smart: Option<&str>) -> Option<String> {
    let chain = chain_of(p);
    if is_solana(&chain) {
        return solana::verify(&p.address, &p.message, signature).then(|| solana_identity(&p.address));
    }
    if eth::recover_personal_sign(&p.message, signature).is_ok_and(|signer| signer == p.address) {
        return Some(evm_identity(&p.address));
    }
    (smart == Some(p.message.as_str())).then(|| smart_identity(&chain, &p.address))
}

/// Finds the caller's open challenge that `signature` signs, and consumes it.
/// Returns it with the identity the signature proves.
pub fn take_verified(s: &mut Store, caller: &Principal, now: Timestamp, purpose: AuthPurpose, signature: &str, smart: Option<&str>) -> Res<(PendingAuth, String)> {
    let mut open: Vec<PendingAuth> = s.pending_auth.get(caller).map(|p| p.0).unwrap_or_default();
    let had_any = open.iter().any(|p| p.purpose == purpose);
    open.retain(|p| p.expires_at > now);
    let found = open.iter().enumerate().find_map(|(i, p)| (p.purpose == purpose).then(|| proven_identity(p, signature, smart)).flatten().map(|id| (i, id)));
    let result = match found {
        // One-time: the nonce cannot be used again.
        Some((i, identity)) => Ok((open.remove(i), identity)),
        None if open.iter().any(|p| p.purpose == purpose) => Err("signature was made by a different wallet".to_string()),
        None if had_any => Err("sign-in message expired, please try again".to_string()),
        None => Err("no sign-in in progress for this session key".to_string()),
    };
    if open.is_empty() {
        s.pending_auth.remove(caller);
    } else {
        s.pending_auth.insert(*caller, Stored(open));
    }
    result
}

/// Smart-wallet signatures per minute and session key (each costs an RPC call).
const SMART_CHECKS_PER_MIN: u32 = 10;

/// For an EVM challenge whose signature is not a plain EOA signature by the
/// claimed address: asks the chain (ERC-1271 / ERC-6492) whether that wallet
/// accepts it. Returns the message of the challenge it accepted, to pass to
/// `take_verified`; `None` when there is nothing to check (the synchronous
/// check then decides and gives the error).
pub async fn smart_precheck<R: EvmRpc>(rpc: &R, caller: Principal, now: Timestamp, purpose: AuthPurpose, signature: &str) -> Res<Option<String>> {
    let candidates: Vec<PendingAuth> = crate::state::with(|s| {
        let open: Vec<PendingAuth> = s.pending_auth.get(&caller).map(|p| p.0).unwrap_or_default();
        open.into_iter().filter(|p| p.purpose == purpose && p.expires_at > now && !is_solana(&chain_of(p)) && proven_identity(p, signature, None).is_none()).collect()
    });
    let Some(sig) = smart_wallet::decode_signature(signature) else {
        return Ok(None);
    };
    if candidates.is_empty() {
        return Ok(None);
    }
    crate::state::with_mut(|s| crate::account::rate_limit(s, caller, "smart_wallet", now, SMART_CHECKS_PER_MIN, 60))?;
    let mut last_err = None;
    for p in candidates.iter().rev() {
        let Some(wallet) = hex::decode(p.address.trim_start_matches("0x")).ok().and_then(|b| <[u8; 20]>::try_from(b).ok()) else {
            continue;
        };
        match smart_wallet::verify(rpc, &chain_of(p), &wallet, &smart_wallet::message_hash(&p.message), &sig).await {
            Ok(true) => return Ok(Some(p.message.clone())),
            Ok(false) => {}
            Err(e) => last_err = Some(e),
        }
    }
    match last_err {
        Some(e) => Err(format!("could not check this wallet's signature: {e}")),
        None => Ok(None),
    }
}

pub fn login(s: &mut Store, caller: Principal, now: Timestamp, signature: &str) -> Res<SessionInfo> {
    login_with(s, caller, now, signature, None)
}

/// `smart`: see `take_verified`.
pub fn login_with(s: &mut Store, caller: Principal, now: Timestamp, signature: &str, smart: Option<&str>) -> Res<SessionInfo> {
    let (pending, identity) = take_verified(s, &caller, now, AuthPurpose::Login, signature, smart)?;

    let (user, new_user) = match s.identities.get(&identity).and_then(|id| s.user(id)) {
        Some(u) => (u, false),
        None => (create_user(s, now, &identity, &identity, chain_of(&pending)), true),
    };
    Ok(start_session(s, caller, now, user, identity, pending.chain_id, pending.session_expires_at, new_user))
}

/// Creates a user with one identity. `public_identity` is what the public
/// event log shows (emails are not published).
pub fn create_user(s: &mut Store, now: Timestamp, identity: &str, public_identity: &str, home_chain: String) -> User {
    let id = s.update_meta(|m| {
        let id = m.next_user_id;
        m.next_user_id += 1;
        id
    });
    let is_wallet = crate::account::kind_of(identity) == Some(MethodKind::Wallet);
    let user = User {
        id,
        created_at: now,
        main_wallet: (is_wallet && !home_chain.is_empty()).then(|| identity.to_string()),
        home_chain,
        identities: vec![identity.to_string()],
        team_id: None,
        verifications: vec![],
        session_ttl_secs: None,
        last_login_at: now,
        user_handle: None,
        backup_nudge_seen: None,
        is_bot: None,
    };
    s.identities.insert(identity.to_string(), id);
    s.identity_info.insert(identity.to_string(), Stored(IdentityInfo { added_at: now, last_used_at: now, label: None }));
    s.put_user(user.clone());
    s.emit(now, EventKind::UserCreated { user_id: id, identity: public_identity.to_string(), home_chain: user.home_chain.clone() });
    user
}

/// The session length for `user`: their own setting, else the default.
pub fn session_ttl(s: &Store, user: Option<&User>) -> u64 {
    user.and_then(|u| u.session_ttl_secs).unwrap_or(s.settings().default_session_ttl_secs)
}

/// Binds the caller's session key to `user` until `expires_at`.
#[allow(clippy::too_many_arguments)]
pub fn start_session(s: &mut Store, caller: Principal, now: Timestamp, mut user: User, identity: String, chain_id: u64, expires_at: Timestamp, new_user: bool) -> SessionInfo {
    user.last_login_at = now;
    s.put_user(user.clone());
    crate::account::touch_identity(s, &user, &identity, now);
    s.sessions.insert(caller, Stored(Session { user_id: user.id, identity, chain_id, created_at: now, expires_at, device: None, verified_at: Some(now) }));
    crate::account::cap_sessions(s, user.id, Some(caller));
    let team = user.team_id.and_then(|t| crate::teams::team_view(s, t));
    SessionInfo { user, team, session_expires_at: expires_at, new_user }
}

pub fn link_wallet(s: &mut Store, caller: Principal, now: Timestamp, signature: &str) -> Res<AddResult> {
    link_wallet_with(s, caller, now, signature, None)
}

/// `smart`: see `take_verified`.
pub fn link_wallet_with(s: &mut Store, caller: Principal, now: Timestamp, signature: &str, smart: Option<&str>) -> Res<AddResult> {
    let mut user = require_user(s, &caller, now)?;
    let (pending, identity) = take_verified(s, &caller, now, AuthPurpose::LinkWallet, signature, smart)?;
    // The session key may have signed in to another account since the link
    // was prepared (another tab): never link the wallet to that one.
    if pending.user_id != Some(user.id) {
        return Err("this link was started from another account, please try again".into());
    }
    match s.identities.get(&identity) {
        Some(owner) if owner == user.id => return Ok(AddResult::Added(user)),
        Some(other) => return crate::account::offer_merge(s, caller, now, &user, other, &identity),
        None => {}
    }
    crate::account::attach_identity(s, now, &mut user, &identity, None)?;
    // An account without a wallet yet gets this one as its main wallet.
    if user.home_chain.is_empty() {
        user.home_chain = chain_of(&pending);
        user.main_wallet = Some(identity.clone());
        s.put_user(user.clone());
    }
    s.emit(now, EventKind::WalletLinked { user_id: user.id, identity });
    Ok(AddResult::Added(user))
}

pub fn set_home_chain(s: &mut Store, caller: Principal, now: Timestamp, chain_id: u64) -> Res<User> {
    let mut user = require_user(s, &caller, now)?;
    if !s.settings().chains.iter().any(|c| c.enabled && c.id() == caip2(chain_id)) {
        return Err(format!("chain {chain_id} is not supported"));
    }
    user.home_chain = caip2(chain_id);
    s.put_user(user.clone());
    Ok(user)
}

pub fn set_session_ttl(s: &mut Store, caller: Principal, now: Timestamp, secs: Option<u64>) -> Res<User> {
    let mut user = require_user(s, &caller, now)?;
    let settings = s.settings();
    if let Some(v) = secs {
        if v < settings.min_session_ttl_secs || v > settings.max_session_ttl_secs {
            return Err(format!("session length must be between {} and {} seconds", settings.min_session_ttl_secs, settings.max_session_ttl_secs));
        }
    }
    user.session_ttl_secs = secs;
    s.put_user(user.clone());
    Ok(user)
}

/// Ends the session. Open challenges stay: another tab sharing this session
/// key may be signing one, and they expire on their own.
pub fn sign_out(s: &mut Store, caller: Principal) {
    s.sessions.remove(&caller);
}

/// Drops expired sessions and sign-in attempts.
pub fn cleanup(s: &mut Store, now: Timestamp) {
    let expired: Vec<Principal> = s.sessions.iter().filter(|e| e.value().0.expires_at <= now).map(|e| *e.key()).collect();
    for p in expired {
        s.sessions.remove(&p);
    }
    let stale: Vec<Principal> = s.pending_auth.iter().filter(|e| e.value().0.iter().all(|p| p.expires_at <= now)).map(|e| *e.key()).collect();
    for p in stale {
        s.pending_auth.remove(&p);
    }
    crate::passkey::cleanup(s, now);
    crate::reset::cleanup(s, now);
    crate::account::cleanup_rates(s, now);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_dates() {
        assert_eq!(iso8601(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso8601(1_791_633_365 * SECOND), "2026-10-10T11:56:05Z");
        assert_eq!(iso8601(951_782_400 * SECOND), "2000-02-29T00:00:00Z");
    }
}
