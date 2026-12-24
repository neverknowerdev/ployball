//! Stable-memory storage. Every map lives in its own virtual memory, so state
//! survives upgrades without pre/post-upgrade serialization.

use crate::types::*;
use candid::{CandidType, Principal};
use ic_stable_structures::memory_manager::{MemoryId, MemoryManager, VirtualMemory};
use ic_stable_structures::storable::Bound;
use ic_stable_structures::{DefaultMemoryImpl, StableBTreeMap, StableCell, Storable};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::cell::RefCell;

type Mem = VirtualMemory<DefaultMemoryImpl>;

/// Candid-encoded value wrapper for stable maps.
#[derive(Clone, Debug)]
pub struct Stored<T>(pub T);

impl<T: CandidType + for<'de> Deserialize<'de>> Storable for Stored<T> {
    fn to_bytes(&self) -> Cow<'_, [u8]> {
        Cow::Owned(candid::encode_one(&self.0).expect("candid encode"))
    }
    fn into_bytes(self) -> Vec<u8> {
        candid::encode_one(&self.0).expect("candid encode")
    }
    fn from_bytes(bytes: Cow<[u8]>) -> Self {
        Stored(candid::decode_one(&bytes).expect("candid decode"))
    }
    const BOUND: Bound = Bound::Unbounded;
}

// ---------------------------------------------------------------- one-off migration
// Elo -> Glicko-2 release (2026-11): "elo" fields became "rating". Delete this
// section (and candid's `value` feature) once that release is deployed.

const RENAMED_FIELDS: &[(&str, &str)] = &[("elo", "rating"), ("elo_before", "rating_before"), ("elo_after", "rating_after")];

/// Rewrites stored teams and games that still use the old field names. Runs
/// in `post_upgrade` before the store is first loaded, on the raw bytes, so
/// the normal decoder never sees the old format. A record that can't be
/// converted traps, which rolls the upgrade back.
pub fn migrate_renamed_fields() {
    migrate_map::<Team>(TEAMS);
    migrate_map::<Game>(GAMES);
}

fn migrate_map<T: CandidType + for<'de> Deserialize<'de>>(id: MemoryId) {
    let mut map: StableBTreeMap<u64, Vec<u8>, Mem> = StableBTreeMap::init(mem(id));
    let old: Vec<(u64, Vec<u8>)> = map.iter().map(|e| (*e.key(), e.value())).filter(|(_, b)| candid::decode_one::<T>(b).is_err()).collect();
    for (key, bytes) in old {
        let converted = convert_renamed_fields::<T>(&bytes).unwrap_or_else(|| ic_cdk::trap(format!("can't migrate record {key} in memory {id:?}")));
        map.insert(key, converted);
    }
}

/// Writes raw bytes into the teams or games map, for migration tests.
#[cfg(test)]
pub fn put_raw(games: bool, key: u64, bytes: Vec<u8>) {
    let mut map: StableBTreeMap<u64, Vec<u8>, Mem> = StableBTreeMap::init(mem(if games { GAMES } else { TEAMS }));
    map.insert(key, bytes);
}

/// `bytes` with the old field names renamed, re-encoded so they decode as `T`.
pub fn convert_renamed_fields<T: CandidType + for<'de> Deserialize<'de>>(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut args = candid::IDLArgs::from_bytes(bytes).ok()?;
    args.args.iter_mut().for_each(rename_fields);
    // Re-encoding with the values' own types is safe: an empty vec or a
    // missing `opt` is typed `empty`, which decodes into any target type.
    let value: T = candid::decode_one(&args.to_bytes().ok()?).ok()?;
    candid::encode_one(&value).ok()
}

fn rename_fields(v: &mut candid::IDLValue) {
    use candid::types::Label;
    use candid::IDLValue;
    match v {
        IDLValue::Record(fields) => {
            for f in fields.iter_mut() {
                if let Some((_, new)) = RENAMED_FIELDS.iter().find(|(old, _)| f.id.get_id() == candid::idl_hash(old)) {
                    f.id = Label::Named((*new).to_string());
                }
                rename_fields(&mut f.val);
            }
            fields.sort_by_key(|f| f.id.get_id());
        }
        IDLValue::Variant(variant) => rename_fields(&mut variant.0.val),
        IDLValue::Opt(inner) => rename_fields(inner),
        IDLValue::Vec(items) => items.iter_mut().for_each(rename_fields),
        _ => {}
    }
}

/// Counters and small singletons, kept in one stable cell.
#[derive(CandidType, Serialize, Deserialize, Clone, Debug, Default)]
pub struct Meta {
    pub next_user_id: u64,
    pub next_team_id: u64,
    pub next_game_id: u64,
    pub next_request_id: u64,
    pub next_event_seq: u64,
    pub next_sync_id: u64,
    pub nonce_counter: u64,
    /// Private entropy pool, refreshed from `raw_rand`; used for sign-in nonces
    /// and salts. Turns get their own fresh `raw_rand` bytes.
    #[serde(with = "serde_bytes")]
    pub entropy: Vec<u8>,
    pub total_goals: u64,
    /// Bot teams by level (0 Easy, 1 Medium, 2 Hard), made by `admin_create_bot`.
    pub bot_teams: Option<Vec<(u8, TeamId)>>,
}

const SETTINGS: MemoryId = MemoryId::new(0);
const META: MemoryId = MemoryId::new(1);
const USERS: MemoryId = MemoryId::new(2);
const IDENTITIES: MemoryId = MemoryId::new(3);
const SESSIONS: MemoryId = MemoryId::new(4);
// MemoryId 5 held one pending sign-in per principal; no longer used.

const TEAMS: MemoryId = MemoryId::new(6);
const TEAM_NAMES: MemoryId = MemoryId::new(7);
const REQUESTS: MemoryId = MemoryId::new(8);
const GAMES: MemoryId = MemoryId::new(9);
/// Legacy turn records (`TurnRecord`, with frames); cleared on upgrade and
/// replaced by `STORED_TURNS`. Never reuse this id.
const LEGACY_TURNS: MemoryId = MemoryId::new(10);
const ACTIVE_GAMES: MemoryId = MemoryId::new(11);
const QUEUE: MemoryId = MemoryId::new(12);
const EVENTS: MemoryId = MemoryId::new(13);
const SYNC: MemoryId = MemoryId::new(14);
const NULLIFIERS: MemoryId = MemoryId::new(15);
const TEAM_GAMES: MemoryId = MemoryId::new(16);
const EMAILS: MemoryId = MemoryId::new(17);
const PENDING_AUTHS: MemoryId = MemoryId::new(18);
const STORED_TURNS: MemoryId = MemoryId::new(19);
// Passkeys and account management (ids 20-24).
const PASSKEYS: MemoryId = MemoryId::new(20);
const IDENTITY_INFO: MemoryId = MemoryId::new(21);
const USER_HANDLES: MemoryId = MemoryId::new(22);
const PASSKEY_CHALLENGES: MemoryId = MemoryId::new(23);
const PENDING_MERGES: MemoryId = MemoryId::new(24);
// Email sending and password reset (ids 25-27).
const MAIL_CONFIG: MemoryId = MemoryId::new(25);
const OUTBOX: MemoryId = MemoryId::new(26);
const RESETS: MemoryId = MemoryId::new(27);
// Game lobbies (ids 28-30).
const LOBBIES: MemoryId = MemoryId::new(28);
const LOBBY_BY_HOST: MemoryId = MemoryId::new(29);
const LOBBY_BY_GUEST: MemoryId = MemoryId::new(30);

pub struct Store {
    pub settings: StableCell<Stored<Settings>, Mem>,
    pub meta: StableCell<Stored<Meta>, Mem>,
    pub users: StableBTreeMap<u64, Stored<User>, Mem>,
    /// identity key ("eip155:0x…" or "email:…") -> user id
    pub identities: StableBTreeMap<String, u64, Mem>,
    /// session principal -> session
    pub sessions: StableBTreeMap<Principal, Stored<Session>, Mem>,
    /// session principal -> its open sign-in challenges, oldest first. Tabs
    /// share a principal, so each attempt keeps its own challenge.
    pub pending_auth: StableBTreeMap<Principal, Stored<Vec<PendingAuth>>, Mem>,
    pub teams: StableBTreeMap<u64, Stored<Team>, Mem>,
    /// lower-cased name -> team id
    pub team_names: StableBTreeMap<String, u64, Mem>,
    pub requests: StableBTreeMap<u64, Stored<GameRequest>, Mem>,
    pub games: StableBTreeMap<u64, Stored<Game>, Mem>,
    /// (game id, turn) -> legacy turn record; cleared on upgrade
    pub legacy_turns: StableBTreeMap<(u64, u32), Stored<TurnRecord>, Mem>,
    /// (game id, turn) -> compact turn record
    pub turns: StableBTreeMap<(u64, u32), Stored<StoredTurn>, Mem>,
    pub active_games: StableBTreeMap<u64, (), Mem>,
    /// team id -> time it joined the quick-match queue
    pub queue: StableBTreeMap<u64, u64, Mem>,
    pub events: StableBTreeMap<u64, Stored<Event>, Mem>,
    pub sync: StableBTreeMap<u64, Stored<SyncEntry>, Mem>,
    /// World ID nullifier -> user id (empty until verification ships)
    pub nullifiers: StableBTreeMap<String, u64, Mem>,
    /// (team id, game id) index for a team's game list
    pub team_games: StableBTreeMap<(u64, u64), (), Mem>,
    /// lower-cased email -> password hash and lockout state
    pub emails: StableBTreeMap<String, Stored<EmailCredential>, Mem>,
    /// credential id -> passkey
    pub passkeys: StableBTreeMap<Vec<u8>, Stored<PasskeyCredential>, Mem>,
    /// identity key (any kind) -> added / last used, for the Account page
    pub identity_info: StableBTreeMap<String, Stored<IdentityInfo>, Mem>,
    /// WebAuthn user handle -> user id
    pub user_handles: StableBTreeMap<Vec<u8>, u64, Mem>,
    /// session principal -> open passkey challenges, oldest first
    pub passkey_challenges: StableBTreeMap<Principal, Stored<Vec<PasskeyChallenge>>, Mem>,
    /// session principal -> merge it may confirm
    pub pending_merges: StableBTreeMap<Principal, Stored<PendingMerge>, Mem>,
    /// Mail providers (with API keys: never returned by a query)
    pub mail: StableCell<Stored<crate::mail::MailConfig>, Mem>,
    /// job id -> queued or finished email
    pub outbox: StableBTreeMap<u64, Stored<crate::mail::MailJob>, Mem>,
    /// sha256(reset token) -> reset request
    pub resets: StableBTreeMap<Vec<u8>, Stored<crate::reset::ResetToken>, Mem>,
    /// lobby code -> lobby (kept a day past expiry, then purged)
    pub lobbies: StableBTreeMap<String, Stored<GameLobby>, Mem>,
    /// host team id -> code of the open lobby it hosts (at most one)
    pub lobby_by_host: StableBTreeMap<u64, String, Mem>,
    /// guest team id -> code of the open lobby it sits in (at most one)
    pub lobby_by_guest: StableBTreeMap<u64, String, Mem>,
    /// Per-caller request counters for rate limits: (window start in secs, count).
    /// Not stable: a limit that resets on upgrade is fine.
    pub rate: std::collections::BTreeMap<(Principal, &'static str), (u64, u32)>,
}

thread_local! {
    static MEMORY: MemoryManager<DefaultMemoryImpl> = MemoryManager::init(DefaultMemoryImpl::default());
    static STORE: RefCell<Store> = RefCell::new(Store::load());
}

fn mem(id: MemoryId) -> Mem {
    MEMORY.with(|m| m.get(id))
}

impl Store {
    fn load() -> Self {
        Store {
            settings: StableCell::init(mem(SETTINGS), Stored(Settings::default())),
            meta: StableCell::init(mem(META), Stored(Meta { next_user_id: 1, next_team_id: 1, next_game_id: 1, next_request_id: 1, next_event_seq: 1, next_sync_id: 1, ..Default::default() })),
            users: StableBTreeMap::init(mem(USERS)),
            identities: StableBTreeMap::init(mem(IDENTITIES)),
            sessions: StableBTreeMap::init(mem(SESSIONS)),
            pending_auth: StableBTreeMap::init(mem(PENDING_AUTHS)),
            teams: StableBTreeMap::init(mem(TEAMS)),
            team_names: StableBTreeMap::init(mem(TEAM_NAMES)),
            requests: StableBTreeMap::init(mem(REQUESTS)),
            games: StableBTreeMap::init(mem(GAMES)),
            legacy_turns: StableBTreeMap::init(mem(LEGACY_TURNS)),
            turns: StableBTreeMap::init(mem(STORED_TURNS)),
            active_games: StableBTreeMap::init(mem(ACTIVE_GAMES)),
            queue: StableBTreeMap::init(mem(QUEUE)),
            events: StableBTreeMap::init(mem(EVENTS)),
            sync: StableBTreeMap::init(mem(SYNC)),
            nullifiers: StableBTreeMap::init(mem(NULLIFIERS)),
            team_games: StableBTreeMap::init(mem(TEAM_GAMES)),
            emails: StableBTreeMap::init(mem(EMAILS)),
            passkeys: StableBTreeMap::init(mem(PASSKEYS)),
            identity_info: StableBTreeMap::init(mem(IDENTITY_INFO)),
            user_handles: StableBTreeMap::init(mem(USER_HANDLES)),
            passkey_challenges: StableBTreeMap::init(mem(PASSKEY_CHALLENGES)),
            pending_merges: StableBTreeMap::init(mem(PENDING_MERGES)),
            mail: StableCell::init(mem(MAIL_CONFIG), Stored(Default::default())),
            outbox: StableBTreeMap::init(mem(OUTBOX)),
            resets: StableBTreeMap::init(mem(RESETS)),
            lobbies: StableBTreeMap::init(mem(LOBBIES)),
            lobby_by_host: StableBTreeMap::init(mem(LOBBY_BY_HOST)),
            lobby_by_guest: StableBTreeMap::init(mem(LOBBY_BY_GUEST)),
            rate: Default::default(),
        }
    }

    pub fn settings(&self) -> Settings {
        self.settings.get().0.clone()
    }

    pub fn meta(&self) -> Meta {
        self.meta.get().0.clone()
    }

    pub fn update_meta<R>(&mut self, f: impl FnOnce(&mut Meta) -> R) -> R {
        let mut m = self.meta();
        let r = f(&mut m);
        self.meta.set(Stored(m));
        r
    }

    /// Folds `bytes` into the private entropy pool: `sha256(pool || bytes)`.
    pub fn mix_entropy(&mut self, bytes: &[u8]) {
        use sha2::{Digest, Sha256};
        self.update_meta(|m| {
            let mut h = Sha256::new();
            h.update(&m.entropy);
            h.update(bytes);
            m.entropy = h.finalize().to_vec();
        })
    }

    pub fn user(&self, id: UserId) -> Option<User> {
        self.users.get(&id).map(|u| u.0)
    }

    pub fn put_user(&mut self, u: User) {
        self.users.insert(u.id, Stored(u));
    }

    pub fn team(&self, id: TeamId) -> Option<Team> {
        self.teams.get(&id).map(|t| t.0)
    }

    pub fn put_team(&mut self, t: Team) {
        self.teams.insert(t.id, Stored(t));
    }

    pub fn game(&self, id: GameId) -> Option<Game> {
        self.games.get(&id).map(|g| g.0)
    }

    pub fn put_game(&mut self, g: Game) {
        self.games.insert(g.id, Stored(g));
    }

    pub fn lobby(&self, code: &str) -> Option<GameLobby> {
        self.lobbies.get(&code.to_string()).map(|l| l.0)
    }

    pub fn put_lobby(&mut self, l: GameLobby) {
        self.lobbies.insert(l.code.clone(), Stored(l));
    }

    pub fn request(&self, id: RequestId) -> Option<GameRequest> {
        self.requests.get(&id).map(|r| r.0)
    }

    pub fn emit(&mut self, at: Timestamp, kind: EventKind) {
        let seq = self.update_meta(|m| {
            let s = m.next_event_seq;
            m.next_event_seq += 1;
            s
        });
        self.events.insert(seq, Stored(Event { seq, at, kind }));
    }
}

pub fn with<R>(f: impl FnOnce(&Store) -> R) -> R {
    STORE.with(|s| f(&s.borrow()))
}

pub fn with_mut<R>(f: impl FnOnce(&mut Store) -> R) -> R {
    STORE.with(|s| f(&mut s.borrow_mut()))
}
