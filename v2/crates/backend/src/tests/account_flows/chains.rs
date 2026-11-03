//! Solana sign-in and EVM smart-wallet sign-in (see `crate::solana`, `crate::smart_wallet`).

use super::*;
use crate::smart_wallet::testing::{block_on, Mock};
use crate::smart_wallet::{ERC1271_MAGIC, ERC6492_SUFFIX};
use crate::solana;
use ed25519_dalek::Signer;
use std::cell::RefCell;

const SOL_MAIN: &str = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const SOL_DEV: &str = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

struct Sol {
    key: ed25519_dalek::SigningKey,
    address: String,
    session: Principal,
}

impl Sol {
    fn new(seed: u8) -> Self {
        let key = ed25519_dalek::SigningKey::from_bytes(&[seed; 32]);
        let address = solana::b58_encode(key.verifying_key().as_bytes());
        Sol { key, address, session: Principal::self_authenticating([seed, 9, 9, 9]) }
    }
    fn sign(&self, message: &str) -> String {
        solana::b58_encode(&self.key.sign(message.as_bytes()).to_bytes())
    }
    fn prepare(&self, chain: &str, purpose: AuthPurpose, now: u64) -> Res<SignInMessage> {
        state::with_mut(|s| auth::prepare(s, self.session, now, PrepareSignIn { address: self.address.clone(), chain: Some(chain.into()), chain_id: None, domain: DOMAIN.into() }, purpose))
    }
    fn login(&self, now: u64) -> SessionInfo {
        let msg = self.prepare(SOL_MAIN, AuthPurpose::Login, now).unwrap();
        state::with_mut(|s| auth::login(s, self.session, now, &self.sign(&msg.message))).unwrap()
    }
}

#[test]
fn solana_message_follows_siws() {
    let w = Sol::new(3);
    let msg = w.prepare(SOL_MAIN, AuthPurpose::Login, T0).unwrap().message;
    let mut lines = msg.lines();
    assert_eq!(lines.next().unwrap(), "ployball.fun wants you to sign in with your Solana account:");
    assert_eq!(lines.next().unwrap(), w.address);
    assert_eq!(lines.next().unwrap(), "");
    assert!(lines.next().unwrap().starts_with("Sign in to PloyBall."));
    assert_eq!(lines.next().unwrap(), "");
    assert_eq!(lines.next().unwrap(), "URI: https://ployball.fun");
    assert_eq!(lines.next().unwrap(), "Version: 1");
    assert_eq!(lines.next().unwrap(), "Chain ID: mainnet");
    assert!(lines.next().unwrap().starts_with("Nonce: "));
    assert!(lines.next().unwrap().starts_with("Issued At: 2026-"));
    assert!(lines.next().unwrap().starts_with("Expiration Time: 2026-"));
    assert_eq!(lines.next().unwrap(), "Resources:");
    assert!(lines.next().unwrap().starts_with("- icp:session:"));
    assert!(w.prepare(SOL_DEV, AuthPurpose::Login, T0).unwrap().message.contains("Chain ID: devnet"));
}

#[test]
fn solana_login_creates_a_user_and_a_returning_login_finds_it() {
    let w = Sol::new(3);
    let first = w.login(T0);
    assert!(first.new_user);
    let id = format!("solana:{}", w.address);
    assert_eq!(first.user.identities, vec![id.clone()]);
    assert_eq!(first.user.home_chain, SOL_MAIN);
    assert_eq!(first.user.main_wallet.as_deref(), Some(id.as_str()));
    // Same key from a new browser.
    let again = Sol { session: Principal::self_authenticating([4, 4]), ..Sol::new(3) }.login(T0 + 5 * SECOND);
    assert!(!again.new_user);
    assert_eq!(again.user.id, first.user.id);
}

#[test]
fn solana_signatures_are_checked() {
    let w = Sol::new(3);
    let other = Sol::new(5);
    let msg = w.prepare(SOL_MAIN, AuthPurpose::Login, T0).unwrap().message;
    assert!(state::with_mut(|s| auth::login(s, w.session, T0, &other.sign(&msg))).is_err());
    assert!(state::with_mut(|s| auth::login(s, w.session, T0, "nonsense")).is_err());
    // The signature of the right message by the right key still works afterwards (a failure does not burn the challenge).
    assert!(state::with_mut(|s| auth::login(s, w.session, T0, &w.sign(&msg))).is_ok());
    // One-time.
    assert!(state::with_mut(|s| auth::login(s, w.session, T0, &w.sign(&msg))).is_err());
    // Hex signatures are accepted too.
    let m2 = w.prepare(SOL_MAIN, AuthPurpose::Login, T0).unwrap().message;
    let hex_sig = hex::encode(w.key.sign(m2.as_bytes()).to_bytes());
    assert!(state::with_mut(|s| auth::login(s, w.session, T0, &hex_sig)).is_ok());
}

#[test]
fn solana_chains_and_addresses_are_validated() {
    let w = Sol::new(3);
    assert!(w.prepare("solana:unknown", AuthPurpose::Login, T0).is_err());
    let bad = state::with_mut(|s| auth::prepare(s, w.session, T0, PrepareSignIn { address: "0x4a62316623ad457F02cDC5D997deD67a383EC569".into(), chain: Some(SOL_MAIN.into()), chain_id: None, domain: DOMAIN.into() }, AuthPurpose::Login));
    assert!(bad.is_err());
    // An EVM address cannot be used on a Solana chain or the reverse.
    let evm = Wallet::new(7);
    let r = state::with_mut(|s| auth::prepare(s, evm.session, T0, PrepareSignIn { address: w.address.clone(), chain: Some("eip155:8453".into()), chain_id: None, domain: DOMAIN.into() }, AuthPurpose::Login));
    assert!(r.is_err());
    // Disabled on this deployment.
    state::with_mut(|s| {
        let mut chains = s.settings().chains;
        for c in chains.iter_mut().filter(|c| c.caip2.is_some()) {
            c.enabled = false;
        }
        crate::apply_settings(s, SettingsUpdate { chains: Some(chains), ..Default::default() }).unwrap();
    });
    assert!(w.prepare(SOL_MAIN, AuthPurpose::Login, T0).is_err());
    // And a request with neither chain nor chain_id.
    assert!(state::with_mut(|s| auth::prepare(s, w.session, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: None, domain: DOMAIN.into() }, AuthPurpose::Login)).is_err());
}

#[test]
fn the_old_chain_id_field_still_works() {
    let w = Wallet::new(7);
    let info = w.sign_in(8453, T0);
    assert_eq!(info.user.home_chain, "eip155:8453");
    let w2 = Wallet::new(8);
    let msg = state::with_mut(|s| auth::prepare(s, w2.session, T0, PrepareSignIn { address: w2.address.clone(), chain: Some("eip155:4663".into()), chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::Login)).unwrap();
    assert!(msg.message.contains("Chain ID: 4663"), "`chain` wins over `chain_id`");
}

#[test]
fn a_solana_wallet_can_be_linked_stepped_up_and_removed() {
    let e = email_user(1, "a@example.com", T0);
    let w = Sol { session: session(1), ..Sol::new(3) };
    let msg = w.prepare(SOL_DEV, AuthPurpose::LinkWallet, T0).unwrap();
    match state::with_mut(|s| auth::link_wallet(s, w.session, T0, &w.sign(&msg.message))).unwrap() {
        AddResult::Added(u) => {
            assert_eq!(u.id, e.user.id);
            assert!(u.identities.contains(&format!("solana:{}", w.address)));
            // No wallet before: it becomes the main wallet, on the chain it was linked from.
            assert_eq!(u.home_chain, SOL_DEV);
        }
        other => panic!("{other:?}"),
    }
    // Step-up after the 10 minute window.
    let later = T0 + 20 * 60 * SECOND;
    assert!(state::with_mut(|s| account::remove_identity(s, w.session, later, &format!("solana:{}", w.address))).unwrap_err().starts_with("step_up_required"));
    let msg = w.prepare(SOL_DEV, AuthPurpose::StepUp, later).unwrap();
    state::with_mut(|s| account::step_up_wallet(s, w.session, later, &w.sign(&msg.message))).unwrap();
    let u = state::with_mut(|s| account::remove_identity(s, w.session, later, &format!("solana:{}", w.address))).unwrap();
    assert_eq!(u.identities.len(), 1);
    // A wallet that is not on the account cannot step up.
    assert!(Sol { session: session(1), ..Sol::new(9) }.prepare(SOL_MAIN, AuthPurpose::StepUp, later).is_err());
}

#[test]
fn linking_a_solana_wallet_that_belongs_to_an_empty_account_offers_a_merge() {
    let w = Sol::new(3);
    let sol_user = w.login(T0);
    let e = email_user(1, "a@example.com", T0 + SECOND);
    let linker = Sol { session: session(1), ..Sol::new(3) };
    let msg = linker.prepare(SOL_MAIN, AuthPurpose::LinkWallet, T0 + SECOND).unwrap();
    match state::with_mut(|s| auth::link_wallet(s, linker.session, T0 + SECOND, &linker.sign(&msg.message))).unwrap() {
        AddResult::OwnedByOther(o) => assert!(o.can_merge),
        other => panic!("{other:?}"),
    }
    let merged = state::with_mut(|s| account::confirm_merge(s, session(1), T0 + 2 * SECOND)).unwrap();
    assert_eq!(merged.user.id, sol_user.user.id.min(e.user.id));
    assert!(merged.user.identities.contains(&format!("solana:{}", w.address)));
    assert!(merged.user.identities.contains(&"email:a@example.com".to_string()));
}

// ---------------------------------------------------------------- smart wallets

fn magic_ok() -> Vec<u8> {
    let mut v = ERC1271_MAGIC.to_vec();
    v.resize(32, 0);
    v
}

fn smart_prepare(w: &Wallet, chain: &str, purpose: AuthPurpose, now: u64) -> Res<SignInMessage> {
    state::with_mut(|s| auth::prepare(s, w.session, now, PrepareSignIn { address: w.address.clone(), chain: Some(chain.into()), chain_id: None, domain: DOMAIN.into() }, purpose))
}

fn precheck(rpc: &Mock, w: &Wallet, purpose: AuthPurpose, sig: &str, now: u64) -> Res<Option<String>> {
    block_on(auth::smart_precheck(rpc, w.session, now, purpose, sig))
}

/// A smart-wallet "signature": any bytes the (mocked) chain accepts.
const SMART_SIG: &str = "0x0102030405060708090a0b0c0d0e0f10";

#[test]
fn smart_wallet_login_is_per_chain() {
    let w = Wallet::new(21);
    let chain = "eip155:8453";
    let msg = smart_prepare(&w, chain, AuthPurpose::Login, T0).unwrap();
    // The chain says no: the sync check fails as well.
    let no = Mock { answer: Ok(vec![0; 32]), seen: RefCell::default() };
    assert_eq!(precheck(&no, &w, AuthPurpose::Login, SMART_SIG, T0).unwrap(), None);
    assert!(state::with_mut(|s| auth::login_with(s, w.session, T0, SMART_SIG, None)).is_err());
    // The chain says yes.
    let yes = Mock { answer: Ok(magic_ok()), seen: RefCell::default() };
    let verified = precheck(&yes, &w, AuthPurpose::Login, SMART_SIG, T0).unwrap();
    assert_eq!(verified.as_deref(), Some(msg.message.as_str()));
    {
        let seen = yes.seen.borrow();
        assert_eq!(seen[0].0, chain);
        assert_eq!(seen[0].1.map(hex::encode), Some(w.address.trim_start_matches("0x").to_string()));
        assert_eq!(seen[0].2, crate::smart_wallet::encode_is_valid_signature(&eth::personal_message_hash(&msg.message), &hex::decode(&SMART_SIG[2..]).unwrap()));
    }
    // Claiming acceptance for another message does not log in.
    assert!(state::with_mut(|s| auth::login_with(s, w.session, T0, SMART_SIG, Some("some other message"))).is_err());
    let info = state::with_mut(|s| auth::login_with(s, w.session, T0, SMART_SIG, verified.as_deref())).unwrap();
    let id = format!("eip155:8453:{}", w.address);
    assert_eq!(info.user.identities, vec![id.clone()]);
    assert_eq!(info.user.home_chain, "eip155:8453");
    assert_eq!(info.user.main_wallet, Some(id));
    // One-time.
    assert!(state::with_mut(|s| auth::login_with(s, w.session, T0, SMART_SIG, verified.as_deref())).is_err());

    // The same address on another chain is another identity (another account).
    let w2 = Wallet { session: Principal::self_authenticating([77, 7]), ..Wallet::new(21) };
    let msg2 = smart_prepare(&w2, "eip155:4663", AuthPurpose::Login, T0).unwrap();
    let v2 = precheck(&yes, &w2, AuthPurpose::Login, SMART_SIG, T0).unwrap();
    assert_eq!(v2.as_deref(), Some(msg2.message.as_str()));
    let info2 = state::with_mut(|s| auth::login_with(s, w2.session, T0, SMART_SIG, v2.as_deref())).unwrap();
    assert!(info2.new_user);
    assert_ne!(info2.user.id, info.user.id);
}

#[test]
fn an_eoa_signature_never_calls_the_chain() {
    let w = Wallet::new(21);
    let msg = smart_prepare(&w, "eip155:8453", AuthPurpose::Login, T0).unwrap();
    let rpc = Mock { answer: Ok(magic_ok()), seen: RefCell::default() };
    assert_eq!(precheck(&rpc, &w, AuthPurpose::Login, &w.sign(&msg.message), T0).unwrap(), None);
    assert!(rpc.seen.borrow().is_empty());
    let info = state::with_mut(|s| auth::login(s, w.session, T0, &w.sign(&msg.message))).unwrap();
    assert_eq!(info.user.identities, vec![format!("eip155:{}", w.address)]);
}

#[test]
fn smart_wallet_errors_and_limits() {
    let w = Wallet::new(21);
    smart_prepare(&w, "eip155:8453", AuthPurpose::Login, T0).unwrap();
    let down = Mock { answer: Err("could not reach the chain".into()), seen: RefCell::default() };
    let e = precheck(&down, &w, AuthPurpose::Login, SMART_SIG, T0).unwrap_err();
    assert!(e.contains("could not reach the chain"), "{e}");
    // Each attempt costs an RPC call, so they are rate limited per session key.
    let mut limited = false;
    for _ in 0..20 {
        limited |= precheck(&down, &w, AuthPurpose::Login, SMART_SIG, T0).is_err_and(|e| e.contains("too many"));
    }
    assert!(limited);
    assert!(down.seen.borrow().len() <= 10);
    // Nothing to check without an open challenge.
    let stranger = Wallet::new(30);
    assert_eq!(precheck(&down, &stranger, AuthPurpose::Login, SMART_SIG, T0).unwrap(), None);
    // Not hex: nothing to check either.
    assert_eq!(precheck(&down, &w, AuthPurpose::Login, "not-hex", T0 + 5 * 60 * SECOND).unwrap(), None);
}

#[test]
fn a_smart_wallet_can_be_linked_and_confirm_it_is_you() {
    let e = email_user(1, "a@example.com", T0);
    let w = Wallet { session: session(1), ..Wallet::new(21) };
    let yes = Mock { answer: Ok(magic_ok()), seen: RefCell::default() };
    // An undeployed wallet signs with an ERC-6492 wrapper; the validator answers 0x01.
    let sig6492 = {
        let mut inner = vec![0u8; 12];
        inner.extend([0x55; 20]);
        inner.extend({ let mut w = [0u8; 32]; w[31] = 0x60; w });
        inner.extend({ let mut w = [0u8; 32]; w[31] = 0xa0; w });
        inner.extend({ let mut w = [0u8; 32]; w[31] = 1; w });
        inner.extend([0x66; 32]);
        inner.extend({ let mut w = [0u8; 32]; w[31] = 1; w });
        inner.extend([0x77; 32]);
        inner.extend(ERC6492_SUFFIX);
        format!("0x{}", hex::encode(inner))
    };
    let deployless = Mock { answer: Ok(vec![1]), seen: RefCell::default() };
    let msg = smart_prepare(&w, "eip155:4663", AuthPurpose::LinkWallet, T0).unwrap();
    let verified = precheck(&deployless, &w, AuthPurpose::LinkWallet, &sig6492, T0).unwrap();
    assert_eq!(verified.as_deref(), Some(msg.message.as_str()));
    assert_eq!(deployless.seen.borrow()[0].1, None);
    let id = format!("eip155:4663:{}", w.address);
    match state::with_mut(|s| auth::link_wallet_with(s, w.session, T0, &sig6492, verified.as_deref())).unwrap() {
        AddResult::Added(u) => {
            assert_eq!(u.id, e.user.id);
            assert!(u.identities.contains(&id));
            assert_eq!(u.home_chain, "eip155:4663");
        }
        other => panic!("{other:?}"),
    }
    // Step-up with the smart wallet.
    let later = T0 + 20 * 60 * SECOND;
    let msg = smart_prepare(&w, "eip155:4663", AuthPurpose::StepUp, later).unwrap();
    let v = precheck(&yes, &w, AuthPurpose::StepUp, SMART_SIG, later).unwrap();
    assert_eq!(v.as_deref(), Some(msg.message.as_str()));
    state::with_mut(|s| account::step_up_wallet_with(s, w.session, later, SMART_SIG, v.as_deref())).unwrap();
    // The same address on another chain is not on the account.
    assert!(smart_prepare(&w, "eip155:8453", AuthPurpose::StepUp, later).is_err());
    let u = state::with_mut(|s| account::remove_identity(s, w.session, later, &id)).unwrap();
    assert_eq!(u.identities.len(), 1);
}

#[test]
fn rpc_urls_are_admin_settings() {
    let ok = |chain: &str, url: &str| state::with_mut(|s| crate::apply_settings(s, SettingsUpdate { evm_rpc_urls: Some(vec![EvmRpcUrl { chain: chain.into(), url: url.into() }]), ..Default::default() }));
    assert!(ok("eip155:4663", "https://rpc.example/key").is_ok());
    assert_eq!(state::with(|s| s.settings().evm_rpc_urls).unwrap()[0].url, "https://rpc.example/key");
    assert!(ok("eip155:4663", "http://insecure.example").is_err());
    assert!(ok("solana:x", "https://rpc.example").is_err());
    assert!(ok("4663", "https://rpc.example").is_err());
    state::with_mut(|s| crate::apply_settings(s, SettingsUpdate { evm_rpc_urls: Some(vec![]), ..Default::default() })).unwrap();
    assert_eq!(state::with(|s| s.settings().evm_rpc_urls), None);
}

#[test]
fn records_stored_before_solana_support_still_decode() {
    #[derive(candid::CandidType)]
    struct OldChain {
        chain_id: u64,
        name: String,
        testnet: bool,
        enabled: bool,
    }
    let c: ChainConfig = candid::decode_one(&candid::encode_one(OldChain { chain_id: 8453, name: "Base".into(), testnet: false, enabled: true }).unwrap()).unwrap();
    assert_eq!((c.id(), c.caip2), ("eip155:8453".to_string(), None));
    #[derive(candid::CandidType)]
    struct OldPending {
        purpose: AuthPurpose,
        address: String,
        chain_id: u64,
        message: String,
        expires_at: u64,
        session_expires_at: u64,
        user_id: Option<u64>,
    }
    let old = OldPending { purpose: AuthPurpose::Login, address: "0xab".into(), chain_id: 4663, message: "m".into(), expires_at: 1, session_expires_at: 2, user_id: None };
    let p: PendingAuth = candid::decode_one(&candid::encode_one(old).unwrap()).unwrap();
    assert_eq!(auth::chain_of(&p), "eip155:4663");
}
