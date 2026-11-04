//! The `init_args` in icp.yaml must decode as the canister's `opt InitArgs`.
//!
//! icp-cli encodes the text argument without the .did types, so a `vec` of
//! records takes its element type from the FIRST element. If a later record
//! has a field the first one lacks (or a different type for it), the bytes
//! no longer match and `post_upgrade` traps ("Fail to decode argument 0"),
//! which broke every preview deploy after Solana was added to `chains`.
//! This test encodes the arguments the same way and decodes them.

use candid::Decode;
use ployball_backend::types::InitArgs;

fn backend_args() -> Vec<(String, String)> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../icp.yaml");
    let yaml: serde_yaml::Value = serde_yaml::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut out = vec![("default".to_string(), yaml["canisters"][0]["init_args"].as_str().unwrap().to_string())];
    for env in yaml["environments"].as_sequence().unwrap() {
        if let Some(arg) = env["init_args"]["backend"].as_str() {
            out.push((env["name"].as_str().unwrap().to_string(), arg.to_string()));
        }
    }
    out
}

#[test]
fn icp_yaml_init_args_decode_without_types() {
    let args = backend_args();
    assert!(args.len() >= 3, "expected the default, preview and production args");
    for (env, text) in args {
        let bytes = candid_parser::parse_idl_args(&text)
            .unwrap_or_else(|e| panic!("{env}: init_args do not parse: {e}"))
            .to_bytes()
            .unwrap_or_else(|e| panic!("{env}: init_args do not encode: {e}"));
        let decoded = Decode!(&bytes, Option<InitArgs>).unwrap_or_else(|e| panic!("{env}: init_args do not decode: {e}"));
        if let Some(chains) = decoded.and_then(|a| a.settings).and_then(|s| s.chains) {
            for c in &chains {
                assert_eq!(c.caip2.is_some(), c.chain_id == 0, "{env}: {} must set caip2 only when chain_id is 0", c.name);
            }
        }
    }
}
