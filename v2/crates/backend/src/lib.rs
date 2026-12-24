//! PloyBall v2 backend canister.
//!
//! One canister owns users, wallet and email sign-in, teams, the lobby, games, the
//! engine, randomness, timeout claims, ratings (Glicko-2), the event log and (stubbed) the
//! home-chain ledger outbox. This file only wires the public API to the
//! modules; each module keeps its logic free of IC calls so it can be tested
//! natively.

pub mod account;
pub mod auth;
pub mod bots;
pub mod email;
pub mod eth;
pub mod games;
pub mod ledger;
pub mod lobbies;
pub mod lobby;
pub mod mail;
pub mod passkey;
pub mod reset;
pub mod smart_wallet;
pub mod solana;
pub mod state;
pub mod stats;
pub mod teams;
pub mod types;
pub mod webauthn;

#[cfg(test)]
mod tests;

use candid::Principal;
use ic_cdk::api::{canister_cycle_balance, msg_caller, time};
use ic_cdk::{init, inspect_message, post_upgrade, query, update};
use std::cell::Cell;
use std::time::Duration;
use ployball_engine::Move;
use types::*;

/// Release version, e.g. `2.1.0` or `2.1.0-pr.52+sha.abc1234`. CI sets
/// `PLOYBALL_VERSION` at build time; local builds fall back to the crate version.
pub const VERSION: &str = match option_env!("PLOYBALL_VERSION") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};

thread_local! {
    /// The housekeeping interval, kept so a settings change can re-arm it.
    static HOUSEKEEPING_TIMER: Cell<Option<ic_cdk_timers::TimerId>> = const { Cell::new(None) };
    /// Game -> the turn its resolution retry chain is for (at most one chain
    /// per game). A chain for an older turn never blocks or clears a newer one.
    /// Mail jobs being sent right now, so a timer and a kick never overlap.
    static MAILING: std::cell::RefCell<std::collections::BTreeSet<u64>> = const { std::cell::RefCell::new(std::collections::BTreeSet::new()) };
    static RETRYING: std::cell::RefCell<std::collections::BTreeMap<GameId, u32>> = const { std::cell::RefCell::new(std::collections::BTreeMap::new()) };
}

// ---------------------------------------------------------------- lifecycle

fn apply_init(args: Option<InitArgs>) {
    if let Some(update) = args.and_then(|a| a.settings) {
        state::with_mut(|s| apply_settings(s, update)).unwrap_or_else(|e| ic_cdk::trap(e));
    }
    start_timers();
}

#[init]
fn init(args: Option<InitArgs>) {
    apply_init(args);
}

#[post_upgrade]
fn post_upgrade(args: Option<InitArgs>) {
    // Must run before anything loads the store: "elo" fields became "rating".
    state::migrate_renamed_fields();
    // The old turn format (MemoryId 10) is dropped, its history is not converted.
    state::with_mut(games::clear_legacy_turns);
    // Ratings moved from Elo (×100 scale) to Glicko-2 (1500 scale).
    state::with_mut(teams::reset_unrated_ratings);
    // Timers must be re-armed.
    apply_init(args);
}

fn start_timers() {
    ic_cdk_timers::set_timer(Duration::ZERO, refresh_entropy());
    arm_housekeeping();
    for job in state::with(mail::pending_jobs) {
        schedule_mail(job.id, Duration::from_secs(mail::due_in_secs(&job, time())));
    }
    for (game_id, turn) in state::with(games::games_awaiting_resolution) {
        schedule_resolution_retry(game_id, turn, Duration::ZERO);
    }
}

/// (Re)starts the housekeeping interval from the current setting.
fn arm_housekeeping() {
    if let Some(old) = HOUSEKEEPING_TIMER.with(|t| t.take()) {
        ic_cdk_timers::clear_timer(old);
    }
    let secs = state::with(|s| s.settings().housekeeping_secs());
    let id = ic_cdk_timers::set_timer_interval(Duration::from_secs(secs), || async {
        housekeeping().await;
    });
    HOUSEKEEPING_TIMER.with(|t| t.set(Some(id)));
}

/// Storage-only cleanup: reads already treat expired records as absent.
pub fn purge_expired(s: &mut state::Store, now: Timestamp) {
    lobby::expire(s, now);
    auth::cleanup(s, now);
}

/// Daily job: purge expired records, retry any game still awaiting its
/// randomness (safety net behind the failure-driven retries), top up entropy.
async fn housekeeping() {
    state::with_mut(|s| purge_expired(s, time()));
    for (game_id, turn) in state::with(games::games_awaiting_resolution) {
        schedule_resolution_retry(game_id, turn, Duration::ZERO);
    }
    refresh_entropy().await;
}

/// Runs housekeeping now. Admins and controllers only.
#[update]
async fn admin_housekeeping() -> Res<()> {
    let caller = msg_caller();
    if !state::with(|s| is_admin(s, &caller)) {
        return Err("admins only".into());
    }
    housekeeping().await;
    Ok(())
}

/// Seconds to wait before retry number `attempt` (0-based): 5, 15, 60, then
/// 300 each, `None` once about an hour of attempts has been spent.
pub fn retry_delay(attempt: u32) -> Option<u64> {
    const BUDGET_SECS: u64 = 3_600;
    let delay = |n: u32| match n {
        0 => 5,
        1 => 15,
        2 => 60,
        _ => 300,
    };
    let spent: u64 = (0..attempt).map(delay).sum();
    (spent < BUDGET_SECS).then(|| delay(attempt))
}

fn still_awaiting(game_id: GameId, turn: u32) -> bool {
    state::with(|s| s.game(game_id).is_some_and(|g| games::awaiting_resolution(&g, turn)))
}

/// Starts a retry chain for `(game_id, turn)` unless one for that turn is
/// already scheduled. A chain left over from an earlier turn is superseded.
/// The first attempt runs after `first_delay`, later ones follow `retry_delay`.
fn schedule_resolution_retry(game_id: GameId, turn: u32, first_delay: Duration) {
    if RETRYING.with(|r| claim_retry_slot(&mut r.borrow_mut(), game_id, turn)) {
        arm_retry(game_id, turn, 0, first_delay);
    }
}

/// Records `turn` as the game's retry chain. False if that turn already has one.
pub fn claim_retry_slot(slots: &mut std::collections::BTreeMap<GameId, u32>, game_id: GameId, turn: u32) -> bool {
    slots.insert(game_id, turn) != Some(turn)
}

/// Frees the game's slot only if it still belongs to `turn`.
pub fn release_retry_slot(slots: &mut std::collections::BTreeMap<GameId, u32>, game_id: GameId, turn: u32) {
    if slots.get(&game_id) == Some(&turn) {
        slots.remove(&game_id);
    }
}

/// True while `(game_id, turn)` still owns the game's retry slot.
fn owns_retry(game_id: GameId, turn: u32) -> bool {
    RETRYING.with(|r| r.borrow().get(&game_id) == Some(&turn))
}

/// Ends this chain, leaving a newer turn's chain in place.
fn end_retry(game_id: GameId, turn: u32) {
    RETRYING.with(|r| release_retry_slot(&mut r.borrow_mut(), game_id, turn));
}

fn arm_retry(game_id: GameId, turn: u32, attempt: u32, delay: Duration) {
    ic_cdk_timers::set_timer(delay, async move {
        if !owns_retry(game_id, turn) {
            return; // superseded by a newer turn's chain
        }
        if !still_awaiting(game_id, turn) {
            end_retry(game_id, turn);
            return;
        }
        if let Fresh::Applied(_) = resolve_with_fresh_randomness(game_id, turn, None).await {
            end_retry(game_id, turn);
            return;
        }
        match retry_delay(attempt + 1) {
            Some(secs) if owns_retry(game_id, turn) && still_awaiting(game_id, turn) => arm_retry(game_id, turn, attempt + 1, Duration::from_secs(secs)),
            // Resolved meanwhile, superseded, or out of budget: housekeeping covers the rest.
            _ => end_retry(game_id, turn),
        }
    });
}

/// Mixes fresh `raw_rand` bytes into the private entropy pool.
async fn refresh_entropy() {
    if let Some(bytes) = raw_rand().await {
        state::with_mut(|s| s.mix_entropy(&bytes));
    }
}

/// Drops ingress calls that would only waste cycles: anonymous callers, and
/// game methods from callers without a session.
#[inspect_message]
fn inspect() {
    let caller = msg_caller();
    let method = ic_cdk::api::msg_method_name();
    if caller == Principal::anonymous() {
        return;
    }
    let needs_session = !matches!(method.as_str(), "auth_prepare" | "auth_login" | "auth_email_sign_up" | "auth_email_login" | "sign_out" | "email_status" | "passkey_begin" | "passkey_sign_up" | "passkey_login" | "request_password_reset" | "reset_password") && !method.starts_with("admin_") && !method.starts_with("bot_");
    if needs_session && state::with(|s| auth::session_user(s, &caller, time()).is_none()) {
        return;
    }
    if method.starts_with("bot_") && !state::with(|s| bots::is_bot_key(s, &caller)) {
        return;
    }
    ic_cdk::api::accept_message();
}

fn is_admin(s: &state::Store, p: &Principal) -> bool {
    ic_cdk::api::is_controller(p) || s.settings().admins.contains(p)
}

fn apply_settings(s: &mut state::Store, u: SettingsUpdate) -> Res<Settings> {
    let mut v = s.settings();
    macro_rules! set {
        ($($f:ident),*) => { $( if let Some(x) = u.$f { v.$f = x; } )* };
    }
    set!(default_session_ttl_secs, min_session_ttl_secs, max_session_ttl_secs, sign_in_ttl_secs, allowed_domains, chains, move_timeout_secs, max_turns, request_ttl_secs, game_modes, admins);
    if let Some(x) = u.lobby_listed_secs {
        v.lobby_listed_secs = Some(x);
    }
    if let Some(x) = u.start_request_secs {
        v.start_request_secs = Some(x);
    }
    if let Some(x) = u.live_stale_secs {
        v.live_stale_secs = Some(x);
    }
    if let Some(x) = u.lobby_near_rating {
        v.lobby_near_rating = Some(x);
    }
    if let Some(x) = u.housekeeping_interval_secs {
        v.housekeeping_interval_secs = Some(x);
    }
    if let Some(x) = u.evm_rpc_urls {
        if x.len() > 32 {
            return Err("too many RPC URLs".into());
        }
        for u in &x {
            let id = u.chain.strip_prefix("eip155:").and_then(|c| c.parse::<u64>().ok());
            if id.is_none() || !u.url.starts_with("https://") || u.url.len() > 512 {
                return Err(format!("invalid RPC entry for {}: need an eip155 chain and an https URL", u.chain));
            }
        }
        v.evm_rpc_urls = (!x.is_empty()).then_some(x);
    }
    if let Some(x) = u.bot_keys {
        if x.len() > 8 || x.contains(&Principal::anonymous()) {
            return Err("at most 8 bot keys, and not the anonymous principal".into());
        }
        v.bot_keys = (!x.is_empty()).then_some(x);
    }
    if let Some(x) = u.bots_enabled {
        v.bots_enabled = Some(x);
    }
    if let Some(x) = u.bot_games_rated {
        v.bot_games_rated = Some(x);
    }
    if let Some(x) = u.bot_claim_grace_secs {
        if x > DAY_SECS {
            return Err("bot claim grace must be at most a day".into());
        }
        v.bot_claim_grace_secs = Some(x);
    }
    if let Some(x) = u.passkey_rp_id {
        let x = x.trim().to_ascii_lowercase();
        if !x.is_empty() && !x.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-')) {
            return Err("invalid passkey rp id".into());
        }
        v.passkey_rp_id = (!x.is_empty()).then_some(x);
    }
    if !HOUSEKEEPING_SECS_RANGE.contains(&v.housekeeping_secs()) {
        return Err("housekeeping interval must be between 1 hour and 7 days".into());
    }
    if v.min_session_ttl_secs > v.default_session_ttl_secs || v.default_session_ttl_secs > v.max_session_ttl_secs {
        return Err("session lengths must satisfy min <= default <= max".into());
    }
    if v.move_timeout_secs < 10 || !(1..=200).contains(&v.max_turns) || v.sign_in_ttl_secs < 60 || v.request_ttl_secs < 30 {
        return Err("setting out of range".into());
    }
    if !(60..=DAY_SECS).contains(&v.lobby_listed_secs()) || !(10..=600).contains(&v.start_request_secs()) || !(120..=DAY_SECS).contains(&v.live_stale_secs())
        || !(1..=1000).contains(&v.lobby_near_rating())
    {
        return Err("lobby or live-game setting out of range".into());
    }
    v.allowed_domains = v.allowed_domains.iter().map(|d| d.trim().to_ascii_lowercase()).collect();
    s.settings.set(state::Stored(v.clone()));
    Ok(v)
}

// ---------------------------------------------------------------- admin & health

#[query]
fn health() -> Health {
    state::with(|s| Health {
        version: VERSION.to_string(),
        time: time(),
        cycles: canister_cycle_balance(),
        entropy_ready: !s.meta().entropy.is_empty(),
        users: s.users.len(),
        active_games: s.active_games.len(),
    })
}

#[query]
fn get_settings() -> Settings {
    let mut v = state::with(|s| s.settings());
    // RPC URLs can carry API keys.
    if !state::with(|s| is_admin(s, &msg_caller())) {
        v.evm_rpc_urls = None;
        v.bot_keys = None;
    }
    v
}

#[update]
fn admin_update_settings(update: SettingsUpdate) -> Res<Settings> {
    let caller = msg_caller();
    let now = time();
    state::with_mut(|s| {
        if !is_admin(s, &caller) {
            return Err("admins only".into());
        }
        let v = apply_settings(s, update)?;
        s.emit(now, EventKind::SettingsChanged { by: caller });
        Ok(v)
    })
    .inspect(|_| arm_housekeeping())
}

// ---------------------------------------------------------------- auth

#[update]
fn auth_prepare(req: PrepareSignIn) -> Res<SignInMessage> {
    state::with_mut(|s| auth::prepare(s, msg_caller(), time(), req, AuthPurpose::Login))
}

/// The EVM RPC access for smart-wallet checks, from the current settings.
fn evm_rpc() -> smart_wallet::IcEvmRpc {
    smart_wallet::IcEvmRpc { urls: state::with(|s| s.settings().evm_rpc_urls.unwrap_or_default()) }
}

#[update]
async fn auth_login(signature: String) -> Res<SessionInfo> {
    let caller = msg_caller();
    let smart = auth::smart_precheck(&evm_rpc(), caller, time(), AuthPurpose::Login, &signature).await?;
    state::with_mut(|s| auth::login_with(s, caller, time(), &signature, smart.as_deref()))
}

#[update]
fn auth_prepare_link(req: PrepareSignIn) -> Res<SignInMessage> {
    state::with_mut(|s| auth::prepare(s, msg_caller(), time(), req, AuthPurpose::LinkWallet))
}

#[update]
async fn auth_link(signature: String) -> Res<AddResult> {
    let caller = msg_caller();
    let smart = auth::smart_precheck(&evm_rpc(), caller, time(), AuthPurpose::LinkWallet, &signature).await?;
    state::with_mut(|s| auth::link_wallet_with(s, caller, time(), &signature, smart.as_deref()))
}

#[update]
fn auth_email_sign_up(creds: EmailCredentials) -> Res<SessionInfo> {
    state::with_mut(|s| email::sign_up(s, msg_caller(), time(), creds))
}

#[update]
fn auth_email_login(creds: EmailCredentials) -> Res<SessionInfo> {
    state::with_mut(|s| email::login(s, msg_caller(), time(), creds))
}

/// Adds an email login to the signed-in account.
#[update]
fn auth_link_email(creds: EmailCredentials) -> Res<AddResult> {
    state::with_mut(|s| email::link(s, msg_caller(), time(), creds))
}

#[update]
fn auth_change_password(old_key: serde_bytes::ByteBuf, new_key: serde_bytes::ByteBuf) -> Res<()> {
    state::with_mut(|s| email::change_password(s, msg_caller(), time(), &old_key, &new_key))
}

#[update]
fn sign_out() {
    state::with_mut(|s| auth::sign_out(s, msg_caller()))
}

#[query]
fn whoami() -> Option<SessionInfo> {
    state::with(|s| {
        let (session, user) = auth::session_user(s, &msg_caller(), time())?;
        let team = user.team_id.and_then(|t| teams::team_view(s, t));
        Some(SessionInfo { user, team, session_expires_at: session.expires_at, new_user: false })
    })
}

#[update]
fn set_session_length(secs: Option<u64>) -> Res<User> {
    state::with_mut(|s| auth::set_session_ttl(s, msg_caller(), time(), secs))
}

#[update]
fn set_home_chain(chain_id: u64) -> Res<User> {
    state::with_mut(|s| auth::set_home_chain(s, msg_caller(), time(), chain_id))
}

/// Whether an email already has an account, for the sign-in "Continue" step.
/// An update call so it can be rate-limited (20 per minute per caller).
#[update]
fn email_status(email: String) -> Res<EmailStatus> {
    state::with_mut(|s| account::email_status(s, msg_caller(), time(), &email))
}

// ---------------------------------------------------------------- email sending and password reset

/// Sends `job_id` after `delay`; a failed try re-arms itself with backoff.
fn schedule_mail(job_id: u64, delay: Duration) {
    ic_cdk_timers::set_timer(delay, async move {
        if !MAILING.with(|m| m.borrow_mut().insert(job_id)) {
            return;
        }
        let outcome = mail::process(&mail::IcMailSender, job_id, time).await;
        MAILING.with(|m| m.borrow_mut().remove(&job_id));
        if let mail::Outcome::RetryAfter(secs) = outcome {
            schedule_mail(job_id, Duration::from_secs(secs));
        }
    });
}

fn require_admin() -> Res<()> {
    if state::with(|s| is_admin(s, &msg_caller())) { Ok(()) } else { Err("admins only".into()) }
}

/// Replaces the mail provider list. A provider sent with an empty `api_key`
/// keeps the key it has now (matched by name).
#[update]
fn admin_set_mail_providers(list: Vec<mail::MailProvider>) -> Res<Vec<mail::MailProviderView>> {
    require_admin()?;
    state::with_mut(|s| {
        let providers = mail::validate_providers(list, &s.mail.get().0)?;
        s.mail.set(state::Stored(mail::MailConfig { providers }));
        mail::clear_tokens();
        s.emit(time(), EventKind::SettingsChanged { by: msg_caller() });
        Ok(s.mail.get().0.providers.iter().map(mail::view).collect())
    })
}

/// Providers (without keys) and the state of the outbox.
#[query]
fn admin_mail_status() -> Res<mail::MailStatus> {
    require_admin()?;
    Ok(state::with(mail::status))
}

/// Queues a test email; returns the job id (see `admin_mail_status`).
#[update]
fn admin_test_mail(to: String) -> Res<u64> {
    require_admin()?;
    let to = email::normalize(&to)?;
    let id = state::with_mut(|s| mail::enqueue(s, time(), &to, mail::MailTemplate::Test, None));
    schedule_mail(id, Duration::ZERO);
    Ok(id)
}

/// Sends a reset link when the address has an account. Always answers `ok`
/// for a well-formed request, so it does not reveal which addresses exist.
#[update]
async fn request_password_reset(email: String, host: String) -> Res<()> {
    let caller = msg_caller();
    if !state::with_mut(|s| reset::precheck(s, caller, time(), &email, &host))? {
        return Ok(());
    }
    let bytes = raw_rand().await.and_then(|b| <[u8; 32]>::try_from(b).ok()).ok_or("could not make a reset link, please try again")?;
    let queued = state::with_mut(|s| {
        let r = reset::create(s, time(), &email, &host, &bytes);
        s.mix_entropy(&bytes);
        r
    })?;
    if queued.is_some() {
        if let Some(job) = state::with(|s| mail::pending_jobs(s).pop()) {
            schedule_mail(job.id, Duration::ZERO);
        }
    }
    Ok(())
}

#[query]
fn reset_info(token: String) -> reset::ResetLookup {
    state::with(|s| reset::info(s, time(), &token))
}

#[update]
fn reset_password(token: String, new_key: serde_bytes::ByteBuf, device: Option<String>) -> Res<SessionInfo> {
    let info = state::with_mut(|s| reset::reset_password(s, msg_caller(), time(), &token, &new_key, device))?;
    if let Some(job) = state::with(|s| mail::pending_jobs(s).pop()) {
        schedule_mail(job.id, Duration::ZERO);
    }
    Ok(info)
}

// ---------------------------------------------------------------- passkeys

#[update]
fn passkey_begin(purpose: PasskeyPurpose) -> Res<PasskeyOptions> {
    state::with_mut(|s| passkey::begin(s, msg_caller(), time(), purpose))
}

#[update]
fn passkey_sign_up(registration: PasskeyRegistration, device: Option<String>) -> Res<SessionInfo> {
    state::with_mut(|s| passkey::sign_up(s, msg_caller(), time(), registration, device))
}

#[update]
fn passkey_login(assertion: PasskeyAssertion, device: Option<String>) -> Res<SessionInfo> {
    state::with_mut(|s| passkey::login(s, msg_caller(), time(), assertion, device))
}

#[update]
fn passkey_add(registration: PasskeyRegistration, name: String) -> Res<AddResult> {
    state::with_mut(|s| passkey::add(s, msg_caller(), time(), registration, name))
}

/// Adds a passkey that already belongs to an account by signing with it
/// (an `Add` challenge). Another account's passkey offers a merge.
#[update]
fn passkey_link_existing(assertion: PasskeyAssertion) -> Res<AddResult> {
    state::with_mut(|s| passkey::link_existing(s, msg_caller(), time(), assertion))
}

#[update]
fn passkey_rename(credential_id: serde_bytes::ByteBuf, name: String) -> Res<()> {
    state::with_mut(|s| passkey::rename(s, msg_caller(), time(), &credential_id, &name))
}

// ---------------------------------------------------------------- account

/// "Confirm it's you" with a passkey (`passkey_begin(StepUp)` first).
#[update]
fn step_up_passkey(assertion: PasskeyAssertion) -> Res<()> {
    state::with_mut(|s| passkey::step_up(s, msg_caller(), time(), assertion))
}

/// "Confirm it's you" with a wallet: the message comes from `auth_prepare_step_up`.
#[update]
fn auth_prepare_step_up(req: PrepareSignIn) -> Res<SignInMessage> {
    state::with_mut(|s| auth::prepare(s, msg_caller(), time(), req, AuthPurpose::StepUp))
}

#[update]
async fn step_up_wallet(signature: String) -> Res<()> {
    let caller = msg_caller();
    let smart = auth::smart_precheck(&evm_rpc(), caller, time(), AuthPurpose::StepUp, &signature).await?;
    state::with_mut(|s| account::step_up_wallet_with(s, caller, time(), &signature, smart.as_deref()))
}

#[update]
fn step_up_password(password_key: serde_bytes::ByteBuf) -> Res<()> {
    state::with_mut(|s| account::step_up_password(s, msg_caller(), time(), &password_key))
}

/// Removes any sign-in method. Needs a recent "Confirm it's you".
#[update]
fn remove_identity(identity: String) -> Res<User> {
    state::with_mut(|s| account::remove_identity(s, msg_caller(), time(), &identity))
}

#[update]
fn change_email(creds: EmailCredentials) -> Res<User> {
    state::with_mut(|s| account::change_email(s, msg_caller(), time(), creds))
}

#[update]
fn set_password_after_step_up(new_key: serde_bytes::ByteBuf) -> Res<()> {
    state::with_mut(|s| account::set_password_after_step_up(s, msg_caller(), time(), &new_key))
}

#[query]
fn my_account() -> Res<AccountView> {
    state::with(|s| account::my_account(s, msg_caller(), time()))
}

#[query]
fn list_devices() -> Res<Vec<DeviceView>> {
    state::with(|s| account::list_devices(s, msg_caller(), time()))
}

/// Labels the caller's session, e.g. "iPhone · Safari".
#[update]
fn set_session_device(device: Option<String>) -> Res<()> {
    state::with_mut(|s| account::set_device(s, msg_caller(), time(), device))
}

#[update]
fn sign_out_device(id: String) -> Res<()> {
    state::with_mut(|s| account::sign_out_device(s, msg_caller(), time(), &id))
}

/// Signs out every other device; returns how many. Needs a recent proof.
#[update]
fn sign_out_others() -> Res<u64> {
    state::with_mut(|s| account::sign_out_others(s, msg_caller(), time()))
}

#[query]
fn merge_preview() -> Res<MergePreview> {
    state::with(|s| account::merge_preview(s, msg_caller(), time()))
}

#[update]
fn confirm_merge() -> Res<SessionInfo> {
    state::with_mut(|s| account::confirm_merge(s, msg_caller(), time()))
}

#[update]
fn set_main_wallet(identity: String, chain: String) -> Res<User> {
    state::with_mut(|s| account::set_main_wallet(s, msg_caller(), time(), &identity, &chain))
}

#[update]
fn dismiss_backup_nudge() -> Res<()> {
    state::with_mut(|s| account::dismiss_backup_nudge(s, msg_caller(), time()))
}

// ---------------------------------------------------------------- teams

#[update]
fn create_team(name: String, country: u16, color: Option<u8>, formation: Option<u8>) -> Res<TeamView> {
    state::with_mut(|s| teams::create_team(s, msg_caller(), time(), name, country, color, formation))
}

/// Change the caller's team colour (palette index below 12). In a game the
/// home side wears a light shade of it and the away side a dark shade.
/// Games already running keep their colours.
#[update]
fn set_team_color(color: u8) -> Res<TeamView> {
    state::with_mut(|s| teams::set_color(s, msg_caller(), time(), color))
}

/// Change the caller's team formation (0 = 2-2-1, 1 = 3-1-1, 2 = 1-3-1,
/// 3 = 2-1-2). It applies from the next game; games already running keep
/// the formations they started with.
#[update]
fn set_team_formation(formation: u8) -> Res<TeamView> {
    state::with_mut(|s| teams::set_formation(s, msg_caller(), time(), formation))
}

#[update]
fn rename_team(name: String) -> Res<TeamView> {
    state::with_mut(|s| teams::rename_team(s, msg_caller(), time(), name))
}

#[query]
fn get_team(team_id: TeamId) -> Option<TeamView> {
    state::with(|s| teams::team_view(s, team_id))
}

/// The team of whoever signed in with this wallet, so the app can show it
/// before the player signs a message. `Err` if the address is malformed.
#[query]
fn team_by_wallet(address: String) -> Res<Option<TeamView>> {
    state::with(|s| teams::by_wallet(s, &address))
}

/// The all-time board: every team by default; `filter` can keep only
/// settled and/or recently active teams. Each row says which it is.
#[query]
fn leaderboard(offset: u64, limit: u64, filter: Option<BoardFilter>) -> TeamBoard {
    state::with(|s| teams::leaderboard(s, time(), filter.unwrap_or_default(), offset, limit))
}

/// This month's board: teams with 5+ rated games, by rating gained.
#[query]
fn monthly_leaderboard(offset: u64, limit: u64) -> MonthlyBoard {
    state::with(|s| teams::monthly_leaderboard(s, time(), offset, limit))
}

/// A team's games, rating gained and place this month.
#[query]
fn team_month(team_id: TeamId) -> Option<MonthlyStanding> {
    state::with(|s| teams::monthly_standing(s, time(), team_id))
}

/// Live check for the team name fields: free, taken, already yours, or
/// against the rules. Rate limits don't apply; it is a query.
#[query]
fn team_name_status(name: String) -> TeamNameStatus {
    state::with(|s| teams::name_status(s, &msg_caller(), time(), &name))
}

#[query]
fn search_teams(query: String, limit: u64) -> Vec<TeamView> {
    state::with(|s| teams::search(s, &query, limit))
}

// ---------------------------------------------------------------- lobby

#[query]
fn lobby() -> Res<Lobby> {
    state::with(|s| lobby::lobby(s, msg_caller(), time()))
}

#[update]
fn create_game_request(to_team: TeamId) -> Res<GameRequestView> {
    state::with_mut(|s| lobby::create_request(s, msg_caller(), time(), to_team))
}

#[update]
fn cancel_game_request(request_id: RequestId) -> Res<()> {
    state::with_mut(|s| lobby::cancel_request(s, msg_caller(), time(), request_id))
}

#[update]
fn accept_game_request(request_id: RequestId) -> Res<GameId> {
    state::with_mut(|s| lobby::accept_request(s, msg_caller(), time(), request_id))
}

#[update]
fn join_queue() -> Res<Option<GameId>> {
    state::with_mut(|s| lobby::join_queue(s, msg_caller(), time()))
}

#[update]
fn leave_queue() -> Res<()> {
    state::with_mut(|s| lobby::leave_queue(s, msg_caller(), time()))
}

// ---------------------------------------------------------------- lobbies

/// Opens a lobby. The code comes from `raw_rand`, so it can't be guessed
/// from other codes or from timing.
#[update]
async fn create_lobby(opts: LobbyOpts) -> Res<LobbyView> {
    let bytes = raw_rand().await.ok_or("could not get randomness, try again")?;
    state::with_mut(|s| lobbies::create(s, msg_caller(), time(), opts, &bytes))
}

/// Anyone can read a lobby by its code (the share link).
#[query]
fn get_lobby(code: String) -> Option<LobbyView> {
    state::with(|s| lobbies::get(s, &code, time()))
}

#[query]
fn list_lobbies() -> LobbyList {
    state::with(|s| lobbies::list(s, msg_caller(), time()))
}

#[update]
fn join_lobby(code: String) -> Res<LobbyView> {
    state::with_mut(|s| lobbies::join(s, msg_caller(), time(), &code))
}

#[update]
fn leave_lobby(code: String) -> Res<()> {
    state::with_mut(|s| lobbies::leave(s, msg_caller(), time(), &code))
}

/// Asks the other player to start, or confirms their request (the game starts).
#[update]
fn lobby_start(code: String) -> Res<LobbyView> {
    state::with_mut(|s| lobbies::start(s, msg_caller(), time(), &code))
}

#[update]
fn lobby_cancel_start(code: String) -> Res<LobbyView> {
    state::with_mut(|s| lobbies::cancel_start(s, msg_caller(), time(), &code))
}

#[update]
fn close_lobby(code: String) -> Res<()> {
    state::with_mut(|s| lobbies::close(s, msg_caller(), time(), &code))
}

#[update]
fn relist_lobby(code: String) -> Res<LobbyView> {
    state::with_mut(|s| lobbies::relist(s, msg_caller(), time(), &code))
}

/// Joins the best open public lobby and asks to start, or opens the caller's own.
#[update]
async fn quick_match() -> Res<QuickMatch> {
    let bytes = raw_rand().await.ok_or("could not get randomness, try again")?;
    state::with_mut(|s| lobbies::quick_match(s, msg_caller(), time(), &bytes))
}

#[query]
fn head_to_head(team_a: TeamId, team_b: TeamId) -> HeadToHead {
    state::with(|s| lobbies::head_to_head(s, team_a, team_b))
}

/// Place on the all-time board with `filter` (every team by default);
/// `None` for an unknown team or one the filter leaves out.
#[query]
fn team_rank(team_id: TeamId, filter: Option<BoardFilter>) -> Option<u64> {
    state::with(|s| teams::rank(s, time(), filter.unwrap_or_default(), team_id))
}

// ---------------------------------------------------------------- games

/// The second commit of a turn fetches fresh `raw_rand` bytes and resolves
/// the turn with them, so the rolls don't exist until both moves are locked.
#[update]
async fn commit_moves(game_id: GameId, turn: u32, moves: Vec<Move>) -> Res<CommitResult> {
    let caller = msg_caller();
    let committed = state::with_mut(|s| games::commit_moves(s, caller, time(), game_id, turn, moves))?;
    if !(committed.game.committed1 && committed.game.committed2) {
        return Ok(committed);
    }
    match resolve_with_fresh_randomness(game_id, turn, Some(caller)).await {
        Fresh::Applied(Some(r)) => Ok(r),
        Fresh::Applied(None) | Fresh::InFlight => Ok(committed),
        // `raw_rand` failed: the turn stays committed; retry with backoff.
        Fresh::RandFailed => {
            schedule_resolution_retry(game_id, turn, Duration::from_secs(retry_delay(0).unwrap_or(5)));
            Ok(committed)
        }
    }
}

thread_local! {
    /// Games with a `raw_rand` call in flight, so a retry doesn't start a
    /// second one. Not stable: after an upgrade `start_timers` retries.
    static RESOLVING: std::cell::RefCell<std::collections::BTreeSet<GameId>> = const { std::cell::RefCell::new(std::collections::BTreeSet::new()) };
}

async fn raw_rand() -> Option<Vec<u8>> {
    let res = ic_cdk::call::Call::bounded_wait(Principal::management_canister(), "raw_rand").await;
    res.ok().and_then(|r| r.candid::<Vec<u8>>().ok())
}

/// Outcome of `resolve_with_fresh_randomness`.
enum Fresh {
    /// Another `raw_rand` call for this game is already in flight.
    InFlight,
    /// `raw_rand` failed; nothing was changed.
    RandFailed,
    /// The randomness was applied (`None` if the turn was no longer pending).
    Applied(Option<CommitResult>),
}

async fn resolve_with_fresh_randomness(game_id: GameId, turn: u32, caller: Option<Principal>) -> Fresh {
    if !RESOLVING.with(|r| r.borrow_mut().insert(game_id)) {
        return Fresh::InFlight;
    }
    let bytes = raw_rand().await;
    RESOLVING.with(|r| r.borrow_mut().remove(&game_id));
    let Some(bytes) = bytes else {
        return Fresh::RandFailed;
    };
    Fresh::Applied(state::with_mut(|s| {
        let viewer = caller.and_then(|c| auth::require_user(s, &c, time()).ok()).map(|u| u.id);
        let r = games::resolve_pending(s, viewer, time(), game_id, turn, &bytes).ok();
        // The bytes are used; fold them into the pool too.
        s.mix_entropy(&bytes);
        r
    }))
}

// ---------------------------------------------------------------- bots

/// Makes the bot for `level` (0 Easy, 1 Medium, 2 Hard), or changes the
/// colour and formation of the one that exists. Admins only.
#[update]
fn admin_create_bot(level: u8, color: Option<u8>, formation: Option<u8>) -> Res<TeamView> {
    require_admin()?;
    state::with_mut(|s| bots::create_bot(s, time(), level, color, formation))
}

/// The bots a player can start a game against, Easy first. Empty while bot
/// games are switched off.
#[query]
fn bot_teams() -> Vec<TeamView> {
    state::with(bots::list)
}

/// Starts a game against the bot of `level` right away.
#[update]
fn play_bot(level: u8) -> Res<GameView> {
    state::with_mut(|s| bots::play(s, msg_caller(), time(), level))
}

/// Bot worker only: every active bot game and the bot's turn in it.
#[query]
fn bot_turns() -> Res<Vec<bots::BotTurn>> {
    state::with(|s| bots::turns(s, &msg_caller(), time()))
}

/// Bot worker only: the bot's moves for a turn. Resolves the turn with fresh
/// randomness when the player has already moved, as `commit_moves` does.
#[update]
async fn bot_commit_moves(game_id: GameId, turn: u32, moves: Vec<Move>) -> Res<CommitResult> {
    let caller = msg_caller();
    let committed = state::with_mut(|s| bots::commit(s, &caller, game_id, turn, moves))?;
    if !(committed.game.committed1 && committed.game.committed2) {
        return Ok(committed);
    }
    match resolve_with_fresh_randomness(game_id, turn, None).await {
        Fresh::Applied(Some(r)) => Ok(CommitResult { resolved: r.resolved, game: committed_view(game_id).unwrap_or(r.game) }),
        Fresh::Applied(None) | Fresh::InFlight => Ok(committed),
        Fresh::RandFailed => {
            schedule_resolution_retry(game_id, turn, Duration::from_secs(retry_delay(0).unwrap_or(5)));
            Ok(committed)
        }
    }
}

/// The game as the bot sees it.
fn committed_view(game_id: GameId) -> Option<GameView> {
    state::with(|s| {
        let viewer = bots::bot_user(s, game_id);
        s.game(game_id).map(|g| games::view(&g, viewer))
    })
}

/// Bot worker only: claims the win for the bot from a player who stopped
/// moving, `bot_claim_grace_secs` after the turn deadline.
#[update]
fn bot_claim_timeout_win(game_id: GameId) -> Res<GameView> {
    let caller = msg_caller();
    state::with_mut(|s| bots::claim(s, &caller, time(), game_id))
}

/// Ends the game 3:0 for the caller when they moved in time and the
/// opponent missed the turn deadline. Optional; see `games::claim_timeout_win`.
#[update]
fn claim_timeout_win(game_id: GameId) -> Res<GameView> {
    state::with_mut(|s| games::claim_timeout_win(s, msg_caller(), time(), game_id))
}

#[update]
fn surrender(game_id: GameId) -> Res<GameView> {
    state::with_mut(|s| games::surrender(s, msg_caller(), time(), game_id))
}

#[query]
fn get_game(game_id: GameId) -> Option<GameView> {
    state::with(|s| {
        let viewer = auth::session_user(s, &msg_caller(), time()).map(|(_, u)| u.id);
        s.game(game_id).map(|g| games::view(&g, viewer))
    })
}

#[query]
fn get_turns(game_id: GameId, from_turn: u32, limit: u32) -> Vec<TurnView> {
    state::with(|s| games::turns(s, game_id, from_turn, limit))
}

#[query]
fn team_games(team_id: TeamId, limit: u32) -> Vec<GameSummary> {
    state::with(|s| games::team_games(s, team_id, limit))
}

#[query]
fn live_games(limit: u32) -> Vec<LiveGame> {
    state::with(|s| games::live_games(s, time(), limit))
}

#[query]
fn recent_games(limit: u32) -> Vec<GameSummary> {
    state::with(|s| games::recent_games(s, limit))
}

// ---------------------------------------------------------------- stats, events, ledger

#[query]
fn global_stats() -> GlobalStats {
    state::with(stats::global)
}

#[query]
fn get_events(since_seq: u64, limit: u32) -> Vec<Event> {
    state::with(|s| s.events.range(since_seq..).take(limit.min(200) as usize).map(|e| e.value().0).collect())
}

#[query]
fn sync_overview() -> Vec<ChainSyncOverview> {
    state::with(ledger::overview)
}

#[query]
fn game_sync_status(game_id: GameId) -> Vec<SyncEntry> {
    state::with(|s| ledger::game_status(s, game_id))
}

ic_cdk::export_candid!();

/// `getrandom` has no source on this target; randomness comes from `raw_rand`.
#[cfg(target_arch = "wasm32")]
fn no_getrandom(_: &mut [u8]) -> Result<(), getrandom::Error> {
    Err(getrandom::Error::UNSUPPORTED)
}
#[cfg(target_arch = "wasm32")]
getrandom::register_custom_getrandom!(no_getrandom);
