//! End-to-end tests of the canister logic, run natively (`cargo test`).
//! Each test runs on its own thread, so each gets a fresh stable memory.

use crate::types::*;
use crate::{auth, email, eth, games, ledger, lobbies, lobby, state, teams};
use candid::Principal;
use k256::ecdsa::SigningKey;
use ployball_engine::{Move, MoveType, Pos, Side};

mod account_flows;
mod bot_flows;
mod mail_flows;

const T0: u64 = 1_791_633_365 * SECOND;
const DOMAIN: &str = "ployball.fun";

/// What the `commit_moves` endpoint does: commit, and after the second commit
/// resolve the turn with "fresh" randomness (fixed bytes here).
fn commit(s: &mut state::Store, caller: Principal, now: u64, game_id: GameId, turn: u32, moves: Vec<Move>) -> Res<CommitResult> {
    let r = games::commit_moves(s, caller, now, game_id, turn, moves)?;
    if !(r.game.committed1 && r.game.committed2) {
        return Ok(r);
    }
    let viewer = auth::require_user(s, &caller, now).ok().map(|u| u.id);
    games::resolve_pending(s, viewer, now, game_id, turn, &[turn as u8; 32])
}

struct Wallet {
    key: SigningKey,
    address: String,
    session: Principal,
}

impl Wallet {
    fn new(seed: u8) -> Self {
        let key = SigningKey::from_slice(&[seed; 32]).unwrap();
        let point = key.verifying_key().to_sec1_point(false);
        let hash = eth::keccak256(&point.as_bytes()[1..]);
        let address = format!("0x{}", hex::encode(&hash[12..]));
        Wallet { key, address, session: Principal::self_authenticating([seed, 1, 2, 3]) }
    }

    fn sign(&self, message: &str) -> String {
        let hash = eth::personal_message_hash(message);
        let (sig, rec) = self.key.sign_prehash_recoverable(&hash);
        let mut bytes = sig.to_bytes().to_vec();
        bytes.push(27 + rec.to_byte());
        format!("0x{}", hex::encode(bytes))
    }

    fn sign_in(&self, chain_id: u64, now: u64) -> SessionInfo {
        let msg = state::with_mut(|s| {
            auth::prepare(s, self.session, now, PrepareSignIn { address: self.address.clone(), chain: None, chain_id: Some(chain_id), domain: DOMAIN.into() }, AuthPurpose::Login)
        })
        .unwrap();
        state::with_mut(|s| auth::login(s, self.session, now, &self.sign(&msg.message))).unwrap()
    }
}

/// A turn with no moves: everyone stays put.
fn keeper_stays(_side: Side) -> Vec<Move> {
    Vec::new()
}

fn setup_two_teams() -> (Wallet, Wallet, TeamId, TeamId) {
    let a = Wallet::new(7);
    let b = Wallet::new(9);
    a.sign_in(8453, T0);
    b.sign_in(4663, T0);
    let ta = state::with_mut(|s| teams::create_team(s, a.session, T0, "Red Lions".into(), 1, None, None)).unwrap();
    let tb = state::with_mut(|s| teams::create_team(s, b.session, T0, "Blue Hawks".into(), 2, None, None)).unwrap();
    (a, b, ta.id, tb.id)
}

#[test]
fn sign_in_message_is_siwe_and_binds_the_session() {
    let a = Wallet::new(7);
    let msg = state::with_mut(|s| {
        auth::prepare(s, a.session, T0, PrepareSignIn { address: a.address.to_uppercase().replace("0X", "0x"), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::Login)
    })
    .unwrap();
    assert!(msg.message.starts_with("ployball.fun wants you to sign in with your Ethereum account:\n0x"));
    assert!(msg.message.contains(&eth::to_checksum(&a.address)));
    assert!(msg.message.contains("Chain ID: 8453\n"));
    assert!(msg.message.contains(&format!("- icp:session:{}", a.session.to_text())));
    assert!(msg.message.contains("Issued At: 2026-10-10T"));
    assert_eq!(msg.session_expires_at, T0 + 3 * DAY_SECS * SECOND);

    let info = state::with_mut(|s| auth::login(s, a.session, T0, &a.sign(&msg.message))).unwrap();
    assert!(info.new_user);
    assert_eq!(info.user.home_chain, "eip155:8453");
    assert_eq!(info.user.identities, vec![format!("eip155:{}", a.address)]);

    // The nonce is single-use.
    assert!(state::with_mut(|s| auth::login(s, a.session, T0, &a.sign(&msg.message))).is_err());
}

#[test]
fn sign_in_rejects_wrong_wallet_other_session_and_expiry() {
    let a = Wallet::new(7);
    let b = Wallet::new(9);
    let prep = |w: &Wallet| {
        state::with_mut(|s| auth::prepare(s, w.session, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::Login)).unwrap()
    };
    let msg = prep(&a);
    // Signed by another wallet.
    assert!(state::with_mut(|s| auth::login(s, a.session, T0, &b.sign(&msg.message))).is_err());
    // A captured signature cannot be used from another session key.
    let msg = prep(&a);
    assert!(state::with_mut(|s| auth::login(s, b.session, T0, &a.sign(&msg.message))).is_err());
    // Too late.
    let msg = prep(&a);
    assert!(state::with_mut(|s| auth::login(s, a.session, T0 + 11 * 60 * SECOND, &a.sign(&msg.message))).is_err());
    // Unsupported chain and anonymous caller.
    assert!(state::with_mut(|s| auth::prepare(s, a.session, T0, PrepareSignIn { address: a.address.clone(), chain: None, chain_id: Some(1), domain: DOMAIN.into() }, AuthPurpose::Login)).is_err());
    assert!(state::with_mut(|s| auth::prepare(s, Principal::anonymous(), T0, PrepareSignIn { address: a.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::Login)).is_err());
}

#[test]
fn allowed_domains_are_enforced() {
    let a = Wallet::new(7);
    state::with_mut(|s| {
        let mut v = s.settings();
        v.allowed_domains = vec!["ployball.fun".into()];
        s.settings.set(state::Stored(v));
    });
    let r = |d: &str| state::with_mut(|s| auth::prepare(s, a.session, T0, PrepareSignIn { address: a.address.clone(), chain: None, chain_id: Some(8453), domain: d.into() }, AuthPurpose::Login));
    assert!(r("ployball.fun").is_ok());
    assert!(r("evil.example").is_err());
}

#[test]
fn sessions_expire_and_ttl_is_a_user_setting() {
    let a = Wallet::new(7);
    a.sign_in(8453, T0);
    let later = T0 + 3 * DAY_SECS * SECOND;
    assert!(state::with(|s| auth::require_user(s, &a.session, later - 1)).is_ok());
    assert!(state::with(|s| auth::require_user(s, &a.session, later)).is_err());

    state::with_mut(|s| auth::set_session_ttl(s, a.session, T0, Some(DAY_SECS))).unwrap();
    assert!(state::with_mut(|s| auth::set_session_ttl(s, a.session, T0, Some(10))).is_err());
    let info = a.sign_in(8453, T0 + SECOND);
    assert_eq!(info.session_expires_at, T0 + SECOND + DAY_SECS * SECOND);
    assert!(!info.new_user);
}

#[test]
fn linked_wallets_share_one_user_across_chains() {
    let a = Wallet::new(7);
    let second = Wallet { session: a.session, ..Wallet::new(11) };
    let first = a.sign_in(8453, T0);
    let msg = state::with_mut(|s| {
        auth::prepare(s, a.session, T0, PrepareSignIn { address: second.address.clone(), chain: None, chain_id: Some(4663), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)
    })
    .unwrap();
    let user = added(state::with_mut(|s| auth::link_wallet(s, a.session, T0, &second.sign(&msg.message))).unwrap());
    assert_eq!(user.identities.len(), 2);

    // Signing in later with the linked wallet, from a new session, reaches the same user.
    let other_session = Wallet { session: Principal::self_authenticating([42]), ..Wallet::new(11) };
    let info = other_session.sign_in(4663, T0 + SECOND);
    assert_eq!(info.user.id, first.user.id);
    assert_eq!(info.user.home_chain, "eip155:8453");

    // The same EOA on another EVM chain is the same user too.
    let again = Wallet { session: Principal::self_authenticating([43]), ..Wallet::new(7) };
    assert_eq!(again.sign_in(4663, T0 + SECOND).user.id, first.user.id);
}

fn added(r: AddResult) -> User {
    match r {
        AddResult::Added(u) => u,
        other => panic!("expected Added, got {other:?}"),
    }
}

fn creds(email: &str, password: &str) -> EmailCredentials {
    // Stands in for the browser's PBKDF2 key; any 32 bytes work here.
    let mut key = [0u8; 32];
    for (i, b) in password.bytes().enumerate() {
        key[i % 32] ^= b;
    }
    EmailCredentials { email: email.into(), password_key: key.to_vec() }
}

fn session(n: u8) -> Principal {
    Principal::self_authenticating([n, 200])
}

#[test]
fn email_sign_up_and_login() {
    let first = state::with_mut(|s| email::sign_up(s, session(1), T0, creds("Vlad@Example.com", "correct horse"))).unwrap();
    assert!(first.new_user);
    assert_eq!(first.user.identities, vec!["email:vlad@example.com".to_string()]);
    assert_eq!(first.user.home_chain, "");
    assert_eq!(first.session_expires_at, T0 + 3 * DAY_SECS * SECOND);
    let team = state::with_mut(|s| teams::create_team(s, session(1), T0, "Inbox United".into(), 3, None, None)).unwrap();

    // The address is case-insensitive and can only be registered once.
    let dup = state::with_mut(|s| email::sign_up(s, session(2), T0, creds("vlad@example.com ", "other"))).unwrap_err();
    assert!(dup.contains("already exists"), "{dup}");
    assert!(state::with_mut(|s| email::sign_up(s, session(2), T0, creds("not-an-email", "x"))).is_err());
    assert!(state::with_mut(|s| email::sign_up(s, Principal::anonymous(), T0, creds("a@b.co", "x"))).is_err());
    let short = EmailCredentials { email: "a@b.co".into(), password_key: vec![1; 8] };
    assert!(state::with_mut(|s| email::sign_up(s, session(2), T0, short)).is_err());

    // Logging in from another browser reaches the same user and team.
    let info = state::with_mut(|s| email::login(s, session(3), T0 + SECOND, creds("VLAD@example.com", "correct horse"))).unwrap();
    assert_eq!(info.user.id, first.user.id);
    assert!(!info.new_user);
    assert_eq!(info.team.map(|t| t.id), Some(team.id));
    assert!(state::with(|s| auth::session_user(s, &session(3), T0 + SECOND)).is_some());

    // Unknown address and wrong password fail the same way.
    let unknown = state::with_mut(|s| email::login(s, session(4), T0, creds("nobody@example.com", "x"))).unwrap_err();
    let wrong = state::with_mut(|s| email::login(s, session(4), T0, creds("vlad@example.com", "wrong"))).unwrap_err();
    assert_eq!(unknown, wrong);
    assert!(state::with(|s| auth::session_user(s, &session(4), T0)).is_none());

    // The public event log never shows the address.
    let events = state::with(|s| s.events.values().map(|e| format!("{:?}", e.0)).collect::<Vec<_>>().join("\n"));
    assert!(!events.contains("example.com"), "{events}");
}

#[test]
fn wrong_passwords_lock_the_account_for_a_while() {
    state::with_mut(|s| email::sign_up(s, session(1), T0, creds("a@example.com", "right"))).unwrap();
    for _ in 0..email::MAX_FAILURES {
        assert!(state::with_mut(|s| email::login(s, session(2), T0, creds("a@example.com", "guess"))).is_err());
    }
    let locked = state::with_mut(|s| email::login(s, session(2), T0, creds("a@example.com", "right"))).unwrap_err();
    assert!(locked.contains("try again in 15 min"), "{locked}");
    let later = T0 + email::LOCK_SECS * SECOND;
    assert!(state::with_mut(|s| email::login(s, session(2), later, creds("a@example.com", "right"))).is_ok());

    // A success resets the count.
    for _ in 0..email::MAX_FAILURES - 1 {
        assert!(state::with_mut(|s| email::login(s, session(2), later, creds("a@example.com", "guess"))).is_err());
    }
    assert!(state::with_mut(|s| email::login(s, session(2), later, creds("a@example.com", "right"))).is_ok());
    assert!(state::with_mut(|s| email::login(s, session(2), later, creds("a@example.com", "guess"))).is_err());
    assert!(state::with_mut(|s| email::login(s, session(2), later, creds("a@example.com", "right"))).is_ok());
}

#[test]
fn password_can_be_changed() {
    state::with_mut(|s| email::sign_up(s, session(1), T0, creds("a@example.com", "old"))).unwrap();
    let old = creds("a@example.com", "old").password_key;
    let new = creds("a@example.com", "new").password_key;
    assert!(state::with_mut(|s| email::change_password(s, session(1), T0, &new, &new)).is_err());
    state::with_mut(|s| email::change_password(s, session(1), T0, &old, &new)).unwrap();
    assert!(state::with_mut(|s| email::login(s, session(2), T0, creds("a@example.com", "old"))).is_err());
    assert!(state::with_mut(|s| email::login(s, session(2), T0, creds("a@example.com", "new"))).is_ok());
}

#[test]
fn wallet_account_adds_an_email_login() {
    let a = Wallet::new(7);
    let first = a.sign_in(8453, T0);
    let user = added(state::with_mut(|s| email::link(s, a.session, T0, creds("A@example.com", "pw"))).unwrap());
    assert_eq!(user.identities, vec![format!("eip155:{}", a.address), "email:a@example.com".to_string()]);
    assert!(state::with_mut(|s| email::link(s, a.session, T0, creds("b@example.com", "pw"))).unwrap_err().contains("already has an email"));

    let info = state::with_mut(|s| email::login(s, session(9), T0, creds("a@example.com", "pw"))).unwrap();
    assert_eq!(info.user.id, first.user.id);
    assert_eq!(info.user.home_chain, "eip155:8453");

    // Someone else cannot take the address, by sign-up or by linking.
    assert!(state::with_mut(|s| email::sign_up(s, session(10), T0, creds("a@example.com", "pw"))).is_err());
    let b = Wallet::new(9);
    b.sign_in(4663, T0);
    // Linking it needs its password; with it, both accounts being empty, a merge is offered.
    assert!(state::with_mut(|s| email::link(s, b.session, T0, creds("a@example.com", "wrong"))).is_err());
    assert!(matches!(state::with_mut(|s| email::link(s, b.session, T0, creds("a@example.com", "pw"))), Ok(AddResult::OwnedByOther(o)) if o.can_merge));
    // Linking needs a session.
    assert!(state::with_mut(|s| email::link(s, session(11), T0, creds("c@example.com", "pw"))).is_err());
}

#[test]
fn email_account_links_a_wallet_and_gets_its_home_chain() {
    let user = state::with_mut(|s| email::sign_up(s, session(1), T0, creds("a@example.com", "pw"))).unwrap().user;
    let w = Wallet { session: session(1), ..Wallet::new(7) };
    let msg = state::with_mut(|s| {
        auth::prepare(s, w.session, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(4663), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)
    })
    .unwrap();
    let linked = added(state::with_mut(|s| auth::link_wallet(s, w.session, T0, &w.sign(&msg.message))).unwrap());
    assert_eq!(linked.home_chain, "eip155:4663");
    assert_eq!(linked.identities.len(), 2);

    // The wallet now signs in to the same account.
    let from_wallet = Wallet { session: session(2), ..Wallet::new(7) };
    assert_eq!(from_wallet.sign_in(8453, T0).user.id, user.id);
}

#[test]
fn a_wallet_link_only_completes_for_the_account_that_started_it() {
    // Email account A starts a link; another tab then logs the shared
    // session key into email account B before A's signature arrives.
    let a = state::with_mut(|s| email::sign_up(s, session(1), T0, creds("a@example.com", "pw"))).unwrap().user;
    let b = state::with_mut(|s| email::sign_up(s, session(9), T0, creds("b@example.com", "pw"))).unwrap().user;
    let w = Wallet { session: session(1), ..Wallet::new(7) };
    let msg = state::with_mut(|s| {
        auth::prepare(s, w.session, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)
    })
    .unwrap();
    state::with_mut(|s| email::login(s, session(1), T0, creds("b@example.com", "pw"))).unwrap();
    let err = state::with_mut(|s| auth::link_wallet(s, w.session, T0, &w.sign(&msg.message))).unwrap_err();
    assert!(err.contains("another account"), "{err}");
    assert_eq!(state::with(|s| s.user(b.id)).unwrap().identities.len(), 1);

    // The wallet is still free, so A can link it.
    state::with_mut(|s| email::login(s, session(1), T0, creds("a@example.com", "pw"))).unwrap();
    let msg = state::with_mut(|s| {
        auth::prepare(s, w.session, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)
    })
    .unwrap();
    let linked = added(state::with_mut(|s| auth::link_wallet(s, w.session, T0, &w.sign(&msg.message))).unwrap());
    assert_eq!(linked.id, a.id);
}

#[test]
fn tabs_sharing_a_session_key_keep_their_own_challenges() {
    // Two tabs, one session key: both prepare before either signs.
    let shared = session(5);
    let a = Wallet { session: shared, ..Wallet::new(11) };
    let b = Wallet { session: shared, ..Wallet::new(12) };
    let prep = |w: &Wallet| {
        state::with_mut(|s| auth::prepare(s, shared, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::Login)).unwrap()
    };
    let msg_a = prep(&a);
    let msg_b = prep(&b);
    // A's signature still matches A's challenge, then B's matches B's.
    let info_a = state::with_mut(|s| auth::login(s, shared, T0, &a.sign(&msg_a.message))).unwrap();
    assert!(info_a.user.identities.contains(&format!("eip155:{}", a.address)));
    let info_b = state::with_mut(|s| auth::login(s, shared, T0, &b.sign(&msg_b.message))).unwrap();
    assert!(info_b.user.identities.contains(&format!("eip155:{}", b.address)));
    // Each challenge is one-time.
    assert!(state::with_mut(|s| auth::login(s, shared, T0, &a.sign(&msg_a.message))).is_err());
    // A wallet can't sign another tab's challenge.
    let msg_a = prep(&a);
    let err = state::with_mut(|s| auth::login(s, shared, T0, &b.sign(&msg_a.message))).unwrap_err();
    assert!(err.contains("different wallet"), "{err}");
}

#[test]
fn team_names_are_unique_across_chains() {
    let (a, _b, _, _) = setup_two_teams();
    let c = Wallet::new(13);
    c.sign_in(4663, T0);
    assert!(state::with_mut(|s| teams::create_team(s, c.session, T0, "  red   LIONS ".into(), 1, None, None)).is_err());
    assert!(state::with_mut(|s| teams::create_team(s, a.session, T0, "Second".into(), 1, None, None)).is_err());
    let t = state::with_mut(|s| teams::create_team(s, c.session, T0, "  Green   Owls ".into(), 1, None, None)).unwrap();
    assert_eq!(t.name, "Green Owls");
    assert_eq!(t.home_chain, "eip155:4663");
    assert_eq!(state::with(|s| teams::search(s, "owl", 10)).len(), 1);
}

#[test]
fn full_game_by_invite_ends_after_max_turns() {
    let (a, b, ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    // Only the invited team can accept.
    assert!(state::with_mut(|s| lobby::accept_request(s, a.session, T0, req.id)).is_err());
    let lob = state::with(|s| lobby::lobby(s, b.session, T0)).unwrap();
    assert_eq!(lob.incoming.len(), 1);
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();

    let mut now = T0;
    for turn in 1..=45 {
        now += 5 * SECOND;
        let r1 = state::with_mut(|s| commit(s, a.session, now, game_id, turn, keeper_stays(Side::Team1))).unwrap();
        assert!(!r1.resolved);
        assert!(r1.game.committed1 && !r1.game.committed2);
        // Opponent's moves stay hidden from other viewers.
        let seen_by_b = state::with(|s| games::view(&s.game(game_id).unwrap(), Some(state::with(|s2| auth::require_user(s2, &b.session, now)).unwrap().id)));
        assert!(seen_by_b.my_pending.is_none());
        // Double commit and wrong turn are refused.
        assert!(state::with_mut(|s| commit(s, a.session, now, game_id, turn, keeper_stays(Side::Team1))).is_err());
        let r2 = state::with_mut(|s| commit(s, b.session, now, game_id, turn, keeper_stays(Side::Team2))).unwrap();
        assert!(r2.resolved);
    }
    let game = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!(game.status, GameStatus::Finished);
    assert_eq!((game.score1, game.score2), (0, 0));
    assert_eq!(game.winner, None);
    // A draw between two new teams leaves both at 1500, now less unsure.
    assert_eq!((game.team1.rating_after, game.team2.rating_after), (Some(1500), Some(1500)));
    let views = state::with(|s| games::turns(s, game_id, 1, 50));
    assert_eq!(views.len(), 45);
    assert_eq!(views[44].turn, 45);
    assert_eq!(views[0].team1_moves, keeper_stays(Side::Team1));
    assert_eq!(views[0].team2_moves, keeper_stays(Side::Team2));
    let stored: Vec<_> = state::with(|s| s.turns.range((game_id, 0)..=(game_id, u32::MAX)).map(|e| e.value().0).collect());
    assert_eq!(stored.len(), 45);
    assert!(stored.iter().all(|t| candid::encode_one(t).unwrap().len() < 175));
    assert_eq!((game.rules_version, game.formation1, game.formation2), (Some(1), Some(0), Some(0)));

    let team_a = state::with(|s| s.team(ta)).unwrap();
    assert_eq!((team_a.games, team_a.draws, team_a.active_game), (1, 1, None));
    assert!(team_a.glicko.unwrap().deviation < 350.0);
    assert_eq!(team_a.rated_at, Some(now));

    // Cross-chain game: queued for both home chains.
    let ov = state::with(ledger::overview);
    let mut chains: Vec<_> = ov.iter().map(|o| (o.chain.clone(), o.pending)).collect();
    chains.sort();
    assert_eq!(chains, vec![("eip155:4663".into(), 1), ("eip155:8453".into(), 1)]);
}

#[test]
fn invalid_moves_are_rejected_before_storing() {
    let (a, b, _, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    // Team 2 cannot pass: team 1 has the ball.
    let bad = vec![Move { player_id: 5, move_type: MoveType::Pass, from: Pos::new(10, 5), to: Pos::new(10, 3) }];
    assert!(state::with_mut(|s| commit(s, b.session, T0, game_id, 1, bad)).is_err());
    // A stranger cannot play.
    let c = Wallet::new(13);
    c.sign_in(8453, T0);
    assert!(state::with_mut(|s| commit(s, c.session, T0, game_id, 1, keeper_stays(Side::Team1))).is_err());
}

#[test]
fn queue_pairs_teams_and_timeout_win_is_claimed() {
    let (a, b, ta, tb) = setup_two_teams();
    assert_eq!(state::with_mut(|s| lobby::join_queue(s, a.session, T0)).unwrap(), None);
    let game_id = state::with_mut(|s| lobby::join_queue(s, b.session, T0 + SECOND)).unwrap().expect("paired");
    let game = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!((game.team1.team_id, game.team2.team_id), (ta, tb));
    let late = T0 + SECOND + 61 * SECOND;

    // Only team 1 commits. Before the deadline it cannot claim.
    state::with_mut(|s| commit(s, a.session, T0 + 2 * SECOND, game_id, 1, keeper_stays(Side::Team1))).unwrap();
    let early = state::with_mut(|s| games::claim_timeout_win(s, a.session, T0 + 30 * SECOND, game_id)).unwrap_err();
    assert!(early.contains("still has 31s"), "{early}");
    // After it, the late side cannot claim, and the game is still on until someone does.
    assert!(state::with_mut(|s| games::claim_timeout_win(s, b.session, late, game_id)).unwrap_err().contains("make your move first"));
    assert_eq!(state::with(|s| s.game(game_id)).unwrap().status, GameStatus::Active);

    let v = state::with_mut(|s| games::claim_timeout_win(s, a.session, late, game_id)).unwrap();
    assert_eq!((v.status, v.score1, v.score2, v.winner), (GameStatus::FinishedByTimeout, 3, 0, Some(Side::Team1)));
    let (t1, t2) = state::with(|s| (s.team(ta).unwrap(), s.team(tb).unwrap()));
    // A timeout win is rated like any win.
    assert!(t1.rating > 1500 && t2.rating < 1500, "{} {}", t1.rating, t2.rating);
    assert_eq!(v.team1.rating_after, Some(t1.rating));
    assert_eq!((t1.wins, t2.losses), (1, 1));
    assert!(t1.active_game.is_none() && t2.active_game.is_none());
    assert!(state::with_mut(|s| games::claim_timeout_win(s, a.session, late, game_id)).is_err());
}

#[test]
fn a_late_move_still_counts_until_the_win_is_claimed() {
    let (a, b, _, _) = setup_two_teams();
    state::with_mut(|s| lobby::join_queue(s, a.session, T0)).unwrap();
    let game_id = state::with_mut(|s| lobby::join_queue(s, b.session, T0)).unwrap().unwrap();
    state::with_mut(|s| commit(s, a.session, T0, game_id, 1, keeper_stays(Side::Team1))).unwrap();
    // Team 2 moves well after the deadline; team 1 chose not to claim, so the turn resolves.
    let r = state::with_mut(|s| commit(s, b.session, T0 + 300 * SECOND, game_id, 1, keeper_stays(Side::Team2))).unwrap();
    assert!(r.resolved);
    assert_eq!((r.game.status, r.game.turns_played), (GameStatus::Active, 1));
    // The next turn's clock started at the late move, so nobody can claim yet.
    assert!(state::with_mut(|s| games::claim_timeout_win(s, a.session, T0 + 301 * SECOND, game_id)).is_err());
}

#[test]
fn nobody_moving_does_not_end_the_game() {
    let (a, b, _, _) = setup_two_teams();
    state::with_mut(|s| lobby::join_queue(s, a.session, T0)).unwrap();
    let game_id = state::with_mut(|s| lobby::join_queue(s, b.session, T0)).unwrap().unwrap();
    let later = T0 + 3600 * SECOND;
    for p in [a.session, b.session] {
        assert!(state::with_mut(|s| games::claim_timeout_win(s, p, later, game_id)).unwrap_err().contains("make your move first"));
    }
    assert_eq!(state::with(|s| s.game(game_id)).unwrap().status, GameStatus::Active);
    // Either side can still move, or give up.
    state::with_mut(|s| commit(s, b.session, later, game_id, 1, keeper_stays(Side::Team2))).unwrap();
    assert!(state::with_mut(|s| games::claim_timeout_win(s, b.session, later + 61 * SECOND, game_id)).is_ok());
    assert_eq!(state::with(|s| s.game(game_id)).unwrap().winner, Some(Side::Team2));
}

#[test]
fn surrender_and_requests_expire() {
    let (a, b, _, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    state::with_mut(|s| lobby::expire(s, T0 + 11 * 60 * SECOND));
    assert!(state::with_mut(|s| lobby::accept_request(s, b.session, T0 + 11 * 60 * SECOND, req.id)).is_err());

    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    let v = state::with_mut(|s| games::surrender(s, b.session, T0, game_id)).unwrap();
    assert_eq!((v.status, v.winner, v.score1, v.score2), (GameStatus::Surrendered, Some(Side::Team1), 3, 0));
    // Conceding before any turn is played is not rated.
    let game = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!((game.team1.rating_after, game.team2.rating_after), (None, None));
    let (t1, t2) = state::with(|s| (s.team(game.team1.team_id).unwrap(), s.team(tb).unwrap()));
    assert_eq!((t1.rating, t2.rating, t1.glicko, t2.glicko), (1500, 1500, None, None));
    assert_eq!((t1.wins, t2.losses), (1, 1));
}

/// Team A invites team B, both play turn 1, then B concedes. Returns the game.
fn play_a_turn_then_b_surrenders(a: &Wallet, b: &Wallet, tb: TeamId, now: u64) -> Game {
    let req = state::with_mut(|s| lobby::create_request(s, a.session, now, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, now, req.id)).unwrap();
    state::with_mut(|s| commit(s, a.session, now + SECOND, game_id, 1, keeper_stays(Side::Team1))).unwrap();
    assert!(state::with_mut(|s| commit(s, b.session, now + SECOND, game_id, 1, keeper_stays(Side::Team2))).unwrap().resolved);
    state::with_mut(|s| games::surrender(s, b.session, now + 2 * SECOND, game_id)).unwrap();
    state::with(|s| s.game(game_id)).unwrap()
}

#[test]
fn surrender_after_a_turn_is_a_rated_loss() {
    let (a, b, ta, tb) = setup_two_teams();
    let game = play_a_turn_then_b_surrenders(&a, &b, tb, T0);
    assert_eq!((game.status, game.winner), (GameStatus::Surrendered, Some(Side::Team1)));
    let (t1, t2) = state::with(|s| (s.team(ta).unwrap(), s.team(tb).unwrap()));
    assert!(t1.rating > 1500 && t2.rating < 1500, "{} {}", t1.rating, t2.rating);
    assert_eq!((game.team1.rating_before, game.team1.rating_after), (1500, Some(t1.rating)));
    assert_eq!((game.team2.rating_before, game.team2.rating_after), (1500, Some(t2.rating)));
    // New games are marked as Glicko-2 so the UI doesn't read them as Elo ×100.
    assert_eq!((game.team1.glicko2, game.team2.glicko2), (Some(true), Some(true)));
    // Two new teams: symmetric change, both less unsure, both still provisional.
    assert_eq!(t1.rating - 1500, 1500 - t2.rating);
    let v = state::with(|s| teams::team_view(s, ta)).unwrap();
    assert!(v.rating_deviation < 350 && v.provisional);
}

#[test]
fn only_three_games_per_pair_per_day_are_rated() {
    let (a, b, ta, tb) = setup_two_teams();
    let hour = 60 * 60 * SECOND;
    let mut elos = Vec::new();
    for i in 0..4 {
        let game = play_a_turn_then_b_surrenders(&a, &b, tb, T0 + i * hour);
        elos.push((game.team1.rating_after, state::with(|s| s.team(ta).unwrap().rating)));
    }
    assert!(elos[..3].iter().all(|(after, _)| after.is_some()), "{elos:?}");
    assert!(elos[0].1 < elos[1].1 && elos[1].1 < elos[2].1, "{elos:?}");
    // The fourth game in 24 hours counts in stats but not in ratings.
    assert_eq!(elos[3], (None, elos[2].1));
    let t1 = state::with(|s| s.team(ta)).unwrap();
    assert_eq!((t1.games, t1.wins), (4, 4));
    // Padding the window with unrated games (surrender before turn 1)
    // doesn't push the rated ones out of the count.
    for i in 0..60 {
        let now = T0 + 5 * hour + i * SECOND;
        let req = state::with_mut(|s| lobby::create_request(s, a.session, now, tb)).unwrap();
        let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, now, req.id)).unwrap();
        state::with_mut(|s| games::surrender(s, b.session, now, game_id)).unwrap();
    }
    let game = play_a_turn_then_b_surrenders(&a, &b, tb, T0 + 6 * hour);
    assert_eq!(game.team1.rating_after, None);
    // A day after the first game, a slot frees up again.
    let game = play_a_turn_then_b_surrenders(&a, &b, tb, T0 + DAY_SECS * SECOND + hour);
    assert!(game.team1.rating_after.is_some());
}

#[test]
fn idle_time_makes_a_rating_less_certain() {
    let (a, b, ta, tb) = setup_two_teams();
    play_a_turn_then_b_surrenders(&a, &b, tb, T0);
    let t = state::with(|s| s.team(ta)).unwrap();
    let rated_at = t.rated_at.unwrap();
    let fresh = t.rating_at(rated_at);
    let later = t.rating_at(rated_at + 60 * DAY_SECS * SECOND);
    assert_eq!(fresh, t.glicko.unwrap());
    assert!(later.deviation > fresh.deviation);
    assert_eq!(later.rating, fresh.rating);
}

#[test]
fn upgrade_resets_old_elo_teams_to_1500() {
    let (a, b, ta, tb) = setup_two_teams();
    play_a_turn_then_b_surrenders(&a, &b, tb, T0);
    let rated = state::with(|s| s.team(ta)).unwrap();
    // A team from before the switch: old ×100 Elo, no Glicko-2 state.
    let mut old = state::with(|s| s.team(tb)).unwrap();
    old.rating = 12_345;
    old.glicko = None;
    old.rated_at = None;
    state::with_mut(|s| s.put_team(old));
    state::with_mut(teams::reset_unrated_ratings);
    let (t1, t2) = state::with(|s| (s.team(ta).unwrap(), s.team(tb).unwrap()));
    assert_eq!(t1, rated);
    assert_eq!((t2.rating, t2.glicko), (1500, None));
    assert!(state::with(|s| teams::team_view(s, tb)).unwrap().provisional);
}

#[test]
fn upgrade_moves_games_in_progress_to_the_new_scale() {
    let (a, b, ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    // As stored before the switch: both teams and the game snapshot on Elo ×100.
    state::with_mut(|s| {
        for id in [ta, tb] {
            let mut t = s.team(id).unwrap();
            t.rating = 10_000;
            s.put_team(t);
        }
        let mut g = s.game(game_id).unwrap();
        for gt in [&mut g.team1, &mut g.team2] {
            gt.rating_before = 10_000;
            gt.glicko2 = None;
        }
        s.put_game(g);
    });
    state::with_mut(teams::reset_unrated_ratings);
    let g = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!((g.team1.rating_before, g.team1.glicko2, g.team2.rating_before, g.team2.glicko2), (1500, Some(true), 1500, Some(true)));
    // Finishing it records the change on one scale, starting from 1500.
    state::with_mut(|s| commit(s, a.session, T0 + SECOND, game_id, 1, keeper_stays(Side::Team1))).unwrap();
    state::with_mut(|s| commit(s, b.session, T0 + SECOND, game_id, 1, keeper_stays(Side::Team2))).unwrap();
    state::with_mut(|s| games::surrender(s, b.session, T0 + 2 * SECOND, game_id)).unwrap();
    let g = state::with(|s| s.game(game_id)).unwrap();
    let after = g.team1.rating_after.unwrap();
    assert!(after > 1500 && after < 1800, "{after}");
}

#[test]
fn teams_stored_before_glicko_still_decode() {
    #[derive(candid::CandidType)]
    struct OldTeam {
        id: TeamId,
        owner: UserId,
        name: String,
        country: u16,
        elo: u64,
        created_at: Timestamp,
        games: u64,
        wins: u64,
        draws: u64,
        losses: u64,
        goals_for: u64,
        goals_against: u64,
        active_game: Option<GameId>,
        outgoing_request: Option<RequestId>,
    }
    let old = OldTeam {
        id: 7, owner: 3, name: "Old FC".into(), country: 1, elo: 10_000, created_at: T0,
        games: 2, wins: 1, draws: 0, losses: 1, goals_for: 3, goals_against: 2, active_game: None, outgoing_request: None,
    };
    // Stored before Glicko-2 and before "elo" became "rating": the field is
    // renamed on read and the missing Glicko fields decode as None.
    let bytes = candid::encode_one(&old).unwrap();
    assert!(candid::decode_one::<Team>(&bytes).is_err());
    let team: Team = candid::decode_one(&state::convert_renamed_fields::<Team>(&bytes).unwrap()).unwrap();
    assert_eq!((team.id, team.rating, team.wins, team.glicko, team.rated_at), (7, 10_000, 1, None, None));
}

/// Encodes `value` the way it was stored when the rating fields were still
/// called elo / elo_before / elo_after.
fn encode_with_old_field_names<T: candid::CandidType>(value: &T) -> Vec<u8> {
    fn back(v: &mut candid::IDLValue) {
        use candid::IDLValue;
        match v {
            IDLValue::Record(fields) => {
                for f in fields.iter_mut() {
                    for (new, old) in [("rating", "elo"), ("rating_before", "elo_before"), ("rating_after", "elo_after")] {
                        if f.id.get_id() == candid::idl_hash(new) {
                            f.id = candid::types::Label::Named(old.into());
                        }
                    }
                    back(&mut f.val);
                }
                fields.sort_by_key(|f| f.id.get_id());
            }
            IDLValue::Opt(inner) => back(inner),
            IDLValue::Vec(items) => items.iter_mut().for_each(back),
            IDLValue::Variant(variant) => back(&mut variant.0.val),
            _ => {}
        }
    }
    let mut args = candid::IDLArgs::from_bytes(&candid::encode_one(value).unwrap()).unwrap();
    args.args.iter_mut().for_each(back);
    args.to_bytes().unwrap()
}

#[test]
fn records_with_old_elo_field_names_are_migrated_on_upgrade() {
    // Build a real team and game in another thread (its own fresh canister
    // state), so this thread's state is untouched until the upgrade runs.
    let (team, game) = std::thread::spawn(|| {
        let (a, b, ta, tb) = setup_two_teams();
        let game = play_a_turn_then_b_surrenders(&a, &b, tb, T0);
        (state::with(|s| s.team(ta)).unwrap(), game)
    })
    .join()
    .unwrap();

    // Old-format bytes don't decode as-is, and convert back to the same value.
    let old_team = encode_with_old_field_names(&team);
    let old_game = encode_with_old_field_names(&game);
    assert!(candid::decode_one::<Team>(&old_team).is_err());
    assert!(candid::decode_one::<Game>(&old_game).is_err());

    // As stored before the release; post_upgrade migrates before the store loads.
    state::put_raw(false, team.id, old_team);
    state::put_raw(true, game.id, old_game);
    state::migrate_renamed_fields();
    assert_eq!(state::with(|s| s.team(team.id)).unwrap(), team);
    assert_eq!(state::with(|s| s.game(game.id)).unwrap(), game);
    // Running it again on migrated data changes nothing.
    state::migrate_renamed_fields();
    assert_eq!(state::with(|s| s.game(game.id)).unwrap(), game);
}

#[test]
fn team_by_wallet_and_form() {
    let (a, b, ta, _) = setup_two_teams();
    // Lookup is by address, any case; unknown and malformed addresses differ.
    let found = state::with(|s| teams::by_wallet(s, &a.address.to_uppercase().replacen("0X", "0x", 1))).unwrap();
    assert_eq!(found.map(|t| t.id), Some(ta));
    assert_eq!(state::with(|s| teams::by_wallet(s, "0x0000000000000000000000000000000000000001")).unwrap(), None);
    assert!(state::with(|s| teams::by_wallet(s, "nope")).is_err());

    state::with_mut(|s| lobby::join_queue(s, a.session, T0)).unwrap();
    let game_id = state::with_mut(|s| lobby::join_queue(s, b.session, T0)).unwrap().unwrap();
    state::with_mut(|s| games::surrender(s, b.session, T0, game_id)).unwrap();
    let (fa, fb) = state::with(|s| (teams::team_view(s, ta).unwrap().form, teams::by_wallet(s, &b.address).unwrap().unwrap().form));
    assert_eq!((fa, fb), (vec![Outcome::Win], vec![Outcome::Loss]));
}

#[test]
fn verification_policy_hook_blocks_when_enabled() {
    let (a, _b, _, _) = setup_two_teams();
    state::with_mut(|s| {
        let mut v = s.settings();
        v.game_modes = vec![GameModePolicy { mode: GameMode::Queue, requires_verification: Some(VerificationLevel::Orb) }];
        s.settings.set(state::Stored(v));
    });
    assert!(state::with_mut(|s| lobby::join_queue(s, a.session, T0)).is_err());
}

#[test]
fn rolls_are_replayable_from_the_seed() {
    let mut r1 = games::roller(vec![1, 2, 3]);
    let mut r2 = games::roller(vec![1, 2, 3]);
    let a: Vec<u8> = (0..10).map(|_| r1()).collect();
    let b: Vec<u8> = (0..10).map(|_| r2()).collect();
    assert_eq!(a, b);
    assert!(a.iter().all(|r| *r < 100));
}

#[test]
fn candid_interface_is_up_to_date() {
    let did = crate::__export_service();
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/backend.did");
    if std::env::var("UPDATE_CANDID").is_ok() {
        std::fs::write(path, &did).unwrap();
    }
    let on_disk = std::fs::read_to_string(path).unwrap_or_default();
    assert_eq!(on_disk.trim(), did.trim(), "backend.did is stale: run `UPDATE_CANDID=1 cargo test -p ployball_backend candid`");
}

#[test]
fn a_turn_waits_for_fresh_randomness_after_both_commits() {
    let (a, b, _ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();

    state::with_mut(|s| games::commit_moves(s, a.session, T0, game_id, 1, keeper_stays(Side::Team1))).unwrap();
    // Before both commit there's nothing to resolve.
    assert!(!state::with_mut(|s| games::resolve_pending(s, None, T0, game_id, 1, &[1; 32])).unwrap().resolved);
    let r = state::with_mut(|s| games::commit_moves(s, b.session, T0, game_id, 1, keeper_stays(Side::Team2))).unwrap();
    // The second commit alone doesn't resolve: the rolls don't exist yet.
    assert!(!r.resolved);
    assert_eq!(r.game.turns_played, 0);
    assert_eq!(state::with(games::games_awaiting_resolution), vec![(game_id, 1)]);

    let r = state::with_mut(|s| games::resolve_pending(s, None, T0, game_id, 1, &[9; 32])).unwrap();
    assert!(r.resolved);
    assert_eq!(r.game.turns_played, 1);
    let turn = state::with(|s| games::turns(s, game_id, 1, 1)).remove(0);
    assert_eq!(turn.seed, games::turn_seed(&[9; 32], game_id, 1));
    assert!(state::with(games::games_awaiting_resolution).is_empty());
    // A late retry with other bytes can't resolve the turn again.
    assert!(!state::with_mut(|s| games::resolve_pending(s, None, T0, game_id, 1, &[7; 32])).unwrap().resolved);
    assert_eq!(state::with(|s| s.game(game_id)).unwrap().turns_played, 1);
}

#[test]
fn a_surrender_while_randomness_is_in_flight_drops_the_turn() {
    let (a, b, _ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    state::with_mut(|s| games::commit_moves(s, a.session, T0, game_id, 1, keeper_stays(Side::Team1))).unwrap();
    state::with_mut(|s| games::commit_moves(s, b.session, T0, game_id, 1, keeper_stays(Side::Team2))).unwrap();
    state::with_mut(|s| games::surrender(s, b.session, T0, game_id)).unwrap();

    let r = state::with_mut(|s| games::resolve_pending(s, None, T0, game_id, 1, &[9; 32])).unwrap();
    assert!(!r.resolved);
    let game = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!(game.status, GameStatus::Surrendered);
    assert_eq!(game.turns_played, 0);
    assert!(state::with(|s| games::turns(s, game_id, 1, 1)).is_empty());
}

fn queue_len() -> usize {
    state::with(|s| s.queue.len() as usize)
}

#[test]
fn stale_queue_entry_is_ignored_without_expire() {
    let (a, b, _, _) = setup_two_teams();
    let ttl = state::with(|s| s.settings().request_ttl_secs) * SECOND;
    state::with_mut(|s| lobby::join_queue(s, a.session, T0)).unwrap();
    assert!(state::with(|s| lobby::lobby(s, a.session, T0 + ttl - 1)).unwrap().in_queue);
    assert!(!state::with(|s| lobby::lobby(s, a.session, T0 + ttl)).unwrap().in_queue);
    // B joins after the TTL: A's stale entry is not matched and gets removed.
    assert_eq!(state::with_mut(|s| lobby::join_queue(s, b.session, T0 + ttl)).unwrap(), None);
    assert_eq!(queue_len(), 1);
    assert!(state::with(|s| lobby::lobby(s, b.session, T0 + ttl)).unwrap().in_queue);
}

#[test]
fn expired_request_is_invisible_and_unacceptable_without_expire() {
    let (a, b, _, tb) = setup_two_teams();
    let ttl = state::with(|s| s.settings().request_ttl_secs) * SECOND;
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    assert_eq!(state::with(|s| lobby::lobby(s, b.session, T0 + ttl - 1)).unwrap().incoming.len(), 1);
    let l = state::with(|s| lobby::lobby(s, b.session, T0 + ttl)).unwrap();
    assert!(l.incoming.is_empty());
    assert!(state::with(|s| lobby::lobby(s, a.session, T0 + ttl)).unwrap().outgoing.is_empty());
    assert!(state::with_mut(|s| lobby::accept_request(s, b.session, T0 + ttl, req.id)).is_err());
    // The stale outgoing pointer never blocks a new invite.
    let again = state::with_mut(|s| lobby::create_request(s, a.session, T0 + ttl, tb));
    assert!(again.is_ok());
}

#[test]
fn housekeeping_purges_expired_records() {
    let (a, _b, _, tb) = setup_two_teams();
    state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let c = Wallet::new(9);
    c.sign_in(8453, T0);
    state::with_mut(|s| lobby::join_queue(s, a.session, T0)).ok();
    state::with_mut(|s| s.queue.insert(777, T0));
    let later = T0 + 4 * DAY_SECS * SECOND;
    assert!(state::with(|s| s.requests.len()) > 0 && state::with(|s| s.sessions.len()) > 0 && queue_len() > 0);
    state::with_mut(|s| crate::purge_expired(s, later));
    assert_eq!(state::with(|s| s.requests.len()), 0);
    assert_eq!(state::with(|s| s.sessions.len()), 0);
    assert_eq!(queue_len(), 0);
}

#[test]
fn housekeeping_interval_setting() {
    assert_eq!(Settings::default().housekeeping_secs(), 86_400);
    let set = |secs| state::with_mut(|s| crate::apply_settings(s, SettingsUpdate { housekeeping_interval_secs: Some(secs), ..Default::default() }));
    assert!(set(3_599).is_err());
    assert!(set(7 * 86_400 + 1).is_err());
    assert_eq!(set(3_600).unwrap().housekeeping_secs(), 3_600);
    assert_eq!(state::with(|s| s.settings().housekeeping_secs()), 3_600);
    // A later update that leaves it unset keeps it.
    assert_eq!(state::with_mut(|s| crate::apply_settings(s, SettingsUpdate::default())).unwrap().housekeeping_interval_secs, Some(3_600));
}

#[test]
fn old_settings_bytes_decode_with_no_interval() {
    #[derive(candid::CandidType)]
    struct OldSettings {
        default_session_ttl_secs: u64,
        min_session_ttl_secs: u64,
        max_session_ttl_secs: u64,
        sign_in_ttl_secs: u64,
        allowed_domains: Vec<String>,
        chains: Vec<ChainConfig>,
        move_timeout_secs: u64,
        max_turns: u32,
        request_ttl_secs: u64,
        game_modes: Vec<GameModePolicy>,
        admins: Vec<Principal>,
    }
    let d = Settings::default();
    let old = OldSettings {
        default_session_ttl_secs: d.default_session_ttl_secs,
        min_session_ttl_secs: d.min_session_ttl_secs,
        max_session_ttl_secs: d.max_session_ttl_secs,
        sign_in_ttl_secs: d.sign_in_ttl_secs,
        allowed_domains: d.allowed_domains.clone(),
        chains: d.chains.clone(),
        move_timeout_secs: d.move_timeout_secs,
        max_turns: d.max_turns,
        request_ttl_secs: d.request_ttl_secs,
        game_modes: d.game_modes.clone(),
        admins: d.admins.clone(),
    };
    let bytes = candid::encode_one(&old).unwrap();
    let decoded: Settings = candid::decode_one(&bytes).unwrap();
    assert_eq!(decoded, d);
    assert_eq!(decoded.housekeeping_interval_secs, None);
}

#[test]
fn entropy_mixing_is_deterministic_and_changes_the_pool() {
    let pool = || state::with(|s| s.meta().entropy);
    state::with_mut(|s| s.mix_entropy(&[1, 2, 3]));
    let first = pool();
    assert_eq!(first.len(), 32);
    state::with_mut(|s| s.mix_entropy(&[1, 2, 3]));
    assert_ne!(pool(), first);
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(&first);
    h.update([9u8]);
    let expect = h.finalize().to_vec();
    state::with_mut(|s| s.update_meta(|m| m.entropy = first.clone()));
    state::with_mut(|s| s.mix_entropy(&[9]));
    assert_eq!(pool(), expect);
}

#[test]
fn resolution_retry_backoff() {
    let delays: Vec<u64> = (0..).map_while(crate::retry_delay).collect();
    assert_eq!(&delays[..5], &[5, 15, 60, 300, 300]);
    let total: u64 = delays.iter().sum();
    assert!((3_600..3_600 + 300).contains(&total));
}

#[test]
fn retry_slots_are_per_turn() {
    use crate::{claim_retry_slot, release_retry_slot};
    let mut slots = std::collections::BTreeMap::new();
    assert!(claim_retry_slot(&mut slots, 7, 3));
    assert!(!claim_retry_slot(&mut slots, 7, 3), "one chain per turn");
    // Turn 3 resolved, turn 4's randomness failed: a new chain starts.
    assert!(claim_retry_slot(&mut slots, 7, 4));
    // The stale turn-3 chain ends without clearing turn 4's slot.
    release_retry_slot(&mut slots, 7, 3);
    assert_eq!(slots.get(&7), Some(&4));
    release_retry_slot(&mut slots, 7, 4);
    assert!(slots.is_empty());
}

#[test]
fn a_typical_stored_turn_is_compact() {
    let mv = |id, t, x, y| Move { player_id: id, move_type: t, from: Pos::new(0, 0), to: Pos::new(x, y) };
    let m1: Vec<Move> = (0..5).map(|i| mv(i, MoveType::Run, 8, 5)).collect();
    let m2: Vec<Move> = (0..4).map(|i| mv(i, MoveType::Run, 9, 5)).collect();
    let clash = ployball_engine::Clash { step: 1, team1_player: 5, team2_player: 5, winner: Side::Team2, roll: 41, chance: 70 };
    let t = StoredTurn {
        turn: 45,
        moves1: ployball_engine::pack::pack_moves(&m1),
        moves2: ployball_engine::pack::pack_moves(&m2),
        seed: vec![0xab; 32],
        clashes: ployball_engine::pack::pack_clashes(&[clash]),
        goal: None,
        resolved_at: T0,
        kind: Some(TurnKind::pack(TurnKind::Penalty, Some(Reset::Kickoff))),
    };
    let len = candid::encode_one(&t).unwrap().len();
    println!("encoded StoredTurn: {len} bytes");
    // The stable map stores values up to ~175 bytes in one allocation slot.
    assert!(len < 165, "{len}");
}

#[test]
fn get_turns_restores_from_cells_across_turns_with_clashes() {
    let (a, b, _ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    let mv = |id, t, from: (u8, u8), to: (u8, u8)| Move { player_id: id, move_type: t, from: Pos::new(from.0, from.1), to: Pos::new(to.0, to.1) };
    let turns = [
        (vec![mv(5, MoveType::Run, (8, 5), (9, 5))], vec![mv(5, MoveType::Run, (10, 5), (9, 5))]),
        (vec![mv(1, MoveType::Run, (4, 2), (5, 2))], keeper_stays(Side::Team2)),
        (vec![mv(1, MoveType::Run, (5, 2), (6, 2))], keeper_stays(Side::Team2)),
    ];
    for (i, (m1, m2)) in turns.iter().enumerate() {
        let turn = i as u32 + 1;
        state::with_mut(|s| commit(s, a.session, T0, game_id, turn, m1.clone())).unwrap();
        state::with_mut(|s| commit(s, b.session, T0, game_id, turn, m2.clone())).unwrap();
    }
    let all = state::with(|s| games::turns(s, game_id, 1, 50));
    assert_eq!(all.len(), 3);
    for (v, (m1, m2)) in all.iter().zip(&turns) {
        assert_eq!(&v.team1_moves, m1);
        assert_eq!(&v.team2_moves, m2);
    }
    assert_eq!(all[0].clashes.len(), 1);
    // The roll and the chance the challenger needed come with the clash: team 2
    // ran at the carrier (30%) and wins when the roll is below it.
    let c = &all[0].clashes[0];
    assert_eq!(c.chance, Some(30));
    let roll = c.roll.expect("roll recorded");
    assert!(roll < 100);
    assert_eq!(c.winner, if roll < 30 { Side::Team2 } else { Side::Team1 });
    assert!(all[1].clashes.is_empty());
    // Starting mid-game still restores `from` from the replayed board.
    let tail = state::with(|s| games::turns(s, game_id, 3, 50));
    assert_eq!(tail.len(), 1);
    assert_eq!(tail[0].team1_moves, turns[2].0);
    // The replayed final board is the game's board.
    let game = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!(game.board.team1[1], Pos::new(6, 2));
    assert_eq!(state::with(|s| games::turns(s, game_id, 1, 2)).len(), 2);
}

#[test]
fn upgrade_drops_legacy_turn_records_and_old_games_still_decode() {
    state::with_mut(|s| {
        s.legacy_turns.insert(
            (1, 1),
            state::Stored(TurnRecord { turn: 1, team1_moves: vec![], team2_moves: vec![], seed: vec![], rolls: vec![], frames: vec![], goal: None, resolved_at: 0 }),
        );
        assert!(!s.legacy_turns.is_empty());
        games::clear_legacy_turns(s);
        assert!(s.legacy_turns.is_empty());
        games::clear_legacy_turns(s);
    });
}

/// Team 1 (on the ball at kick-off) stacks players 3, 4 and 5 on x = 6.
fn line_up_moves() -> Vec<Move> {
    let run = |id: u8, from: (u8, u8), to: (u8, u8)| Move { player_id: id, move_type: MoveType::Run, from: Pos::new(from.0, from.1), to: Pos::new(to.0, to.1) };
    vec![run(3, (6, 3), (6, 4)), run(4, (6, 7), (6, 6)), run(5, (8, 5), (6, 5))]
}

fn penalty_kick(to_y: u8) -> Vec<Move> {
    vec![Move { player_id: 5, move_type: MoveType::Shot, from: Pos::new(2, 5), to: Pos::new(0, to_y) }]
}

fn keeper_dive(to_y: u8) -> Vec<Move> {
    vec![Move { player_id: 0, move_type: MoveType::Tackle, from: Pos::new(1, 5), to: Pos::new(1, to_y) }]
}

fn start_invite_game() -> (Wallet, Wallet, GameId) {
    let (a, b, _, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    (a, b, game_id)
}

/// Turn 1: team 1 lines up, so team 2 gets a penalty on turn 2.
fn foul_by_team1(a: &Wallet, b: &Wallet, game_id: GameId) -> CommitResult {
    state::with_mut(|s| commit(s, a.session, T0, game_id, 1, line_up_moves())).unwrap();
    state::with_mut(|s| commit(s, b.session, T0, game_id, 1, keeper_stays(Side::Team2))).unwrap()
}

#[test]
fn a_line_up_gives_a_penalty_and_a_goal_restarts_from_the_centre() {
    let (a, b, game_id) = start_invite_game();
    let r = foul_by_team1(&a, &b, game_id);
    assert!(r.resolved);
    assert_eq!(r.game.board, ployball_engine::penalty_board(Side::Team2));
    assert_eq!(r.game.board.penalty, Some(Side::Team2));
    assert_eq!((r.game.turns_played, r.game.penalty_turns), (1, 0));

    // Only the kick and the keeper's move are accepted on the penalty turn.
    let defender_runs = vec![Move { player_id: 3, move_type: MoveType::Run, from: Pos::new(4, 4), to: Pos::new(3, 4) }];
    assert!(state::with_mut(|s| commit(s, a.session, T0, game_id, 2, defender_runs)).is_err());
    let keeper_rushes = vec![Move { player_id: 0, move_type: MoveType::Tackle, from: Pos::new(1, 5), to: Pos::new(2, 5) }];
    assert!(state::with_mut(|s| commit(s, a.session, T0, game_id, 2, keeper_rushes)).is_err());
    assert!(state::with_mut(|s| commit(s, b.session, T0, game_id, 2, keeper_stays(Side::Team2))).is_err());
    assert!(state::with_mut(|s| commit(s, b.session, T0, game_id, 2, penalty_kick(4))).is_err());

    state::with_mut(|s| commit(s, b.session, T0, game_id, 2, penalty_kick(3))).unwrap();
    let r = state::with_mut(|s| commit(s, a.session, T0, game_id, 2, keeper_dive(5))).unwrap();
    assert!(r.resolved);
    assert_eq!((r.game.score1, r.game.score2), (0, 1));
    // Kick-off from the centre with the fouling team on the ball.
    assert_eq!(r.game.board, ployball_engine::start_positions(Side::Team1));
    assert_eq!((r.game.turns_played, r.game.penalty_turns), (2, 1));

    let views = state::with(|s| games::turns(s, game_id, 1, 50));
    assert_eq!(views.len(), 2);
    assert_eq!((views[0].foul, views[0].kind, views[0].reset, views[0].goal), (Some(Side::Team1), TurnKind::Normal, Some(Reset::PenaltyPositions), None));
    assert_eq!((views[1].foul, views[1].kind, views[1].reset, views[1].goal), (None, TurnKind::Penalty, Some(Reset::Kickoff), Some(Side::Team2)));
    // Type and reset are stored with each turn, not only derived on replay.
    let stored = |turn: u32| state::with(|s| s.turns.get(&(game_id, turn))).unwrap().0.kind.map(TurnKind::unpack);
    assert_eq!(stored(1), Some((TurnKind::Normal, Some(Reset::PenaltyPositions))));
    assert_eq!(stored(2), Some((TurnKind::Penalty, Some(Reset::Kickoff))));
}

#[test]
fn a_saved_penalty_keeps_the_formation_and_play_goes_on() {
    let (a, b, game_id) = start_invite_game();
    foul_by_team1(&a, &b, game_id);
    state::with_mut(|s| commit(s, b.session, T0, game_id, 2, penalty_kick(7))).unwrap();
    let r = state::with_mut(|s| commit(s, a.session, T0, game_id, 2, keeper_dive(6))).unwrap();
    assert_eq!((r.game.score1, r.game.score2), (0, 0));
    let b2 = &r.game.board;
    assert_eq!(b2.penalty, None);
    assert_eq!((b2.ball, b2.ball_owner), (Pos::new(1, 6), Some(Side::Team1)));
    assert_eq!(b2.team2, ployball_engine::penalty_board(Side::Team2).team2);

    // Turn 3 is a normal turn again: the keeper passes and the forward kicker
    // (who can't tackle) runs at the keeper's cell.
    let pass = vec![Move { player_id: 0, move_type: MoveType::Pass, from: Pos::new(1, 6), to: Pos::new(1, 8) }];
    let tackle = vec![Move { player_id: 5, move_type: MoveType::Run, from: Pos::new(2, 5), to: Pos::new(1, 6) }];
    state::with_mut(|s| commit(s, a.session, T0, game_id, 3, pass)).unwrap();
    let r = state::with_mut(|s| commit(s, b.session, T0, game_id, 3, tackle)).unwrap();
    assert!(r.resolved);
    assert_eq!(r.game.turns_played, 3);
    // Replaying from the stored turns gives the same board.
    let views = state::with(|s| games::turns(s, game_id, 1, 50));
    assert_eq!(views.len(), 3);
    let expected = vec![(TurnKind::Normal, Some(Reset::PenaltyPositions)), (TurnKind::Penalty, None), (TurnKind::Normal, None)];
    assert_eq!(views.iter().map(|v| (v.kind, v.reset)).collect::<Vec<_>>(), expected);
    assert!(views[1].goal.is_none());

    // Turns stored without a kind get it from replay.
    state::with_mut(|s| {
        for t in 1..=3u32 {
            let mut rec = s.turns.get(&(game_id, t)).unwrap();
            rec.0.kind = None;
            s.turns.insert((game_id, t), rec);
        }
    });
    let views = state::with(|s| games::turns(s, game_id, 1, 50));
    assert_eq!(views.iter().map(|v| (v.kind, v.reset)).collect::<Vec<_>>(), expected);
}

#[test]
fn a_foul_on_the_last_turn_still_gets_its_penalty_and_it_does_not_count() {
    let (a, b, game_id) = start_invite_game();
    state::with_mut(|s| {
        let mut g = s.game(game_id).unwrap();
        g.max_turns = 1;
        s.put_game(g);
    });
    let r = foul_by_team1(&a, &b, game_id);
    assert_eq!(r.game.status, GameStatus::Active);
    assert_eq!(r.game.board.penalty, Some(Side::Team2));
    state::with_mut(|s| commit(s, b.session, T0, game_id, 2, penalty_kick(5))).unwrap();
    let r = state::with_mut(|s| commit(s, a.session, T0, game_id, 2, keeper_dive(4))).unwrap();
    assert_eq!(r.game.status, GameStatus::Finished);
    assert_eq!((r.game.score1, r.game.score2, r.game.winner), (0, 1, Some(Side::Team2)));
    let game = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!((game.turns_played, game.normal_turns()), (2, 1));
}

#[test]
fn team_colour_is_validated_set_and_snapshotted_into_games() {
    let (a, b, ta, tb) = setup_two_teams();
    // Teams created without a colour have none.
    assert_eq!(state::with(|s| teams::team_view(s, ta)).unwrap().color, None);

    // Create with a colour; out-of-range indices are rejected.
    let c = Wallet::new(13);
    c.sign_in(4663, T0);
    assert!(state::with_mut(|s| teams::create_team(s, c.session, T0, "Green Owls".into(), 1, Some(teams::TEAM_COLORS), None)).is_err());
    assert!(state::with_mut(|s| teams::create_team(s, c.session, T0, "Green Owls".into(), 1, Some(255), None)).is_err());
    let t = state::with_mut(|s| teams::create_team(s, c.session, T0, "Green Owls".into(), 1, Some(teams::TEAM_COLORS - 1), None)).unwrap();
    assert_eq!(t.color, Some(11));

    // set_team_color: validated, changes the view.
    assert!(state::with_mut(|s| teams::set_color(s, a.session, T0, teams::TEAM_COLORS)).is_err());
    assert_eq!(state::with(|s| teams::team_view(s, ta)).unwrap().color, None);
    let v = state::with_mut(|s| teams::set_color(s, a.session, T0, 3)).unwrap();
    assert_eq!((v.id, v.color), (ta, Some(3)));
    assert_eq!(state::with(|s| teams::team_view(s, ta)).unwrap().color, Some(3));
    // No team, no colour.
    let d = Wallet::new(15);
    d.sign_in(4663, T0);
    assert!(state::with_mut(|s| teams::set_color(s, d.session, T0, 1)).is_err());

    // A game started after the change snapshots it; later changes don't touch it.
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    let g = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!((g.team1.color, g.team2.color), (Some(3), None));
    state::with_mut(|s| teams::set_color(s, a.session, T0, 5)).unwrap();
    assert_eq!(state::with(|s| teams::team_view(s, ta)).unwrap().color, Some(5));
    let g = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!(g.team1.color, Some(3));
}

#[test]
fn team_formation_is_validated_set_and_used_at_kick_off() {
    let (a, b, ta, tb) = setup_two_teams();
    assert_eq!(state::with(|s| teams::team_view(s, ta)).unwrap().formation, None);

    // Create with a formation; unknown ids are rejected.
    let c = Wallet::new(16);
    c.sign_in(4663, T0);
    assert!(state::with_mut(|s| teams::create_team(s, c.session, T0, "Grey Owls".into(), 1, None, Some(ployball_engine::FORMATIONS))).is_err());
    let t = state::with_mut(|s| teams::create_team(s, c.session, T0, "Grey Owls".into(), 1, None, Some(3))).unwrap();
    assert_eq!(t.formation, Some(3));

    // set_team_formation: validated, changes the view.
    assert!(state::with_mut(|s| teams::set_formation(s, a.session, T0, 4)).is_err());
    let v = state::with_mut(|s| teams::set_formation(s, a.session, T0, 1)).unwrap();
    assert_eq!((v.id, v.formation), (ta, Some(1)));

    // A new game lines each team up in its formation; later changes don't touch it.
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    let g = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!((g.formation1, g.formation2), (Some(1), Some(0)));
    assert_eq!(g.board, ployball_engine::new_game_board_for(1, 0));
    state::with_mut(|s| teams::set_formation(s, a.session, T0, 2)).unwrap();
    assert_eq!(state::with(|s| s.game(game_id)).unwrap().formation1, Some(1));
}

#[test]
fn team_name_status_reports_free_taken_yours_and_invalid() {
    let (a, b, _ta, _tb) = setup_two_teams();
    let status = |caller: Principal, name: &str| state::with(|s| teams::name_status(s, &caller, T0, name));
    assert_eq!(status(a.session, "Green Owls"), TeamNameStatus::Free);
    assert_eq!(status(a.session, "  red   LIONS "), TeamNameStatus::Yours);
    assert_eq!(status(b.session, "red lions"), TeamNameStatus::Taken);
    assert_eq!(status(Principal::anonymous(), "Red Lions"), TeamNameStatus::Taken);
    assert!(matches!(status(a.session, "x"), TeamNameStatus::Invalid(_)));
}

#[test]
fn teams_stored_before_colour_still_decode() {
    #[derive(candid::CandidType)]
    struct OldTeam {
        id: TeamId,
        owner: UserId,
        name: String,
        country: u16,
        rating: u64,
        created_at: Timestamp,
        games: u64,
        wins: u64,
        draws: u64,
        losses: u64,
        goals_for: u64,
        goals_against: u64,
        active_game: Option<GameId>,
        outgoing_request: Option<RequestId>,
        glicko: Option<ployball_engine::rating::Rating>,
        rated_at: Option<Timestamp>,
    }
    let old = OldTeam {
        id: 7, owner: 3, name: "Old FC".into(), country: 1, rating: 1500, created_at: T0,
        games: 2, wins: 1, draws: 0, losses: 1, goals_for: 3, goals_against: 2, active_game: None, outgoing_request: None,
        glicko: None, rated_at: None,
    };
    let team: Team = candid::decode_one(&candid::encode_one(&old).unwrap()).unwrap();
    assert_eq!((team.id, team.wins, team.color), (7, 1, None));
}

#[test]
fn rename_team_rules() {
    let (a, b, _, _) = setup_two_teams();
    let rename = |w: &Wallet, n: &str| state::with_mut(|s| teams::rename_team(s, w.session, T0, n.into()));
    // Happy path: trimmed, searchable under the new name only.
    let t = rename(&a, "  Crimson   Lions ").unwrap();
    assert_eq!(t.name, "Crimson Lions");
    assert_eq!(state::with(|s| teams::search(s, "crimson", 10)).len(), 1);
    assert!(state::with(|s| teams::search(s, "red lions", 10)).is_empty());
    // Old name is free again.
    assert!(rename(&b, "RED lions").is_ok());
    // Duplicates, incl. case, and same name.
    assert!(rename(&a, "red LIONS").unwrap_err().contains("taken"));
    assert!(rename(&a, "Crimson Lions").unwrap_err().contains("already"));
    // Own name with changed case is allowed.
    assert_eq!(rename(&a, "CRIMSON lions").unwrap().name, "CRIMSON lions");
    // Invalid names.
    assert!(rename(&a, "ab").is_err());
    assert!(rename(&a, "bad<name>").is_err());
    assert!(rename(&a, &"x".repeat(25)).is_err());
    // No team / not signed in.
    let c = Wallet::new(14);
    c.sign_in(4663, T0);
    assert!(rename(&c, "Fresh Name").unwrap_err().contains("don't have a team"));
    let stranger = Principal::self_authenticating([99]);
    assert!(state::with_mut(|s| teams::rename_team(s, stranger, T0, "Fresh Name".into())).is_err());
}

fn rnd(seed: u8) -> Vec<u8> {
    (0..32u8).map(|i| i.wrapping_mul(7).wrapping_add(seed)).collect()
}

fn public() -> LobbyOpts {
    LobbyOpts { public: true, ..Default::default() }
}

fn third_team(seed: u8, name: &str) -> (Wallet, TeamId) {
    let c = Wallet::new(seed);
    c.sign_in(8453, T0);
    let t = state::with_mut(|s| teams::create_team(s, c.session, T0, name.into(), 3, None, None)).unwrap();
    (c, t.id)
}

fn set_rating(team: TeamId, rating: u64) {
    state::with_mut(|s| {
        let mut t = s.team(team).unwrap();
        t.rating = rating;
        s.put_team(t);
    });
}

#[test]
fn lobby_join_request_and_confirm_starts_the_game() {
    let (a, b, ta, tb) = setup_two_teams();
    let l = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    assert_eq!(l.code.len(), 10);
    assert_eq!((l.host.id, l.status, l.listed, l.guest.is_none()), (ta, LobbyStatus::Open, true, true));
    let got = state::with(|s| lobbies::get(s, &l.code.to_uppercase(), T0)).unwrap();
    assert_eq!(got.code, l.code);
    assert_eq!(state::with(|s| lobby::lobby(s, a.session, T0)).unwrap().hosting.map(|h| h.code), Some(l.code.clone()));
    // Nobody to play yet.
    assert!(state::with_mut(|s| lobbies::start(s, a.session, T0, &l.code)).unwrap_err().contains("opponent"));
    assert!(state::with_mut(|s| lobbies::join(s, a.session, T0, &l.code)).unwrap_err().contains("own lobby"));

    // Joining takes the seat, does not ask to start, and unlists the lobby.
    let j = state::with_mut(|s| lobbies::join(s, b.session, T0 + SECOND, &l.code)).unwrap();
    assert_eq!((j.guest.map(|g| g.id), j.start_request, j.listed), (Some(tb), None, false));
    assert_eq!(state::with(|s| lobby::lobby(s, b.session, T0)).unwrap().joined.map(|h| h.code), Some(l.code.clone()));
    assert!(state::with(|s| lobbies::list(s, Principal::anonymous(), T0 + SECOND)).lobbies.is_empty());
    // Joining twice is fine.
    state::with_mut(|s| lobbies::join(s, b.session, T0 + SECOND, &l.code)).unwrap();

    // The guest asks; asking again changes nothing; the host confirms.
    let asked = state::with_mut(|s| lobbies::start(s, b.session, T0 + 2 * SECOND, &l.code)).unwrap();
    let req = asked.start_request.expect("request");
    assert_eq!((req.by, req.expires_at), (tb, T0 + 32 * SECOND));
    let again = state::with_mut(|s| lobbies::start(s, b.session, T0 + 3 * SECOND, &l.code)).unwrap();
    assert_eq!(again.start_request, Some(req));
    let started = state::with_mut(|s| lobbies::start(s, a.session, T0 + 4 * SECOND, &l.code)).unwrap();
    let game_id = started.game_id.expect("game");
    assert_eq!(started.status, LobbyStatus::Started);
    let g = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!((g.team1.team_id, g.team2.team_id), (ta, tb));
    // Both teams are out of the lobby and in the game; the link says Started.
    let overview = state::with(|s| lobby::lobby(s, a.session, T0 + 5 * SECOND)).unwrap();
    assert!(overview.hosting.is_none() && overview.active_game == Some(game_id));
    assert!(state::with(|s| lobby::lobby(s, b.session, T0 + 5 * SECOND)).unwrap().joined.is_none());
    assert_eq!(state::with(|s| lobbies::get(s, &l.code, T0 + 5 * SECOND)).unwrap().status, LobbyStatus::Started);
    assert!(state::with_mut(|s| lobbies::start(s, a.session, T0 + 5 * SECOND, &l.code)).unwrap_err().contains("already started"));
}

#[test]
fn an_unanswered_start_request_lapses_and_either_side_can_ask_again() {
    let (a, b, ta, tb) = setup_two_teams();
    let l = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    state::with_mut(|s| lobbies::join(s, b.session, T0, &l.code)).unwrap();
    state::with_mut(|s| lobbies::start(s, b.session, T0, &l.code)).unwrap();
    // 30 s later the request has lapsed: nobody is in a game, both still seated.
    let late = T0 + 30 * SECOND;
    let v = state::with(|s| lobbies::get(s, &l.code, late)).unwrap();
    assert_eq!((v.start_request, v.guest.map(|g| g.id), v.status), (None, Some(tb), LobbyStatus::Open));
    // The host's "start" now is a new request (by the host), not a confirmation.
    let v = state::with_mut(|s| lobbies::start(s, a.session, late, &l.code)).unwrap();
    assert_eq!(v.start_request.map(|r| r.by), Some(ta));
    assert!(state::with(|s| s.team(ta)).unwrap().active_game.is_none());
    // "Not now" from the guest clears it; the guest asks, the host confirms.
    let v = state::with_mut(|s| lobbies::cancel_start(s, b.session, late, &l.code)).unwrap();
    assert!(v.start_request.is_none());
    state::with_mut(|s| lobbies::start(s, b.session, late + SECOND, &l.code)).unwrap();
    assert!(state::with_mut(|s| lobbies::start(s, a.session, late + 2 * SECOND, &l.code)).unwrap().game_id.is_some());
}

#[test]
fn start_request_length_is_a_setting() {
    let (a, b, _, _) = setup_two_teams();
    state::with_mut(|s| {
        let mut v = s.settings();
        v.start_request_secs = Some(12);
        s.settings.set(state::Stored(v));
    });
    let l = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    state::with_mut(|s| lobbies::join(s, b.session, T0, &l.code)).unwrap();
    let v = state::with_mut(|s| lobbies::start(s, b.session, T0, &l.code)).unwrap();
    assert_eq!(v.start_request.unwrap().expires_at, T0 + 12 * SECOND);
}

#[test]
fn lobby_guest_leaves_and_host_closes() {
    let (a, b, _, _) = setup_two_teams();
    let (c, tc) = third_team(11, "Green Owls");
    let l = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    state::with_mut(|s| lobbies::join(s, b.session, T0, &l.code)).unwrap();
    assert!(state::with_mut(|s| lobbies::join(s, c.session, T0, &l.code)).unwrap_err().contains("seat"));
    assert!(state::with_mut(|s| lobbies::start(s, c.session, T0, &l.code)).is_err());
    assert!(state::with_mut(|s| lobbies::leave(s, a.session, T0, &l.code)).unwrap_err().contains("close"));
    state::with_mut(|s| lobbies::start(s, b.session, T0, &l.code)).unwrap();
    state::with_mut(|s| lobbies::leave(s, b.session, T0, &l.code)).unwrap();
    let v = state::with(|s| lobbies::get(s, &l.code, T0)).unwrap();
    assert!(v.guest.is_none() && v.start_request.is_none() && v.listed);
    assert!(state::with(|s| s.lobby_by_guest.is_empty()));
    // The seat is free again.
    assert_eq!(state::with_mut(|s| lobbies::join(s, c.session, T0, &l.code)).unwrap().guest.map(|g| g.id), Some(tc));
    // Only the host closes; the guest's seat goes with it.
    assert!(state::with_mut(|s| lobbies::close(s, c.session, T0, &l.code)).is_err());
    state::with_mut(|s| lobbies::close(s, a.session, T0, &l.code)).unwrap();
    assert_eq!(state::with(|s| lobbies::get(s, &l.code, T0)).unwrap().status, LobbyStatus::Closed);
    assert!(state::with(|s| lobby::lobby(s, c.session, T0)).unwrap().joined.is_none());
    assert!(state::with_mut(|s| lobbies::join(s, b.session, T0, &l.code)).unwrap_err().contains("closed"));
}

#[test]
fn private_lobbies_invites_and_elo_ranges() {
    let (a, b, _ta, tb) = setup_two_teams();
    let (c, tc) = third_team(11, "Green Owls");
    // Invite: private, shows up under the invited team's invites only.
    let inv = state::with_mut(|s| lobbies::create(s, a.session, T0, LobbyOpts { public: true, invited_team: Some(tb), ..Default::default() }, &rnd(1))).unwrap();
    assert!(!inv.public && !inv.listed);
    assert_eq!(inv.invited.as_ref().map(|t| t.id), Some(tb));
    let for_b = state::with(|s| lobbies::list(s, b.session, T0));
    assert_eq!((for_b.lobbies.len(), for_b.invites.len()), (0, 1));
    let for_c = state::with(|s| lobbies::list(s, c.session, T0));
    assert_eq!((for_c.lobbies.len(), for_c.invites.len()), (0, 0));
    assert!(state::with_mut(|s| lobbies::join(s, c.session, T0, &inv.code)).unwrap_err().contains("invited"));
    state::with_mut(|s| lobbies::join(s, b.session, T0, &inv.code)).unwrap();
    // Inviting yourself or a missing team fails; min above max fails.
    assert!(state::with_mut(|s| lobbies::create(s, b.session, T0, LobbyOpts { invited_team: Some(tb), ..Default::default() }, &rnd(2))).is_err());
    assert!(state::with_mut(|s| lobbies::create(s, b.session, T0, LobbyOpts { invited_team: Some(999), ..Default::default() }, &rnd(2))).is_err());
    assert!(state::with_mut(|s| lobbies::create(s, b.session, T0, LobbyOpts { min_rating: Some(200), max_rating: Some(100), ..Default::default() }, &rnd(2))).is_err());

    // Rating range: C (1500) is below a 1550 minimum, then fits.
    let ranged = state::with_mut(|s| lobbies::create(s, b.session, T0, LobbyOpts { public: true, min_rating: Some(1550), max_rating: Some(1700), ..Default::default() }, &rnd(3))).unwrap();
    assert!(state::with_mut(|s| lobbies::join(s, c.session, T0, &ranged.code)).unwrap_err().contains("rating"));
    set_rating(tc, 1750);
    assert!(state::with_mut(|s| lobbies::join(s, c.session, T0, &ranged.code)).unwrap_err().contains("rating"));
    set_rating(tc, 1600);
    assert_eq!(state::with_mut(|s| lobbies::join(s, c.session, T0, &ranged.code)).unwrap().guest.map(|t| t.id), Some(tc));
    // B now hosts one lobby and sits in A's: both are in B's overview.
    let o = state::with(|s| lobby::lobby(s, b.session, T0)).unwrap();
    assert_eq!((o.hosting.map(|l| l.code), o.joined.map(|l| l.code)), (Some(ranged.code), Some(inv.code)));
}

#[test]
fn browse_is_newest_first_and_unlists_after_the_listing_window() {
    let (a, b, _, _) = setup_two_teams();
    let (c, _) = third_team(11, "Green Owls");
    let la = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    let lb = state::with_mut(|s| lobbies::create(s, b.session, T0 + 60 * SECOND, public(), &rnd(2))).unwrap();
    let list = state::with(|s| lobbies::list(s, c.session, T0 + 61 * SECOND)).lobbies;
    assert_eq!(list.iter().map(|l| l.code.clone()).collect::<Vec<_>>(), vec![lb.code.clone(), la.code.clone()]);
    // Your own lobby is not in your list.
    assert_eq!(state::with(|s| lobbies::list(s, a.session, T0 + 61 * SECOND)).lobbies.len(), 1);
    // After 30 min A's lobby leaves Browse but still works by link.
    let t = T0 + 30 * 60 * SECOND;
    let list = state::with(|s| lobbies::list(s, c.session, t)).lobbies;
    assert_eq!(list.iter().map(|l| l.code.clone()).collect::<Vec<_>>(), vec![lb.code.clone()]);
    let v = state::with(|s| lobbies::get(s, &la.code, t)).unwrap();
    assert!(!v.listed && v.status == LobbyStatus::Open);
    // Quick match skips unlisted lobbies: it picks B's.
    match state::with_mut(|s| lobbies::quick_match(s, c.session, t, &rnd(9))).unwrap() {
        QuickMatch::Joined(l) => assert_eq!(l.code, lb.code),
        other => panic!("{other:?}"),
    }
    // Only the host relists; private lobbies can't be listed.
    assert!(state::with_mut(|s| lobbies::relist(s, b.session, t, &la.code)).is_err());
    let v = state::with_mut(|s| lobbies::relist(s, a.session, t, &la.code)).unwrap();
    assert!(v.listed && v.listed_until == t + 30 * 60 * SECOND);
    let p = state::with_mut(|s| lobbies::create(s, a.session, t, LobbyOpts::default(), &rnd(3))).unwrap();
    assert!(state::with_mut(|s| lobbies::relist(s, a.session, t, &p.code)).unwrap_err().contains("private"));
    // The new lobby replaced A's old one.
    assert_eq!(state::with(|s| lobbies::get(s, &la.code, t)).unwrap().status, LobbyStatus::Closed);
}

#[test]
fn quick_match_joins_the_closest_elo_or_opens_a_lobby() {
    let (a, b, ta, tb) = setup_two_teams();
    let (c, tc) = third_team(11, "Green Owls");
    set_rating(ta, 1400);
    set_rating(tb, 1540);
    // Nothing open: C gets its own public lobby, and asking again returns it.
    let own = match state::with_mut(|s| lobbies::quick_match(s, c.session, T0, &rnd(1))).unwrap() {
        QuickMatch::Created(l) => l,
        other => panic!("{other:?}"),
    };
    assert!(own.public && own.host.id == tc);
    match state::with_mut(|s| lobbies::quick_match(s, c.session, T0, &rnd(2))).unwrap() {
        QuickMatch::Created(l) => assert_eq!(l.code, own.code),
        other => panic!("{other:?}"),
    }
    // A opens one too; B (1540) is closer to C (1500) than to A (1400).
    state::with_mut(|s| lobbies::create(s, a.session, T0 + SECOND, public(), &rnd(3))).unwrap();
    match state::with_mut(|s| lobbies::quick_match(s, b.session, T0 + 2 * SECOND, &rnd(4))).unwrap() {
        QuickMatch::Joined(l) => {
            assert_eq!(l.code, own.code);
            assert_eq!(l.start_request.map(|r| r.by), Some(tb));
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn starting_a_game_closes_the_teams_other_lobbies() {
    let (a, b, _, tb) = setup_two_teams();
    let (c, _) = third_team(11, "Green Owls");
    let la = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    let lc = state::with_mut(|s| lobbies::create(s, c.session, T0, public(), &rnd(2))).unwrap();
    // B sits in C's lobby, then plays A: C's lobby gets its seat back; A's is Started.
    state::with_mut(|s| lobbies::join(s, b.session, T0, &lc.code)).unwrap();
    state::with_mut(|s| lobbies::join(s, b.session, T0, &la.code)).unwrap();
    // Joining A's lobby gave up the seat in C's; going back gives up A's.
    assert!(state::with(|s| lobbies::get(s, &lc.code, T0)).unwrap().guest.is_none());
    state::with_mut(|s| lobbies::join(s, b.session, T0, &lc.code)).unwrap();
    assert!(state::with(|s| lobbies::get(s, &la.code, T0)).unwrap().guest.is_none());
    // B (seated in C's lobby) opens its own; A joins it and the game starts.
    let lb = state::with_mut(|s| lobbies::create(s, b.session, T0, public(), &rnd(3))).unwrap();
    state::with_mut(|s| lobbies::join(s, a.session, T0, &lb.code)).unwrap();
    state::with_mut(|s| lobbies::start(s, a.session, T0, &lb.code)).unwrap();
    assert!(state::with_mut(|s| lobbies::start(s, b.session, T0, &lb.code)).unwrap().game_id.is_some());
    // A's own lobby closed, B's seat in C's lobby is free again.
    assert_eq!(state::with(|s| lobbies::get(s, &la.code, T0)).unwrap().status, LobbyStatus::Closed);
    assert!(state::with(|s| lobbies::get(s, &lc.code, T0)).unwrap().guest.is_none());
    assert!(state::with(|s| s.lobby_by_host.get(&tb)).is_none());
    // A team in a game can't open, join or quick-match.
    assert!(state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(6))).is_err());
    assert!(state::with_mut(|s| lobbies::join(s, a.session, T0, &lc.code)).is_err());
    assert!(state::with_mut(|s| lobbies::quick_match(s, a.session, T0, &rnd(7))).is_err());
}

#[test]
fn lobby_expiry_unknown_codes_and_purge() {
    let (a, b, _, _) = setup_two_teams();
    let l = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(4))).unwrap();
    for bad in ["", "aaaaaaaaaa", "short", "has spaces!", &"z".repeat(500)] {
        assert!(state::with(|s| lobbies::get(s, bad, T0)).is_none(), "{bad}");
        assert!(state::with_mut(|s| lobbies::join(s, b.session, T0, bad)).is_err());
    }
    let late = T0 + (DAY_SECS + 1) * SECOND;
    assert_eq!(state::with(|s| lobbies::get(s, &l.code, late)).unwrap().status, LobbyStatus::Expired);
    assert!(state::with(|s| lobbies::list(s, b.session, late)).lobbies.is_empty());
    assert!(state::with_mut(|s| lobbies::join(s, b.session, late, &l.code)).unwrap_err().contains("expired"));
    assert!(state::with(|s| lobby::lobby(s, a.session, late)).unwrap().hosting.is_none());
    state::with_mut(|s| lobby::expire(s, late));
    assert_eq!(state::with(|s| lobbies::get(s, &l.code, late)).unwrap().status, LobbyStatus::Expired);
    assert!(state::with(|s| s.lobby_by_host.is_empty()));
    // Records are purged a day after expiry.
    state::with_mut(|s| lobby::expire(s, late + DAY_SECS * SECOND));
    assert!(state::with(|s| lobbies::get(s, &l.code, late)).is_none());
}

/// Plays a game between A and B to the end with fixed moves; returns its id.
fn play_out(a: &Wallet, b: &Wallet, now: u64, a_hosts: bool) -> GameId {
    let (host, guest) = if a_hosts { (a, b) } else { (b, a) };
    let l = state::with_mut(|s| lobbies::create(s, host.session, now, public(), &rnd((now / SECOND) as u8))).unwrap();
    state::with_mut(|s| lobbies::join(s, guest.session, now, &l.code)).unwrap();
    state::with_mut(|s| lobbies::start(s, guest.session, now, &l.code)).unwrap();
    let game_id = state::with_mut(|s| lobbies::start(s, host.session, now, &l.code)).unwrap().game_id.unwrap();
    state::with_mut(|s| games::surrender(s, guest.session, now, game_id)).unwrap();
    game_id
}

#[test]
fn head_to_head_counts_results_from_either_side() {
    let (a, b, ta, tb) = setup_two_teams();
    let (c, tc) = third_team(11, "Green Owls");
    assert_eq!(state::with(|s| lobbies::head_to_head(s, ta, tb)), HeadToHead::default());
    play_out(&a, &b, T0, true); // B surrenders: A wins
    play_out(&a, &b, T0 + SECOND, false); // A surrenders: B wins
    play_out(&a, &b, T0 + 2 * SECOND, true); // A wins
    play_out(&a, &c, T0 + 3 * SECOND, true); // not between A and B
    let h = state::with(|s| lobbies::head_to_head(s, ta, tb));
    assert_eq!((h.played, h.wins, h.draws, h.losses), (3, 2, 0, 1));
    assert_eq!(h.last, vec![Outcome::Win, Outcome::Loss, Outcome::Win]);
    let r = state::with(|s| lobbies::head_to_head(s, tb, ta));
    assert_eq!((r.played, r.wins, r.losses), (3, 1, 2));
    assert_eq!(state::with(|s| lobbies::head_to_head(s, tc, tb)).played, 0);
}

#[test]
fn live_games_hide_quiet_games_and_list_goals() {
    let (a, b, ta, _) = setup_two_teams();
    let (c, _) = third_team(11, "Green Owls");
    let (d, _) = third_team(13, "Gold Bees");
    let l1 = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    state::with_mut(|s| lobbies::join(s, b.session, T0, &l1.code)).unwrap();
    state::with_mut(|s| lobbies::start(s, b.session, T0, &l1.code)).unwrap();
    let g1 = state::with_mut(|s| lobbies::start(s, a.session, T0, &l1.code)).unwrap().game_id.unwrap();
    let l2 = state::with_mut(|s| lobbies::create(s, c.session, T0 + 60 * SECOND, public(), &rnd(2))).unwrap();
    state::with_mut(|s| lobbies::join(s, d.session, T0 + 60 * SECOND, &l2.code)).unwrap();
    state::with_mut(|s| lobbies::start(s, d.session, T0 + 60 * SECOND, &l2.code)).unwrap();
    let g2 = state::with_mut(|s| lobbies::start(s, c.session, T0 + 60 * SECOND, &l2.code)).unwrap().game_id.unwrap();
    // Newest move first.
    let live = state::with(|s| games::live_games(s, T0 + 61 * SECOND, 10));
    assert_eq!(live.iter().map(|g| g.id).collect::<Vec<_>>(), vec![g2, g1]);
    assert_eq!((live[1].team1.id, live[1].max_turns, live[1].last_move_at), (ta, 45, T0));
    assert!(live[1].goals.is_empty());
    // A goal shows up with its turn.
    state::with_mut(|s| {
        s.turns.insert(
            (g1, 1),
            state::Stored(StoredTurn { turn: 1, moves1: vec![], moves2: vec![], seed: vec![], clashes: vec![], goal: Some(Side::Team2), resolved_at: T0, kind: None }),
        );
    });
    let live = state::with(|s| games::live_games(s, T0 + 61 * SECOND, 10));
    assert_eq!(live[1].goals, vec![GoalMark { turn: 1, side: Side::Team2 }]);
    // 15 min without a resolved turn: g1 drops off, g2 (started a minute later) stays.
    let t = T0 + 15 * 60 * SECOND;
    assert_eq!(state::with(|s| games::live_games(s, t, 10)).iter().map(|g| g.id).collect::<Vec<_>>(), vec![g2]);
    // Finished games are never live.
    state::with_mut(|s| games::surrender(s, d.session, t, g2)).unwrap();
    assert!(state::with(|s| games::live_games(s, t, 10)).is_empty());
}

/// Gives a team a Glicko-2 state as if it last played at `rated_at`.
fn set_glicko(team: TeamId, rating: u64, deviation: f64, rated_at: u64) {
    state::with_mut(|s| {
        let mut t = s.team(team).unwrap();
        t.rating = rating;
        t.glicko = Some(ployball_engine::rating::Rating { rating: rating as f64, deviation, ..Default::default() });
        t.rated_at = Some(rated_at);
        t.games = t.games.max(5);
        s.put_team(t);
    });
}

#[test]
fn team_rank_follows_the_leaderboard_order() {
    let (_a, _b, ta, tb) = setup_two_teams();
    let (_c, tc) = third_team(11, "Green Owls");
    set_glicko(ta, 1500, 80.0, T0);
    set_glicko(tb, 1700, 80.0, T0);
    set_glicko(tc, 1600, 80.0, T0);
    let board: Vec<TeamId> = state::with(|s| teams::leaderboard(s, T0, teams::RANKED, 0, 10)).entries.iter().map(|e| e.team.id).collect();
    assert_eq!(board, vec![tb, tc, ta]);
    for (i, t) in board.iter().enumerate() {
        assert_eq!(state::with(|s| teams::rank(s, T0, teams::RANKED, *t)), Some(i as u64 + 1));
    }
    assert_eq!(state::with(|s| teams::rank(s, T0, teams::RANKED, 999)), None);
    assert_eq!(state::with(|s| teams::leaderboard(s, T0, teams::RANKED, 0, 10).total), 3);
}

#[test]
fn only_settled_active_teams_are_ranked() {
    let (_a, _b, ta, tb) = setup_two_teams();
    let (_c, tc) = third_team(11, "Green Owls");
    let (_d, td) = third_team(12, "Blue Bats");
    // ta never played (1500 ± 350); tb is still settling after a lucky win.
    set_glicko(tb, 1680, 200.0, T0);
    set_glicko(tc, 1550, 90.0, T0);
    set_glicko(td, 1520, 90.0, T0);
    let board = |now| state::with(|s| teams::leaderboard(s, now, teams::RANKED, 0, 10)).entries.iter().map(|e| e.team.id).collect::<Vec<_>>();
    assert_eq!(board(T0), vec![tc, td]);
    assert_eq!(state::with(|s| teams::rank(s, T0, teams::RANKED, ta)), None);
    assert_eq!(state::with(|s| teams::rank(s, T0, teams::RANKED, tb)), None);
    // Exactly 30 days idle still counts; a day later the team drops off.
    let day = 86_400 * SECOND;
    set_glicko(td, 1520, 90.0, T0 + day);
    assert_eq!(board(T0 + 31 * day), vec![td]);
    assert_eq!(board(T0 + 32 * day), Vec::<TeamId>::new());
    // Search with no query still lists every team, ranked or not.
    assert_eq!(state::with(|s| teams::search(s, "", 10)).len(), 4);
}

#[test]
fn equal_ratings_rank_the_surer_rating_first() {
    let (_a, _b, ta, tb) = setup_two_teams();
    set_glicko(ta, 1600, 100.0, T0);
    set_glicko(tb, 1600, 60.0, T0);
    let board: Vec<TeamId> = state::with(|s| teams::leaderboard(s, T0, teams::RANKED, 0, 10)).entries.iter().map(|e| e.team.id).collect();
    assert_eq!(board, vec![tb, ta]);
}

#[test]
fn lobby_settings_are_validated() {
    let bad = SettingsUpdate { start_request_secs: Some(5), ..Default::default() };
    assert!(state::with_mut(|s| crate::apply_settings(s, bad)).is_err());
    let good = SettingsUpdate { start_request_secs: Some(15), lobby_listed_secs: Some(600), live_stale_secs: Some(300), ..Default::default() };
    let v = state::with_mut(|s| crate::apply_settings(s, good)).unwrap();
    assert_eq!((v.start_request_secs(), v.lobby_listed_secs(), v.live_stale_secs(), v.lobby_near_rating()), (15, 600, 300, 150));
    let v = state::with_mut(|s| crate::apply_settings(s, SettingsUpdate { lobby_near_rating: Some(200), ..Default::default() })).unwrap();
    assert_eq!(v.lobby_near_rating(), 200);
    assert!(state::with_mut(|s| crate::apply_settings(s, SettingsUpdate { lobby_near_rating: Some(0), ..Default::default() })).is_err());
}

#[test]
fn quick_match_never_parks_you_in_a_hidden_lobby() {
    let (a, _b, _, _) = setup_two_teams();
    // A private lobby is replaced by a public one.
    let private = state::with_mut(|s| lobbies::create(s, a.session, T0, LobbyOpts::default(), &rnd(1))).unwrap();
    let got = match state::with_mut(|s| lobbies::quick_match(s, a.session, T0, &rnd(2))).unwrap() {
        QuickMatch::Created(l) => l,
        other => panic!("{other:?}"),
    };
    assert!(got.code != private.code && got.public && got.listed);
    // A public lobby past its listing window is listed again.
    let late = T0 + 31 * 60 * SECOND;
    assert!(!state::with(|s| lobbies::get(s, &got.code, late)).unwrap().listed);
    match state::with_mut(|s| lobbies::quick_match(s, a.session, late, &rnd(3))).unwrap() {
        QuickMatch::Created(l) => assert!(l.code == got.code && l.listed),
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_stale_leave_does_not_free_the_seat_in_another_lobby() {
    let (a, b, _, tb) = setup_two_teams();
    let (c, _) = third_team(11, "Green Owls");
    let old = state::with_mut(|s| lobbies::create(s, a.session, T0, public(), &rnd(1))).unwrap();
    state::with_mut(|s| lobbies::join(s, b.session, T0, &old.code)).unwrap();
    state::with_mut(|s| lobbies::close(s, a.session, T0, &old.code)).unwrap();
    let new = state::with_mut(|s| lobbies::create(s, c.session, T0, public(), &rnd(2))).unwrap();
    state::with_mut(|s| lobbies::join(s, b.session, T0, &new.code)).unwrap();
    // Leave with the old code (e.g. from a stale tab): B keeps the new seat.
    state::with_mut(|s| lobbies::leave(s, b.session, T0, &old.code)).unwrap();
    assert_eq!(state::with(|s| lobbies::get(s, &new.code, T0)).unwrap().guest.map(|g| g.id), Some(tb));
}

#[test]
fn commit_with_no_moves_is_allowed_and_everyone_stays() {
    let (a, b, _ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    let before = state::with(|s| s.game(game_id)).unwrap().board;
    let r = state::with_mut(|s| commit(s, a.session, T0, game_id, 1, vec![])).unwrap();
    assert!(r.game.committed1 && !r.resolved);
    let r = state::with_mut(|s| commit(s, b.session, T0, game_id, 1, vec![])).unwrap();
    assert!(r.resolved);
    let game = state::with(|s| s.game(game_id)).unwrap();
    assert_eq!(game.turns_played, 1);
    assert_eq!(game.board.team1, before.team1);
    assert_eq!(game.board.team2, before.team2);
    let turns = state::with(|s| games::turns(s, game_id, 1, 10));
    assert_eq!(turns.len(), 1);
    assert!(turns[0].team1_moves.is_empty() && turns[0].team2_moves.is_empty() && turns[0].clashes.is_empty());
}

#[test]
fn commit_rejects_hold_style_and_own_cell_moves() {
    let (a, b, _ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    let own = vec![Move { player_id: 1, move_type: MoveType::Run, from: Pos::new(4, 2), to: Pos::new(4, 2) }];
    assert!(state::with_mut(|s| commit(s, a.session, T0, game_id, 1, own)).is_err());
    // A shot must end in the net.
    let shot = vec![Move { player_id: 5, move_type: MoveType::Shot, from: Pos::new(8, 5), to: Pos::new(13, 5) }];
    assert!(state::with_mut(|s| commit(s, a.session, T0, game_id, 1, shot)).is_err());
}

#[test]
fn turns_stored_before_rolls_were_kept_still_replay() {
    let (a, b, _ta, tb) = setup_two_teams();
    let req = state::with_mut(|s| lobby::create_request(s, a.session, T0, tb)).unwrap();
    let game_id = state::with_mut(|s| lobby::accept_request(s, b.session, T0, req.id)).unwrap();
    // Version 1 blobs: team 1's keeper held (move type 4, dropped now) and
    // the forward ran; a clash without a roll that team 2 won.
    let record = StoredTurn {
        turn: 1,
        moves1: vec![1, 0x04, 1, 5, 0x52, 9, 5],
        moves2: vec![1, 0x52, 9, 5],
        seed: vec![],
        clashes: vec![1, 0, 0x55, 1],
        goal: None,
        resolved_at: T0,
        kind: None,
    };
    state::with_mut(|s| s.turns.insert((game_id, 1), state::Stored(record)));
    let turns = state::with(|s| games::turns(s, game_id, 1, 10));
    assert_eq!(turns.len(), 1);
    assert_eq!(turns[0].team1_moves.len(), 1);
    assert_eq!(turns[0].team1_moves[0].move_type, MoveType::Run);
    assert_eq!(turns[0].clashes.len(), 1);
    assert_eq!((turns[0].clashes[0].roll, turns[0].clashes[0].chance), (None, None));
    assert_eq!(turns[0].clashes[0].winner, Side::Team2);
}

#[test]
fn month_of_reads_the_utc_calendar_month() {
    let day = 86_400 * SECOND;
    assert_eq!(teams::month_of(0), 197001);
    assert_eq!(teams::month_of(T0), 202610);
    // 2024-02-29 23:59:59 and the next second.
    let leap_end = 1_709_251_199 * SECOND;
    assert_eq!(teams::month_of(leap_end), 202402);
    assert_eq!(teams::month_of(leap_end + SECOND), 202403);
    assert_eq!(teams::month_of(1_798_761_599 * SECOND), 202612);
    assert_eq!(teams::month_of(1_798_761_600 * SECOND), 202701);
    assert_eq!(teams::month_of(T0 + 30 * day), 202611);
}

#[test]
fn monthly_board_counts_settled_gains_after_five_games() {
    let (a, b, ta, tb) = setup_two_teams();
    // ta is settled, tb is brand new: tb's games count, its swings don't.
    set_glicko(ta, 1500, 80.0, T0);
    let hour = 60 * 60 * SECOND;
    let day = 86_400 * SECOND;
    let start = state::with(|s| s.team(ta).unwrap().rating);
    for i in 0..5u64 {
        play_a_turn_then_b_surrenders(&a, &b, tb, T0 + (i / 3) * 2 * day + (i % 3 + 1) * hour);
    }
    let (t1, t2) = state::with(|s| (s.team(ta).unwrap(), s.team(tb).unwrap()));
    let m1 = teams::month_stats(&t1, T0 + 3 * day);
    let m2 = teams::month_stats(&t2, T0 + 3 * day);
    assert_eq!((m1.games, m1.gain), (5, t1.rating as i64 - start as i64));
    assert_eq!((m1.wins, m1.draws, m1.losses, m2.wins, m2.losses), (5, 0, 0, 0, 5));
    assert!(m1.gain > 0);
    assert_eq!(m2.games, 5);
    // tb was still settling for at least its first games, so it lost less
    // on the board than on its rating.
    assert!(m2.gain > t2.rating as i64 - 1500, "{m2:?} {}", t2.rating);
    let now = T0 + 3 * day;
    let board = state::with(|s| teams::monthly_leaderboard(s, now, 0, 10));
    assert_eq!((board.month, board.total, board.min_games), (202610, 2, 5));
    assert_eq!(board.entries.iter().map(|e| e.team.id).collect::<Vec<_>>(), vec![ta, tb]);
    assert_eq!(state::with(|s| teams::monthly_standing(s, now, ta)).unwrap().rank, Some(1));
    // A new month starts empty.
    let next = T0 + 25 * day;
    assert_eq!(teams::month_of(next), 202611);
    assert_eq!(state::with(|s| teams::monthly_leaderboard(s, next, 0, 10)).total, 0);
    let st = state::with(|s| teams::monthly_standing(s, next, ta)).unwrap();
    assert_eq!((st.rank, st.games, st.gain), (None, 0, 0));
}

#[test]
fn a_rating_unsettled_by_a_long_break_doesnt_count_this_month() {
    let (a, b, ta, tb) = setup_two_teams();
    let day = 86_400 * SECOND;
    // Settled (RD 80) but 90 days idle: RD has grown past 110 again.
    set_glicko(ta, 1500, 80.0, T0);
    let now = T0 + 90 * day;
    a.sign_in(8453, now);
    b.sign_in(4663, now);
    play_a_turn_then_b_surrenders(&a, &b, tb, now);
    let m = teams::month_stats(&state::with(|s| s.team(ta)).unwrap(), now);
    assert_eq!((m.games, m.gain), (1, 0));
}

#[test]
fn a_rating_that_drifts_unsettled_while_idle_loses_its_place() {
    let (_a, _b, ta, _tb) = setup_two_teams();
    let day = 86_400 * SECOND;
    set_glicko(ta, 1600, 109.0, T0);
    assert_eq!(state::with(|s| teams::rank(s, T0 + day, teams::RANKED, ta)), Some(1));
    // A few idle days push RD past 110.
    assert_eq!(state::with(|s| teams::rank(s, T0 + 3 * day, teams::RANKED, ta)), None);
}

#[test]
fn the_rd_tie_break_counts_idle_time() {
    let (_a, _b, ta, tb) = setup_two_teams();
    let day = 86_400 * SECOND;
    // ta last played 29 days ago with RD 60 (about 82 now); tb just played with RD 70.
    set_glicko(ta, 1600, 60.0, T0);
    set_glicko(tb, 1600, 70.0, T0 + 29 * day);
    let board: Vec<TeamId> = state::with(|s| teams::leaderboard(s, T0 + 29 * day, teams::RANKED, 0, 10)).entries.iter().map(|e| e.team.id).collect();
    assert_eq!(board, vec![tb, ta]);
    assert_eq!(state::with(|s| teams::rank(s, T0 + 29 * day, teams::RANKED, tb)), Some(1));
}

#[test]
fn equal_ratings_rank_the_better_record_first() {
    let (_a, _b, ta, tb) = setup_two_teams();
    let (_c, tc) = third_team(11, "Green Owls");
    for t in [ta, tb, tc] {
        set_glicko(t, 1600, 80.0, T0);
    }
    let record = |team: TeamId, w: u64, d: u64, l: u64| {
        state::with_mut(|s| {
            let mut t = s.team(team).unwrap();
            (t.wins, t.draws, t.losses) = (w, d, l);
            s.put_team(t);
        })
    };
    record(ta, 6, 1, 3); // same wins as tb, but more losses
    record(tb, 6, 1, 1);
    record(tc, 7, 0, 5);
    let board: Vec<TeamId> = state::with(|s| teams::leaderboard(s, T0, teams::RANKED, 0, 10)).entries.iter().map(|e| e.team.id).collect();
    assert_eq!(board, vec![tc, tb, ta]);
    assert_eq!(state::with(|s| teams::rank(s, T0, teams::RANKED, ta)), Some(3));
}

#[test]
fn the_default_board_lists_every_team_and_marks_settled_and_active() {
    let (_a, _b, ta, tb) = setup_two_teams();
    let (_c, tc) = third_team(11, "Green Owls");
    let (_d, td) = third_team(12, "Blue Bats");
    let day = 86_400 * SECOND;
    // ta never played; tb settling at 1680; tc settled, idle 40 days; td settled, active.
    set_glicko(tb, 1680, 200.0, T0 + 40 * day);
    set_glicko(tc, 1600, 60.0, T0);
    set_glicko(td, 1520, 60.0, T0 + 40 * day);
    let now = T0 + 40 * day;
    let all = state::with(|s| teams::leaderboard(s, now, BoardFilter::default(), 0, 10));
    let rows: Vec<(TeamId, u64, bool, bool)> = all.entries.iter().map(|e| (e.team.id, e.rank, e.settled, e.active)).collect();
    // By rating; the team that never played comes last whatever its rating.
    assert_eq!(rows, vec![(tb, 1, false, true), (tc, 2, true, false), (td, 3, true, true), (ta, 4, false, false)]);
    assert_eq!(all.total, 4);
    let ids = |f: BoardFilter| state::with(|s| teams::leaderboard(s, now, f, 0, 10)).entries.iter().map(|e| e.team.id).collect::<Vec<_>>();
    assert_eq!(ids(BoardFilter { settled_only: true, active_only: false }), vec![tc, td]);
    assert_eq!(ids(BoardFilter { settled_only: false, active_only: true }), vec![tb, td]);
    assert_eq!(ids(teams::RANKED), vec![td]);
    assert_eq!(state::with(|s| teams::rank(s, now, BoardFilter::default(), ta)), Some(4));
    assert_eq!(state::with(|s| teams::rank(s, now, teams::RANKED, td)), Some(1));
    assert_eq!(state::with(|s| teams::rank(s, now, teams::RANKED, tc)), None);
}
