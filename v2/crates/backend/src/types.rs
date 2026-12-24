//! Candid types: stored records and the public API.

use candid::{CandidType, Principal};
use serde::{Deserialize, Serialize};
use ployball_engine::rating::Rating;
use ployball_engine::{Board, Clash as EngineClash, Frame, Move, Side};

pub type UserId = u64;
pub type TeamId = u64;
pub type GameId = u64;
pub type RequestId = u64;
/// Nanoseconds since the Unix epoch (IC time).
pub type Timestamp = u64;

pub const SECOND: u64 = 1_000_000_000;
pub const DAY_SECS: u64 = 24 * 60 * 60;

// ---------------------------------------------------------------- settings

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ChainConfig {
    /// EIP-155 chain id, e.g. 8453 for Base. 0 for non-EVM chains, which set `caip2`.
    pub chain_id: u64,
    pub name: String,
    pub testnet: bool,
    pub enabled: bool,
    /// CAIP-2 id for non-EVM chains, e.g. "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp".
    /// `None` for EVM chains (the id is then "eip155:<chain_id>").
    pub caip2: Option<String>,
}

impl ChainConfig {
    /// The CAIP-2 chain id.
    pub fn id(&self) -> String {
        self.caip2.clone().unwrap_or_else(|| format!("eip155:{}", self.chain_id))
    }
}

/// Where the canister reads an EVM chain through the EVM RPC canister.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct EvmRpcUrl {
    /// CAIP-2 id, e.g. "eip155:4663".
    pub chain: String,
    /// JSON-RPC endpoint. May carry an API key, so only admins can read it back.
    pub url: String,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum GameMode {
    /// Direct invite to a chosen team.
    Invite,
    /// Quick match: paired with whoever is waiting.
    Queue,
    /// Against a bot opponent (`play_bot`).
    Bot,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum VerificationLevel {
    Device,
    Orb,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum VerificationKind {
    WorldId,
}

/// Proof-of-human hook (World ID later). Nothing writes these yet.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Verification {
    pub kind: VerificationKind,
    pub level: VerificationLevel,
    pub nullifier: String,
    pub verified_at: Timestamp,
}

/// Per-mode switch: `None` means anyone may play this mode.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct GameModePolicy {
    pub mode: GameMode,
    pub requires_verification: Option<VerificationLevel>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Settings {
    /// Session length when the user has not chosen one (3 days).
    pub default_session_ttl_secs: u64,
    pub min_session_ttl_secs: u64,
    pub max_session_ttl_secs: u64,
    /// How long a sign-in message stays valid before it must be signed.
    pub sign_in_ttl_secs: u64,
    /// Domains (host[:port]) the sign-in message may name. Empty = any, for local dev only.
    pub allowed_domains: Vec<String>,
    pub chains: Vec<ChainConfig>,
    /// Time each side has to commit a turn.
    pub move_timeout_secs: u64,
    pub max_turns: u32,
    pub request_ttl_secs: u64,
    pub game_modes: Vec<GameModePolicy>,
    /// Extra admins besides the canister controllers.
    pub admins: Vec<Principal>,
    /// How long a public lobby stays in the Browse list after it opens (or is
    /// listed again). `None` = 30 minutes. The link keeps working after.
    pub lobby_listed_secs: Option<u64>,
    /// How long a "start game" request waits for the other player. `None` = 30 s.
    pub start_request_secs: Option<u64>,
    /// A game with no resolved turn for this long drops off Live games.
    /// `None` = 15 minutes.
    pub live_stale_secs: Option<u64>,
    /// Half-width of the "Near me" rating filter when creating a lobby, on
    /// the Glicko-2 1500 scale. `None` = 150. A setting so a rating
    /// rescale only needs a settings update.
    pub lobby_near_rating: Option<u64>,
    /// Seconds between storage housekeeping runs; `None` = one day. Expiry is
    /// checked on read, so this only bounds how long dead records linger.
    pub housekeeping_interval_secs: Option<u64>,
    /// WebAuthn RP id passkeys are bound to ("ployball.fun" in production,
    /// "preview.ployball.fun" on preview). `None` (local, staging): the host
    /// of the origin the passkey is made on.
    pub passkey_rp_id: Option<String>,
    /// JSON-RPC endpoints for smart-wallet (ERC-1271 / ERC-6492) checks, per
    /// EVM chain. Base mainnet falls back to the EVM RPC canister's own
    /// providers; every other chain needs an entry. Admin-only: `get_settings`
    /// hides it from everyone else.
    pub evm_rpc_urls: Option<Vec<EvmRpcUrl>>,
    /// Session keys of the bot worker (the off-chain service that plays the
    /// bot teams). Only they may call the `bot_*` endpoints. Admin-only:
    /// `get_settings` hides it from everyone else.
    pub bot_keys: Option<Vec<Principal>>,
    /// Whether players can start games against bots. `None` = yes.
    pub bots_enabled: Option<bool>,
    /// Whether games against bots change ratings. `None` = yes.
    pub bot_games_rated: Option<bool>,
    /// How long past the turn deadline a bot waits before it claims the win
    /// from a player who stopped moving. `None` = 5 minutes.
    pub bot_claim_grace_secs: Option<u64>,
}

pub const DEFAULT_BOT_CLAIM_GRACE_SECS: u64 = 5 * 60;

pub const DEFAULT_LOBBY_NEAR_RATING: u64 = 150;
pub const DEFAULT_LOBBY_LISTED_SECS: u64 = 30 * 60;
pub const DEFAULT_START_REQUEST_SECS: u64 = 30;
pub const DEFAULT_LIVE_STALE_SECS: u64 = 15 * 60;

/// Default housekeeping period (one day).
pub const DEFAULT_HOUSEKEEPING_SECS: u64 = DAY_SECS;
/// Allowed range for `housekeeping_interval_secs`: one hour to one week.
pub const HOUSEKEEPING_SECS_RANGE: std::ops::RangeInclusive<u64> = 3_600..=7 * DAY_SECS;

impl Settings {
    pub fn lobby_listed_secs(&self) -> u64 {
        self.lobby_listed_secs.unwrap_or(DEFAULT_LOBBY_LISTED_SECS)
    }
    pub fn start_request_secs(&self) -> u64 {
        self.start_request_secs.unwrap_or(DEFAULT_START_REQUEST_SECS)
    }
    pub fn live_stale_secs(&self) -> u64 {
        self.live_stale_secs.unwrap_or(DEFAULT_LIVE_STALE_SECS)
    }
    pub fn lobby_near_rating(&self) -> u64 {
        self.lobby_near_rating.unwrap_or(DEFAULT_LOBBY_NEAR_RATING)
    }
    pub fn housekeeping_secs(&self) -> u64 {
        self.housekeeping_interval_secs.unwrap_or(DEFAULT_HOUSEKEEPING_SECS)
    }
    pub fn bots_enabled(&self) -> bool {
        self.bots_enabled.unwrap_or(true)
    }
    pub fn bot_games_rated(&self) -> bool {
        self.bot_games_rated.unwrap_or(true)
    }
    pub fn bot_claim_grace_secs(&self) -> u64 {
        self.bot_claim_grace_secs.unwrap_or(DEFAULT_BOT_CLAIM_GRACE_SECS)
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            default_session_ttl_secs: 3 * DAY_SECS,
            min_session_ttl_secs: 60 * 60,
            max_session_ttl_secs: 30 * DAY_SECS,
            sign_in_ttl_secs: 10 * 60,
            allowed_domains: vec![],
            chains: default_chains(),
            move_timeout_secs: 60,
            max_turns: 45,
            request_ttl_secs: 10 * 60,
            game_modes: vec![
                GameModePolicy { mode: GameMode::Invite, requires_verification: None },
                GameModePolicy { mode: GameMode::Queue, requires_verification: None },
            ],
            admins: vec![],
            lobby_listed_secs: None,
            start_request_secs: None,
            live_stale_secs: None,
            lobby_near_rating: None,
            housekeeping_interval_secs: None,
            passkey_rp_id: None,
            evm_rpc_urls: None,
            bot_keys: None,
            bots_enabled: None,
            bot_games_rated: None,
            bot_claim_grace_secs: None,
        }
    }
}

/// CAIP-2 references (first 32 base58 chars of the genesis hash) of Solana clusters.
pub const SOLANA_MAINNET: &str = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
pub const SOLANA_DEVNET: &str = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

pub fn default_chains() -> Vec<ChainConfig> {
    let c = |chain_id, name: &str, testnet| ChainConfig { chain_id, name: name.to_string(), testnet, enabled: true, caip2: None };
    let sol = |reference: &str, name: &str, testnet| ChainConfig { chain_id: 0, name: name.to_string(), testnet, enabled: true, caip2: Some(format!("solana:{reference}")) };
    vec![
        c(8453, "Base", false),
        c(84532, "Base Sepolia", true),
        c(4663, "Robinhood Chain", false),
        c(46630, "Robinhood Chain Testnet", true),
        sol(SOLANA_MAINNET, "Solana", false),
        sol(SOLANA_DEVNET, "Solana Devnet", true),
    ]
}

/// Partial update for `admin_update_settings`; `None` keeps the current value.
#[derive(CandidType, Deserialize, Clone, Debug, Default)]
pub struct SettingsUpdate {
    pub default_session_ttl_secs: Option<u64>,
    pub min_session_ttl_secs: Option<u64>,
    pub max_session_ttl_secs: Option<u64>,
    pub sign_in_ttl_secs: Option<u64>,
    pub allowed_domains: Option<Vec<String>>,
    pub chains: Option<Vec<ChainConfig>>,
    pub move_timeout_secs: Option<u64>,
    pub max_turns: Option<u32>,
    pub request_ttl_secs: Option<u64>,
    pub game_modes: Option<Vec<GameModePolicy>>,
    pub admins: Option<Vec<Principal>>,
    pub lobby_listed_secs: Option<u64>,
    pub start_request_secs: Option<u64>,
    pub live_stale_secs: Option<u64>,
    pub lobby_near_rating: Option<u64>,
    pub housekeeping_interval_secs: Option<u64>,
    /// An empty string clears the setting.
    pub passkey_rp_id: Option<String>,
    pub evm_rpc_urls: Option<Vec<EvmRpcUrl>>,
    /// Replaces the bot worker's keys; an empty list removes them all.
    pub bot_keys: Option<Vec<Principal>>,
    pub bots_enabled: Option<bool>,
    pub bot_games_rated: Option<bool>,
    pub bot_claim_grace_secs: Option<u64>,
}

/// Init / upgrade argument. Everything is optional so `()` and `(null)` work.
#[derive(CandidType, Deserialize, Clone, Debug, Default)]
pub struct InitArgs {
    pub settings: Option<SettingsUpdate>,
}

// ---------------------------------------------------------------- users & auth

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct User {
    pub id: UserId,
    pub created_at: Timestamp,
    /// CAIP-2 id of the chain the user first signed in from, e.g. "eip155:8453".
    /// Shown as a badge next to the team name. Empty for an email account
    /// until it links a wallet.
    pub home_chain: String,
    /// Sign-in identities: wallets ("eip155:0xabc…", chain-agnostic EOAs) and
    /// at most one email ("email:name@example.com").
    pub identities: Vec<String>,
    pub team_id: Option<TeamId>,
    pub verifications: Vec<Verification>,
    /// The user's own session length; `None` uses the default.
    pub session_ttl_secs: Option<u64>,
    pub last_login_at: Timestamp,
    /// The wallet that will receive rewards later, with `home_chain` as its
    /// chain. `None` until set; then the first wallet counts (see
    /// `account::main_wallet`).
    pub main_wallet: Option<String>,
    /// WebAuthn `user.id` (16 random bytes), made with the first passkey so
    /// the passkey never carries the internal user id.
    pub user_handle: Option<Vec<u8>>,
    /// The "add an email" sheet for passkey-only accounts was dismissed.
    pub backup_nudge_seen: Option<bool>,
    /// A bot account (made by `admin_create_bot`). It has no sign-in
    /// identities; the bot worker plays it through the `bot_*` endpoints.
    pub is_bot: Option<bool>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Session {
    pub user_id: UserId,
    pub identity: String,
    pub chain_id: u64,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
    /// Short label sent by the browser, e.g. "iPhone · Safari".
    pub device: Option<String>,
    /// Last time the player proved it is them in this session (sign-in or
    /// "Confirm it's you"); `None` counts as `created_at`.
    pub verified_at: Option<Timestamp>,
}

/// Stored email login; see `crate::email`.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct EmailCredential {
    pub user_id: UserId,
    #[serde(with = "serde_bytes")]
    pub salt: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub hash: Vec<u8>,
    pub iterations: u32,
    /// Wrong passwords in a row; the account locks at `email::MAX_FAILURES`.
    pub failed_attempts: u32,
    pub locked_until: Timestamp,
    pub created_at: Timestamp,
    pub password_changed_at: Timestamp,
    /// Set once the owner proved the inbox (a password reset link). Optional
    /// so records stored before it still decode.
    pub email_verified_at: Option<Timestamp>,
}

#[derive(CandidType, Deserialize, Clone, Debug)]
pub struct EmailCredentials {
    pub email: String,
    /// PBKDF2-HMAC-SHA256(password, "ployball:" + lower-cased email,
    /// 210 000 rounds, 32 bytes), computed in the browser.
    #[serde(with = "serde_bytes")]
    pub password_key: Vec<u8>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum AuthPurpose {
    Login,
    LinkWallet,
    /// "Confirm it's you" with a wallet signature.
    StepUp,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PendingAuth {
    pub purpose: AuthPurpose,
    /// Lower-case 0x address.
    pub address: String,
    /// EIP-155 id; 0 for Solana (see `chain`).
    pub chain_id: u64,
    /// CAIP-2 chain. `None` in challenges made before Solana support (EVM, see `chain_id`).
    pub chain: Option<String>,
    pub message: String,
    pub expires_at: Timestamp,
    pub session_expires_at: Timestamp,
    /// For a wallet link: the account that asked for it.
    pub user_id: Option<UserId>,
}

#[derive(CandidType, Deserialize, Clone, Debug)]
pub struct PrepareSignIn {
    /// 0x-prefixed EVM address, or the base58 public key of a Solana wallet.
    pub address: String,
    /// CAIP-2 chain, e.g. "eip155:8453" or "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp".
    pub chain: Option<String>,
    /// Deprecated: EIP-155 chain id. Used only when `chain` is not set.
    pub chain_id: Option<u64>,
    /// `window.location.host` of the frontend; must be an allowed domain.
    pub domain: String,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct SignInMessage {
    pub message: String,
    pub expires_at: Timestamp,
    pub session_expires_at: Timestamp,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct SessionInfo {
    pub user: User,
    pub team: Option<TeamView>,
    pub session_expires_at: Timestamp,
    pub new_user: bool,
}

// ---------------------------------------------------------------- passkeys & account

/// Stored passkey; see `crate::passkey`. Keyed by credential id.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PasskeyCredential {
    pub user_id: UserId,
    /// The RP id the passkey was made for, e.g. "ployball.fun".
    pub rp_id: String,
    /// COSE_Key as sent at registration.
    #[serde(with = "serde_bytes")]
    pub public_key: Vec<u8>,
    /// -7 ES256, -8 EdDSA, -257 RS256.
    pub alg: i32,
    /// 0 for synced passkeys.
    pub sign_count: u32,
    /// Which password manager or device made it.
    #[serde(with = "serde_bytes")]
    pub aaguid: Vec<u8>,
    pub backup_eligible: bool,
    pub transports: Vec<String>,
    pub name: String,
    pub created_at: Timestamp,
    pub last_used_at: Timestamp,
}

/// Per-identity facts for the Account page; created lazily.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct IdentityInfo {
    pub added_at: Timestamp,
    pub last_used_at: Timestamp,
    pub label: Option<String>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum PasskeyPurpose {
    SignUp,
    Login,
    Add,
    StepUp,
}

/// An open passkey challenge, per session principal.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PasskeyChallenge {
    #[serde(with = "serde_bytes")]
    pub challenge: Vec<u8>,
    pub purpose: PasskeyPurpose,
    pub expires_at: Timestamp,
    /// The account that asked (Add, StepUp).
    pub user_id: Option<UserId>,
    /// The WebAuthn user handle handed out with a SignUp or Add challenge.
    pub user_handle: Option<Vec<u8>>,
}

/// What the browser needs to start a WebAuthn ceremony.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct PasskeyOptions {
    #[serde(with = "serde_bytes")]
    pub challenge: Vec<u8>,
    /// The RP id to use; `None` = the page's own host.
    pub rp_id: Option<String>,
    pub expires_at: Timestamp,
    /// WebAuthn `user.id` for SignUp and Add.
    pub user_handle: Option<Vec<u8>>,
    /// Add: the account's passkeys, so the device doesn't make a duplicate.
    pub exclude_credentials: Vec<serde_bytes::ByteBuf>,
    /// StepUp: the account's passkeys.
    pub allow_credentials: Vec<serde_bytes::ByteBuf>,
}

/// Result of `navigator.credentials.create()`.
#[derive(CandidType, Deserialize, Clone, Debug)]
pub struct PasskeyRegistration {
    #[serde(with = "serde_bytes")]
    pub credential_id: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub client_data_json: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub attestation_object: Vec<u8>,
    pub transports: Vec<String>,
}

/// Result of `navigator.credentials.get()`.
#[derive(CandidType, Deserialize, Clone, Debug)]
pub struct PasskeyAssertion {
    #[serde(with = "serde_bytes")]
    pub credential_id: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub client_data_json: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub authenticator_data: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub signature: Vec<u8>,
    pub user_handle: Option<Vec<u8>>,
}

#[derive(CandidType, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum EmailStatus {
    Existing,
    New,
}

/// The method being added already belongs to another account.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct OwnedByOther {
    /// The other account's team, if it has one.
    pub team: Option<TeamView>,
    pub rating: u64,
    pub games: u64,
    /// False when both accounts have history (or the merged account would
    /// break a limit); `reason` says why.
    pub can_merge: bool,
    pub reason: Option<String>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub enum AddResult {
    Added(User),
    /// Nothing was added. If `can_merge`, `merge_preview` and `confirm_merge`
    /// work for the next 5 minutes.
    OwnedByOther(OwnedByOther),
}

/// Kept for 5 minutes after an add flow proved ownership of a method that
/// belongs to another account.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PendingMerge {
    pub user_id: UserId,
    pub other_user_id: UserId,
    pub identity: String,
    pub expires_at: Timestamp,
}

/// One side of a merge, as shown on the confirmation screen.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MergeSide {
    pub team: Option<TeamView>,
    pub rating: u64,
    pub games: u64,
    /// "passkey", "email" or "wallet", one entry per method.
    pub methods: Vec<String>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MergePreview {
    /// The method being added.
    pub identity: String,
    /// The signed-in account.
    pub mine: MergeSide,
    /// The account that owns the method.
    pub other: MergeSide,
    /// True when the signed-in account is the one that survives (the other is folded in).
    pub keep_mine: bool,
    pub expires_at: Timestamp,
}

#[derive(CandidType, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum MethodKind {
    Passkey,
    Email,
    Wallet,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct PasskeyView {
    pub name: String,
    #[serde(with = "serde_bytes")]
    pub aaguid: Vec<u8>,
    pub backup_eligible: bool,
    pub transports: Vec<String>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MethodView {
    pub identity: String,
    pub kind: MethodKind,
    pub added_at: Timestamp,
    pub last_used_at: Timestamp,
    pub label: Option<String>,
    pub passkey: Option<PasskeyView>,
    /// The method this session signed in with.
    pub this_session: bool,
    pub is_main_wallet: bool,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MainWallet {
    pub identity: String,
    /// CAIP-2 chain that will receive rewards.
    pub chain: String,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct DeviceView {
    /// Short hash of the session principal; principals are never shown.
    pub id: String,
    pub device: Option<String>,
    /// The identity kind it signed in with.
    pub method: MethodKind,
    pub signed_in_at: Timestamp,
    pub last_verified_at: Timestamp,
    pub expires_at: Timestamp,
    pub current: bool,
}

/// Everything the Account page shows.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct AccountView {
    pub user_id: UserId,
    pub created_at: Timestamp,
    pub team: Option<TeamView>,
    pub methods: Vec<MethodView>,
    pub devices: Vec<DeviceView>,
    pub main_wallet: Option<MainWallet>,
    pub session_ttl_secs: Option<u64>,
    pub default_session_ttl_secs: u64,
    pub session_expires_at: Timestamp,
    /// "Confirm it's you" is fresh until then; `None` or in the past = needed.
    pub verified_until: Option<Timestamp>,
    pub has_email: bool,
    /// Passkey-only (no email): show the backup warning.
    pub show_backup_nudge: bool,
    pub max_passkeys: u32,
    pub max_wallets: u32,
    pub max_devices: u32,
}

// ---------------------------------------------------------------- teams & lobby

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Team {
    pub id: TeamId,
    pub owner: UserId,
    pub name: String,
    /// Country id from countryList.json, as in v1.
    pub country: u16,
    /// Rounded Glicko-2 rating (1500 scale), kept for sorting and views.
    pub rating: u64,
    pub created_at: Timestamp,
    pub games: u64,
    pub wins: u64,
    pub draws: u64,
    pub losses: u64,
    pub goals_for: u64,
    pub goals_against: u64,
    pub active_game: Option<GameId>,
    pub outgoing_request: Option<RequestId>,
    /// Full Glicko-2 state; `None` means a team that has not played a rated
    /// game yet (1500 ± 350).
    pub glicko: Option<Rating>,
    /// When `glicko` was last updated; RD grows from here while idle.
    pub rated_at: Option<Timestamp>,
    /// Kit colour: index into the frontend's fixed palette (`0..TEAM_COLORS`).
    /// `None` means the team never chose one; the frontend shows a default.
    pub color: Option<u8>,
    /// Formation id (`0..FORMATIONS`: 2-2-1, 3-1-1, 1-3-1, 2-1-2) the team
    /// lines up in at kick-off; `None` means 0 (2-2-1).
    pub formation: Option<u8>,
    /// Rated games and rating gained in the current calendar month, for the
    /// monthly leaderboard. `None` (or an older month) means none yet.
    pub month: Option<MonthStats>,
    /// Set on a bot's team: its level (0 Easy, 1 Medium, 2 Hard). A bot team
    /// can play many games at once and is left off boards, search and stats.
    pub bot_level: Option<u8>,
}

/// One team's rated games in a calendar month (UTC).
#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct MonthStats {
    /// Year and month as `yyyymm`, e.g. 202611.
    pub month: u32,
    /// Rated games played this month, and how they ended.
    pub games: u32,
    pub wins: u32,
    pub draws: u32,
    pub losses: u32,
    /// Rating gained this month, counting only games the team started with
    /// a settled rating (a new team finding its level doesn't count).
    pub gain: i64,
}

/// Which teams the all-time board lists. The default lists every team.
#[derive(CandidType, Deserialize, Clone, Copy, Debug, Default, PartialEq)]
pub struct BoardFilter {
    /// Only teams whose rating has settled (RD ≤ 110 as of now).
    pub settled_only: bool,
    /// Only teams with a rated game in the last 30 days.
    pub active_only: bool,
}

/// A row of the all-time board.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct BoardEntry {
    pub team: TeamView,
    /// 1-based place in the filtered list.
    pub rank: u64,
    /// Rating settled as of now (RD ≤ 110 after idle growth).
    pub settled: bool,
    /// A rated game in the last 30 days.
    pub active: bool,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct TeamBoard {
    /// Teams that pass the filter.
    pub total: u64,
    pub entries: Vec<BoardEntry>,
}

/// A row of the monthly leaderboard.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MonthlyEntry {
    pub team: TeamView,
    pub games: u32,
    pub wins: u32,
    pub draws: u32,
    pub losses: u32,
    pub gain: i64,
}

/// The monthly leaderboard page: teams with enough rated games this month,
/// by rating gained.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MonthlyBoard {
    /// `yyyymm` of the month shown.
    pub month: u32,
    /// Rated games a team needs this month to be listed.
    pub min_games: u32,
    /// Teams on the whole board (not just this page).
    pub total: u64,
    pub entries: Vec<MonthlyEntry>,
}

/// A team's place on the monthly leaderboard.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MonthlyStanding {
    /// `None` until the team has `min_games` rated games this month.
    pub rank: Option<u64>,
    pub games: u32,
    pub wins: u32,
    pub draws: u32,
    pub losses: u32,
    pub gain: i64,
}

impl Team {
    /// Glicko-2 state as of `now`, with RD grown for the idle time.
    pub fn rating_at(&self, now: Timestamp) -> Rating {
        let r = self.glicko.unwrap_or_default();
        match self.rated_at {
            Some(at) => r.decayed(now.saturating_sub(at)),
            None => r,
        }
    }
}

/// A team as other players see it, with the owner's chain badge.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct TeamView {
    pub id: TeamId,
    pub name: String,
    pub country: u16,
    pub rating: u64,
    /// Rating deviation ("1620 ± 40") as of the last rated game.
    pub rating_deviation: u64,
    /// RD above 110: the rating is still settling.
    pub provisional: bool,
    pub home_chain: String,
    pub verified_human: bool,
    pub games: u64,
    pub wins: u64,
    pub draws: u64,
    pub losses: u64,
    pub goals_for: u64,
    pub goals_against: u64,
    pub active_game: Option<GameId>,
    pub created_at: Timestamp,
    /// Results of the last finished games, newest first (at most 5).
    pub form: Vec<Outcome>,
    /// Kit colour palette index, `None` if never chosen.
    pub color: Option<u8>,
    /// Formation id, `None` means 0 (2-2-1).
    pub formation: Option<u8>,
    /// A bot's team: its level (0 Easy, 1 Medium, 2 Hard).
    pub bot_level: Option<u8>,
}

/// Answer of `team_name_status`.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum TeamNameStatus {
    Free,
    Taken,
    /// Already the caller's own team name (any capitalisation).
    Yours,
    /// Breaks the name rules; the text says how.
    Invalid(String),
}

#[derive(CandidType, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Win,
    Draw,
    Loss,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct GameRequest {
    pub id: RequestId,
    pub from_team: TeamId,
    pub to_team: TeamId,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct GameRequestView {
    pub id: RequestId,
    pub from_team: TeamView,
    pub to_team: TeamView,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
}

/// The caller's lobby overview, polled by the home page.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct Lobby {
    pub incoming: Vec<GameRequestView>,
    pub outgoing: Vec<GameRequestView>,
    pub in_queue: bool,
    pub active_game: Option<GameId>,
    /// The open lobby the caller's team hosts, if any.
    pub hosting: Option<LobbyView>,
    /// The open lobby the caller's team sits in as the guest, if any.
    pub joined: Option<LobbyView>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum LobbyStatus {
    Open,
    /// Both players confirmed; `game_id` is set.
    Started,
    /// The host closed it, or one of the teams started another game.
    Closed,
    /// Nobody started a game within the lobby's lifetime (24 h).
    Expired,
}

#[derive(CandidType, Deserialize, Clone, Debug, Default)]
pub struct LobbyOpts {
    /// Listed in Browse; private lobbies are reachable only by link.
    pub public: bool,
    /// Rating range for guests, on the same scale as `Team::rating`.
    pub min_rating: Option<u64>,
    pub max_rating: Option<u64>,
    /// Only this team may join. It sees the lobby under Invites.
    pub invited_team: Option<TeamId>,
}

/// One player asked to start; the other has until `expires_at` to confirm.
#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct StartRequest {
    pub by: TeamId,
    pub expires_at: Timestamp,
}

/// Stored lobby (its own stable map; never reuse another type's layout).
/// Times are checked when read, no timer changes them.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct GameLobby {
    pub code: String,
    pub host_team: TeamId,
    pub public: bool,
    pub min_rating: Option<u64>,
    pub max_rating: Option<u64>,
    pub invited_team: Option<TeamId>,
    pub guest_team: Option<TeamId>,
    pub start_request: Option<StartRequest>,
    pub created_at: Timestamp,
    /// Shown in Browse until then (public lobbies with a free seat only).
    pub listed_until: Timestamp,
    pub expires_at: Timestamp,
    pub status: LobbyStatus,
    pub game_id: Option<GameId>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct LobbyView {
    pub code: String,
    pub host: TeamView,
    pub guest: Option<TeamView>,
    pub invited: Option<TeamView>,
    pub public: bool,
    pub min_rating: Option<u64>,
    pub max_rating: Option<u64>,
    pub created_at: Timestamp,
    pub listed_until: Timestamp,
    pub expires_at: Timestamp,
    /// In the Browse list right now.
    pub listed: bool,
    /// Status as of the call: an open lobby past `expires_at` reads `Expired`.
    pub status: LobbyStatus,
    pub game_id: Option<GameId>,
    /// Only while it is still waiting for an answer.
    pub start_request: Option<StartRequest>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct LobbyList {
    /// Public lobbies with a free seat, newest first.
    pub lobbies: Vec<LobbyView>,
    /// Open lobbies that invite the caller's team.
    pub invites: Vec<LobbyView>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub enum QuickMatch {
    /// Took the seat in someone's lobby and asked to start.
    Joined(LobbyView),
    /// Nothing fitting was open: this is the caller's own public lobby.
    Created(LobbyView),
}

/// Results between two teams, from the first team's side.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct HeadToHead {
    pub played: u64,
    pub wins: u64,
    pub draws: u64,
    pub losses: u64,
    /// Newest first, at most 5.
    pub last: Vec<Outcome>,
}

#[derive(CandidType, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct GoalMark {
    pub turn: u32,
    pub side: Side,
}

/// A game in progress for the Live games list.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct LiveGame {
    pub id: GameId,
    pub team1: TeamView,
    pub team2: TeamView,
    pub score1: u8,
    pub score2: u8,
    pub turns_played: u32,
    pub max_turns: u32,
    pub created_at: Timestamp,
    /// When the last turn resolved (the start, before the first one).
    pub last_move_at: Timestamp,
    pub goals: Vec<GoalMark>,
}

// ---------------------------------------------------------------- games

#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum GameStatus {
    Active,
    /// Played all turns.
    Finished,
    /// One side missed the turn deadline and the other claimed the win: 3:0,
    /// rated as a win.
    FinishedByTimeout,
    /// No longer produced: games no longer end on time by themselves. Kept so
    /// stored games still decode.
    Abandoned,
    /// A player conceded; the opponent wins 3:0, rated as a win unless no
    /// turn was played.
    Surrendered,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct GameTeam {
    pub team_id: TeamId,
    pub user_id: UserId,
    pub name: String,
    pub country: u16,
    pub home_chain: String,
    pub rating_before: u64,
    /// `None` while active and for unrated games.
    pub rating_after: Option<u64>,
    /// `Some(true)` for games started on the Glicko-2 1500 scale; `None` for
    /// older games, whose `rating_before`/`rating_after` are Elo ×100 (10000 = 100.00).
    pub glicko2: Option<bool>,
    /// Kit colour palette index as of game start; later colour changes do not
    /// affect the game. `None` if the team had not chosen one.
    pub color: Option<u8>,
    /// A bot's level (0 Easy, 1 Medium, 2 Hard); `None` for a player.
    pub bot_level: Option<u8>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Game {
    pub id: GameId,
    pub mode: GameMode,
    pub team1: GameTeam,
    pub team2: GameTeam,
    pub status: GameStatus,
    pub winner: Option<Side>,
    pub score1: u8,
    pub score2: u8,
    /// Turns resolved so far; the turn being played is `turns_played + 1`.
    pub turns_played: u32,
    pub max_turns: u32,
    pub board: Board,
    pub pending1: Option<Vec<Move>>,
    pub pending2: Option<Vec<Move>>,
    pub created_at: Timestamp,
    pub turn_started_at: Timestamp,
    pub move_timeout_secs: u64,
    pub finished_at: Option<Timestamp>,
    /// Bumped on every change; clients poll and refetch when it moves.
    pub version: u64,
    /// sha256 chain over every resolved turn, for the home-chain ledger.
    #[serde(with = "serde_bytes")]
    pub history_hash: Vec<u8>,
    /// Rules the game is played under; `None` (stored before this field
    /// existed) means version 1.
    pub rules_version: Option<u8>,
    /// Formation ids of the two teams; `None` means formation 0.
    pub formation1: Option<u8>,
    pub formation2: Option<u8>,
    /// Penalty kicks among `turns_played`; they don't count toward
    /// `max_turns`. `None` (stored before this field existed) means 0.
    pub penalty_turns: Option<u32>,
}

impl Game {
    /// Normal (non-penalty) turns played, the ones `max_turns` limits.
    pub fn normal_turns(&self) -> u32 {
        self.turns_played - self.penalty_turns.unwrap_or(0)
    }

    pub fn rules_version(&self) -> u8 {
        self.rules_version.unwrap_or(1)
    }

    pub fn formations(&self) -> (u8, u8) {
        (self.formation1.unwrap_or(0), self.formation2.unwrap_or(0))
    }
}

/// What a stored turn was: a normal turn or a penalty kick.
#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum TurnKind {
    Normal,
    Penalty,
}

impl TurnKind {
    /// Bit 0: penalty kick. Bits 1-2: reset (0 none, 1 kick-off, 2 penalty
    /// positions).
    pub fn pack(kind: TurnKind, reset: Option<Reset>) -> u8 {
        let k = match kind { TurnKind::Normal => 0, TurnKind::Penalty => 1 };
        let r = match reset { None => 0, Some(Reset::Kickoff) => 1, Some(Reset::PenaltyPositions) => 2 };
        k | (r << 1)
    }

    pub fn unpack(b: u8) -> (TurnKind, Option<Reset>) {
        let kind = if b & 1 == 1 { TurnKind::Penalty } else { TurnKind::Normal };
        let reset = match (b >> 1) & 3 { 1 => Some(Reset::Kickoff), 2 => Some(Reset::PenaltyPositions), _ => None };
        (kind, reset)
    }
}

/// Positions the players were moved to after a turn: the kick-off formation
/// after a goal, or the penalty formation after a line-up foul.
#[derive(CandidType, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reset {
    Kickoff,
    PenaltyPositions,
}

/// A resolved turn as stored: packed moves and clash results, no frames. See
/// `ployball_engine::pack` for the blob layouts. The board is replayed from
/// these, so the record stays valid when the rules change.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct StoredTurn {
    pub turn: u32,
    #[serde(with = "serde_bytes")]
    pub moves1: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub moves2: Vec<u8>,
    /// First 16 bytes of the turn seed (derived from `raw_rand`); the clash
    /// results themselves are in `clashes`.
    #[serde(with = "serde_bytes")]
    pub seed: Vec<u8>,
    #[serde(with = "serde_bytes")]
    pub clashes: Vec<u8>,
    pub goal: Option<Side>,
    pub resolved_at: Timestamp,
    /// Turn type and reset in one byte (see `TurnKind::pack`), kept small so
    /// a turn fits one stable-map slot. `None` on turns stored before this
    /// field existed; replay then works out the type and reset.
    pub kind: Option<u8>,
}

/// A clash as returned by `get_turns`: the engine's `Clash` with the roll
/// and the chance as options, empty for turns stored before rolls were kept.
/// The challenger wins when `roll < chance`, otherwise the other side does.
/// A penalty save has chance 100, roll 0.
#[derive(CandidType, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Clash {
    /// Index of the resolution step the clash happened in.
    pub step: u8,
    pub team1_player: u8,
    /// In an interception the missing side's player is `NO_PLAYER` (15).
    pub team2_player: u8,
    pub winner: Side,
    /// The roll, 0..=99.
    pub roll: Option<u8>,
    /// The chance in % the challenger needed.
    pub chance: Option<u8>,
}

impl From<EngineClash> for Clash {
    fn from(c: EngineClash) -> Self {
        // Engine clashes have chance 0 when nothing was recorded.
        let known = c.chance > 0;
        Clash { step: c.step, team1_player: c.team1_player, team2_player: c.team2_player, winner: c.winner, roll: known.then_some(c.roll), chance: known.then_some(c.chance) }
    }
}

/// A resolved turn as returned by `get_turns`: moves with their `from` cells
/// restored and the clash results. The browser replays the turn from these.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct TurnView {
    pub turn: u32,
    pub team1_moves: Vec<Move>,
    pub team2_moves: Vec<Move>,
    #[serde(with = "serde_bytes")]
    pub seed: Vec<u8>,
    pub clashes: Vec<Clash>,
    pub goal: Option<Side>,
    pub resolved_at: Timestamp,
    /// The side that ended this turn with 3+ players in a line, so the other
    /// side shoots a penalty on the next turn.
    pub foul: Option<Side>,
    /// Normal turn or penalty kick.
    pub kind: TurnKind,
    /// Kick-off positions after a goal, or penalty positions after a foul.
    pub reset: Option<Reset>,
}

/// The pre-replay turn format (legacy map at MemoryId 10, cleared on upgrade).
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TurnRecord {
    pub turn: u32,
    pub team1_moves: Vec<Move>,
    pub team2_moves: Vec<Move>,
    /// Randomness for this turn (derived from `raw_rand`); clash rolls come from it.
    #[serde(with = "serde_bytes")]
    pub seed: Vec<u8>,
    pub rolls: Vec<u8>,
    pub frames: Vec<Frame>,
    pub goal: Option<Side>,
    pub resolved_at: Timestamp,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct GameView {
    pub id: GameId,
    pub mode: GameMode,
    pub team1: GameTeam,
    pub team2: GameTeam,
    pub status: GameStatus,
    pub winner: Option<Side>,
    pub score1: u8,
    pub score2: u8,
    pub turns_played: u32,
    /// Penalty kicks among `turns_played`; they don't count toward `max_turns`.
    pub penalty_turns: u32,
    pub max_turns: u32,
    pub board: Board,
    pub committed1: bool,
    pub committed2: bool,
    /// The caller's side in this game, if they play in it.
    pub my_side: Option<Side>,
    /// The caller's own committed moves for the current turn.
    pub my_pending: Option<Vec<Move>>,
    pub created_at: Timestamp,
    pub turn_started_at: Timestamp,
    pub turn_deadline: Timestamp,
    pub finished_at: Option<Timestamp>,
    pub version: u64,
    pub rules_version: u8,
    pub formation1: u8,
    pub formation2: u8,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct CommitResult {
    /// True when this commit completed the turn and it was resolved.
    pub resolved: bool,
    pub game: GameView,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct GameSummary {
    pub id: GameId,
    pub team1: GameTeam,
    pub team2: GameTeam,
    pub status: GameStatus,
    pub winner: Option<Side>,
    pub score1: u8,
    pub score2: u8,
    pub created_at: Timestamp,
    pub finished_at: Option<Timestamp>,
}

// ---------------------------------------------------------------- events & stats

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum EventKind {
    UserCreated { user_id: UserId, identity: String, home_chain: String },
    WalletLinked { user_id: UserId, identity: String },
    EmailLinked { user_id: UserId },
    TeamCreated { team_id: TeamId, user_id: UserId, name: String },
    GameRequested { request_id: RequestId, from_team: TeamId, to_team: TeamId },
    GameRequestClosed { request_id: RequestId, reason: String },
    GameStarted { game_id: GameId, team1: TeamId, team2: TeamId },
    TurnResolved { game_id: GameId, turn: u32, score1: u8, score2: u8 },
    GameFinished { game_id: GameId, status: GameStatus, score1: u8, score2: u8, winner: Option<Side> },
    SettingsChanged { by: Principal },
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Event {
    pub seq: u64,
    pub at: Timestamp,
    pub kind: EventKind,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct GlobalStats {
    pub users: u64,
    pub teams: u64,
    pub games: u64,
    pub active_games: u64,
    pub finished_games: u64,
    pub goals: u64,
    pub teams_by_chain: Vec<(String, u64)>,
}

// ---------------------------------------------------------------- home-chain ledger (stub)

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum SyncState {
    Pending,
    InFlight { batch: u64 },
    Synced { batch: u64, tx_hash: String },
    Failed { attempts: u32, error: String },
}

/// One finished game waiting to be written to one home chain.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SyncEntry {
    pub game_id: GameId,
    pub chain: String,
    pub state: SyncState,
    pub queued_at: Timestamp,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct ChainSyncOverview {
    pub chain: String,
    pub pending: u64,
    pub in_flight: u64,
    pub synced: u64,
    pub failed: u64,
    pub oldest_pending_at: Option<Timestamp>,
}

// ---------------------------------------------------------------- misc

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct Health {
    pub version: String,
    pub time: Timestamp,
    pub cycles: u128,
    pub entropy_ready: bool,
    pub users: u64,
    pub active_games: u64,
}

/// Every update method returns `Result<T, String>` with a readable error.
pub type Res<T> = Result<T, String>;
