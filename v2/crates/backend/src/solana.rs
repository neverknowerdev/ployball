//! Sign In With Solana: base58 keys and signatures, and ed25519 verification of
//! the sign-in message. The message follows the SIWS text format (CAIP-122,
//! the same shape as EIP-4361) that Phantom and the Solana wallet standard use
//! for `signIn`, so a wallet can also build it from fields. See
//! <https://github.com/phantom/sign-in-with-solana>.

use ed25519_dalek::{Signature, VerifyingKey};

const ALPHABET: &[u8; 58] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

pub fn b58_decode(s: &str) -> Option<Vec<u8>> {
    let mut bytes: Vec<u8> = Vec::new();
    for c in s.bytes() {
        let mut carry = ALPHABET.iter().position(|&a| a == c)? as u32;
        for b in bytes.iter_mut() {
            carry += (*b as u32) * 58;
            *b = (carry & 0xff) as u8;
            carry >>= 8;
        }
        while carry > 0 {
            bytes.push((carry & 0xff) as u8);
            carry >>= 8;
        }
    }
    let zeros = s.bytes().take_while(|&c| c == b'1').count();
    bytes.extend(std::iter::repeat_n(0, zeros));
    bytes.reverse();
    Some(bytes)
}

pub fn b58_encode(data: &[u8]) -> String {
    let mut digits: Vec<u8> = Vec::new();
    for &byte in data {
        let mut carry = byte as u32;
        for d in digits.iter_mut() {
            carry += (*d as u32) << 8;
            *d = (carry % 58) as u8;
            carry /= 58;
        }
        while carry > 0 {
            digits.push((carry % 58) as u8);
            carry /= 58;
        }
    }
    let zeros = data.iter().take_while(|&&b| b == 0).count();
    let mut out = String::new();
    out.extend(std::iter::repeat_n('1', zeros));
    out.extend(digits.iter().rev().map(|&d| ALPHABET[d as usize] as char));
    out
}

/// Parses a base58 public key: exactly 32 bytes that form a valid ed25519 point.
pub fn parse_address(address: &str) -> Result<[u8; 32], String> {
    let raw = b58_decode(address.trim()).ok_or("address is not base58")?;
    let key: [u8; 32] = raw.try_into().map_err(|_| "a Solana address is 32 bytes")?;
    VerifyingKey::from_bytes(&key).map_err(|_| "not a valid Solana public key")?;
    Ok(key)
}

/// The canonical base58 form of `address`.
pub fn normalize_address(address: &str) -> Result<String, String> {
    parse_address(address).map(|k| b58_encode(&k))
}

/// A Solana signature, as base58 or (0x-)hex: 64 bytes.
pub fn parse_signature(sig: &str) -> Option<[u8; 64]> {
    let sig = sig.trim();
    let hex_part = sig.strip_prefix("0x").unwrap_or(sig);
    let raw = if hex_part.len() == 128 && hex_part.bytes().all(|c| c.is_ascii_hexdigit()) { hex::decode(hex_part).ok()? } else { b58_decode(sig)? };
    raw.try_into().ok()
}

/// The CAIP-2 reference as the cluster name wallets put in `Chain ID:`.
pub fn cluster_name(reference: &str) -> &str {
    match reference {
        crate::types::SOLANA_MAINNET => "mainnet",
        crate::types::SOLANA_DEVNET => "devnet",
        other => other,
    }
}

/// Verifies an ed25519 `signature` by the base58 `address` over the UTF-8 bytes of `message`.
pub fn verify(address: &str, message: &str, signature: &str) -> bool {
    let (Ok(key), Some(sig)) = (parse_address(address), parse_signature(signature)) else {
        return false;
    };
    let Ok(key) = VerifyingKey::from_bytes(&key) else {
        return false;
    };
    // Strict: rejects malleable encodings.
    key.verify_strict(message.as_bytes(), &Signature::from_bytes(&sig)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::SigningKey;

    #[test]
    fn base58_round_trips_and_keeps_leading_zeros() {
        // Well-known vectors.
        assert_eq!(b58_encode(b"hello world"), "StV1DL6CwTryKyV");
        assert_eq!(b58_decode("StV1DL6CwTryKyV").unwrap(), b"hello world");
        assert_eq!(b58_encode(&[0, 0, 1]), "112");
        assert_eq!(b58_decode("112").unwrap(), vec![0, 0, 1]);
        assert_eq!(b58_encode(&[]), "");
        assert!(b58_decode("0OIl").is_none());
        // The system program address is 32 zero bytes.
        assert_eq!(b58_encode(&[0; 32]), "11111111111111111111111111111111");
    }

    #[test]
    fn verifies_an_ed25519_signature_in_base58_and_hex() {
        let sk = SigningKey::from_bytes(&[7; 32]);
        let address = b58_encode(sk.verifying_key().as_bytes());
        assert_eq!(parse_address(&address).unwrap(), *sk.verifying_key().as_bytes());
        let message = "ployball.fun wants you to sign in with your Solana account:\nhello";
        use ed25519_dalek::Signer;
        let sig = sk.sign(message.as_bytes()).to_bytes();
        assert!(verify(&address, message, &b58_encode(&sig)));
        assert!(verify(&address, message, &hex::encode(sig)));
        assert!(!verify(&address, "other", &b58_encode(&sig)));
        let other = b58_encode(SigningKey::from_bytes(&[8; 32]).verifying_key().as_bytes());
        assert!(!verify(&other, message, &b58_encode(&sig)));
        assert!(!verify(&address, message, "not a signature"));
    }

    #[test]
    fn rejects_bad_addresses() {
        assert!(parse_address("abc").is_err());
        assert!(parse_address("11111111111111111111111111111111111111111111111").is_err());
    }
}
