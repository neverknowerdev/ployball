//! Mail providers, the outbox state machine and the password reset flow.

use super::*;
use crate::mail::*;
use crate::mail::Outcome;
use crate::smart_wallet::testing::block_on;
use crate::reset;
use std::cell::RefCell;
use std::collections::VecDeque;

const MIN: u64 = 60 * SECOND;

fn provider(name: &str, kind: MailKind, priority: u32) -> MailProvider {
    MailProvider { name: name.into(), kind, api_key: format!("secret-key-{name}"), from: "PloyBall <no-reply@ployball.fun>".into(), enabled: true, priority, api_secret: None, reply_to: None }
}

fn set_providers(list: Vec<MailProvider>) {
    state::with_mut(|s| {
        let v = validate_providers(list, &s.mail.get().0).unwrap();
        s.mail.set(state::Stored(MailConfig { providers: v }));
    });
}

fn sample_mail() -> Mail {
    Mail { to: "a@example.com".into(), subject: "Hi \"there\"".into(), html: "<p>x</p>".into(), text: "x".into() }
}

fn body(r: &HttpRequestSpec) -> serde_json::Value {
    serde_json::from_slice(&r.body).unwrap()
}

fn header<'a>(r: &'a HttpRequestSpec, name: &str) -> Option<&'a str> {
    r.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

// ---------------------------------------------------------------- request building

#[test]
fn resend_request() {
    let r = build_request(&provider("r", MailKind::Resend, 1), &sample_mail(), "ployball-mail-7").unwrap();
    assert_eq!(r.url, "https://api.resend.com/emails");
    assert_eq!(header(&r, "Authorization"), Some("Bearer secret-key-r"));
    assert_eq!(header(&r, "Idempotency-Key"), Some("ployball-mail-7"));
    let b = body(&r);
    assert_eq!(b["from"], "PloyBall <no-reply@ployball.fun>");
    assert_eq!(b["to"][0], "a@example.com");
    assert_eq!(b["subject"], "Hi \"there\"");
}

#[test]
fn brevo_request() {
    let r = build_request(&provider("b", MailKind::Brevo, 1), &sample_mail(), "k").unwrap();
    assert_eq!(r.url, "https://api.brevo.com/v3/smtp/email");
    assert_eq!(header(&r, "api-key"), Some("secret-key-b"));
    let b = body(&r);
    assert_eq!(b["sender"]["name"], "PloyBall");
    assert_eq!(b["sender"]["email"], "no-reply@ployball.fun");
    assert_eq!(b["to"][0]["email"], "a@example.com");
    assert_eq!(b["htmlContent"], "<p>x</p>");
    assert_eq!(b["textContent"], "x");
}

#[test]
fn postmark_request() {
    let r = build_request(&provider("p", MailKind::Postmark, 1), &sample_mail(), "k").unwrap();
    assert_eq!(r.url, "https://api.postmarkapp.com/email");
    assert_eq!(header(&r, "X-Postmark-Server-Token"), Some("secret-key-p"));
    let b = body(&r);
    assert_eq!((b["To"].as_str(), b["HtmlBody"].as_str(), b["TextBody"].as_str()), (Some("a@example.com"), Some("<p>x</p>"), Some("x")));
}

#[test]
fn cloudflare_request() {
    let r = build_request(&provider("c", MailKind::Cloudflare { account_id: "abc123".into() }, 1), &sample_mail(), "k").unwrap();
    assert_eq!(r.url, "https://api.cloudflare.com/client/v4/accounts/abc123/email/sending/send");
    assert_eq!(header(&r, "Authorization"), Some("Bearer secret-key-c"));
    let b = body(&r);
    assert_eq!(b["from"]["address"], "no-reply@ployball.fun");
    assert_eq!(b["from"]["name"], "PloyBall");
    assert_eq!(b["to"], "a@example.com");
}

#[test]
fn generic_json_templates_escape_values_and_substitute_once() {
    let kind = MailKind::GenericJson {
        url: "https://mail.example/send?to={to}".into(),
        headers: vec![("X-Auth".into(), "Token {api_key}".into()), ("Idempotency-Key".into(), "{idempotency_key}".into())],
        body_template: r#"{"rcpt":"{to}","subject":"{subject}","html":"{html}","note":"{text}"}"#.into(),
    };
    let mut mail = sample_mail();
    mail.to = "a+b@example.com".into();
    mail.text = "{api_key} and \"quotes\"\nnewline".into();
    let r = build_request(&provider("g", kind, 1), &mail, "ployball-mail-9").unwrap();
    assert_eq!(r.url, "https://mail.example/send?to=a%2Bb%40example.com");
    assert_eq!(header(&r, "X-Auth"), Some("Token secret-key-g"));
    assert_eq!(header(&r, "Idempotency-Key"), Some("ployball-mail-9"));
    assert_eq!(header(&r, "Content-Type"), Some("application/json"));
    let b = body(&r);
    assert_eq!(b["subject"], "Hi \"there\"");
    // A value that looks like a placeholder is not substituted again.
    assert_eq!(b["note"], "{api_key} and \"quotes\"\nnewline");
    assert!(!String::from_utf8_lossy(&r.body).contains("secret-key"));
}

#[test]
fn generic_json_rejects_bad_output() {
    let bad_body = MailKind::GenericJson { url: "https://x.example".into(), headers: vec![], body_template: "not json {to}".into() };
    assert!(build_request(&provider("g", bad_body, 1), &sample_mail(), "k").is_err());
    let crlf = MailKind::GenericJson { url: "https://x.example".into(), headers: vec![("X-A".into(), "{subject}".into())], body_template: "{}".into() };
    let mut m = sample_mail();
    m.subject = "a\r\nBcc: x".into();
    assert!(build_request(&provider("g", crlf, 1), &m, "k").is_err());
}

#[test]
fn keys_do_not_leak_through_debug_or_views() {
    let p = provider("r", MailKind::Resend, 1);
    assert!(!format!("{p:?}").contains("secret-key"));
    let req = build_request(&p, &sample_mail(), "k").unwrap();
    assert!(!format!("{req:?}").contains("secret-key"));
    set_providers(vec![p, provider("g", MailKind::GenericJson { url: "https://x.example".into(), headers: vec![("X-A".into(), "{api_key}".into())], body_template: "{}".into() }, 2)]);
    let status = state::with(status);
    assert!(!format!("{status:?}").contains("secret-key"));
    assert!(status.providers.iter().all(|p| p.has_key));
    // The stored settings and the public settings view have no keys either.
    assert!(!format!("{:?}", state::with(|s| s.settings())).contains("secret-key"));
}

#[test]
fn provider_list_validation_and_key_keeping() {
    set_providers(vec![provider("r", MailKind::Resend, 1)]);
    // Empty key keeps the stored one.
    let mut again = provider("r", MailKind::Resend, 1);
    again.api_key.clear();
    again.priority = 5;
    set_providers(vec![again]);
    assert_eq!(state::with(|s| s.mail.get().0.providers[0].api_key.clone()), "secret-key-r");
    let old = state::with(|s| s.mail.get().0.clone());
    let mut no_key = provider("new", MailKind::Brevo, 1);
    no_key.api_key.clear();
    assert!(validate_providers(vec![no_key], &old).is_err());
    assert!(validate_providers(vec![provider("a", MailKind::Resend, 1), provider("a", MailKind::Brevo, 2)], &old).is_err());
    let mut bad_from = provider("x", MailKind::Resend, 1);
    bad_from.from = "nonsense".into();
    assert!(validate_providers(vec![bad_from], &old).is_err());
    assert!(validate_providers(vec![provider("c", MailKind::Cloudflare { account_id: "a/../b".into() }, 1)], &old).is_err());
    let http = MailKind::GenericJson { url: "http://x.example".into(), headers: vec![], body_template: "{}".into() };
    assert!(validate_providers(vec![provider("h", http, 1)], &old).is_err());
}

// ---------------------------------------------------------------- custom providers

fn custom(url: &str, headers: Vec<(&str, &str)>, body: &str, format: BodyFormat, token: Option<TokenStep>, check: Option<SuccessCheck>) -> MailKind {
    MailKind::Custom { url: url.into(), headers: headers.into_iter().map(|(a, b)| (a.into(), b.into())).collect(), body_template: body.into(), format, token, success_check: check }
}

#[test]
fn sender_placeholders_and_reply_to() {
    let kind = custom(
        "https://x.example/send",
        vec![("X-From", "{from_address}"), ("Reply-To", "{reply_to}")],
        r#"{"from":"{from}","name":"{from_name}","addr":"{from_address}","rt":"{reply_to}"}"#,
        BodyFormat::Json,
        None,
        None,
    );
    let mut p = provider("c", kind, 1);
    let r = build_request(&p, &sample_mail(), "k").unwrap();
    let b = body(&r);
    assert_eq!((b["from"].as_str(), b["name"].as_str(), b["addr"].as_str()), (Some("PloyBall <no-reply@ployball.fun>"), Some("PloyBall"), Some("no-reply@ployball.fun")));
    assert_eq!(header(&r, "X-From"), Some("no-reply@ployball.fun"));
    // No reply-to: the placeholder is empty and its header is left out.
    assert_eq!((b["rt"].as_str(), header(&r, "Reply-To")), (Some(""), None));
    p.reply_to = Some("help@ployball.fun".into());
    let r = build_request(&p, &sample_mail(), "k").unwrap();
    assert_eq!((header(&r, "Reply-To"), body(&r)["rt"].as_str()), (Some("help@ployball.fun"), Some("help@ployball.fun")));
}

#[test]
fn mailgun_style_form_with_basic_auth() {
    let kind = custom(
        "https://api.mailgun.net/v3/mg.ployball.fun/messages",
        vec![("Authorization", "Basic {api_key_base64}")],
        "from={from}&to={to}&subject={subject}&html={html}&text={text}",
        BodyFormat::Form,
        None,
        None,
    );
    let mut p = provider("mg", kind, 1);
    p.api_key = "api:key-123".into();
    let mut m = sample_mail();
    m.to = "a+b@example.com".into();
    m.subject = "A&B = C".into();
    let r = build_request(&p, &m, "k").unwrap();
    assert_eq!(header(&r, "Authorization"), Some("Basic YXBpOmtleS0xMjM="));
    assert_eq!(header(&r, "Content-Type"), Some("application/x-www-form-urlencoded"));
    let b = String::from_utf8(r.body).unwrap();
    assert!(b.starts_with("from=PloyBall%20%3Cno-reply%40ployball.fun%3E&to=a%2Bb%40example.com&subject=A%26B%20%3D%20C&html=%3Cp%3Ex%3C%2Fp%3E"), "{b}");
    assert_eq!(base64_std(b""), "");
    assert_eq!(base64_std(b"f"), "Zg==");
    assert_eq!(base64_std(b"fo"), "Zm8=");
    assert_eq!(base64_std(b"foo"), "Zm9v");
}

fn sendpulse(check: Option<SuccessCheck>) -> MailProvider {
    let token = TokenStep {
        url: "https://api.sendpulse.com/oauth/access_token".into(),
        headers: vec![],
        body_template: r#"{"grant_type":"client_credentials","client_id":"{api_key}","client_secret":"{api_secret}"}"#.into(),
        format: BodyFormat::Json,
        token_field: None,
        expires_field: None,
    };
    let mut p = provider("sp", custom("https://api.sendpulse.com/smtp/emails", vec![("Authorization", "Bearer {token}")], r#"{"email":{"subject":"{subject}","html":"{html}","text":"{text}","from":{"name":"{from_name}","email":"{from_address}"},"to":[{"email":"{to}"}]}}"#, BodyFormat::Json, Some(token), check), 1);
    p.api_secret = Some("client-secret-xyz".into());
    p
}

/// Answers by URL: token requests and sends have their own scripted queues.
struct Scripted {
    tokens: RefCell<VecDeque<(u16, String)>>,
    sends: RefCell<VecDeque<(u16, String)>>,
    log: RefCell<Vec<(String, Option<String>, String)>>,
}

impl Scripted {
    fn new(tokens: Vec<(u16, &str)>, sends: Vec<(u16, &str)>) -> Self {
        let q = |v: Vec<(u16, &str)>| v.into_iter().map(|(s, b)| (s, b.to_string())).collect();
        Scripted { tokens: RefCell::new(q(tokens)), sends: RefCell::new(q(sends)), log: RefCell::default() }
    }
}

impl MailSender for Scripted {
    async fn send(&self, req: HttpRequestSpec) -> Result<HttpReply, String> {
        let auth = header(&req, "Authorization").map(String::from);
        self.log.borrow_mut().push((req.url.clone(), auth, String::from_utf8_lossy(&req.body).to_string()));
        let q = if req.url.contains("oauth") { &self.tokens } else { &self.sends };
        let (status, body) = q.borrow_mut().pop_front().ok_or("out of answers")?;
        Ok(HttpReply { status, body: body.into_bytes() })
    }
}

fn tok(t: &str, exp: u64) -> String {
    format!(r#"{{"access_token":"{t}","token_type":"Bearer","expires_in":{exp}}}"#)
}

#[test]
fn token_step_is_cached_refreshed_and_retried_on_401() {
    clear_tokens();
    set_providers(vec![sendpulse(None)]);
    let t1 = tok("tok-one", 3600);
    let t2 = tok("tok-two", 3600);
    let ok = r#"{"result":true}"#;
    let id1 = enqueue_test();
    let sc = Scripted::new(vec![(200, &t1)], vec![(200, ok)]);
    assert_eq!(run(&sc, id1, T0), Outcome::Done);
    {
        let log = sc.log.borrow();
        assert_eq!(log.len(), 2);
        assert!(log[0].2.contains("\"client_id\":\"secret-key-sp\"") && log[0].2.contains("client-secret-xyz"));
        assert_eq!(log[1].1.as_deref(), Some("Bearer tok-one"));
    }
    assert!(matches!(job(id1).state, MailState::Sent { .. }));
    // Second mail: cached token, no token request.
    let id2 = enqueue_test();
    let sc = Scripted::new(vec![], vec![(200, ok)]);
    assert_eq!(run(&sc, id2, T0 + 10 * MIN), Outcome::Done);
    assert_eq!(sc.log.borrow().len(), 1);
    assert_eq!(sc.log.borrow()[0].1.as_deref(), Some("Bearer tok-one"));
    // After expiry minus 60 s a new token is fetched.
    let id3 = enqueue_test();
    let sc = Scripted::new(vec![(200, &t2)], vec![(200, ok)]);
    assert_eq!(run(&sc, id3, T0 + 3541 * SECOND), Outcome::Done);
    assert_eq!(sc.log.borrow().len(), 2);
    // 401 on the send: drop the token, fetch a new one, retry once.
    let id4 = enqueue_test();
    let t3 = tok("tok-three", 3600);
    let sc = Scripted::new(vec![(200, &t3)], vec![(401, "expired"), (200, ok)]);
    assert_eq!(run(&sc, id4, T0 + 3542 * SECOND), Outcome::Done);
    let log = sc.log.borrow();
    assert_eq!(log.iter().map(|l| l.1.clone().unwrap_or_default()).filter(|a| a.starts_with("Bearer")).collect::<Vec<_>>(), ["Bearer tok-two", "Bearer tok-three"]);
    assert!(matches!(job(id4).state, MailState::Sent { .. }));
}

#[test]
fn token_step_failures_and_missing_expiry() {
    clear_tokens();
    set_providers(vec![sendpulse(None)]);
    // A refused token request skips the provider (no mail goes out).
    let id = enqueue_test();
    let sc = Scripted::new(vec![(400, r#"{"error":"bad client-secret-xyz"}"#)], vec![]);
    run(&sc, id, T0);
    let j = job(id);
    assert!(matches!(j.state, MailState::Failed { .. }));
    assert!(!format!("{j:?}").contains("client-secret-xyz"));
    assert_eq!(sc.log.borrow().len(), 1);
    // No expires_in: cached for 50 minutes less the margin.
    let id = enqueue_test();
    let sc = Scripted::new(vec![(200, r#"{"access_token":"tt-token-value"}"#)], vec![(200, "{}")]);
    run(&sc, id, T0);
    assert!(cached_token("sp", T0 + 48 * MIN).is_some() && cached_token("sp", T0 + 49 * MIN + SECOND).is_none());
}

#[test]
fn success_field_turns_a_200_into_a_failure() {
    clear_tokens();
    let check = Some(SuccessCheck { json_field: "result".into(), equals: "true".into() });
    set_providers(vec![sendpulse(check), provider("backup", MailKind::Brevo, 2)]);
    let id = enqueue_test();
    let t = tok("token-long-value", 3600);
    let sc = Scripted::new(vec![(200, &t)], vec![(200, r#"{"result":false,"message":"nope"}"#), (200, "{}")]);
    assert_eq!(run(&sc, id, T0), Outcome::Done);
    let j = job(id);
    assert_eq!(j.attempts[0].count, 1, "not retried");
    assert!(j.attempts[0].last_error.as_deref().unwrap().contains("result is not true"), "{:?}", j.attempts);
    assert!(matches!(j.state, MailState::Sent { ref provider, .. } if provider == "backup"));
    // A matching answer is a success.
    let id = enqueue_test();
    let sc = Scripted::new(vec![], vec![(200, r#"{"result":true}"#)]);
    run(&sc, id, T0);
    assert!(matches!(job(id).state, MailState::Sent { ref provider, .. } if provider == "sp"));
}

#[test]
fn custom_validation() {
    let old = MailConfig::default();
    let ok = |k: MailKind| validate_providers(vec![provider("c", k, 1)], &old);
    assert!(ok(custom("https://x.example", vec![], "a={to}", BodyFormat::Form, None, None)).is_ok());
    assert!(ok(custom("http://x.example", vec![], "a={to}", BodyFormat::Form, None, None)).is_err());
    // JSON format must render to valid JSON; form need not.
    assert!(ok(custom("https://x.example", vec![], "a={to}", BodyFormat::Json, None, None)).is_err());
    assert!(ok(custom("https://x.example", vec![("Host", "evil")], "{}", BodyFormat::Json, None, None)).is_err());
    assert!(ok(custom("https://x.example", vec![("Bad Name", "v")], "{}", BodyFormat::Json, None, None)).is_err());
    let bad_token = TokenStep { url: "http://x.example/t".into(), headers: vec![], body_template: "{}".into(), format: BodyFormat::Json, token_field: None, expires_field: None };
    assert!(ok(custom("https://x.example", vec![], "{}", BodyFormat::Json, Some(bad_token), None)).is_err());
    let bad_json_token = TokenStep { url: "https://x.example/t".into(), headers: vec![], body_template: "nope".into(), format: BodyFormat::Json, token_field: None, expires_field: None };
    assert!(ok(custom("https://x.example", vec![], "{}", BodyFormat::Json, Some(bad_json_token), None)).is_err());
    assert!(ok(custom("https://x.example", vec![], "{}", BodyFormat::Json, None, Some(SuccessCheck { json_field: String::new(), equals: "x".into() }))).is_err());
    // api_secret: absent keeps, empty clears, new value replaces.
    let mut a = provider("c", custom("https://x.example", vec![], "{}", BodyFormat::Json, None, None), 1);
    a.api_secret = Some("s1".into());
    let stored = MailConfig { providers: validate_providers(vec![a.clone()], &old).unwrap() };
    a.api_secret = None;
    assert_eq!(validate_providers(vec![a.clone()], &stored).unwrap()[0].api_secret.as_deref(), Some("s1"));
    a.api_secret = Some(String::new());
    assert_eq!(validate_providers(vec![a.clone()], &stored).unwrap()[0].api_secret, None);
    a.api_secret = Some("s2".into());
    assert_eq!(validate_providers(vec![a], &stored).unwrap()[0].api_secret.as_deref(), Some("s2"));
}

#[test]
fn secrets_stay_out_of_views_and_debug() {
    let p = sendpulse(None);
    assert!(!format!("{p:?}").contains("client-secret-xyz"));
    set_providers(vec![p]);
    let st = format!("{:?}", state::with(status));
    assert!(!st.contains("client-secret-xyz") && !st.contains("secret-key"));
}

/// The shapes stored (or sent by clients) before `Custom`, `api_secret` and
/// `reply_to` existed.
mod old_shape {
    use candid::CandidType;
    use serde::Deserialize;

    #[derive(CandidType, Deserialize)]
    pub enum Kind {
        Resend,
        GenericJson { url: String, headers: Vec<(String, String)>, body_template: String },
    }
    #[derive(CandidType, Deserialize)]
    pub struct Provider {
        pub name: String,
        pub kind: Kind,
        pub api_key: String,
        pub from: String,
        pub enabled: bool,
        pub priority: u32,
    }
    #[derive(CandidType, Deserialize)]
    pub struct Config {
        pub providers: Vec<Provider>,
    }
}

#[test]
fn old_stored_generic_json_config_still_decodes() {
    let old = old_shape::Config {
        providers: vec![old_shape::Provider {
            name: "g".into(),
            kind: old_shape::Kind::GenericJson { url: "https://x.example".into(), headers: vec![("X-A".into(), "{api_key}".into())], body_template: "{}".into() },
            api_key: "k".into(),
            from: "A <a@example.com>".into(),
            enabled: true,
            priority: 3,
        }],
    };
    let bytes = candid::encode_one(&old).unwrap();
    let new: MailConfig = candid::decode_one(&bytes).unwrap();
    let p = &new.providers[0];
    assert_eq!((p.name.as_str(), p.api_secret.clone(), p.reply_to.clone(), p.priority), ("g", None, None, 3));
    assert_eq!(p.kind, MailKind::GenericJson { url: "https://x.example".into(), headers: vec![("X-A".into(), "{api_key}".into())], body_template: "{}".into() });
    // And through the stable-memory wrapper.
    use ic_stable_structures::Storable;
    let stored = state::Stored::<MailConfig>::from_bytes(std::borrow::Cow::Owned(bytes));
    assert_eq!(stored.0.providers.len(), 1);
    assert!(build_request(&stored.0.providers[0], &sample_mail(), "k").is_ok());
}

// ---------------------------------------------------------------- state machine

struct Mock {
    answers: RefCell<VecDeque<Result<HttpReply, String>>>,
    seen: RefCell<Vec<String>>,
}

impl Mock {
    fn new(answers: Vec<Result<u16, &str>>) -> Self {
        let answers = answers.into_iter().map(|a| a.map(|status| HttpReply { status, body: b"{\"message\":\"x\"}".to_vec() }).map_err(String::from)).collect();
        Mock { answers: RefCell::new(answers), seen: RefCell::default() }
    }
}

impl MailSender for Mock {
    async fn send(&self, req: HttpRequestSpec) -> Result<HttpReply, String> {
        self.seen.borrow_mut().push(req.url.clone());
        self.answers.borrow_mut().pop_front().unwrap_or(Err("out of answers".into()))
    }
}

fn two_providers() {
    set_providers(vec![provider("second", MailKind::Brevo, 20), provider("first", MailKind::Resend, 10), {
        let mut off = provider("off", MailKind::Postmark, 1);
        off.enabled = false;
        off
    }]);
}

fn run<S: MailSender>(mock: &S, id: u64, now: u64) -> Outcome {
    block_on(process(mock, id, || now))
}

fn job(id: u64) -> MailJob {
    state::with(|s| s.outbox.get(&id).unwrap().0)
}

fn enqueue_test() -> u64 {
    state::with_mut(|s| enqueue(s, T0, "a@example.com", MailTemplate::Test, None))
}

#[test]
fn sends_with_the_first_enabled_provider_by_priority() {
    two_providers();
    let id = enqueue_test();
    let mock = Mock::new(vec![Ok(200)]);
    assert_eq!(run(&mock, id, T0), Outcome::Done);
    assert_eq!(mock.seen.borrow().as_slice(), ["https://api.resend.com/emails"]);
    assert_eq!(job(id).state, MailState::Sent { provider: "first".into(), at: T0 });
}

#[test]
fn retries_with_backoff_then_moves_to_the_next_provider() {
    two_providers();
    let id = enqueue_test();
    let mock = Mock::new(vec![Err("timeout"), Ok(503), Ok(500), Ok(200)]);
    assert_eq!(run(&mock, id, T0), Outcome::RetryAfter(30));
    assert_eq!(job(id).next_attempt_at, Some(T0 + 30 * SECOND));
    assert_eq!(run(&mock, id, T0 + 30 * SECOND), Outcome::RetryAfter(120));
    // Third failure on "first": straight on to "second", which accepts.
    assert_eq!(run(&mock, id, T0 + 150 * SECOND), Outcome::Done);
    let urls = mock.seen.borrow().clone();
    assert_eq!(urls.iter().filter(|u| u.contains("resend")).count(), 3);
    assert_eq!(urls.last().unwrap(), "https://api.brevo.com/v3/smtp/email");
    let j = job(id);
    assert_eq!(j.state, MailState::Sent { provider: "second".into(), at: T0 + 150 * SECOND });
    assert_eq!(j.attempts[0].count, 3);
    assert!(j.attempts[0].skipped);
}

#[test]
fn a_4xx_skips_to_the_next_provider_but_429_retries() {
    two_providers();
    let id = enqueue_test();
    let mock = Mock::new(vec![Ok(422), Ok(200)]);
    assert_eq!(run(&mock, id, T0), Outcome::Done);
    let j = job(id);
    assert_eq!(j.attempts[0].count, 1, "no retry after a 4xx");
    assert!(j.attempts[0].last_error.as_deref().unwrap().starts_with("HTTP 422"));
    assert!(matches!(j.state, MailState::Sent { ref provider, .. } if provider == "second"));

    let id = enqueue_test();
    let mock = Mock::new(vec![Ok(429)]);
    assert_eq!(run(&mock, id, T0), Outcome::RetryAfter(30));
}

#[test]
fn fails_when_every_provider_is_used_up_and_keeps_no_link() {
    two_providers();
    let id = state::with_mut(|s| enqueue(s, T0, "a@example.com", MailTemplate::PasswordReset { link: "https://x/reset/#tok".into() }, None));
    let mock = Mock::new(vec![Ok(401), Ok(400)]);
    assert_eq!(run(&mock, id, T0), Outcome::Done);
    let j = job(id);
    assert!(matches!(j.state, MailState::Failed { ref last_error } if last_error.starts_with("HTTP 400")));
    assert_eq!(j.template, MailTemplate::PasswordReset { link: String::new() });
    // Nothing more happens to a finished job.
    assert_eq!(run(&Mock::new(vec![]), id, T0), Outcome::Done);
}

#[test]
fn no_providers_fails_the_job() {
    let id = enqueue_test();
    assert_eq!(run(&Mock::new(vec![]), id, T0), Outcome::Done);
    assert!(matches!(job(id).state, MailState::Failed { .. }));
}

#[test]
fn errors_are_scrubbed_of_the_key() {
    set_providers(vec![provider("first", MailKind::Resend, 1)]);
    let id = enqueue_test();
    let mock = Mock { answers: RefCell::new(VecDeque::from([Ok(HttpReply { status: 401, body: b"bad key secret-key-first".to_vec() })])), seen: RefCell::default() };
    run(&mock, id, T0);
    assert!(!format!("{:?}", job(id)).contains("secret-key"));
}

#[test]
fn outbox_keeps_the_last_200_finished_jobs() {
    let ids: Vec<u64> = (0..210).map(|_| enqueue_test()).collect();
    let pending = enqueue_test();
    for id in &ids {
        state::with_mut(|s| {
            let mut j = s.outbox.get(id).unwrap().0;
            j.state = MailState::Failed { last_error: "x".into() };
            s.outbox.insert(*id, state::Stored(j));
        });
    }
    state::with_mut(trim);
    assert_eq!(state::with(|s| s.outbox.len()), 201);
    assert!(state::with(|s| s.outbox.get(&ids[0]).is_none() && s.outbox.get(&pending).is_some()));
    let st = state::with(status);
    assert_eq!((st.pending, st.failed, st.recent.len()), (1, 200, 20));
    assert!(st.recent.iter().all(|j| j.to == "a***@example.com"));
}

#[test]
fn message_texts() {
    let mut j = job_for(MailTemplate::PasswordReset { link: "https://ployball.fun/reset/#abc".into() }, Some("Red <Wolves>".into()));
    let m = compose(&j);
    assert!(m.text.contains("https://ployball.fun/reset/#abc") && m.html.contains("href=\"https://ployball.fun/reset/#abc\""));
    assert!(m.text.contains("Red <Wolves>") && m.html.contains("Red &lt;Wolves&gt;"));
    j.template = MailTemplate::PasswordChanged;
    assert!(compose(&j).text.contains("it wasn't you, reset your password again"));
}

fn job_for(template: MailTemplate, team_name: Option<String>) -> MailJob {
    MailJob { id: 1, to: "a@example.com".into(), template, team_name, created_at: T0, attempts: vec![], state: MailState::Pending, next_attempt_at: None }
}

// ---------------------------------------------------------------- password reset

const HOST: &str = "ployball.fun";

fn account_with_password(n: u8, email_addr: &str, pw: &str) -> Principal {
    let p = session(n);
    state::with_mut(|s| email::sign_up(s, p, T0, creds(email_addr, pw))).unwrap();
    p
}

fn request(email_addr: &str, now: u64, rand: u8) -> Option<String> {
    state::with_mut(|s| reset::create(s, now, email_addr, HOST, &[rand; 32])).unwrap()
}

fn queued(kind: &str) -> usize {
    state::with(|s| s.outbox.iter().filter(|e| e.value().0.template.label_for_test() == kind).count())
}

impl MailTemplate {
    fn label_for_test(&self) -> &'static str {
        match self {
            MailTemplate::PasswordReset { .. } => "reset",
            MailTemplate::PasswordChanged => "changed",
            MailTemplate::Test => "test",
        }
    }
}

#[test]
fn token_is_base64url_of_32_bytes() {
    assert_eq!(reset::token_text(&[0xfb; 32]).len(), 43);
    assert_eq!(reset::token_text(&[0, 0, 0]), "AAAA");
    assert_eq!(reset::token_text(&[0xff, 0xff, 0xff]), "____");
    assert_eq!(reset::token_text(&[0xfb, 0xef]), "--8");
}

#[test]
fn reset_changes_the_password_signs_in_and_ends_other_sessions() {
    let a = account_with_password(1, "vic@example.com", "old");
    // A second device and a locked account.
    let other = session(2);
    state::with_mut(|s| email::login(s, other, T0, creds("vic@example.com", "old"))).unwrap();
    for _ in 0..5 {
        state::with_mut(|s| email::login(s, session(3), T0, creds("vic@example.com", "wrong"))).unwrap_err();
    }
    assert!(state::with_mut(|s| email::login(s, session(3), T0, creds("vic@example.com", "old"))).is_err(), "locked");

    let token = request("Vic@Example.com", T0, 7).unwrap();
    assert_eq!(queued("reset"), 1);
    let link = state::with(|s| s.outbox.iter().find_map(|e| match e.value().0.template { MailTemplate::PasswordReset { link } => Some(link), _ => None })).unwrap();
    assert_eq!(link, format!("https://{HOST}/reset/#{token}"));
    assert!(matches!(state::with(|s| reset::info(s, T0, &token)), reset::ResetLookup::Valid(i) if i.email == "vic@example.com"));
    // Only the hash is stored.
    assert!(state::with(|s| s.resets.iter().all(|e| !format!("{:?}", e.value().0).contains(&token))));

    let fresh = session(9);
    let info = state::with_mut(|s| reset::reset_password(s, fresh, T0 + MIN, &token, &creds("vic@example.com", "new").password_key, Some("Firefox".into()))).unwrap();
    assert_eq!(info.user.id, 1);
    assert!(state::with(|s| auth::session_user(s, &a, T0 + MIN).is_none() && auth::session_user(s, &other, T0 + MIN).is_none()));
    assert!(state::with(|s| auth::session_user(s, &fresh, T0 + MIN).is_some()));
    // The lockout is gone and the new password works; the old one does not.
    assert!(state::with_mut(|s| email::login(s, session(4), T0 + MIN, creds("vic@example.com", "new"))).is_ok());
    assert!(state::with_mut(|s| email::login(s, session(5), T0 + MIN, creds("vic@example.com", "old"))).is_err());
    let cred = state::with(|s| s.emails.get(&"vic@example.com".to_string()).unwrap().0);
    assert_eq!(cred.email_verified_at, Some(T0 + MIN));
    assert_eq!(queued("changed"), 1);
    // Single use.
    let again = state::with_mut(|s| reset::reset_password(s, session(6), T0 + MIN, &token, &creds("vic@example.com", "x").password_key, None));
    assert!(again.is_err());
    assert_eq!(state::with(|s| reset::info(s, T0 + MIN, &token)), reset::ResetLookup::Expired);
}

#[test]
fn token_expires_after_30_minutes() {
    account_with_password(1, "vic@example.com", "old");
    let token = request("vic@example.com", T0, 1).unwrap();
    let key = creds("vic@example.com", "new").password_key;
    let late = T0 + 30 * MIN;
    assert_eq!(state::with(|s| reset::info(s, late, &token)), reset::ResetLookup::Expired);
    assert!(state::with_mut(|s| reset::reset_password(s, session(9), late, &token, &key, None)).is_err());
    assert!(state::with_mut(|s| reset::reset_password(s, session(9), T0 + 29 * MIN, &token, &key, None)).is_ok());
}

#[test]
fn a_new_request_cancels_older_tokens() {
    account_with_password(1, "vic@example.com", "old");
    let first = request("vic@example.com", T0, 1).unwrap();
    let second = request("vic@example.com", T0 + 2 * MIN, 2).unwrap();
    assert_eq!(state::with(|s| reset::info(s, T0 + 3 * MIN, &first)), reset::ResetLookup::Expired);
    assert!(matches!(state::with(|s| reset::info(s, T0 + 3 * MIN, &second)), reset::ResetLookup::Valid(_)));
}

#[test]
fn rate_limits_per_email() {
    account_with_password(1, "vic@example.com", "old");
    assert!(request("vic@example.com", T0, 1).is_some());
    assert!(request("vic@example.com", T0 + 30 * SECOND, 2).is_none(), "60 s gap");
    assert!(request("vic@example.com", T0 + 61 * SECOND, 3).is_some());
    assert!(request("vic@example.com", T0 + 2 * MIN + 2 * SECOND, 4).is_some());
    assert!(request("vic@example.com", T0 + 4 * MIN, 5).is_none(), "3 per hour");
    assert_eq!(queued("reset"), 3);
    assert!(request("vic@example.com", T0 + 61 * MIN, 6).is_some(), "window passed");
}

#[test]
fn unknown_emails_get_the_same_answer_and_no_mail() {
    account_with_password(1, "vic@example.com", "old");
    assert_eq!(request("nobody@example.com", T0, 1), None);
    assert_eq!(queued("reset"), 0);
    let ok = state::with_mut(|s| reset::precheck(s, session(1), T0, "nobody@example.com", HOST));
    assert_eq!(ok, Ok(false));
    assert_eq!(state::with_mut(|s| reset::precheck(s, session(1), T0, "vic@example.com", HOST)), Ok(true));
}

#[test]
fn host_must_be_allowed_and_caller_must_not_be_anonymous() {
    account_with_password(1, "vic@example.com", "old");
    state::with_mut(|s| {
        let mut v = s.settings();
        v.allowed_domains = vec![HOST.into()];
        s.settings.set(state::Stored(v));
    });
    assert!(state::with_mut(|s| reset::precheck(s, session(1), T0, "vic@example.com", "evil.example")).is_err());
    assert!(state::with_mut(|s| reset::create(s, T0, "vic@example.com", "evil.example", &[1; 32])).is_err());
    assert!(state::with_mut(|s| reset::precheck(s, Principal::anonymous(), T0, "vic@example.com", HOST)).is_err());
    assert!(state::with_mut(|s| reset::reset_password(s, Principal::anonymous(), T0, "x", &[0; 32], None)).is_err());
    // Any host is fine when the list is empty.
    state::with_mut(|s| {
        let mut v = s.settings();
        v.allowed_domains = vec![];
        s.settings.set(state::Stored(v));
    });
    assert!(state::with_mut(|s| reset::precheck(s, session(1), T0, "vic@example.com", "localhost:3000")).is_ok());
}

#[test]
fn cleanup_drops_old_tokens_and_old_credentials_still_decode() {
    account_with_password(1, "vic@example.com", "old");
    let token = request("vic@example.com", T0, 1).unwrap();
    state::with_mut(|s| reset::cleanup(s, T0 + 30 * MIN));
    assert_eq!(state::with(|s| s.resets.len()), 1);
    state::with_mut(|s| reset::cleanup(s, T0 + 61 * MIN));
    assert_eq!(state::with(|s| s.resets.len()), 0);
    assert_eq!(state::with(|s| reset::info(s, T0, &token)), reset::ResetLookup::Expired);

    #[derive(candid::CandidType)]
    struct Old {
        user_id: u64,
        salt: serde_bytes::ByteBuf,
        hash: serde_bytes::ByteBuf,
        iterations: u32,
        failed_attempts: u32,
        locked_until: u64,
        created_at: u64,
        password_changed_at: u64,
    }
    let old = Old { user_id: 1, salt: vec![1].into(), hash: vec![2].into(), iterations: 1, failed_attempts: 0, locked_until: 0, created_at: 1, password_changed_at: 1 };
    let c: EmailCredential = candid::decode_one(&candid::encode_one(old).unwrap()).unwrap();
    assert_eq!(c.email_verified_at, None);
}
