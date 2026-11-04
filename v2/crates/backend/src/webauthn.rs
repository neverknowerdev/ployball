//! WebAuthn (passkey) verification, pure Rust and free of IC calls.
//!
//! The browser runs the ceremony; this module only checks what comes back:
//! `clientDataJSON` (type, challenge, origin), `authenticatorData` (RP id
//! hash, user-present and user-verified flags, counter) and the signature
//! with the stored COSE key. Attestation is not checked (`attestation:
//! "none"`). Supported algorithms: ES256 (-7), EdDSA (-8), RS256 (-257, verify
//! only).

use p256::ecdsa::signature::hazmat::PrehashVerifier;
use serde::Deserialize;
use sha2::{Digest, Sha256};

pub const ALG_ES256: i32 = -7;
pub const ALG_EDDSA: i32 = -8;
pub const ALG_RS256: i32 = -257;

const FLAG_UP: u8 = 0x01;
const FLAG_UV: u8 = 0x04;
const FLAG_BE: u8 = 0x08;
const FLAG_AT: u8 = 0x40;

// ---------------------------------------------------------------- base64url

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// Base64url without padding.
pub fn b64url(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..=chunk.len() {
            out.push(B64[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    out
}

/// Decodes base64url (padding tolerated); `None` on any other character.
pub fn b64url_decode(text: &str) -> Option<Vec<u8>> {
    let text = text.trim_end_matches('=');
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0);
    for c in text.bytes() {
        let v = B64.iter().position(|b| *b == c)? as u32;
        acc = acc << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    // Leftover bits must be zero padding, and a lone sextet is not a byte.
    if bits >= 6 || acc != 0 {
        return None;
    }
    Some(out)
}

// ---------------------------------------------------------------- CBOR (subset)

#[derive(Debug, Clone, PartialEq)]
enum Cbor {
    Int(i64),
    Bytes(Vec<u8>),
    Text(String),
    Array(Vec<Cbor>),
    Map(Vec<(Cbor, Cbor)>),
    Other,
}

const MAX_DEPTH: usize = 8;

/// Parses one CBOR item from the front of `data`; returns it and the bytes used.
fn cbor_item(data: &[u8], depth: usize) -> Option<(Cbor, usize)> {
    if depth > MAX_DEPTH {
        return None;
    }
    let first = *data.first()?;
    let (major, info) = (first >> 5, first & 31);
    let mut pos = 1;
    let arg: u64 = match info {
        0..=23 => info as u64,
        24..=27 => {
            let n = 1usize << (info - 24);
            let bytes = data.get(1..1 + n)?;
            pos += n;
            bytes.iter().fold(0u64, |a, b| a << 8 | *b as u64)
        }
        _ => return None, // indefinite lengths are not used by WebAuthn
    };
    let take = |pos: usize, len: u64| -> Option<(&[u8], usize)> {
        let len = usize::try_from(len).ok()?;
        let end = pos.checked_add(len)?;
        Some((data.get(pos..end)?, end))
    };
    match major {
        0 => Some((Cbor::Int(i64::try_from(arg).ok()?), pos)),
        1 => Some((Cbor::Int(-1 - i64::try_from(arg).ok()?), pos)),
        2 => take(pos, arg).map(|(b, end)| (Cbor::Bytes(b.to_vec()), end)),
        3 => {
            let (b, end) = take(pos, arg)?;
            Some((Cbor::Text(String::from_utf8(b.to_vec()).ok()?), end))
        }
        4 | 5 => {
            // Every item takes at least one byte: bound the allocation.
            if arg > data.len() as u64 {
                return None;
            }
            let count = arg as usize;
            let mut items = Vec::new();
            for _ in 0..if major == 5 { count * 2 } else { count } {
                let (item, used) = cbor_item(&data[pos..], depth + 1)?;
                pos += used;
                items.push(item);
            }
            if major == 4 {
                Some((Cbor::Array(items), pos))
            } else {
                let mut it = items.into_iter();
                let mut pairs = vec![];
                while let (Some(k), Some(v)) = (it.next(), it.next()) {
                    pairs.push((k, v));
                }
                Some((Cbor::Map(pairs), pos))
            }
        }
        6 => {
            let (item, used) = cbor_item(&data[pos..], depth + 1)?;
            Some((item, pos + used))
        }
        7 => Some((Cbor::Other, pos)),
        _ => None,
    }
}

impl Cbor {
    fn get_int(&self, key: i64) -> Option<&Cbor> {
        match self {
            Cbor::Map(m) => m.iter().find(|(k, _)| *k == Cbor::Int(key)).map(|(_, v)| v),
            _ => None,
        }
    }
    fn get_text(&self, key: &str) -> Option<&Cbor> {
        match self {
            Cbor::Map(m) => m.iter().find(|(k, _)| matches!(k, Cbor::Text(t) if t == key)).map(|(_, v)| v),
            _ => None,
        }
    }
    fn int(&self) -> Option<i64> {
        match self {
            Cbor::Int(i) => Some(*i),
            _ => None,
        }
    }
    fn bytes(&self) -> Option<&[u8]> {
        match self {
            Cbor::Bytes(b) => Some(b),
            _ => None,
        }
    }
}

// ---------------------------------------------------------------- client data & authenticator data

#[derive(Deserialize)]
struct ClientData {
    #[serde(rename = "type")]
    kind: String,
    challenge: String,
    origin: String,
}

/// What the canister needs from `clientDataJSON`, checked for the ceremony type.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedClientData {
    pub challenge: Vec<u8>,
    pub origin: String,
}

pub fn parse_client_data(json: &[u8], expected_type: &str) -> Result<ParsedClientData, String> {
    if json.len() > 4096 {
        return Err("passkey client data is too large".into());
    }
    let cd: ClientData = serde_json::from_slice(json).map_err(|_| "invalid passkey client data".to_string())?;
    if cd.kind != expected_type {
        return Err("passkey response has the wrong type".into());
    }
    let challenge = b64url_decode(&cd.challenge).ok_or("invalid passkey challenge")?;
    Ok(ParsedClientData { challenge, origin: cd.origin })
}

#[derive(Debug, Clone, PartialEq)]
pub struct AuthData {
    pub rp_id_hash: [u8; 32],
    pub flags: u8,
    pub counter: u32,
    pub backup_eligible: bool,
    /// Attested credential data, present in registrations.
    pub credential: Option<AttestedCredential>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct AttestedCredential {
    pub aaguid: Vec<u8>,
    pub credential_id: Vec<u8>,
    /// COSE_Key bytes as sent by the authenticator.
    pub cose_key: Vec<u8>,
}

pub fn parse_auth_data(data: &[u8]) -> Result<AuthData, String> {
    const BAD: &str = "invalid authenticator data";
    if data.len() < 37 {
        return Err(BAD.into());
    }
    let flags = data[32];
    let mut a = AuthData {
        rp_id_hash: data[..32].try_into().expect("32 bytes"),
        flags,
        counter: u32::from_be_bytes(data[33..37].try_into().expect("4 bytes")),
        backup_eligible: flags & FLAG_BE != 0,
        credential: None,
    };
    if flags & FLAG_AT != 0 {
        let rest = &data[37..];
        if rest.len() < 18 {
            return Err(BAD.into());
        }
        let id_len = u16::from_be_bytes([rest[16], rest[17]]) as usize;
        if id_len == 0 || id_len > 1023 {
            return Err(BAD.into());
        }
        let id_end = 18 + id_len;
        let credential_id = rest.get(18..id_end).ok_or(BAD)?.to_vec();
        let (_, used) = cbor_item(&rest[id_end..], 0).ok_or(BAD)?;
        a.credential = Some(AttestedCredential { aaguid: rest[..16].to_vec(), credential_id, cose_key: rest[id_end..id_end + used].to_vec() });
    }
    Ok(a)
}

/// Requires user presence and user verification (Face ID, fingerprint or PIN).
pub fn require_user_verified(flags: u8) -> Result<(), String> {
    if flags & FLAG_UP == 0 {
        return Err("passkey: user presence is required".into());
    }
    if flags & FLAG_UV == 0 {
        return Err("passkey: user verification (Face ID, fingerprint or PIN) is required".into());
    }
    Ok(())
}

pub fn rp_id_hash(rp_id: &str) -> [u8; 32] {
    Sha256::digest(rp_id.as_bytes()).into()
}

// ---------------------------------------------------------------- origins

/// Splits an origin like `https://play.ployball.fun:443` into its host (no port).
/// Only `https`, plus `http` for localhost, are accepted.
pub fn origin_host(origin: &str) -> Result<&str, String> {
    let (scheme, rest) = origin.split_once("://").ok_or("invalid origin")?;
    if rest.is_empty() || rest.contains(['/', '?', '#', '@']) {
        return Err("invalid origin".into());
    }
    let host = rest.split(':').next().unwrap_or(rest);
    let local = matches!(host, "localhost" | "127.0.0.1");
    match scheme {
        "https" => {}
        "http" if local => {}
        _ => return Err("passkeys need an https origin".into()),
    }
    Ok(host)
}

/// True when `host` is `rp_id` or one of its subdomains.
pub fn host_in_rp(host: &str, rp_id: &str) -> bool {
    host == rp_id || host.strip_suffix(rp_id).is_some_and(|p| p.ends_with('.'))
}

/// The origin check shared by registration and assertion. With a non-empty
/// `allowed_domains` the origin must be exactly one of them (`https://<d>`,
/// or `http://<d>` for localhost); an empty list (local and staging) accepts
/// any https origin, as SIWE does. Returns the origin's host.
pub fn check_origin<'a>(origin: &'a str, allowed_domains: &[String]) -> Result<&'a str, String> {
    let host = origin_host(origin)?;
    if !allowed_domains.is_empty() {
        let ok = allowed_domains.iter().any(|d| {
            let d = d.trim().to_ascii_lowercase();
            origin.eq_ignore_ascii_case(&format!("https://{d}")) || (matches!(origin_host(&format!("http://{d}")), Ok("localhost" | "127.0.0.1")) && origin.eq_ignore_ascii_case(&format!("http://{d}")))
        });
        if !ok {
            return Err(format!("origin {origin} is not allowed"));
        }
    }
    Ok(host)
}

// ---------------------------------------------------------------- registration

#[derive(Debug, Clone, PartialEq)]
pub struct Verified {
    pub credential_id: Vec<u8>,
    pub cose_key: Vec<u8>,
    pub alg: i32,
    pub aaguid: Vec<u8>,
    pub backup_eligible: bool,
    pub counter: u32,
    pub rp_id: String,
    pub origin_host: String,
}

/// Checks a `navigator.credentials.create()` result. `challenge` is the one
/// the canister issued; `configured_rp_id` the environment's RP id, or `None`
/// to use the origin's host.
pub fn verify_registration(
    client_data_json: &[u8],
    attestation_object: &[u8],
    raw_id: &[u8],
    challenge: &[u8],
    allowed_domains: &[String],
    configured_rp_id: Option<&str>,
) -> Result<Verified, String> {
    let cd = parse_client_data(client_data_json, "webauthn.create")?;
    if cd.challenge != challenge {
        return Err("passkey challenge does not match".into());
    }
    let host = check_origin(&cd.origin, allowed_domains)?.to_string();
    let rp_id = match configured_rp_id {
        Some(rp) => {
            if !host_in_rp(&host, rp) {
                return Err(format!("origin {} is not under the passkey domain {rp}", cd.origin));
            }
            rp.to_string()
        }
        None => host.clone(),
    };
    if attestation_object.len() > 16 * 1024 {
        return Err("attestation is too large".into());
    }
    let (att, used) = cbor_item(attestation_object, 0).ok_or("invalid attestation object")?;
    if used != attestation_object.len() {
        return Err("invalid attestation object".into());
    }
    let auth_bytes = att.get_text("authData").and_then(Cbor::bytes).ok_or("attestation has no authenticator data")?;
    let ad = parse_auth_data(auth_bytes)?;
    if ad.rp_id_hash != rp_id_hash(&rp_id) {
        return Err("passkey was made for a different site".into());
    }
    require_user_verified(ad.flags)?;
    let cred = ad.credential.ok_or("attestation has no credential")?;
    if cred.credential_id != raw_id {
        return Err("credential id does not match".into());
    }
    let alg = check_cose_key(&cred.cose_key)?;
    Ok(Verified { credential_id: cred.credential_id, cose_key: cred.cose_key, alg, aaguid: cred.aaguid, backup_eligible: ad.backup_eligible, counter: ad.counter, rp_id, origin_host: host })
}

/// Parses a COSE key and returns its algorithm if it is a supported, valid key.
pub fn check_cose_key(cose: &[u8]) -> Result<i32, String> {
    let key = parse_cose(cose)?;
    key.validate()?;
    Ok(key.alg())
}

// ---------------------------------------------------------------- keys

enum PublicKey {
    Es256([u8; 65]),
    EdDsa([u8; 32]),
    Rs256(Vec<u8>, Vec<u8>),
}

fn parse_cose(cose: &[u8]) -> Result<PublicKey, String> {
    const BAD: &str = "unsupported or invalid passkey key";
    let (map, used) = cbor_item(cose, 0).ok_or(BAD)?;
    if used != cose.len() {
        return Err(BAD.into());
    }
    let kty = map.get_int(1).and_then(Cbor::int).ok_or(BAD)?;
    let alg = map.get_int(3).and_then(Cbor::int).ok_or(BAD)?;
    match (kty, alg) {
        (2, -7) => {
            let crv = map.get_int(-1).and_then(Cbor::int).ok_or(BAD)?;
            let x = map.get_int(-2).and_then(Cbor::bytes).ok_or(BAD)?;
            let y = map.get_int(-3).and_then(Cbor::bytes).ok_or(BAD)?;
            if crv != 1 || x.len() != 32 || y.len() != 32 {
                return Err(BAD.into());
            }
            let mut sec1 = [4u8; 65];
            sec1[1..33].copy_from_slice(x);
            sec1[33..].copy_from_slice(y);
            Ok(PublicKey::Es256(sec1))
        }
        (1, -8) => {
            let crv = map.get_int(-1).and_then(Cbor::int).ok_or(BAD)?;
            let x = map.get_int(-2).and_then(Cbor::bytes).ok_or(BAD)?;
            if crv != 6 || x.len() != 32 {
                return Err(BAD.into());
            }
            Ok(PublicKey::EdDsa(x.try_into().expect("32 bytes")))
        }
        (3, -257) => {
            let n = map.get_int(-1).and_then(Cbor::bytes).ok_or(BAD)?;
            let e = map.get_int(-2).and_then(Cbor::bytes).ok_or(BAD)?;
            if !(128..=512).contains(&n.len()) || e.is_empty() || e.len() > 8 {
                return Err(BAD.into());
            }
            Ok(PublicKey::Rs256(n.to_vec(), e.to_vec()))
        }
        _ => Err(BAD.into()),
    }
}

impl PublicKey {
    fn alg(&self) -> i32 {
        match self {
            PublicKey::Es256(_) => ALG_ES256,
            PublicKey::EdDsa(_) => ALG_EDDSA,
            PublicKey::Rs256(..) => ALG_RS256,
        }
    }

    /// Fails if the key material is not a valid point or modulus.
    fn validate(&self) -> Result<(), String> {
        const BAD: &str = "invalid passkey key";
        match self {
            PublicKey::Es256(sec1) => p256::ecdsa::VerifyingKey::from_sec1_bytes(sec1).map(|_| ()).map_err(|_| BAD.to_string()),
            PublicKey::EdDsa(x) => ed25519_dalek::VerifyingKey::from_bytes(x).map(|_| ()).map_err(|_| BAD.to_string()),
            PublicKey::Rs256(n, e) => rsa_key(n, e).map(|_| ()).ok_or_else(|| BAD.to_string()),
        }
    }

    /// Verifies `sig` over `msg`. ES256 signatures are DER (as WebAuthn sends them).
    fn verify(&self, msg: &[u8], sig: &[u8]) -> Result<(), String> {
        const FAIL: &str = "passkey signature is invalid";
        match self {
            PublicKey::Es256(sec1) => {
                let key = p256::ecdsa::VerifyingKey::from_sec1_bytes(sec1).map_err(|_| FAIL)?;
                let sig = p256::ecdsa::Signature::from_der(sig).map_err(|_| FAIL)?;
                key.verify_prehash(&Sha256::digest(msg), &sig).map_err(|_| FAIL.to_string())
            }
            PublicKey::EdDsa(x) => {
                let key = ed25519_dalek::VerifyingKey::from_bytes(x).map_err(|_| FAIL)?;
                let sig = ed25519_dalek::Signature::from_slice(sig).map_err(|_| FAIL)?;
                key.verify_strict(msg, &sig).map_err(|_| FAIL.to_string())
            }
            PublicKey::Rs256(n, e) => {
                use rsa::signature::Verifier;
                let key = rsa::pkcs1v15::VerifyingKey::<sha2_010::Sha256>::new(rsa_key(n, e).ok_or(FAIL)?);
                let sig = rsa::pkcs1v15::Signature::try_from(sig).map_err(|_| FAIL)?;
                key.verify(msg, &sig).map_err(|_| FAIL.to_string())
            }
        }
    }
}

fn rsa_key(n: &[u8], e: &[u8]) -> Option<rsa::RsaPublicKey> {
    rsa::RsaPublicKey::new(rsa::BigUint::from_bytes_be(n), rsa::BigUint::from_bytes_be(e)).ok()
}

// ---------------------------------------------------------------- assertion

#[derive(Debug, Clone, PartialEq)]
pub struct Asserted {
    pub counter: u32,
    pub origin_host: String,
}

/// Checks a `navigator.credentials.get()` result against a stored credential.
/// Returns the new counter. The caller has already looked the credential up
/// by id; `find_challenge` checks (and consumes) the challenge in the client data.
#[allow(clippy::too_many_arguments)]
pub fn verify_assertion(
    client_data_json: &[u8],
    authenticator_data: &[u8],
    signature: &[u8],
    cose_key: &[u8],
    rp_id: &str,
    stored_counter: u32,
    allowed_domains: &[String],
    find_challenge: impl FnOnce(&[u8]) -> Result<(), String>,
) -> Result<Asserted, String> {
    let cd = parse_client_data(client_data_json, "webauthn.get")?;
    find_challenge(&cd.challenge)?;
    let host = check_origin(&cd.origin, allowed_domains)?.to_string();
    if !host_in_rp(&host, rp_id) {
        return Err("passkey was made for a different site".into());
    }
    if authenticator_data.len() > 1024 {
        return Err("invalid authenticator data".into());
    }
    let ad = parse_auth_data(authenticator_data)?;
    if ad.rp_id_hash != rp_id_hash(rp_id) {
        return Err("passkey was made for a different site".into());
    }
    require_user_verified(ad.flags)?;
    let key = parse_cose(cose_key)?;
    let mut msg = authenticator_data.to_vec();
    msg.extend_from_slice(&Sha256::digest(client_data_json));
    key.verify(&msg, signature)?;
    // A synced passkey always sends 0. Once a counter has counted, it must grow.
    if stored_counter > 0 && ad.counter <= stored_counter {
        return Err("passkey counter went backwards: this passkey may have been cloned".into());
    }
    Ok(Asserted { counter: ad.counter, origin_host: host })
}
