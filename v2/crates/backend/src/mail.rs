//! Outgoing email: configurable providers, an outbox queue and the sending
//! state machine.
//!
//! Providers are plain data set by an admin (`admin_set_mail_providers`), so
//! the owner can switch provider without a code change. A job is tried on the
//! enabled providers in priority order (lowest number first). A network error,
//! timeout, 5xx or 429 retries the same provider with backoff, up to
//! `MAX_ATTEMPTS` tries; any other 4xx (the provider refused the request)
//! moves on to the next provider at once. When every provider is used up the
//! job is `Failed`.
//!
//! Sending is a non-replicated HTTPS outcall (`is_replicated: false`, see
//! `IcMailSender`). The HTTP layer sits behind the `MailSender` trait so the
//! state machine is tested natively with a mock.
//!
//! API keys never leave this module: the stored provider has one, every view
//! and every `Debug` output hides it, and error texts are scrubbed of it.
//!
//! Request shapes, from the providers' public API docs:
//! - Resend: POST https://api.resend.com/emails, `Authorization: Bearer`,
//!   `Idempotency-Key` header, body {from, to[], subject, html, text}.
//!   https://resend.com/docs/api-reference/emails/send-email
//! - Brevo: POST https://api.brevo.com/v3/smtp/email, `api-key` header, body
//!   {sender{name,email}, to[{email}], subject, htmlContent, textContent}.
//!   https://developers.brevo.com/reference/sendtransacemail
//! - Postmark: POST https://api.postmarkapp.com/email,
//!   `X-Postmark-Server-Token` header, body {From, To, Subject, HtmlBody,
//!   TextBody, MessageStream}. https://postmarkapp.com/developer/api/email-api
//! - Cloudflare Email Sending: POST
//!   https://api.cloudflare.com/client/v4/accounts/{account_id}/email/sending/send,
//!   `Authorization: Bearer`, body {to, from{address,name}, subject, html,
//!   text}. https://developers.cloudflare.com/email-service/api/send-emails/rest-api/

use crate::state::{Stored, Store};
use crate::types::*;
use candid::{CandidType, Principal};
use serde::Deserialize;
use serde_json::{json, Value};

/// Tries per provider before moving to the next one.
pub const MAX_ATTEMPTS: u32 = 3;
/// Finished jobs kept in the outbox.
pub const KEEP_FINISHED: usize = 200;
pub const MAX_PROVIDERS: usize = 8;
/// Response bytes requested from the provider (only the status matters).
pub const MAX_RESPONSE_BYTES: u64 = 2048;

// ---------------------------------------------------------------- types

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub enum MailKind {
    Resend,
    Brevo,
    Postmark,
    Cloudflare { account_id: String },
    /// Any JSON-over-HTTPS mail API. `url`, header values and `body_template`
    /// may use {to} {subject} {html} {text} {idempotency_key} {api_key}; in
    /// the body they are JSON-escaped, so write them inside quotes.
    GenericJson { url: String, headers: Vec<(String, String)>, body_template: String },
}

#[derive(CandidType, Deserialize, Clone, PartialEq)]
pub struct MailProvider {
    pub name: String,
    pub kind: MailKind,
    pub api_key: String,
    /// Sender, e.g. "PloyBall <no-reply@ployball.fun>".
    pub from: String,
    pub enabled: bool,
    /// Lower numbers are tried first.
    pub priority: u32,
}

impl std::fmt::Debug for MailProvider {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MailProvider").field("name", &self.name).field("kind", &self.kind).field("api_key", &"<hidden>").field("from", &self.from).field("enabled", &self.enabled).field("priority", &self.priority).finish()
    }
}

/// A provider as shown to admins: no key, no header values.
#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MailProviderView {
    pub name: String,
    /// "resend", "brevo", "postmark", "cloudflare" or "generic_json".
    pub kind: String,
    /// Cloudflare account id, or the GenericJson URL.
    pub detail: Option<String>,
    pub from: String,
    pub enabled: bool,
    pub priority: u32,
    pub has_key: bool,
}

#[derive(CandidType, Deserialize, Clone, Debug, Default)]
pub struct MailConfig {
    pub providers: Vec<MailProvider>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub enum MailTemplate {
    PasswordReset { link: String },
    PasswordChanged,
    Test,
}

impl MailTemplate {
    fn label(&self) -> &'static str {
        match self {
            MailTemplate::PasswordReset { .. } => "PasswordReset",
            MailTemplate::PasswordChanged => "PasswordChanged",
            MailTemplate::Test => "Test",
        }
    }
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct ProviderAttempt {
    pub provider: String,
    pub count: u32,
    /// The provider refused the job (4xx) or used up its tries: not tried again.
    pub skipped: bool,
    pub last_error: Option<String>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub enum MailState {
    Pending,
    Sent { provider: String, at: Timestamp },
    Failed { last_error: String },
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MailJob {
    pub id: u64,
    pub to: String,
    pub template: MailTemplate,
    /// The player's team name, shown in the mail.
    pub team_name: Option<String>,
    pub created_at: Timestamp,
    pub attempts: Vec<ProviderAttempt>,
    pub state: MailState,
    pub next_attempt_at: Option<Timestamp>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MailJobView {
    pub id: u64,
    /// Masked, e.g. "j***@example.com".
    pub to: String,
    pub template: String,
    pub created_at: Timestamp,
    pub attempts: Vec<ProviderAttempt>,
    pub state: MailState,
    pub next_attempt_at: Option<Timestamp>,
}

#[derive(CandidType, Deserialize, Clone, Debug, PartialEq)]
pub struct MailStatus {
    pub providers: Vec<MailProviderView>,
    pub pending: u64,
    pub sent: u64,
    pub failed: u64,
    /// Newest first, at most 20.
    pub recent: Vec<MailJobView>,
}

// ---------------------------------------------------------------- providers

fn sorted_enabled(cfg: &MailConfig) -> Vec<MailProvider> {
    let mut v: Vec<MailProvider> = cfg.providers.iter().filter(|p| p.enabled && !p.api_key.is_empty()).cloned().collect();
    v.sort_by(|a, b| (a.priority, &a.name).cmp(&(b.priority, &b.name)));
    v
}

pub fn view(p: &MailProvider) -> MailProviderView {
    let (kind, detail) = match &p.kind {
        MailKind::Resend => ("resend", None),
        MailKind::Brevo => ("brevo", None),
        MailKind::Postmark => ("postmark", None),
        MailKind::Cloudflare { account_id } => ("cloudflare", Some(account_id.clone())),
        MailKind::GenericJson { url, .. } => ("generic_json", Some(url.clone())),
    };
    MailProviderView { name: p.name.clone(), kind: kind.into(), detail, from: p.from.clone(), enabled: p.enabled, priority: p.priority, has_key: !p.api_key.is_empty() }
}

fn no_ctl(s: &str) -> bool {
    !s.chars().any(|c| c.is_control())
}

fn valid_header_name(n: &str) -> bool {
    !n.is_empty() && n.len() <= 64 && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Checks a new provider list. A provider sent with an empty `api_key` keeps
/// the key of the existing provider with the same name, so the list can be
/// edited without sending keys again.
pub fn validate_providers(new: Vec<MailProvider>, old: &MailConfig) -> Res<Vec<MailProvider>> {
    if new.len() > MAX_PROVIDERS {
        return Err(format!("at most {MAX_PROVIDERS} mail providers"));
    }
    let mut out: Vec<MailProvider> = Vec::new();
    for mut p in new {
        p.name = p.name.trim().to_string();
        if p.name.is_empty() || p.name.chars().count() > 32 || !no_ctl(&p.name) {
            return Err("a provider needs a name of up to 32 characters".into());
        }
        if out.iter().any(|o| o.name == p.name) {
            return Err(format!("duplicate provider name {}", p.name));
        }
        if p.api_key.is_empty() {
            p.api_key = old.providers.iter().find(|o| o.name == p.name).map(|o| o.api_key.clone()).unwrap_or_default();
        }
        if p.api_key.is_empty() {
            return Err(format!("provider {} needs an api_key", p.name));
        }
        if p.api_key.len() > 1024 || !p.api_key.chars().all(|c| c.is_ascii_graphic()) {
            return Err(format!("provider {} has an invalid api_key", p.name));
        }
        if p.from.len() > 200 || !no_ctl(&p.from) || split_from(&p.from).is_none() {
            return Err(format!("provider {} needs a sender like \"PloyBall <no-reply@example.com>\"", p.name));
        }
        match &p.kind {
            MailKind::Cloudflare { account_id } if account_id.is_empty() || !account_id.chars().all(|c| c.is_ascii_alphanumeric()) => {
                return Err(format!("provider {} needs a valid Cloudflare account id", p.name));
            }
            MailKind::GenericJson { url, headers, body_template } => {
                if !url.starts_with("https://") || url.len() > 1024 || !no_ctl(url) {
                    return Err(format!("provider {} needs an https URL", p.name));
                }
                if headers.len() > 16 || headers.iter().any(|(n, v)| !valid_header_name(n) || v.len() > 1024 || !no_ctl(v)) {
                    return Err(format!("provider {} has an invalid header", p.name));
                }
                if body_template.is_empty() || body_template.len() > 8192 {
                    return Err(format!("provider {} needs a body template", p.name));
                }
            }
            _ => {}
        }
        out.push(p);
    }
    Ok(out)
}

/// Splits "Name <addr@host>" or "addr@host" into (name, address).
pub fn split_from(from: &str) -> Option<(String, String)> {
    let from = from.trim();
    let (name, addr) = match (from.rfind('<'), from.ends_with('>')) {
        (Some(i), true) => (from[..i].trim().trim_matches('"').trim().to_string(), from[i + 1..from.len() - 1].trim().to_string()),
        _ => (String::new(), from.to_string()),
    };
    let ok = addr.split_once('@').is_some_and(|(l, d)| !l.is_empty() && d.contains('.')) && addr.chars().all(|c| c.is_ascii_graphic());
    ok.then_some((name, addr))
}

// ---------------------------------------------------------------- request building

/// An HTTPS request to make. `Debug` hides header values (they carry keys).
#[derive(Clone, PartialEq)]
pub struct HttpRequestSpec {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl std::fmt::Debug for HttpRequestSpec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let names: Vec<&String> = self.headers.iter().map(|(n, _)| n).collect();
        f.debug_struct("HttpRequestSpec").field("url", &"<hidden>").field("headers", &names).field("body_len", &self.body.len()).finish()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct HttpReply {
    pub status: u16,
    pub body: Vec<u8>,
}

/// One email to send.
#[derive(Clone, Debug, PartialEq)]
pub struct Mail {
    pub to: String,
    pub subject: String,
    pub html: String,
    pub text: String,
}

fn pct(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn json_escape(s: &str) -> String {
    let quoted = serde_json::to_string(s).unwrap_or_default();
    quoted.get(1..quoted.len().saturating_sub(1)).unwrap_or_default().to_string()
}

/// Replaces `{name}` placeholders in a single pass (a value is never scanned
/// for placeholders again). Unknown braces stay as they are.
pub fn render(template: &str, vars: &[(&str, &str)], escape: fn(&str) -> String) -> String {
    let mut out = String::new();
    let mut rest = template;
    while let Some(i) = rest.find('{') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        match rest.find('}').and_then(|j| vars.iter().find(|(k, _)| *k == &rest[1..j]).map(|(_, v)| (j, v))) {
            Some((j, v)) => {
                out.push_str(&escape(v));
                rest = &rest[j + 1..];
            }
            None => {
                out.push('{');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn post_json(url: String, mut headers: Vec<(String, String)>, body: Value) -> HttpRequestSpec {
    headers.push(("Content-Type".into(), "application/json".into()));
    HttpRequestSpec { url, headers, body: serde_json::to_vec(&body).unwrap_or_default() }
}

/// Builds the HTTPS request for `mail` on `p`. `idem` is the idempotency key.
pub fn build_request(p: &MailProvider, mail: &Mail, idem: &str) -> Res<HttpRequestSpec> {
    let (from_name, from_addr) = split_from(&p.from).ok_or("invalid sender")?;
    let bearer = format!("Bearer {}", p.api_key);
    Ok(match &p.kind {
        MailKind::Resend => post_json(
            "https://api.resend.com/emails".into(),
            vec![("Authorization".into(), bearer), ("Idempotency-Key".into(), idem.into())],
            json!({ "from": p.from, "to": [mail.to], "subject": mail.subject, "html": mail.html, "text": mail.text }),
        ),
        MailKind::Brevo => post_json(
            "https://api.brevo.com/v3/smtp/email".into(),
            vec![("api-key".into(), p.api_key.clone()), ("Accept".into(), "application/json".into())],
            json!({
                "sender": if from_name.is_empty() { json!({ "email": from_addr }) } else { json!({ "name": from_name, "email": from_addr }) },
                "to": [{ "email": mail.to }],
                "subject": mail.subject,
                "htmlContent": mail.html,
                "textContent": mail.text,
            }),
        ),
        MailKind::Postmark => post_json(
            "https://api.postmarkapp.com/email".into(),
            vec![("X-Postmark-Server-Token".into(), p.api_key.clone()), ("Accept".into(), "application/json".into())],
            json!({ "From": p.from, "To": mail.to, "Subject": mail.subject, "HtmlBody": mail.html, "TextBody": mail.text, "MessageStream": "outbound" }),
        ),
        MailKind::Cloudflare { account_id } => post_json(
            format!("https://api.cloudflare.com/client/v4/accounts/{account_id}/email/sending/send"),
            vec![("Authorization".into(), bearer)],
            json!({
                "to": mail.to,
                "from": if from_name.is_empty() { json!(from_addr) } else { json!({ "address": from_addr, "name": from_name }) },
                "subject": mail.subject,
                "html": mail.html,
                "text": mail.text,
            }),
        ),
        MailKind::GenericJson { url, headers, body_template } => {
            let vars = [("to", mail.to.as_str()), ("subject", &mail.subject), ("html", &mail.html), ("text", &mail.text), ("idempotency_key", idem), ("api_key", &p.api_key)];
            let url = render(url, &vars, pct);
            let mut hs = Vec::new();
            for (n, v) in headers {
                let v = render(v, &vars, |s| s.to_string());
                if !no_ctl(&v) {
                    return Err(format!("header {n} would contain a control character"));
                }
                hs.push((n.clone(), v));
            }
            let body = render(body_template, &vars, json_escape);
            serde_json::from_str::<Value>(&body).map_err(|_| "the body template does not produce valid JSON".to_string())?;
            if !hs.iter().any(|(n, _)| n.eq_ignore_ascii_case("content-type")) {
                hs.push(("Content-Type".into(), "application/json".into()));
            }
            HttpRequestSpec { url, headers: hs, body: body.into_bytes() }
        }
    })
}

// ---------------------------------------------------------------- message texts

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// The subject and bodies for a job. Plain, English, short.
pub fn compose(job: &MailJob) -> Mail {
    let team = job.team_name.as_deref().filter(|t| !t.is_empty());
    let for_team = team.map(|t| format!(" for your team \"{t}\"")).unwrap_or_default();
    let for_team_html = html_escape(&for_team);
    let (subject, text, html) = match &job.template {
        MailTemplate::PasswordReset { link } => (
            "Reset your PloyBall password".to_string(),
            format!(
                "Hi,\n\nSomeone asked to reset the PloyBall password{for_team}. If that was you, open this link within 30 minutes:\n\n{link}\n\nIf it wasn't you, you can ignore this email. Your password stays as it is.\n\nThe PloyBall team\n"
            ),
            format!(
                "<p>Hi,</p><p>Someone asked to reset the PloyBall password{for_team_html}. If that was you, open this link within 30 minutes:</p><p><a href=\"{l}\">{l}</a></p><p>If it wasn't you, you can ignore this email. Your password stays as it is.</p><p>The PloyBall team</p>",
                l = html_escape(link)
            ),
        ),
        MailTemplate::PasswordChanged => (
            "Your PloyBall password was changed".to_string(),
            format!("Hi,\n\nThe password of your PloyBall account{for_team} was just changed, and every device was signed out.\n\nIf it wasn't you, reset your password again right away from the PloyBall sign-in page.\n\nThe PloyBall team\n"),
            format!("<p>Hi,</p><p>The password of your PloyBall account{for_team_html} was just changed, and every device was signed out.</p><p>If it wasn't you, reset your password again right away from the PloyBall sign-in page.</p><p>The PloyBall team</p>"),
        ),
        MailTemplate::Test => (
            "PloyBall test email".to_string(),
            "Hi,\n\nThis is a test email from PloyBall. Email sending works.\n\nThe PloyBall team\n".to_string(),
            "<p>Hi,</p><p>This is a test email from PloyBall. Email sending works.</p><p>The PloyBall team</p>".to_string(),
        ),
    };
    Mail { to: job.to.clone(), subject, html, text }
}

// ---------------------------------------------------------------- outbox

pub fn enqueue(s: &mut Store, now: Timestamp, to: &str, template: MailTemplate, team_name: Option<String>) -> u64 {
    let id = s.outbox.last_key_value().map_or(1, |(k, _)| k + 1);
    s.outbox.insert(id, Stored(MailJob { id, to: to.to_string(), template, team_name, created_at: now, attempts: vec![], state: MailState::Pending, next_attempt_at: None }));
    id
}

/// Drops the oldest finished jobs beyond `KEEP_FINISHED`.
pub fn trim(s: &mut Store) {
    let finished: Vec<u64> = s.outbox.iter().filter(|e| e.value().0.state != MailState::Pending).map(|e| *e.key()).collect();
    for id in finished.iter().take(finished.len().saturating_sub(KEEP_FINISHED)) {
        s.outbox.remove(id);
    }
}

pub fn pending_jobs(s: &Store) -> Vec<MailJob> {
    s.outbox.iter().filter(|e| e.value().0.state == MailState::Pending).map(|e| e.value().0).collect()
}

fn mask(email: &str) -> String {
    match email.split_once('@') {
        Some((l, d)) => format!("{}***@{d}", l.chars().next().unwrap_or('*')),
        None => "***".into(),
    }
}

pub fn status(s: &Store) -> MailStatus {
    let (mut pending, mut sent, mut failed) = (0, 0, 0);
    for e in s.outbox.iter() {
        match e.value().0.state {
            MailState::Pending => pending += 1,
            MailState::Sent { .. } => sent += 1,
            MailState::Failed { .. } => failed += 1,
        }
    }
    let recent = s
        .outbox
        .iter()
        .rev()
        .take(20)
        .map(|e| {
            let j = e.value().0;
            MailJobView { id: j.id, to: mask(&j.to), template: j.template.label().into(), created_at: j.created_at, attempts: j.attempts, state: j.state, next_attempt_at: j.next_attempt_at }
        })
        .collect();
    MailStatus { providers: s.mail.get().0.providers.iter().map(view).collect(), pending, sent, failed, recent }
}

// ---------------------------------------------------------------- sending

#[allow(async_fn_in_trait)]
pub trait MailSender {
    /// One HTTPS POST. `Err` means no answer (network error, timeout, reject).
    async fn send(&self, req: HttpRequestSpec) -> Result<HttpReply, String>;
}

/// Seconds to wait before the next try on the same provider, after `count`
/// tries so far: 30 s, then 120 s.
pub fn backoff_secs(count: u32) -> u64 {
    30 * 4u64.pow(count.saturating_sub(1).min(4))
}

/// How a provider's answer is treated.
#[derive(Debug, PartialEq)]
pub enum Verdict {
    Sent,
    /// Try the same provider again later.
    Retry(String),
    /// This provider refuses the job; use the next one.
    Skip(String),
}

pub fn classify(res: &Result<HttpReply, String>) -> Verdict {
    match res {
        Ok(r) if (200..300).contains(&r.status) => Verdict::Sent,
        Ok(r) => {
            let body: String = String::from_utf8_lossy(&r.body).chars().filter(|c| !c.is_control()).take(160).collect();
            let msg = format!("HTTP {}: {body}", r.status);
            if r.status == 429 || r.status == 408 || r.status >= 500 {
                Verdict::Retry(msg)
            } else {
                Verdict::Skip(msg)
            }
        }
        Err(e) => Verdict::Retry(format!("no answer: {e}")),
    }
}

/// What `process` leaves to its caller.
#[derive(Debug, PartialEq)]
pub enum Outcome {
    /// The job is finished (or was not pending).
    Done,
    /// Call `process` again after this many seconds.
    RetryAfter(u64),
}

/// The provider to use next for `job`: the first one not used up.
pub fn next_provider<'a>(job: &MailJob, providers: &'a [MailProvider]) -> Option<&'a MailProvider> {
    providers.iter().find(|p| job.attempts.iter().find(|a| a.provider == p.name).is_none_or(|a| !a.skipped && a.count < MAX_ATTEMPTS))
}

fn scrub(text: &str, key: &str) -> String {
    if key.is_empty() { text.to_string() } else { text.replace(key, "<hidden>") }
}

fn save(s: &mut Store, job: MailJob) {
    s.outbox.insert(job.id, Stored(job));
}

fn finish(job: &mut MailJob, state: MailState) {
    job.state = state;
    job.next_attempt_at = None;
    // The reset link carries the token: do not keep it once the job is over.
    if let MailTemplate::PasswordReset { link } = &mut job.template {
        link.clear();
    }
}

/// Makes progress on one job: tries providers in order until the mail is sent,
/// a retry is due later, or nothing is left to try. `now` reads the clock.
pub async fn process<S: MailSender>(sender: &S, id: u64, now: impl Fn() -> Timestamp) -> Outcome {
    loop {
        let Some((mut job, providers)) = crate::state::with(|s| s.outbox.get(&id).map(|j| (j.0, sorted_enabled(&s.mail.get().0)))) else {
            return Outcome::Done;
        };
        if job.state != MailState::Pending {
            return Outcome::Done;
        }
        let Some(p) = next_provider(&job, &providers) else {
            let last = job.attempts.iter().rev().find_map(|a| a.last_error.clone()).unwrap_or_else(|| "no mail provider is configured".into());
            finish(&mut job, MailState::Failed { last_error: last });
            crate::state::with_mut(|s| {
                save(s, job);
                trim(s);
            });
            return Outcome::Done;
        };
        let idx = match job.attempts.iter().position(|a| a.provider == p.name) {
            Some(i) => i,
            None => {
                job.attempts.push(ProviderAttempt { provider: p.name.clone(), count: 0, skipped: false, last_error: None });
                job.attempts.len() - 1
            }
        };
        job.attempts[idx].count += 1;
        crate::state::with_mut(|s| save(s, job.clone()));

        let verdict = match build_request(p, &compose(&job), &format!("ployball-mail-{id}")) {
            Ok(req) => classify(&sender.send(req).await),
            Err(e) => Verdict::Skip(e),
        };
        // Reload: the job may have changed while we waited on the network.
        let Some(mut job) = crate::state::with(|s| s.outbox.get(&id).map(|j| j.0)) else {
            return Outcome::Done;
        };
        if job.state != MailState::Pending {
            return Outcome::Done;
        }
        let Some(a) = job.attempts.iter_mut().find(|a| a.provider == p.name) else {
            return Outcome::Done;
        };
        let count = a.count;
        let result = match verdict {
            Verdict::Sent => {
                finish(&mut job, MailState::Sent { provider: p.name.clone(), at: now() });
                Some(Outcome::Done)
            }
            Verdict::Skip(e) => {
                a.skipped = true;
                a.last_error = Some(scrub(&e, &p.api_key));
                None
            }
            Verdict::Retry(e) => {
                a.last_error = Some(scrub(&e, &p.api_key));
                if count >= MAX_ATTEMPTS {
                    a.skipped = true;
                    None
                } else {
                    let wait = backoff_secs(count);
                    job.next_attempt_at = Some(now() + wait * SECOND);
                    Some(Outcome::RetryAfter(wait))
                }
            }
        };
        crate::state::with_mut(|s| {
            save(s, job);
            trim(s);
        });
        if let Some(o) = result {
            return o;
        }
    }
}

/// Seconds until a pending job is due, for re-arming timers after an upgrade.
pub fn due_in_secs(job: &MailJob, now: Timestamp) -> u64 {
    job.next_attempt_at.map_or(0, |t| t.saturating_sub(now).div_ceil(SECOND))
}

// ---------------------------------------------------------------- the real sender

mod ic {
    use super::*;

    #[derive(CandidType, serde::Serialize)]
    struct Header {
        name: String,
        value: String,
    }

    #[derive(CandidType, serde::Serialize)]
    #[allow(non_camel_case_types)]
    enum Method {
        post,
    }

    #[derive(CandidType, serde::Serialize)]
    struct Args {
        url: String,
        max_response_bytes: Option<u64>,
        method: Method,
        headers: Vec<Header>,
        #[serde(with = "serde_bytes")]
        body: Vec<u8>,
        /// Non-replicated: one node makes the call and its answer is taken as is.
        is_replicated: Option<bool>,
    }

    #[derive(CandidType, Deserialize)]
    struct Reply {
        status: candid::Nat,
        #[serde(with = "serde_bytes")]
        body: Vec<u8>,
    }

    pub struct IcMailSender;

    impl MailSender for IcMailSender {
        async fn send(&self, req: HttpRequestSpec) -> Result<HttpReply, String> {
            let size = (req.url.len() + req.body.len() + req.headers.iter().map(|(n, v)| n.len() + v.len()).sum::<usize>()) as u64;
            // Unused cycles are refunded; non-replicated calls cost less than this.
            let cycles = ic_cdk::api::cost_http_request(size, MAX_RESPONSE_BYTES);
            let args = Args {
                url: req.url,
                max_response_bytes: Some(MAX_RESPONSE_BYTES),
                method: Method::post,
                headers: req.headers.into_iter().map(|(name, value)| Header { name, value }).collect(),
                body: req.body,
                is_replicated: Some(false),
            };
            let reply = ic_cdk::call::Call::unbounded_wait(Principal::management_canister(), "http_request")
                .with_arg(&args)
                .with_cycles(cycles)
                .await
                .map_err(|e| format!("outcall failed: {e}"))?
                .candid::<Reply>()
                .map_err(|e| format!("unexpected outcall answer: {e}"))?;
            let status = u16::try_from(reply.status.0).map_err(|_| "bad status".to_string())?;
            Ok(HttpReply { status, body: reply.body })
        }
    }
}

pub use ic::IcMailSender;
