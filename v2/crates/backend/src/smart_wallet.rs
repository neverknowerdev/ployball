//! Smart-contract wallet signatures: ERC-1271 for deployed wallets and
//! ERC-6492 for wallets that are not deployed yet, checked with `eth_call`
//! through the EVM RPC canister (<https://github.com/dfinity/evm-rpc-canister>).
//!
//! The wallet signed the EIP-191 hash of the sign-in message with
//! `personal_sign`. We then ask the chain whether that wallet accepts the
//! signature:
//! - plain signature: call `isValidSignature(bytes32,bytes)` on the wallet and
//!   expect the magic value `0x1626ba7e` (ERC-1271);
//! - signature ending in the ERC-6492 magic suffix: run the reference
//!   `ValidateSigOffchain` contract (a "deployless" `eth_call` with no `to`),
//!   which deploys the wallet through its factory inside the call and answers
//!   `0x01` for a valid signature (ERC-6492).
//!
//! The RPC call sits behind [`EvmRpc`] so the encoding and decoding are tested
//! without a network.

use candid::{CandidType, Nat, Principal};
use serde::{Deserialize, Serialize};

pub const ERC1271_MAGIC: [u8; 4] = [0x16, 0x26, 0xba, 0x7e];
/// `isValidSignature(bytes32,bytes)`.
pub const ERC1271_SELECTOR: [u8; 4] = ERC1271_MAGIC;
/// ERC-6492 signature suffix: `0x6492` repeated 16 times.
pub const ERC6492_SUFFIX: [u8; 32] = [0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92, 0x64, 0x92];
/// Longest signature accepted (bytes); bounds the size of the RPC request.
pub const MAX_SIGNATURE_LEN: usize = 8 * 1024;

/// Init code of the ERC-6492 reference `ValidateSigOffchain` contract
/// (`constructor(address _signer, bytes32 _hash, bytes _signature)`; returns
/// one byte, 0x01 when the signature is valid). It is the
/// `UniversalSigValidator` plus the one-call wrapper from the ERC text
/// <https://eips.ethereum.org/EIPS/eip-6492>, compiled; this is the same
/// bytecode as `erc6492SignatureValidatorByteCode` in viem
/// <https://github.com/wevm/viem/blob/main/src/constants/contracts.ts>.
pub const ERC6492_VALIDATOR_INIT_CODE_HEX: &str = concat!(
    "608060405234801561001057600080fd5b5060405161069438038061069483398101604081905261002f9161051e565b",
    "600061003c848484610048565b9050806000526001601ff35b60007f6492649264926492649264926492649264926492",
    "6492649264926492649264926100748361040c565b036101e75760006060808480602001905181019061009291906105",
    "77565b60405192955090935091506000906001600160a01b038516906100b69085906105dd565b600060405180830381",
    "6000865af19150503d80600081146100f3576040519150601f19603f3d011682016040523d82523d6000602084013e61",
    "00f8565b606091505b50509050876001600160a01b03163b60000361016057806101605760405162461bcd60e51b8152",
    "60206004820152601e60248201527f5369676e617475726556616c696461746f723a206465706c6f796d656e74000060",
    "448201526064015b60405180910390fd5b604051630b135d3f60e11b808252906001600160a01b038a1690631626ba7e",
    "90610190908b9087906004016105f9565b602060405180830381865afa1580156101ad573d6000803e3d6000fd5b5050",
    "50506040513d601f19601f820116820180604052508101906101d19190610633565b6001600160e01b03191614945050",
    "505050610405565b6001600160a01b0384163b1561027a57604051630b135d3f60e11b808252906001600160a01b0386",
    "1690631626ba7e9061022790879087906004016105f9565b602060405180830381865afa158015610244573d6000803e",
    "3d6000fd5b505050506040513d601f19601f820116820180604052508101906102689190610633565b6001600160e01b",
    "031916149050610405565b81516041146102df5760405162461bcd60e51b815260206004820152603a60248201526000",
    "8051602061067483398151915260448201527f3a20696e76616c6964207369676e6174757265206c656e677468000000",
    "0000006064820152608401610157565b6102e7610425565b506020820151604080840151845185939260009185919081",
    "1061030c5761030c61065d565b016020015160f81c9050601b811480159061032b57508060ff16601c14155b1561038c",
    "5760405162461bcd60e51b815260206004820152603b602482015260008051602061067483398151915260448201527f",
    "3a20696e76616c6964207369676e617475726520762076616c756500000000006064820152608401610157565b604080",
    "51600081526020810180835289905260ff83169181019190915260608101849052608081018390526001600160a01b03",
    "89169060019060a0016020604051602081039080840390855afa1580156103ea573d6000803e3d6000fd5b5050506020",
    "60405103516001600160a01b0316149450505050505b9392505050565b600060208251101561041d57600080fd5b5080",
    "51015190565b60405180606001604052806003906020820280368337509192915050565b6001600160a01b0381168114",
    "61045857600080fd5b50565b634e487b7160e01b600052604160045260246000fd5b60005b8381101561048c57818101",
    "5183820152602001610474565b50506000910152565b600082601f8301126104a657600080fd5b81516001600160401b",
    "038111156104bf576104bf61045b565b604051601f8201601f19908116603f011681016001600160401b038111828210",
    "17156104ed576104ed61045b565b60405281815283820160200185101561050557600080fd5b61051682602083016020",
    "8701610471565b949350505050565b60008060006060848603121561053357600080fd5b835161053e81610443565b60",
    "20850151604086015191945092506001600160401b0381111561056157600080fd5b61056d86828701610495565b9150",
    "509250925092565b60008060006060848603121561058c57600080fd5b835161059781610443565b6020850151909350",
    "6001600160401b038111156105b357600080fd5b6105bf86828701610495565b60408601519093509050600160016040",
    "1b0381111561056157600080fd5b600082516105ef818460208701610471565b9190910192915050565b828152604060",
    "208201526000825180604084015261061e816060850160208701610471565b601f01601f191691909101606001939250",
    "5050565b60006020828403121561064557600080fd5b81516001600160e01b03198116811461040557600080fd5b634e",
    "487b7160e01b600052603260045260246000fdfe5369676e617475726556616c696461746f72237265636f7665725369",
    "676e6572"
);

// ---------------------------------------------------------------- ABI encoding

fn word_u64(n: u64) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[24..].copy_from_slice(&n.to_be_bytes());
    w
}

/// ABI tail of a `bytes` value: length word, then the data padded to 32 bytes.
fn push_bytes(out: &mut Vec<u8>, data: &[u8]) {
    out.extend_from_slice(&word_u64(data.len() as u64));
    out.extend_from_slice(data);
    out.resize(out.len() + (32 - data.len() % 32) % 32, 0);
}

/// Calldata of `isValidSignature(bytes32 hash, bytes signature)`.
pub fn encode_is_valid_signature(hash: &[u8; 32], signature: &[u8]) -> Vec<u8> {
    let mut out = ERC1271_SELECTOR.to_vec();
    out.extend_from_slice(hash);
    out.extend_from_slice(&word_u64(0x40));
    push_bytes(&mut out, signature);
    out
}

/// Constructor arguments `(address, bytes32, bytes)` of the 6492 validator.
pub fn encode_validator_args(wallet: &[u8; 20], hash: &[u8; 32], signature: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; 12];
    out.extend_from_slice(wallet);
    out.extend_from_slice(hash);
    out.extend_from_slice(&word_u64(0x60));
    push_bytes(&mut out, signature);
    out
}

/// The `eth_call` for one signature check: (`to`, calldata).
pub fn build_call(wallet: &[u8; 20], hash: &[u8; 32], signature: &[u8]) -> (Option<[u8; 20]>, Vec<u8>) {
    if signature.ends_with(&ERC6492_SUFFIX) {
        let mut data = hex::decode(ERC6492_VALIDATOR_INIT_CODE_HEX).expect("valid constant");
        data.extend(encode_validator_args(wallet, hash, signature));
        (None, data)
    } else {
        (Some(*wallet), encode_is_valid_signature(hash, signature))
    }
}

/// Reads the `eth_call` output of [`build_call`].
pub fn interpret(is_6492: bool, output: &[u8]) -> bool {
    if is_6492 {
        // The validator returns a single byte: 0x01 valid, 0x00 not.
        output == [1] || (output.len() == 32 && output[..31].iter().all(|&b| b == 0) && output[31] == 1)
    } else {
        // A `bytes4` return value is left-aligned in a 32-byte word.
        output.len() >= 32 && output[..4] == ERC1271_MAGIC
    }
}

/// Splits an ERC-6492 signature into (factory, factory calldata, inner signature).
/// Only used to sanity-check the shape before spending cycles on an RPC call.
pub fn parse_6492(signature: &[u8]) -> Option<([u8; 20], Vec<u8>, Vec<u8>)> {
    let body = signature.strip_suffix(&ERC6492_SUFFIX)?;
    let word = |at: usize| body.get(at..at + 32);
    let factory: [u8; 20] = word(0)?[12..].try_into().ok()?;
    let off = |at: usize| -> Option<usize> {
        let w = word(at)?;
        (w[..24].iter().all(|&b| b == 0)).then(|| u64::from_be_bytes(w[24..].try_into().unwrap()) as usize)
    };
    let bytes_at = |o: usize| -> Option<Vec<u8>> {
        let len = off(o)?;
        body.get(o + 32..o.checked_add(32)?.checked_add(len)?).map(<[u8]>::to_vec)
    };
    Some((factory, bytes_at(off(32)?)?, bytes_at(off(64)?)?))
}

// ---------------------------------------------------------------- the RPC seam

/// One read-only call against an EVM chain.
#[allow(async_fn_in_trait)]
pub trait EvmRpc {
    /// `eth_call` at the latest block. `to` is `None` for a deployless call.
    async fn eth_call(&self, chain: &str, to: Option<[u8; 20]>, data: Vec<u8>) -> Result<Vec<u8>, String>;
}

/// Asks the chain whether `wallet` accepts `signature` over `hash`.
pub async fn verify<R: EvmRpc>(rpc: &R, chain: &str, wallet: &[u8; 20], hash: &[u8; 32], signature: &[u8]) -> Result<bool, String> {
    if signature.is_empty() || signature.len() > MAX_SIGNATURE_LEN {
        return Err("signature has an unsupported length".into());
    }
    let is_6492 = signature.ends_with(&ERC6492_SUFFIX);
    if is_6492 && parse_6492(signature).is_none() {
        return Err("malformed ERC-6492 signature".into());
    }
    let (to, data) = build_call(wallet, hash, signature);
    let out = rpc.eth_call(chain, to, data).await?;
    Ok(interpret(is_6492, &out))
}

// ---------------------------------------------------------------- EVM RPC canister

/// The EVM RPC canister on the IC mainnet.
pub const EVM_RPC_CANISTER: &str = "7hfb6-caaaa-aaaar-qadga-cai";
/// Cycles attached to each call. The canister refunds what it does not use;
/// a call through three providers costs a few hundred million.
pub const CALL_CYCLES: u128 = 5_000_000_000;
/// The EVM RPC canister's built-in providers cover Base mainnet only.
pub const BASE_MAINNET: &str = "eip155:8453";

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub struct RpcApi {
    pub url: String,
    pub headers: Option<Vec<HttpHeader>>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub struct HttpHeader {
    pub value: String,
    pub name: String,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub struct CustomServices {
    #[serde(rename = "chainId")]
    pub chain_id: u64,
    pub services: Vec<RpcApi>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum L2MainnetService {
    Alchemy,
    Ankr,
    BlockPi,
    PublicNode,
    Llama,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum RpcServices {
    Custom(CustomServices),
    BaseMainnet(Option<Vec<L2MainnetService>>),
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub struct RpcConfig {
    #[serde(rename = "responseSizeEstimate")]
    pub response_size_estimate: Option<u64>,
    #[serde(rename = "responseConsensus")]
    pub response_consensus: Option<ConsensusStrategy>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum ConsensusStrategy {
    Equality,
    Threshold { total: Option<u8>, min: u8 },
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum BlockTag {
    Earliest,
    Safe,
    Finalized,
    Latest,
    Number(Nat),
    Pending,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug, Default)]
pub struct TransactionRequest {
    pub to: Option<String>,
    pub input: Option<String>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub struct CallArgs {
    pub transaction: TransactionRequest,
    pub block: Option<BlockTag>,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub struct JsonRpcError {
    pub code: i64,
    pub message: String,
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum RpcError {
    JsonRpcError(JsonRpcError),
    ProviderError(ProviderError),
    ValidationError(candid::types::reserved::Reserved),
    HttpOutcallError(candid::types::reserved::Reserved),
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum ProviderError {
    TooFewCycles(candid::types::reserved::Reserved),
    MissingRequiredProvider,
    ProviderNotFound,
    NoPermission,
    InvalidRpcConfig(String),
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum CallResult {
    Ok(String),
    Err(RpcError),
}

#[derive(CandidType, Serialize, Deserialize, Clone, Debug)]
pub enum MultiCallResult {
    Consistent(CallResult),
    /// Providers disagreed. The per-provider answers are not used.
    Inconsistent(Vec<(candid::types::reserved::Reserved, CallResult)>),
}

/// Reads a chain through the EVM RPC canister, using the admin-set URL for the
/// chain, or the canister's own providers for Base mainnet.
pub struct IcEvmRpc {
    pub urls: Vec<crate::types::EvmRpcUrl>,
}

impl IcEvmRpc {
    fn services(&self, chain: &str) -> Result<RpcServices, String> {
        if let Some(u) = self.urls.iter().find(|u| u.chain == chain) {
            let chain_id = chain.strip_prefix("eip155:").and_then(|c| c.parse().ok()).ok_or("not an EVM chain")?;
            return Ok(RpcServices::Custom(CustomServices { chain_id, services: vec![RpcApi { url: u.url.clone(), headers: None }] }));
        }
        if chain == BASE_MAINNET {
            return Ok(RpcServices::BaseMainnet(None));
        }
        Err(format!("smart wallets are not set up on {chain} (no RPC URL configured)"))
    }
}

/// Short, user-safe text for an RPC failure.
pub fn describe(e: &RpcError) -> String {
    match e {
        RpcError::JsonRpcError(j) => format!("the chain rejected the call ({})", j.message),
        RpcError::ProviderError(ProviderError::TooFewCycles(_)) => "the canister is low on cycles for chain calls".into(),
        RpcError::ProviderError(_) => "the chain provider is not available".into(),
        RpcError::ValidationError(_) => "the chain call was malformed".into(),
        RpcError::HttpOutcallError(_) => "could not reach the chain, please try again".into(),
    }
}

impl EvmRpc for IcEvmRpc {
    async fn eth_call(&self, chain: &str, to: Option<[u8; 20]>, data: Vec<u8>) -> Result<Vec<u8>, String> {
        let services = self.services(chain)?;
        let args = CallArgs { transaction: TransactionRequest { to: to.map(|t| format!("0x{}", hex::encode(t))), input: Some(format!("0x{}", hex::encode(data))) }, block: None };
        let config = RpcConfig { response_size_estimate: Some(1024), response_consensus: None };
        let id = Principal::from_text(EVM_RPC_CANISTER).expect("valid canister id");
        let res = ic_cdk::call::Call::unbounded_wait(id, "eth_call")
            .with_args(&(services, Some(config), args))
            .with_cycles(CALL_CYCLES)
            .await
            .map_err(|e| format!("could not reach the EVM RPC canister: {e}"))?
            .candid::<MultiCallResult>()
            .map_err(|e| format!("unexpected answer from the EVM RPC canister: {e}"))?;
        match res {
            MultiCallResult::Consistent(CallResult::Ok(text)) => hex::decode(text.trim_start_matches("0x")).map_err(|_| "the chain answered with invalid hex".to_string()),
            MultiCallResult::Consistent(CallResult::Err(e)) => Err(describe(&e)),
            MultiCallResult::Inconsistent(_) => Err("chain providers disagreed, please try again".into()),
        }
    }
}

/// Hash a wallet signs for `message` (EIP-191 `personal_sign`).
pub fn message_hash(message: &str) -> [u8; 32] {
    crate::eth::personal_message_hash(message)
}

/// Decodes `0x…` hex signature bytes.
pub fn decode_signature(sig: &str) -> Option<Vec<u8>> {
    hex::decode(sig.trim().trim_start_matches("0x")).ok().filter(|b| !b.is_empty())
}

#[cfg(test)]
pub mod testing {
    use super::*;
    use std::cell::RefCell;

    /// (chain, `to`, calldata)
    pub type SeenCall = (String, Option<[u8; 20]>, Vec<u8>);

    pub struct Mock {
        pub answer: Result<Vec<u8>, String>,
        pub seen: RefCell<Vec<SeenCall>>,
    }
    impl EvmRpc for Mock {
        async fn eth_call(&self, chain: &str, to: Option<[u8; 20]>, data: Vec<u8>) -> Result<Vec<u8>, String> {
            self.seen.borrow_mut().push((chain.to_string(), to, data));
            self.answer.clone()
        }
    }

    /// Minimal executor for futures that never actually wait.
    pub fn block_on<F: std::future::Future>(f: F) -> F::Output {
        let mut f = std::pin::pin!(f);
        let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
        match f.as_mut().poll(&mut cx) {
            std::task::Poll::Ready(v) => v,
            std::task::Poll::Pending => panic!("mock never pends"),
        }
    }

}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;
    use std::cell::RefCell;

    fn wallet() -> [u8; 20] {
        let mut w = [0u8; 20];
        for (i, b) in w.iter_mut().enumerate() {
            *b = 0xa0 + i as u8;
        }
        w
    }

    #[test]
    fn is_valid_signature_calldata_matches_the_abi() {
        let hash = [0x11u8; 32];
        let sig = [0x22u8; 65];
        let data = encode_is_valid_signature(&hash, &sig);
        // Same bytes as `cast calldata "isValidSignature(bytes32,bytes)" 0x11..11 0x22..22(65 bytes)`.
        let expected = ["1626ba7e".to_string(), "11".repeat(32), format!("{:064x}", 0x40), format!("{:064x}", 65), "22".repeat(65), "00".repeat(31)].concat();
        assert_eq!(hex::encode(&data), expected);
        assert_eq!(data.len(), 4 + 32 * 6);
        // The selector is keccak("isValidSignature(bytes32,bytes)")[..4].
        assert_eq!(crate::eth::keccak256(b"isValidSignature(bytes32,bytes)")[..4], ERC1271_SELECTOR);
    }

    #[test]
    fn validator_args_are_address_bytes32_bytes() {
        let args = encode_validator_args(&wallet(), &[0x33; 32], &[0x44; 3]);
        assert_eq!(hex::encode(&args[..32]), format!("{}{}", "00".repeat(12), hex::encode(wallet())));
        assert_eq!(&args[32..64], &[0x33; 32]);
        assert_eq!(hex::encode(&args[64..96]), format!("{:064x}", 0x60));
        assert_eq!(hex::encode(&args[96..128]), format!("{:064x}", 3));
        assert_eq!(hex::encode(&args[128..]), format!("444444{}", "00".repeat(29)));
    }

    #[test]
    fn the_embedded_validator_is_the_reference_init_code() {
        let code = hex::decode(ERC6492_VALIDATOR_INIT_CODE_HEX).unwrap();
        // Solidity init code: free-memory-pointer prologue, and a constructor
        // that copies its (address,bytes32,bytes) arguments from the code tail.
        assert_eq!(code[..4], [0x60, 0x80, 0x60, 0x40]);
        assert_eq!(code.len(), 1684);
        // The ERC-6492 suffix is embedded as a constant of the validator.
        assert!(code.windows(32).any(|w| w == ERC6492_SUFFIX));
    }

    fn sample_6492() -> Vec<u8> {
        // abi.encode(address factory, bytes factoryCalldata, bytes innerSig) ++ suffix
        let factory = [0x55u8; 20];
        let calldata = [0x66u8; 4];
        let inner = [0x77u8; 65];
        let mut out = vec![0u8; 12];
        out.extend_from_slice(&factory);
        out.extend_from_slice(&word_u64(0x60));
        let first_tail_len = 32 + 32; // len word + one padded word
        out.extend_from_slice(&word_u64(0x60 + first_tail_len as u64));
        push_bytes(&mut out, &calldata);
        push_bytes(&mut out, &inner);
        out.extend_from_slice(&ERC6492_SUFFIX);
        out
    }

    #[test]
    fn parses_an_erc6492_wrapper() {
        let sig = sample_6492();
        let (factory, calldata, inner) = parse_6492(&sig).unwrap();
        assert_eq!(factory, [0x55; 20]);
        assert_eq!(calldata, vec![0x66; 4]);
        assert_eq!(inner, vec![0x77; 65]);
        assert!(parse_6492(&[1, 2, 3]).is_none());
        let mut broken = sample_6492();
        broken.drain(40..70);
        assert!(parse_6492(&broken).is_none());
    }

    #[test]
    fn interprets_outputs() {
        let mut ok = ERC1271_MAGIC.to_vec();
        ok.resize(32, 0);
        assert!(interpret(false, &ok));
        let mut bad = vec![0xff, 0xff, 0xff, 0xff];
        bad.resize(32, 0);
        assert!(!interpret(false, &bad));
        assert!(!interpret(false, &[]));
        assert!(!interpret(false, &ERC1271_MAGIC)); // too short for an ABI word
        assert!(interpret(true, &[1]));
        assert!(!interpret(true, &[0]));
        assert!(!interpret(true, &[]));
        let mut word = vec![0u8; 31];
        word.push(1);
        assert!(interpret(true, &word));
    }

    #[test]
    fn deployed_wallet_goes_through_isvalidsignature() {
        let mut ok = ERC1271_MAGIC.to_vec();
        ok.resize(32, 0);
        let rpc = Mock { answer: Ok(ok), seen: RefCell::default() };
        let hash = message_hash("hello");
        let sig = vec![9u8; 65];
        assert_eq!(block_on(verify(&rpc, "eip155:8453", &wallet(), &hash, &sig)), Ok(true));
        let seen = rpc.seen.borrow();
        assert_eq!(seen[0].0, "eip155:8453");
        assert_eq!(seen[0].1, Some(wallet()));
        assert_eq!(seen[0].2, encode_is_valid_signature(&hash, &sig));
    }

    #[test]
    fn undeployed_wallet_uses_the_deployless_validator() {
        let rpc = Mock { answer: Ok(vec![1]), seen: RefCell::default() };
        let hash = message_hash("hello");
        let sig = sample_6492();
        assert_eq!(block_on(verify(&rpc, "eip155:4663", &wallet(), &hash, &sig)), Ok(true));
        let seen = rpc.seen.borrow();
        assert_eq!(seen[0].1, None, "a deployless call has no `to`");
        let code = hex::decode(ERC6492_VALIDATOR_INIT_CODE_HEX).unwrap();
        assert!(seen[0].2.starts_with(&code));
        assert_eq!(seen[0].2[code.len()..], encode_validator_args(&wallet(), &hash, &sig)[..]);
        let rpc = Mock { answer: Ok(vec![0]), seen: RefCell::default() };
        assert_eq!(block_on(verify(&rpc, "eip155:4663", &wallet(), &hash, &sig)), Ok(false));
    }

    #[test]
    fn rejects_bad_input_without_calling_the_chain() {
        let rpc = Mock { answer: Ok(vec![1]), seen: RefCell::default() };
        let hash = [0; 32];
        assert!(block_on(verify(&rpc, "eip155:1", &wallet(), &hash, &[])).is_err());
        assert!(block_on(verify(&rpc, "eip155:1", &wallet(), &hash, &vec![1; MAX_SIGNATURE_LEN + 1])).is_err());
        // Ends with the suffix but is not a valid wrapper.
        assert!(block_on(verify(&rpc, "eip155:1", &wallet(), &hash, &ERC6492_SUFFIX)).is_err());
        assert!(rpc.seen.borrow().is_empty());
    }

    #[test]
    fn rpc_errors_are_passed_up() {
        let rpc = Mock { answer: Err("could not reach the chain".into()), seen: RefCell::default() };
        assert_eq!(block_on(verify(&rpc, "eip155:1", &wallet(), &[0; 32], &[1; 65])), Err("could not reach the chain".into()));
    }

    #[test]
    fn picks_the_rpc_for_a_chain() {
        let rpc = IcEvmRpc { urls: vec![crate::types::EvmRpcUrl { chain: "eip155:4663".into(), url: "https://rpc.example".into() }] };
        assert!(matches!(rpc.services("eip155:4663"), Ok(RpcServices::Custom(c)) if c.chain_id == 4663 && c.services[0].url == "https://rpc.example"));
        assert!(matches!(rpc.services("eip155:8453"), Ok(RpcServices::BaseMainnet(None))));
        assert!(rpc.services("eip155:84532").is_err());
    }

    #[test]
    fn evm_rpc_candid_round_trips() {
        let args = (RpcServices::BaseMainnet(None), Some(RpcConfig { response_size_estimate: Some(1), response_consensus: Some(ConsensusStrategy::Equality) }), CallArgs { transaction: TransactionRequest { to: Some("0x00".into()), input: None }, block: Some(BlockTag::Latest) });
        assert!(candid::encode_args(args).is_ok());
        let answer = candid::encode_one(MultiCallResult::Consistent(CallResult::Ok("0x01".into()))).unwrap();
        let back: MultiCallResult = candid::decode_one(&answer).unwrap();
        assert!(matches!(back, MultiCallResult::Consistent(CallResult::Ok(t)) if t == "0x01"));
    }
}
