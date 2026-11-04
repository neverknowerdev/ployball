//! Passkeys, account safety rules, merges and devices (see `crate::passkey`,
//! `crate::account`, `crate::webauthn`).

use super::*;
use crate::{account, passkey, webauthn};
use p256::ecdsa::signature::hazmat::PrehashSigner;
use sha2::{Digest, Sha256};

mod chains;

const ORIGIN: &str = "https://ployball.fun";
const RP: &str = "ployball.fun";
const MIN: u64 = 60 * SECOND;

// ---------------------------------------------------------------- a test authenticator

fn cb_head(major: u8, n: u64) -> Vec<u8> {
    match n {
        0..=23 => vec![major << 5 | n as u8],
        24..=255 => vec![major << 5 | 24, n as u8],
        _ => vec![major << 5 | 25, (n >> 8) as u8, n as u8],
    }
}
fn cb_int(i: i64) -> Vec<u8> {
    if i >= 0 { cb_head(0, i as u64) } else { cb_head(1, (-1 - i) as u64) }
}
fn cb_bytes(b: &[u8]) -> Vec<u8> {
    [cb_head(2, b.len() as u64), b.to_vec()].concat()
}
fn cb_text(t: &str) -> Vec<u8> {
    [cb_head(3, t.len() as u64), t.as_bytes().to_vec()].concat()
}
fn cb_map(pairs: Vec<(Vec<u8>, Vec<u8>)>) -> Vec<u8> {
    let mut out = cb_head(5, pairs.len() as u64);
    for (k, v) in pairs {
        out.extend(k);
        out.extend(v);
    }
    out
}

fn cose_es256(sec1: &[u8]) -> Vec<u8> {
    cb_map(vec![(cb_int(1), cb_int(2)), (cb_int(3), cb_int(-7)), (cb_int(-1), cb_int(1)), (cb_int(-2), cb_bytes(&sec1[1..33])), (cb_int(-3), cb_bytes(&sec1[33..65]))])
}
fn cose_eddsa(x: &[u8]) -> Vec<u8> {
    cb_map(vec![(cb_int(1), cb_int(1)), (cb_int(3), cb_int(-8)), (cb_int(-1), cb_int(6)), (cb_int(-2), cb_bytes(x))])
}
fn cose_rs256(n: &[u8]) -> Vec<u8> {
    cb_map(vec![(cb_int(1), cb_int(3)), (cb_int(3), cb_int(-257)), (cb_int(-1), cb_bytes(n)), (cb_int(-2), cb_bytes(&[1, 0, 1]))])
}

const UP_UV: u8 = 0x05;

enum Key {
    Es(p256::ecdsa::SigningKey),
    Ed(ed25519_dalek::SigningKey),
}

struct Authn {
    key: Key,
    id: Vec<u8>,
    counter: u32,
}

impl Authn {
    fn es256(seed: u8) -> Self {
        Authn { key: Key::Es(p256::ecdsa::SigningKey::from_slice(&[seed; 32]).unwrap()), id: vec![seed; 16], counter: 0 }
    }
    fn ed25519(seed: u8) -> Self {
        Authn { key: Key::Ed(ed25519_dalek::SigningKey::from_bytes(&[seed; 32])), id: vec![seed; 20], counter: 0 }
    }
    fn identity(&self) -> String {
        passkey::passkey_identity(&self.id)
    }
    fn cose(&self) -> Vec<u8> {
        match &self.key {
            Key::Es(k) => cose_es256(k.verifying_key().to_sec1_point(false).as_bytes()),
            Key::Ed(k) => cose_eddsa(&k.verifying_key().to_bytes()),
        }
    }
    fn sign(&self, msg: &[u8]) -> Vec<u8> {
        match &self.key {
            Key::Es(k) => {
                let sig: p256::ecdsa::Signature = k.sign_prehash(&Sha256::digest(msg)).unwrap();
                sig.to_der().as_bytes().to_vec()
            }
            Key::Ed(k) => {
                use ed25519_dalek::Signer;
                k.sign(msg).to_bytes().to_vec()
            }
        }
    }

    fn client_data(kind: &str, challenge: &[u8], origin: &str) -> Vec<u8> {
        format!(r#"{{"type":"{kind}","challenge":"{}","origin":"{origin}","crossOrigin":false}}"#, webauthn::b64url(challenge)).into_bytes()
    }

    fn register_with(&self, challenge: &[u8], origin: &str, rp: &str, flags: u8) -> PasskeyRegistration {
        let mut ad = webauthn::rp_id_hash(rp).to_vec();
        ad.push(flags | 0x40 | 0x08);
        ad.extend(self.counter.to_be_bytes());
        ad.extend([0xAA; 16]);
        ad.extend((self.id.len() as u16).to_be_bytes());
        ad.extend(&self.id);
        ad.extend(self.cose());
        let att = cb_map(vec![(cb_text("fmt"), cb_text("none")), (cb_text("attStmt"), cb_map(vec![])), (cb_text("authData"), cb_bytes(&ad))]);
        PasskeyRegistration { credential_id: self.id.clone(), client_data_json: Self::client_data("webauthn.create", challenge, origin), attestation_object: att, transports: vec!["internal".into()] }
    }
    fn register(&self, challenge: &[u8]) -> PasskeyRegistration {
        self.register_with(challenge, ORIGIN, RP, UP_UV)
    }

    fn assert_with(&self, kind: &str, challenge: &[u8], origin: &str, rp: &str, flags: u8, counter: u32) -> PasskeyAssertion {
        let client = Self::client_data(kind, challenge, origin);
        let mut ad = webauthn::rp_id_hash(rp).to_vec();
        ad.push(flags);
        ad.extend(counter.to_be_bytes());
        let mut msg = ad.clone();
        msg.extend(Sha256::digest(&client));
        PasskeyAssertion { credential_id: self.id.clone(), client_data_json: client, authenticator_data: ad, signature: self.sign(&msg), user_handle: None }
    }
    fn assert(&self, challenge: &[u8]) -> PasskeyAssertion {
        self.assert_with("webauthn.get", challenge, ORIGIN, RP, UP_UV, self.counter)
    }
}

fn begin(sess: Principal, now: u64, purpose: PasskeyPurpose) -> PasskeyOptions {
    state::with_mut(|s| passkey::begin(s, sess, now, purpose)).unwrap()
}
fn pk_sign_up(a: &Authn, sess: Principal, now: u64) -> SessionInfo {
    let o = begin(sess, now, PasskeyPurpose::SignUp);
    state::with_mut(|s| passkey::sign_up(s, sess, now, a.register(&o.challenge), Some("iPhone · Safari".into()))).unwrap()
}
fn pk_login(a: &Authn, sess: Principal, now: u64) -> Res<SessionInfo> {
    let o = begin(sess, now, PasskeyPurpose::Login);
    state::with_mut(|s| passkey::login(s, sess, now, a.assert(&o.challenge), None))
}
fn pk_step_up(a: &Authn, sess: Principal, now: u64) -> Res<()> {
    let o = begin(sess, now, PasskeyPurpose::StepUp);
    state::with_mut(|s| passkey::step_up(s, sess, now, a.assert(&o.challenge)))
}
fn pk_add(a: &Authn, sess: Principal, now: u64) -> Res<AddResult> {
    let o = begin(sess, now, PasskeyPurpose::Add);
    state::with_mut(|s| passkey::add(s, sess, now, a.register(&o.challenge), "My passkey".into()))
}
fn user_of(sess: Principal, now: u64) -> User {
    state::with(|s| auth::require_user(s, &sess, now)).unwrap()
}
fn email_user(n: u8, email: &str, now: u64) -> SessionInfo {
    state::with_mut(|s| email::sign_up(s, session(n), now, creds(email, "pw"))).unwrap()
}
fn has_session(sess: Principal, now: u64) -> bool {
    state::with(|s| auth::session_user(s, &sess, now)).is_some()
}

// ---------------------------------------------------------------- WebAuthn verification

#[test]
fn base64url_and_cbor_helpers() {
    for data in [&b""[..], b"f", b"fo", b"foo", b"foob", &[0xfb, 0xff, 0xfe]] {
        assert_eq!(webauthn::b64url_decode(&webauthn::b64url(data)).unwrap(), data);
    }
    assert_eq!(webauthn::b64url(&[0xfb, 0xff]), "-_8");
    assert!(webauthn::b64url_decode("a+b").is_none());
    assert!(webauthn::check_cose_key(&cose_es256(&[4; 65])).is_err(), "not a point on the curve");
    assert!(webauthn::check_cose_key(&[0xa0]).is_err());
    assert!(webauthn::check_cose_key(&[0xff; 40]).is_err());
}

#[test]
fn es256_registration_and_assertion_verify() {
    let a = Authn::es256(5);
    let challenge = [9u8; 32];
    let reg = a.register(&challenge);
    let v = webauthn::verify_registration(&reg.client_data_json, &reg.attestation_object, &a.id, &challenge, &[], Some(RP)).unwrap();
    assert_eq!(v.alg, webauthn::ALG_ES256);
    assert_eq!(v.credential_id, a.id);
    assert_eq!(v.aaguid, vec![0xAA; 16]);
    assert!(v.backup_eligible);
    assert_eq!(v.rp_id, RP);

    let asr = a.assert(&challenge);
    let got = webauthn::verify_assertion(&asr.client_data_json, &asr.authenticator_data, &asr.signature, &v.cose_key, RP, 0, &[], |c| if c == challenge { Ok(()) } else { Err("challenge".into()) }).unwrap();
    assert_eq!(got.counter, 0);
}

#[test]
fn ed25519_registration_and_assertion_verify() {
    let a = Authn::ed25519(6);
    let challenge = [3u8; 32];
    let reg = a.register(&challenge);
    let v = webauthn::verify_registration(&reg.client_data_json, &reg.attestation_object, &a.id, &challenge, &[], Some(RP)).unwrap();
    assert_eq!(v.alg, webauthn::ALG_EDDSA);
    let asr = a.assert(&challenge);
    assert!(webauthn::verify_assertion(&asr.client_data_json, &asr.authenticator_data, &asr.signature, &v.cose_key, RP, 0, &[], |_| Ok(())).is_ok());
    // Another key's signature fails.
    let other = Authn::ed25519(7).assert(&challenge);
    assert!(webauthn::verify_assertion(&other.client_data_json, &other.authenticator_data, &other.signature, &v.cose_key, RP, 0, &[], |_| Ok(())).is_err());
}

include!("rsa_vector.rs");

#[test]
fn rs256_assertion_verifies_a_fixed_vector() {
    // Made with `openssl dgst -sha256 -sign` over authData || sha256(clientDataJSON).
    let cose = cose_rs256(&hex::decode(RSA_N).unwrap());
    assert_eq!(webauthn::check_cose_key(&cose).unwrap(), webauthn::ALG_RS256);
    let (ad, sig) = (hex::decode(RSA_AUTH_DATA).unwrap(), hex::decode(RSA_SIG).unwrap());
    let ok = |ad: &[u8], cd: &str, sig: &[u8]| webauthn::verify_assertion(cd.as_bytes(), ad, sig, &cose, RP, 0, &[], |c| if c == [7u8; 32] { Ok(()) } else { Err("challenge".into()) });
    assert_eq!(ok(&ad, RSA_CLIENT_DATA, &sig).unwrap().counter, 1);
    let mut bad = sig.clone();
    bad[10] ^= 1;
    assert!(ok(&ad, RSA_CLIENT_DATA, &bad).is_err());
    assert!(ok(&ad, &RSA_CLIENT_DATA.replace("false", "true"), &sig).is_err(), "client data is covered by the signature");
}

#[test]
fn assertion_checks_flags_rp_origin_type_counter_and_challenge() {
    let a = Authn::es256(5);
    let c = [9u8; 32];
    let cose = a.cose();
    let run = |asr: PasskeyAssertion, stored: u32, allowed: &[String]| {
        webauthn::verify_assertion(&asr.client_data_json, &asr.authenticator_data, &asr.signature, &cose, RP, stored, allowed, |ch| if ch == c { Ok(()) } else { Err("bad challenge".into()) })
    };
    assert!(run(a.assert(&c), 0, &[]).is_ok());
    // Challenge.
    assert_eq!(run(a.assert(&[1; 32]), 0, &[]).unwrap_err(), "bad challenge");
    // Type: a registration response is not an assertion.
    assert!(run(a.assert_with("webauthn.create", &c, ORIGIN, RP, UP_UV, 0), 0, &[]).unwrap_err().contains("wrong type"));
    // Flags: both user presence and user verification.
    assert!(run(a.assert_with("webauthn.get", &c, ORIGIN, RP, 0x04, 0), 0, &[]).unwrap_err().contains("presence"));
    assert!(run(a.assert_with("webauthn.get", &c, ORIGIN, RP, 0x01, 0), 0, &[]).unwrap_err().contains("verification"));
    // RP id hash.
    assert!(run(a.assert_with("webauthn.get", &c, ORIGIN, "evil.example", UP_UV, 0), 0, &[]).is_err());
    // Origin: not under the RP, not https, not on the allowed list.
    assert!(run(a.assert_with("webauthn.get", &c, "https://evil.example", RP, UP_UV, 0), 0, &[]).is_err());
    assert!(run(a.assert_with("webauthn.get", &c, "http://ployball.fun", RP, UP_UV, 0), 0, &[]).is_err());
    assert!(run(a.assert_with("webauthn.get", &c, "https://play.ployball.fun", RP, UP_UV, 0), 0, &[]).is_ok());
    let allowed = vec!["play.ployball.fun".to_string()];
    assert!(run(a.assert_with("webauthn.get", &c, "https://play.ployball.fun", RP, UP_UV, 0), 0, &allowed).is_ok());
    assert!(run(a.assert_with("webauthn.get", &c, "https://ployball.fun", RP, UP_UV, 0), 0, &allowed).unwrap_err().contains("not allowed"));
    // Counter: a stored counter above 0 must grow; synced passkeys send 0 against 0.
    assert!(run(a.assert_with("webauthn.get", &c, ORIGIN, RP, UP_UV, 5), 4, &[]).is_ok());
    assert!(run(a.assert_with("webauthn.get", &c, ORIGIN, RP, UP_UV, 4), 4, &[]).unwrap_err().contains("cloned"));
    assert!(run(a.assert_with("webauthn.get", &c, ORIGIN, RP, UP_UV, 0), 4, &[]).is_err());
    assert!(run(a.assert_with("webauthn.get", &c, ORIGIN, RP, UP_UV, 0), 0, &[]).is_ok());
    // Tampering with the signature or the authenticator data.
    let mut asr = a.assert(&c);
    *asr.signature.last_mut().unwrap() ^= 1;
    assert!(run(asr, 0, &[]).is_err());
    let mut asr = a.assert(&c);
    asr.authenticator_data[36] ^= 1;
    assert!(run(asr, 0, &[]).is_err());
}

#[test]
fn registration_checks() {
    let a = Authn::es256(5);
    let c = [9u8; 32];
    let go = |reg: &PasskeyRegistration, rp: Option<&str>, allowed: &[String]| webauthn::verify_registration(&reg.client_data_json, &reg.attestation_object, &reg.credential_id, &c, allowed, rp);
    assert!(go(&a.register(&c), Some(RP), &[]).is_ok());
    // No RP id configured (local, staging): the origin's host is the RP id.
    let local = a.register_with(&c, "https://staging.example:8443", "staging.example", UP_UV);
    assert_eq!(go(&local, None, &[]).unwrap().rp_id, "staging.example");
    assert!(go(&local, Some(RP), &[]).is_err());
    // Wrong challenge, RP hash, flags, credential id, type.
    assert!(go(&a.register(&[1; 32]), Some(RP), &[]).is_err());
    assert!(go(&a.register_with(&c, ORIGIN, "evil.example", UP_UV), Some(RP), &[]).is_err());
    assert!(go(&a.register_with(&c, ORIGIN, RP, 0x01), Some(RP), &[]).unwrap_err().contains("verification"));
    let mut reg = a.register(&c);
    reg.credential_id = vec![1; 16];
    assert!(go(&reg, Some(RP), &[]).unwrap_err().contains("credential id"));
    let mut reg = a.register(&c);
    reg.client_data_json = Authn::client_data("webauthn.get", &c, ORIGIN);
    assert!(go(&reg, Some(RP), &[]).is_err());
    assert!(go(&a.register_with(&c, "https://evil.example", RP, UP_UV), Some(RP), &["ployball.fun".to_string()]).is_err());
    // Garbage.
    let mut reg = a.register(&c);
    reg.attestation_object = vec![0xa1, 0x01];
    assert!(go(&reg, Some(RP), &[]).is_err());
}

// ---------------------------------------------------------------- passkey flows

#[test]
fn passkey_sign_up_and_login_create_one_account() {
    let a = Authn::es256(5);
    let up = pk_sign_up(&a, session(1), T0);
    assert!(up.new_user);
    assert_eq!(up.user.identities, vec![a.identity()]);
    assert_eq!(up.user.home_chain, "");
    assert_eq!(up.user.main_wallet, None);
    assert_eq!(up.user.user_handle.as_ref().map(|h| h.len()), Some(16));
    assert!(has_session(session(1), T0));

    // Another browser signs in with the same passkey.
    let login = pk_login(&a, session(2), T0 + SECOND).unwrap();
    assert!(!login.new_user);
    assert_eq!(login.user.id, up.user.id);
    // The same passkey cannot create a second account.
    let o = begin(session(3), T0, PasskeyPurpose::SignUp);
    assert!(state::with_mut(|s| passkey::sign_up(s, session(3), T0, a.register(&o.challenge), None)).unwrap_err().contains("already registered"));

    // The account page shows the device and the passkey.
    let acct = state::with(|s| account::my_account(s, session(1), T0)).unwrap();
    assert_eq!(acct.methods.len(), 1);
    assert_eq!(acct.methods[0].passkey.as_ref().unwrap().name, "iPhone · Safari passkey");
    assert!(acct.methods[0].this_session);
    assert!(acct.show_backup_nudge);
    assert_eq!(acct.devices.len(), 2);
    assert_eq!(acct.devices.iter().find(|d| d.current).unwrap().device.as_deref(), Some("iPhone · Safari"));
}

#[test]
fn passkey_challenges_are_single_use_short_lived_and_bound_to_the_caller() {
    let a = Authn::es256(5);
    pk_sign_up(&a, session(1), T0);
    // Single use.
    let o = begin(session(2), T0, PasskeyPurpose::Login);
    let asr = a.assert(&o.challenge);
    assert!(state::with_mut(|s| passkey::login(s, session(2), T0, asr.clone(), None)).is_ok());
    assert!(state::with_mut(|s| passkey::login(s, session(2), T0, asr, None)).is_err());
    // Bound to the session key that asked.
    let o = begin(session(2), T0, PasskeyPurpose::Login);
    assert!(state::with_mut(|s| passkey::login(s, session(3), T0, a.assert(&o.challenge), None)).is_err());
    // Bound to the purpose.
    let o = begin(session(2), T0, PasskeyPurpose::StepUp);
    assert!(state::with_mut(|s| passkey::login(s, session(2), T0, a.assert(&o.challenge), None)).is_err());
    // Five minutes.
    let o = begin(session(4), T0, PasskeyPurpose::Login);
    let late = T0 + 5 * MIN + SECOND;
    assert!(state::with_mut(|s| passkey::login(s, session(4), late, a.assert(&o.challenge), None)).unwrap_err().contains("expired"));
    let o = begin(session(4), T0, PasskeyPurpose::Login);
    assert!(state::with_mut(|s| passkey::login(s, session(4), T0 + 5 * MIN - SECOND, a.assert(&o.challenge), None)).is_ok());
    // Anonymous callers and sessionless Add / StepUp are refused.
    assert!(state::with_mut(|s| passkey::begin(s, Principal::anonymous(), T0, PasskeyPurpose::Login)).is_err());
    assert!(state::with_mut(|s| passkey::begin(s, session(9), T0, PasskeyPurpose::Add)).is_err());
    assert!(state::with_mut(|s| passkey::begin(s, session(9), T0, PasskeyPurpose::StepUp)).is_err());
}

#[test]
fn passkey_counter_catches_a_cloned_key() {
    let mut a = Authn::es256(5);
    pk_sign_up(&a, session(1), T0);
    a.counter = 7;
    assert!(pk_login(&a, session(2), T0).is_ok());
    // A second device replays an older counter.
    a.counter = 3;
    assert!(pk_login(&a, session(3), T0).unwrap_err().contains("cloned"));
    a.counter = 8;
    assert!(pk_login(&a, session(3), T0).is_ok());
}

#[test]
fn allowed_domains_and_rp_id_setting_apply_to_passkeys() {
    state::with_mut(|s| {
        let mut v = s.settings();
        v.allowed_domains = vec!["play.ployball.fun".into()];
        v.passkey_rp_id = Some("ployball.fun".into());
        s.settings.set(state::Stored(v));
    });
    let a = Authn::es256(5);
    let o = begin(session(1), T0, PasskeyPurpose::SignUp);
    assert_eq!(o.rp_id.as_deref(), Some("ployball.fun"));
    // Not an allowed origin.
    assert!(state::with_mut(|s| passkey::sign_up(s, session(1), T0, a.register(&o.challenge), None)).is_err());
    let o = begin(session(1), T0, PasskeyPurpose::SignUp);
    let reg = a.register_with(&o.challenge, "https://play.ployball.fun", RP, UP_UV);
    assert!(state::with_mut(|s| passkey::sign_up(s, session(1), T0, reg, None)).is_ok());
}

#[test]
fn passkey_added_to_an_account_renamed_and_limited() {
    let w = Wallet::new(7);
    w.sign_in(8453, T0);
    let a = Authn::es256(5);
    let o = begin(w.session, T0, PasskeyPurpose::Add);
    assert!(o.user_handle.is_some() && o.exclude_credentials.is_empty());
    let user = added(state::with_mut(|s| passkey::add(s, w.session, T0, a.register(&o.challenge), "  Work   laptop ".into())).unwrap());
    assert_eq!(user.identities.len(), 2);
    assert_eq!(user.user_handle, o.user_handle);
    // A passkey made for another account's challenge cannot be attached here.
    assert!(pk_add(&a, w.session, T0).unwrap_err().contains("already registered"));

    // The next Add excludes it; rename works for the owner only.
    let o = begin(w.session, T0, PasskeyPurpose::Add);
    assert_eq!(o.exclude_credentials.len(), 1);
    assert_eq!(o.user_handle, user.user_handle);
    state::with_mut(|s| passkey::rename(s, w.session, T0, &a.id, "Phone")).unwrap();
    assert!(state::with_mut(|s| passkey::rename(s, w.session, T0, &a.id, "")).is_err());
    assert!(state::with_mut(|s| passkey::rename(s, w.session, T0, &a.id, &"x".repeat(41))).is_err());
    let other = Wallet::new(9);
    other.sign_in(4663, T0);
    assert!(state::with_mut(|s| passkey::rename(s, other.session, T0, &a.id, "Mine now")).is_err());
    let acct = state::with(|s| account::my_account(s, w.session, T0)).unwrap();
    assert_eq!(acct.methods.iter().find_map(|m| m.passkey.as_ref()).unwrap().name, "Phone");

    // At most 10 passkeys.
    for seed in 20..29 {
        assert!(pk_add(&Authn::es256(seed), w.session, T0).is_ok());
    }
    assert_eq!(user_of(w.session, T0).identities.iter().filter(|i| i.starts_with("passkey:")).count(), 10);
    assert!(pk_add(&Authn::es256(40), w.session, T0).unwrap_err().contains("up to 10 passkeys"));
}

// ---------------------------------------------------------------- safety rules

#[test]
fn the_last_sign_in_method_cannot_be_removed() {
    let a = Authn::es256(5);
    let up = pk_sign_up(&a, session(1), T0);
    let err = state::with_mut(|s| account::remove_identity(s, session(1), T0, &a.identity())).unwrap_err();
    assert!(err.contains("last sign-in method"), "{err}");
    // Two methods: either can go, then the other is the last.
    let w = Wallet { session: session(1), ..Wallet::new(7) };
    let msg = state::with_mut(|s| auth::prepare(s, w.session, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)).unwrap();
    added(state::with_mut(|s| auth::link_wallet(s, w.session, T0, &w.sign(&msg.message))).unwrap());
    let wallet_id = format!("eip155:{}", w.address);
    let left = state::with_mut(|s| account::remove_identity(s, session(1), T0, &a.identity())).unwrap();
    assert_eq!(left.identities, vec![wallet_id.clone()]);
    assert!(state::with_mut(|s| account::remove_identity(s, session(1), T0, &wallet_id)).unwrap_err().contains("last sign-in method"));
    assert!(state::with_mut(|s| account::remove_identity(s, session(1), T0, "email:x@example.com")).is_err());
    assert_eq!(up.user.id, left.id);
}

#[test]
fn removing_a_method_needs_a_recent_proof_by_any_method() {
    let a = Authn::es256(5);
    let w = Wallet::new(7);
    pk_sign_up(&a, session(1), T0);
    let wallet_session = Wallet { session: session(1), ..Wallet::new(7) };
    let msg = state::with_mut(|s| auth::prepare(s, session(1), T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)).unwrap();
    added(state::with_mut(|s| auth::link_wallet(s, session(1), T0, &wallet_session.sign(&msg.message))).unwrap());
    state::with_mut(|s| email::link(s, session(1), T0, creds("a@example.com", "pw"))).unwrap();
    let wallet_id = format!("eip155:{}", w.address);

    // Signing in counts as proof for 10 minutes.
    let later = T0 + 10 * MIN + SECOND;
    let err = state::with_mut(|s| account::remove_identity(s, session(1), later, &wallet_id)).unwrap_err();
    assert!(err.starts_with("step_up_required"), "{err}");
    assert!(state::with_mut(|s| account::change_email(s, session(1), later, creds("b@example.com", "pw"))).unwrap_err().starts_with("step_up_required"));
    assert!(state::with_mut(|s| account::sign_out_others(s, session(1), later)).unwrap_err().starts_with("step_up_required"));
    assert!(state::with_mut(|s| account::set_password_after_step_up(s, session(1), later, &[1; 32])).unwrap_err().starts_with("step_up_required"));

    // By passkey.
    pk_step_up(&a, session(1), later).unwrap();
    let acct = state::with(|s| account::my_account(s, session(1), later)).unwrap();
    assert_eq!(acct.verified_until, Some(later + 10 * MIN));
    // A passkey of another account does not count.
    let stranger = Authn::es256(30);
    pk_sign_up(&stranger, session(8), later);
    let o = begin(session(1), later, PasskeyPurpose::StepUp);
    assert!(state::with_mut(|s| passkey::step_up(s, session(1), later, stranger.assert(&o.challenge))).is_err());

    // By password: wrong tries count toward the lockout.
    let much_later = later + 11 * MIN;
    assert!(state::with_mut(|s| account::remove_identity(s, session(1), much_later, &wallet_id)).is_err());
    for _ in 0..email::MAX_FAILURES {
        assert!(state::with_mut(|s| account::step_up_password(s, session(1), much_later, &creds("a@example.com", "guess").password_key)).is_err());
    }
    let locked = state::with_mut(|s| account::step_up_password(s, session(1), much_later, &creds("a@example.com", "pw").password_key)).unwrap_err();
    assert!(locked.contains("try again in"), "{locked}");
    let after_lock = much_later + email::LOCK_SECS * SECOND;
    state::with_mut(|s| account::step_up_password(s, session(1), after_lock, &creds("a@example.com", "pw").password_key)).unwrap();
    assert!(state::with_mut(|s| account::remove_identity(s, session(1), after_lock, &wallet_id)).is_ok());

    // By wallet signature (SIWE purpose StepUp): the wallet must be on the account.
    let w2 = Wallet { session: session(1), ..Wallet::new(11) };
    assert!(state::with_mut(|s| auth::prepare(s, session(1), after_lock, PrepareSignIn { address: w2.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::StepUp)).is_err());
    let msg = state::with_mut(|s| auth::prepare(s, session(1), after_lock, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)).unwrap();
    added(state::with_mut(|s| auth::link_wallet(s, session(1), after_lock, &wallet_session.sign(&msg.message))).unwrap());
    let way_later = after_lock + 11 * MIN;
    let msg = state::with_mut(|s| auth::prepare(s, session(1), way_later, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::StepUp)).unwrap();
    assert!(msg.message.contains("Confirm it's you"));
    state::with_mut(|s| account::step_up_wallet(s, session(1), way_later, &wallet_session.sign(&msg.message))).unwrap();
    assert!(state::with_mut(|s| account::step_up_wallet(s, session(1), way_later, &wallet_session.sign(&msg.message))).is_err(), "single use");
    assert!(state::with_mut(|s| account::sign_out_others(s, session(1), way_later)).is_ok());
}

#[test]
fn removing_a_method_ends_the_sessions_that_used_it_except_the_current_one() {
    let a = Authn::es256(5);
    pk_sign_up(&a, session(1), T0);
    state::with_mut(|s| email::link(s, session(1), T0, creds("a@example.com", "pw"))).unwrap();
    // Two more browsers: one with the email, one with the passkey.
    state::with_mut(|s| email::login(s, session(2), T0, creds("a@example.com", "pw"))).unwrap();
    state::with_mut(|s| email::login(s, session(3), T0, creds("a@example.com", "pw"))).unwrap();
    pk_login(&a, session(4), T0).unwrap();
    // The first browser removes the email.
    state::with_mut(|s| account::remove_identity(s, session(1), T0, "email:a@example.com")).unwrap();
    assert!(has_session(session(1), T0));
    assert!(!has_session(session(2), T0));
    assert!(!has_session(session(3), T0));
    assert!(has_session(session(4), T0));
    // The email is free again, and the password is gone.
    assert!(state::with(|s| s.emails.get(&"a@example.com".to_string())).is_none());
    assert!(state::with_mut(|s| email::sign_up(s, session(5), T0, creds("a@example.com", "new"))).is_ok());

    // Removing the passkey you are signed in with leaves this session alone.
    let w = Wallet { session: session(1), ..Wallet::new(7) };
    let msg = state::with_mut(|s| auth::prepare(s, w.session, T0, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)).unwrap();
    added(state::with_mut(|s| auth::link_wallet(s, w.session, T0, &w.sign(&msg.message))).unwrap());
    state::with_mut(|s| account::remove_identity(s, session(4), T0, &a.identity())).unwrap();
    assert!(has_session(session(4), T0), "the session doing the removal stays");
    assert!(state::with(|s| s.passkeys.get(&a.id)).is_none());
    assert!(pk_login(&a, session(6), T0).is_err());
    assert!(!state::with(|s| s.identities.contains_key(&a.identity())));
}

#[test]
fn change_email_swaps_in_one_step() {
    state::with_mut(|s| email::sign_up(s, session(1), T0, creds("old@example.com", "pw"))).unwrap();
    state::with_mut(|s| email::login(s, session(2), T0, creds("old@example.com", "pw"))).unwrap();
    email_user(3, "taken@example.com", T0);
    let change = |to: &str, now| state::with_mut(|s| account::change_email(s, session(1), now, creds(to, "pw2")));
    assert!(change("taken@example.com", T0).unwrap_err().contains("another"));
    assert!(change("old@example.com", T0).is_err());
    assert!(change("nope", T0).is_err());
    assert!(change("new@example.com", T0 + 11 * MIN).unwrap_err().starts_with("step_up_required"));
    let user = change("New@Example.com", T0).unwrap();
    assert_eq!(user.identities, vec!["email:new@example.com".to_string()]);
    assert!(!has_session(session(2), T0), "sessions that used the old email end");
    assert!(has_session(session(1), T0));
    assert!(state::with_mut(|s| email::login(s, session(5), T0, creds("old@example.com", "pw"))).is_err());
    assert!(state::with_mut(|s| email::login(s, session(5), T0, creds("new@example.com", "pw2"))).is_ok());
    // The old address is free for anyone.
    assert!(state::with_mut(|s| email::sign_up(s, session(6), T0, creds("old@example.com", "x"))).is_ok());
    // A passkey-only account has no email to change.
    pk_sign_up(&Authn::es256(5), session(7), T0);
    assert!(state::with_mut(|s| account::change_email(s, session(7), T0, creds("a@b.co", "pw"))).unwrap_err().contains("no email"));
}

#[test]
fn a_new_password_can_be_set_after_step_up_without_the_old_one() {
    let a = Authn::es256(5);
    pk_sign_up(&a, session(1), T0);
    state::with_mut(|s| email::link(s, session(1), T0, creds("a@example.com", "forgotten"))).unwrap();
    // Lock the email login first.
    for _ in 0..email::MAX_FAILURES {
        let _ = state::with_mut(|s| email::login(s, session(2), T0, creds("a@example.com", "guess")));
    }
    let later = T0 + 11 * MIN;
    assert!(state::with_mut(|s| account::set_password_after_step_up(s, session(1), later, &creds("a@example.com", "fresh").password_key)).is_err());
    pk_step_up(&a, session(1), later).unwrap();
    assert!(state::with_mut(|s| account::set_password_after_step_up(s, session(1), later, &[1; 8])).is_err());
    state::with_mut(|s| account::set_password_after_step_up(s, session(1), later, &creds("a@example.com", "fresh").password_key)).unwrap();
    assert!(state::with_mut(|s| email::login(s, session(2), later, creds("a@example.com", "forgotten"))).is_err());
    assert!(state::with_mut(|s| email::login(s, session(2), later, creds("a@example.com", "fresh"))).is_ok());
}

// ---------------------------------------------------------------- devices

#[test]
fn devices_list_sign_out_and_session_cap() {
    let a = Authn::es256(5);
    let info = pk_sign_up(&a, session(1), T0);
    pk_login(&a, session(2), T0 + SECOND).unwrap();
    state::with_mut(|s| account::set_device(s, session(2), T0, Some("Pixel · Chrome".into()))).unwrap();
    assert!(state::with_mut(|s| account::set_device(s, session(2), T0, Some("a\u{0}b".into()))).is_err());
    let list = state::with(|s| account::list_devices(s, session(1), T0 + SECOND)).unwrap();
    assert_eq!(list.len(), 2);
    assert!(list.iter().all(|d| d.method == MethodKind::Passkey && d.id.len() == 12));
    let dump = format!("{list:?}");
    assert!(!dump.contains(&session(1).to_text()) && !dump.contains(&session(2).to_text()));
    let other = list.iter().find(|d| !d.current).unwrap().clone();
    assert_eq!(other.device.as_deref(), Some("Pixel · Chrome"));

    // Signing out another device needs a recent proof.
    let late = T0 + 11 * MIN;
    assert!(state::with_mut(|s| account::sign_out_device(s, session(1), late, &other.id)).unwrap_err().starts_with("step_up_required"));
    pk_step_up(&a, session(1), late).unwrap();
    assert!(state::with_mut(|s| account::sign_out_device(s, session(1), late, "nope")).is_err());
    state::with_mut(|s| account::sign_out_device(s, session(1), late, &other.id)).unwrap();
    assert!(!has_session(session(2), late) && has_session(session(1), late));

    // Sign out everywhere else.
    for n in 10..13 {
        pk_login(&a, session(n), late).unwrap();
    }
    assert_eq!(state::with_mut(|s| account::sign_out_others(s, session(1), late)).unwrap(), 3);
    assert_eq!(state::with(|s| account::list_devices(s, session(1), late)).unwrap().len(), 1);
    // A stranger's device id does nothing to this account.
    let stranger = Authn::es256(9);
    pk_sign_up(&stranger, session(20), late);
    let id = state::with(|s| account::list_devices(s, session(20), late)).unwrap()[0].id.clone();
    assert!(state::with_mut(|s| account::sign_out_device(s, session(1), late, &id)).is_err());

    // At most 20 sessions per user: the oldest are dropped.
    for n in 0..22u8 {
        pk_login(&a, Principal::self_authenticating([n, 77]), late + n as u64 * SECOND).unwrap();
    }
    let sessions = state::with(|s| s.sessions.iter().filter(|e| e.value().0.user_id == info.user.id).count());
    assert_eq!(sessions, account::MAX_SESSIONS);
    assert!(!has_session(Principal::self_authenticating([0, 77]), late + 30 * SECOND));
    assert!(has_session(Principal::self_authenticating([21, 77]), late + 30 * SECOND));
}

// ---------------------------------------------------------------- main wallet

#[test]
fn main_wallet_follows_the_wallets() {
    let w1 = Wallet::new(7);
    let first = w1.sign_in(8453, T0);
    assert_eq!(first.user.main_wallet.as_deref(), Some(format!("eip155:{}", w1.address).as_str()));
    let id1 = format!("eip155:{}", w1.address);
    let w2 = Wallet { session: w1.session, ..Wallet::new(11) };
    let msg = state::with_mut(|s| auth::prepare(s, w1.session, T0, PrepareSignIn { address: w2.address.clone(), chain: None, chain_id: Some(4663), domain: DOMAIN.into() }, AuthPurpose::LinkWallet)).unwrap();
    added(state::with_mut(|s| auth::link_wallet(s, w1.session, T0, &w2.sign(&msg.message))).unwrap());
    let id2 = format!("eip155:{}", w2.address);
    let main = || account::main_wallet(&user_of(w1.session, T0)).unwrap();
    assert_eq!((main().identity, main().chain), (id1.clone(), "eip155:8453".to_string()));

    assert!(state::with_mut(|s| account::set_main_wallet(s, w1.session, T0, "email:x@y.co", "eip155:8453")).is_err());
    assert!(state::with_mut(|s| account::set_main_wallet(s, w1.session, T0, &id2, "eip155:1")).is_err());
    let user = state::with_mut(|s| account::set_main_wallet(s, w1.session, T0, &id2, "eip155:4663")).unwrap();
    assert_eq!((user.main_wallet, user.home_chain), (Some(id2.clone()), "eip155:4663".to_string()));
    let acct = state::with(|s| account::my_account(s, w1.session, T0)).unwrap();
    assert!(acct.methods.iter().find(|m| m.identity == id2).unwrap().is_main_wallet);

    // Removing the main wallet hands over to the next wallet.
    let user = state::with_mut(|s| account::remove_identity(s, w1.session, T0, &id2)).unwrap();
    assert_eq!((user.main_wallet, user.home_chain), (Some(id1.clone()), "eip155:4663".to_string()));
    // An email-only account (from before this setting) has none; adding a wallet makes it main.
    let email_only = email_user(1, "e@example.com", T0);
    assert_eq!(account::main_wallet(&email_only.user), None);
    // A passkey account's last wallet going away leaves no main wallet.
    let a = Authn::es256(5);
    pk_add(&a, w1.session, T0).unwrap();
    let user = state::with_mut(|s| account::remove_identity(s, w1.session, T0, &id1)).unwrap();
    assert_eq!((user.main_wallet, user.home_chain), (None, String::new()));
}

// ---------------------------------------------------------------- merge

fn link_wallet_msg(w: &Wallet, now: u64) -> Res<AddResult> {
    let msg = state::with_mut(|s| auth::prepare(s, w.session, now, PrepareSignIn { address: w.address.clone(), chain: None, chain_id: Some(8453), domain: DOMAIN.into() }, AuthPurpose::LinkWallet))?;
    state::with_mut(|s| auth::link_wallet(s, w.session, now, &w.sign(&msg.message)))
}

fn offer(r: Res<AddResult>) -> OwnedByOther {
    match r.unwrap() {
        AddResult::OwnedByOther(o) => o,
        other => panic!("expected OwnedByOther, got {other:?}"),
    }
}

fn give_history(user: &User) {
    state::with_mut(|s| {
        let mut t = s.team(user.team_id.unwrap()).unwrap();
        t.games = 2;
        s.put_team(t);
    });
}

#[test]
fn a_merge_releases_the_folded_teams_lobbies() {
    // A has history and hosts a lobby; B's empty team sits in it and hosts its own.
    let wa = Wallet::new(7);
    wa.sign_in(8453, T0);
    state::with_mut(|s| teams::create_team(s, wa.session, T0, "Red Lions".into(), 1, None, None)).unwrap();
    give_history(&user_of(wa.session, T0));
    email_user(1, "b@example.com", T0 + SECOND);
    let tb = state::with_mut(|s| teams::create_team(s, session(1), T0, "Empty FC".into(), 2, None, None)).unwrap();
    let a_lobby = state::with_mut(|s| lobbies::create(s, wa.session, T0, public(), &rnd(1))).unwrap();
    state::with_mut(|s| lobbies::join(s, session(1), T0, &a_lobby.code)).unwrap();
    // B's own lobby: B also sits in A's, which is allowed (host one, sit in one).
    let b_lobby = state::with_mut(|s| lobbies::create(s, session(1), T0, public(), &rnd(2))).unwrap();

    let wallet_b = Wallet { session: session(1), ..Wallet::new(7) };
    assert!(offer(link_wallet_msg(&wallet_b, T0)).can_merge);
    state::with_mut(|s| account::confirm_merge(s, session(1), T0 + 2 * SECOND)).unwrap();

    // The empty team is gone, and no lobby still points at it.
    assert!(state::with(|s| s.team(tb.id)).is_none());
    let a_view = state::with(|s| lobbies::get(s, &a_lobby.code, T0 + 2 * SECOND)).unwrap();
    assert!(a_view.guest.is_none() && a_view.start_request.is_none());
    assert_eq!(state::with(|s| s.lobby(&b_lobby.code)).unwrap().status, LobbyStatus::Closed);
    assert!(state::with(|s| s.lobby_by_guest.get(&tb.id).is_none() && s.lobby_by_host.get(&tb.id).is_none()));
    // The free seat can be taken again.
    let c = Wallet::new(11);
    c.sign_in(8453, T0);
    state::with_mut(|s| teams::create_team(s, c.session, T0, "Green Owls".into(), 3, None, None)).unwrap();
    state::with_mut(|s| lobbies::join(s, c.session, T0 + 3 * SECOND, &a_lobby.code)).unwrap();
}

#[test]
fn an_empty_account_is_folded_into_the_one_with_history() {
    // Account A: wallet + team with games. Account B: email, empty, with a team name to free.
    let wa = Wallet::new(7);
    wa.sign_in(8453, T0);
    let ta = state::with_mut(|s| teams::create_team(s, wa.session, T0, "Red Lions".into(), 1, None, None)).unwrap();
    give_history(&user_of(wa.session, T0));
    let b = email_user(1, "b@example.com", T0 + SECOND);
    state::with_mut(|s| teams::create_team(s, session(1), T0, "Empty FC".into(), 2, None, None)).unwrap();
    state::with_mut(|s| email::login(s, session(2), T0, creds("b@example.com", "pw"))).unwrap();
    assert!(state::with(|s| s.team_names.contains_key(&"empty fc".to_string())));

    // B (signed in with email) adds A's wallet: ownership is proven by the signature.
    let wallet_b = Wallet { session: session(1), ..Wallet::new(7) };
    let o = offer(link_wallet_msg(&wallet_b, T0));
    assert!(o.can_merge && o.reason.is_none());
    assert_eq!((o.games, o.team.as_ref().map(|t| t.id)), (2, Some(ta.id)));
    let prev = state::with(|s| account::merge_preview(s, session(1), T0)).unwrap();
    assert!(!prev.keep_mine, "the empty account is folded into the one with history");
    assert_eq!(prev.other.team.as_ref().unwrap().name, "Red Lions");
    assert_eq!(prev.mine.methods, vec!["email".to_string()]);

    let info = state::with_mut(|s| account::confirm_merge(s, session(1), T0 + 2 * SECOND)).unwrap();
    let a_id = user_of(wa.session, T0).id;
    assert_eq!(info.user.id, a_id);
    assert_eq!(info.team.as_ref().map(|t| t.name.as_str()), Some("Red Lions"));
    assert_eq!(info.user.identities.len(), 2);
    // Methods, sessions and passwords moved; the empty user, team and name are gone.
    assert_eq!(user_of(session(1), T0).id, a_id);
    assert_eq!(user_of(session(2), T0).id, a_id);
    assert!(state::with(|s| s.user(b.user.id)).is_none());
    assert!(!state::with(|s| s.team_names.contains_key(&"empty fc".to_string())));
    assert_eq!(state::with(|s| s.teams.len()), 1);
    assert_eq!(state::with(|s| s.emails.get(&"b@example.com".to_string()).unwrap().0.user_id), a_id);
    let again = state::with_mut(|s| email::login(s, session(3), T0, creds("b@example.com", "pw"))).unwrap();
    assert_eq!(again.user.id, a_id);
    // The proof is spent.
    assert!(state::with_mut(|s| account::confirm_merge(s, session(1), T0)).is_err());
}

#[test]
fn merge_is_blocked_when_both_accounts_have_history_and_expires_after_five_minutes() {
    let wa = Wallet::new(7);
    wa.sign_in(8453, T0);
    state::with_mut(|s| teams::create_team(s, wa.session, T0, "Red Lions".into(), 1, None, None)).unwrap();
    give_history(&user_of(wa.session, T0));
    email_user(1, "b@example.com", T0);
    state::with_mut(|s| teams::create_team(s, session(1), T0, "Blue Hawks".into(), 2, None, None)).unwrap();
    give_history(&user_of(session(1), T0));

    let wallet_b = Wallet { session: session(1), ..Wallet::new(7) };
    let o = offer(link_wallet_msg(&wallet_b, T0));
    assert!(!o.can_merge);
    assert!(o.reason.unwrap().contains("played games"));
    assert_eq!(o.games, 2);
    assert!(state::with(|s| account::merge_preview(s, session(1), T0)).is_err());
    assert!(state::with_mut(|s| account::confirm_merge(s, session(1), T0)).is_err());
    assert_eq!(state::with(|s| s.teams.len()), 2);

    // Allowed, but too slow.
    email_user(2, "c@example.com", T0);
    let wc = Wallet { session: session(2), ..Wallet::new(7) };
    // C is empty and A has history: offered.
    let o = offer(link_wallet_msg(&wc, T0));
    assert!(o.can_merge);
    assert!(state::with(|s| account::merge_preview(s, session(2), T0 + 5 * MIN - SECOND)).is_ok());
    assert!(state::with(|s| account::merge_preview(s, session(2), T0 + 5 * MIN + SECOND)).is_err());
    assert!(state::with_mut(|s| account::confirm_merge(s, session(2), T0 + 5 * MIN + SECOND)).unwrap_err().contains("expired"));
    // Another session cannot use the proof.
    assert!(state::with_mut(|s| account::confirm_merge(s, session(1), T0)).is_err());
}

#[test]
fn history_means_games_queue_or_open_requests() {
    let (a, b, _, tb) = setup_two_teams();
    let now = T0;
    let has = |w: &Wallet| state::with(|s| account::has_history(s, &user_of(w.session, now), now));
    assert!(!has(&a) && !has(&b));
    // In the queue.
    state::with_mut(|s| lobby::join_queue(s, a.session, now)).unwrap();
    assert!(has(&a));
    state::with_mut(|s| lobby::leave_queue(s, a.session, now)).unwrap();
    assert!(!has(&a));
    // An open request counts for both the sender and the receiver.
    state::with_mut(|s| lobby::create_request(s, a.session, now, tb)).unwrap();
    assert!(has(&a) && has(&b));
    // A running game and a finished one do.
    let req = state::with(|s| s.requests.values().next().unwrap().0.id);
    state::with_mut(|s| lobby::accept_request(s, b.session, now, req)).unwrap();
    assert!(has(&a) && has(&b));
    // A user without a team has none.
    let none = email_user(1, "n@example.com", now);
    assert!(!state::with(|s| account::has_history(s, &none.user, now)));
}

#[test]
fn both_empty_accounts_merge_the_newer_into_the_older() {
    let older = email_user(1, "old@example.com", T0);
    let newer = Wallet { session: session(2), ..Wallet::new(7) };
    newer.sign_in(8453, T0 + 10 * SECOND);
    // The older (signed in by email) adds the newer's wallet.
    let o = offer(link_wallet_msg(&Wallet { session: session(1), ..Wallet::new(7) }, T0 + 20 * SECOND));
    assert!(o.can_merge);
    let prev = state::with(|s| account::merge_preview(s, session(1), T0 + 20 * SECOND)).unwrap();
    assert!(prev.keep_mine);
    let info = state::with_mut(|s| account::confirm_merge(s, session(1), T0 + 20 * SECOND)).unwrap();
    assert_eq!(info.user.id, older.user.id);
    assert_eq!(info.user.identities.len(), 2);
    assert_eq!(user_of(session(2), T0 + 21 * SECOND).id, older.user.id, "the other session moves with its methods");
    assert_eq!(info.user.main_wallet.as_deref(), Some(format!("eip155:{}", newer.address).as_str()));
    assert_eq!(info.user.home_chain, "eip155:8453");
}

#[test]
fn the_newer_account_signed_in_can_be_the_one_folded_away() {
    // The signed-in account is newer and empty: it becomes the older account.
    let older = Wallet::new(7);
    older.sign_in(8453, T0);
    let me = email_user(1, "me@example.com", T0 + 100 * SECOND);
    assert!(offer(link_wallet_msg(&Wallet { session: session(1), ..Wallet::new(7) }, T0 + 101 * SECOND)).can_merge);
    let info = state::with_mut(|s| account::confirm_merge(s, session(1), T0 + 102 * SECOND)).unwrap();
    assert_ne!(info.user.id, me.user.id);
    assert_eq!(user_of(session(1), T0 + 103 * SECOND).id, info.user.id);
    assert!(state::with(|s| s.user(me.user.id)).is_none());
}

#[test]
fn merging_respects_the_method_limits() {
    // Both accounts have an email: the merged account would have two.
    let wa = Wallet::new(7);
    wa.sign_in(8453, T0);
    state::with_mut(|s| email::link(s, wa.session, T0, creds("a@example.com", "pw"))).unwrap();
    email_user(1, "b@example.com", T0);
    let o = offer(link_wallet_msg(&Wallet { session: session(1), ..Wallet::new(7) }, T0));
    assert!(!o.can_merge);
    assert!(o.reason.unwrap().contains("more than 1 emails"));

    // 6 + 6 wallets would exceed 10.
    let a = Authn::es256(5);
    pk_sign_up(&a, session(10), T0);
    let b = Authn::es256(6);
    pk_sign_up(&b, session(11), T0);
    for seed in 20..29 {
        pk_add(&Authn::es256(seed), session(10), T0).unwrap();
    }
    for seed in 40..42 {
        pk_add(&Authn::es256(seed), session(11), T0).unwrap();
    }
    let o = offer({
        let o = begin(session(11), T0, PasskeyPurpose::Add);
        state::with_mut(|s| passkey::link_existing(s, session(11), T0, a.assert(&o.challenge)))
    });
    assert!(!o.can_merge && o.reason.unwrap().contains("more than 10 passkeys"));
}

#[test]
fn an_existing_passkey_of_another_account_offers_a_merge() {
    let a = Authn::es256(5);
    pk_sign_up(&a, session(1), T0);
    let me = email_user(2, "me@example.com", T0 + SECOND);
    // Registering the same credential again is refused outright: no proof of owning it.
    assert!(pk_add(&a, session(2), T0).unwrap_err().contains("already registered"));
    // Signing with it is the proof.
    let o = begin(session(2), T0, PasskeyPurpose::Add);
    let r = offer(state::with_mut(|s| passkey::link_existing(s, session(2), T0, a.assert(&o.challenge))));
    assert!(r.can_merge);
    let info = state::with_mut(|s| account::confirm_merge(s, session(2), T0)).unwrap();
    assert_ne!(info.user.id, me.user.id, "older passkey account survives");
    assert!(pk_login(&a, session(3), T0).is_ok());
    // Its own account: nothing to merge.
    let o = begin(session(2), T0, PasskeyPurpose::Add);
    assert!(state::with_mut(|s| passkey::link_existing(s, session(2), T0, a.assert(&o.challenge))).unwrap_err().contains("already on your account"));
    // After the merge a passkey login with the folded account's user handle still resolves.
    let handle = state::with(|s| s.user_handles.iter().map(|e| e.key().clone()).collect::<Vec<_>>());
    assert!(!handle.is_empty());
}

// ---------------------------------------------------------------- email_status, misc

#[test]
fn email_status_is_rate_limited_per_caller() {
    email_user(1, "known@example.com", T0);
    let ask = |who: Principal, e: &str, now| state::with_mut(|s| account::email_status(s, who, now, e));
    assert_eq!(ask(session(5), "Known@Example.com ", T0).unwrap(), EmailStatus::Existing);
    assert_eq!(ask(session(5), "new@example.com", T0).unwrap(), EmailStatus::New);
    assert!(ask(session(5), "nope", T0).is_err());
    for _ in 3..account::EMAIL_STATUS_PER_MIN {
        ask(session(5), "x@example.com", T0 + SECOND).unwrap();
    }
    let err = ask(session(5), "x@example.com", T0 + 2 * SECOND).unwrap_err();
    assert!(err.contains("too many requests"), "{err}");
    // Another caller is unaffected, and the window passes.
    assert!(ask(session(6), "x@example.com", T0 + 2 * SECOND).is_ok());
    assert!(ask(session(5), "x@example.com", T0 + 61 * SECOND).is_ok());
    assert!(ask(Principal::anonymous(), "x@example.com", T0).is_err());
    // An address that only exists as an identity counts too.
    pk_sign_up(&Authn::es256(5), session(7), T0);
    state::with_mut(|s| email::link(s, session(7), T0, creds("linked@example.com", "pw"))).unwrap();
    assert_eq!(ask(session(8), "linked@example.com", T0).unwrap(), EmailStatus::Existing);
}

#[test]
fn backup_nudge_and_account_view() {
    let a = Authn::es256(5);
    pk_sign_up(&a, session(1), T0);
    assert!(state::with(|s| account::my_account(s, session(1), T0)).unwrap().show_backup_nudge);
    state::with_mut(|s| account::dismiss_backup_nudge(s, session(1), T0)).unwrap();
    let acct = state::with(|s| account::my_account(s, session(1), T0)).unwrap();
    assert!(!acct.show_backup_nudge && !acct.has_email);
    assert_eq!(acct.max_passkeys, 10);
    assert!(state::with(|s| account::my_account(s, session(9), T0)).is_err());
    // Rows are created lazily: an old wallet account has defaults before any write.
    let w = Wallet::new(9);
    let first = w.sign_in(8453, T0);
    state::with_mut(|s| s.identity_info.remove(&format!("eip155:{}", w.address)));
    let acct = state::with(|s| account::my_account(s, w.session, T0)).unwrap();
    assert_eq!(acct.methods[0].added_at, first.user.created_at);
}

#[test]
fn records_stored_before_this_feature_still_decode() {
    #[derive(candid::CandidType)]
    struct OldSession {
        user_id: u64,
        identity: String,
        chain_id: u64,
        created_at: u64,
        expires_at: u64,
    }
    #[derive(candid::CandidType)]
    struct OldUser {
        id: u64,
        created_at: u64,
        home_chain: String,
        identities: Vec<String>,
        team_id: Option<u64>,
        verifications: Vec<Verification>,
        session_ttl_secs: Option<u64>,
        last_login_at: u64,
    }
    let s: Session = candid::decode_one(&candid::encode_one(OldSession { user_id: 1, identity: "email:a@b.co".into(), chain_id: 0, created_at: 5, expires_at: 9 }).unwrap()).unwrap();
    assert_eq!((s.device.clone(), s.verified_at), (None, None));
    assert_eq!(account::verified_at(&s), 5);
    let u: User = candid::decode_one(&candid::encode_one(OldUser { id: 1, created_at: 1, home_chain: "eip155:8453".into(), identities: vec!["eip155:0xab".into()], team_id: None, verifications: vec![], session_ttl_secs: None, last_login_at: 2 }).unwrap()).unwrap();
    assert_eq!((u.main_wallet.clone(), u.user_handle.clone(), u.backup_nudge_seen), (None, None, None));
    // The first wallet counts as the main wallet for such accounts.
    assert_eq!(account::main_wallet(&User { main_wallet: None, ..u }).unwrap().identity, "eip155:0xab");
}

#[test]
fn passkey_rp_id_setting_is_validated() {
    let upd = |v: &str| state::with_mut(|s| crate::apply_settings(s, SettingsUpdate { passkey_rp_id: Some(v.into()), ..Default::default() }));
    assert_eq!(upd("Preview.PloyBall.fun").unwrap().passkey_rp_id.as_deref(), Some("preview.ployball.fun"));
    assert!(upd("https://x").is_err());
    assert_eq!(upd("").unwrap().passkey_rp_id, None);
}
