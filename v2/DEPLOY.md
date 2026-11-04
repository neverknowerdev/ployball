# Deploying PloyBall v2 to the Internet Computer

This guide takes you from a clean machine to a production deployment on ICP mainnet.
Do the steps in order: local first, then preview, then production.

Everything runs as two canisters:

- **backend**: the Rust canister in `crates/backend`. It holds all game state: users, sessions, teams, games, ratings and the sync outbox.
- **frontend**: an asset canister serving `frontend/out`, the v1 Next.js app exported as static files. Players open this web app. It runs the same Rust game engine in the browser, compiled to WASM, to plan moves.

Players sign in with an EVM wallet on Base or Robinhood Chain (regular or smart-contract wallets), a Solana wallet, a passkey, or email and password. With a wallet, they sign a text message and the canister checks the signature; no gas or transaction is needed. One account can have both.

## 1. Install the tools (once)

| Tool | Install |
| --- | --- |
| Rust (stable) + wasm target | `curl https://sh.rustup.rs -sSf \| sh` then `rustup target add wasm32-unknown-unknown` |
| Node.js 20+ | https://nodejs.org or `nvm install 22` |
| icp-cli + ic-wasm | `npm i -g @icp-sdk/icp-cli @icp-sdk/ic-wasm` |
| wasm-bindgen CLI (engine for the browser) | `cargo install wasm-bindgen-cli --version 0.2.129 --locked` (the version must match `crates/engine-wasm/Cargo.toml`) |

Check that it worked: `icp --version`, `cargo --version`, `node --version`, `wasm-bindgen --version`.

icp-cli is DFINITY's successor to `dfx`. `v2/icp.yaml` is its project file. Docs are at https://cli.internetcomputer.org.

## 2. Run it locally

```bash
cd v2
./scripts/deploy-local.sh          # add --fresh to wipe local state
```

The script does the following:

1. Starts a local ICP network.
2. Runs the Rust tests.
3. Builds and deploys both canisters.
4. Prints the app URL, which looks like `http://<frontend-id>.localhost:8000/`.

Open that URL in a browser. Either connect MetaMask, Rabby, or Coinbase Wallet in EOA mode (your wallet signs one message to sign in), or press **Sign up with email**. Then create a team. Then open a second browser profile with another wallet or email, press **Play Now** in both, and play a match against yourself.

To exercise the whole backend without a browser, run the bot smoke test. One bot signs in with a wallet and the other signs up with email; they get paired, play turns, and then one side gives up:

```bash
npm --prefix frontend run bindings
node frontend/scripts/smoke.mjs --host http://localhost:8000 --canister $(icp canister status backend -e local --id-only)
```

## 3. Create a deploy identity and fund it with cycles

Canisters on mainnet pay for compute and storage in **cycles**. You buy cycles by converting ICP.

```bash
icp identity new ployball-deployer        # prints a seed phrase: store it offline, it is the only backup
icp identity default ployball-deployer
icp identity principal                     # your controller principal
icp identity account-id                    # send ICP here (from an exchange or the NNS app)
icp token balance                          # wait until the ICP arrives
icp cycles mint --cycles 6t                # converts the needed ICP into cycles
icp cycles balance -n ic
```

How many cycles you need:

- A canister is created with about **2T cycles** (around $2.70), and the cycles that are left stay in the canister as its balance.
- One environment has two canisters, so creating it costs about **4T**. Keep another 1–2T as top-up headroom.
- A full preview plus production setup needs roughly **10–12T** to start. At the time of writing, 1T cycles costs about 1.35 USD, so that is about 15 USD.
- At PoC traffic the running cost is cents per day. The backend's freezing threshold is 90 days in production, which keeps it from being deleted if the balance runs low.

## 4. Deploy preview (ICP mainnet, wallet testnets)

Preview is a real mainnet deployment, but sign-in only accepts **Base Sepolia (84532)** and **Robinhood Chain Testnet (46630)**. Use it to test with real wallets before production.

```bash
./scripts/deploy-ic.sh preview --domain preview.ployball.fun
```

Preview is live at https://preview.ployball.fun (frontend `p5nce-kaaaa-aaaaa-qhxaq-cai`, backend `puojy-4iaaa-aaaaa-qhxba-cai`). Always pass `--domain preview.ployball.fun` on later deploys, or the custom domain stops being served and accepted for sign-in.

The first run creates the canisters and saves their ids in `v2/.icp/data/mappings/preview.ids.json`. **Commit that file.** Canister ids are public, and it is how later deploys, from any machine, find the same canisters instead of creating new ones. Later runs upgrade the canisters in place and keep all state.

The script ends by allowing sign-in only from the frontend's own `https://<id>.icp0.io` host, and it prints that URL.

Check that the deploy worked:

```bash
icp canister call backend health '()' -e preview --query
node frontend/scripts/smoke.mjs --host https://icp-api.io \
  --canister $(icp canister status backend -e preview --id-only) \
  --domain $(icp canister status frontend -e preview --id-only).icp0.io
```

## 5. Deploy production

Production signs in with **Base (8453)** and **Robinhood Chain (4663)** mainnet wallets.

```bash
./scripts/deploy-ic.sh production                              # asks you to type "yes"
./scripts/deploy-ic.sh production --domain play.ployball.fun  # same, plus a custom domain
```

Production is live at https://play.ployball.fun (frontend `smumd-iyaaa-aaaab-qhpga-cai`, backend `slvkx-faaaa-aaaab-qhpgq-cai`). Always pass `--domain play.ployball.fun` on later deploys, and take a snapshot of both canisters before each upgrade.

Then do these follow-ups.

1. **Add a backup controller.** If you lose the deploy identity, you can no longer upgrade or top up the canisters. Add a second principal, such as a hardware wallet or a teammate's identity:
   ```bash
   icp canister settings update backend --add-controller <principal> -e production
   icp canister settings update frontend --add-controller <principal> -e production
   ```
2. **Admins.** Controllers are admins automatically. To let another principal change settings without making it a controller, run:
   ```bash
   icp canister call backend admin_update_settings '(record { admins = opt vec { principal "<principal>" } })' -e production
   ```

### Custom domain

`--domain` writes `frontend/public/.well-known/ic-domains` into the deployed app and allows sign-in from that host. To make the domain resolve, follow these steps.

1. Add DNS records at your DNS provider:

   | Type | Name | Value |
   | --- | --- | --- |
   | CNAME | `play.ployball.fun` | `play.ployball.fun.icp1.io` |
   | TXT | `_canister-id.play.ployball.fun` | `<frontend canister id>` |
   | CNAME | `_acme-challenge.play.ployball.fun` | `_acme-challenge.play.ployball.fun.icp2.io` |

   A root domain (no subdomain) needs a provider that supports CNAME flattening or ALIAS records. On Cloudflare, keep all three records DNS-only (grey cloud), not proxied.

2. Register the domain with the boundary nodes, then check its status:
   ```bash
   curl -sL https://icp.net/custom-domains/v1/play.ployball.fun/validate
   curl -sL -X POST https://icp.net/custom-domains/v1/play.ployball.fun
   curl -sL https://icp.net/custom-domains/v1/play.ployball.fun      # wait for "registered"
   ```
   The current procedure is documented at https://docs.internetcomputer.org/building-apps/frontends/custom-domains/using-custom-domains. Follow that page if it differs from these steps.

## 6. Letting Claude deploy

Claude runs in a cloud container that starts fresh each session, so it needs three things from you. Never paste a key into the chat.

1. **Its own deploy identity**, made on your machine:
   ```bash
   icp identity new claude-deployer --storage plaintext   # store the seed phrase offline
   icp identity principal --identity claude-deployer      # Claude's principal
   icp identity export claude-deployer                    # the PEM, for step 2
   ```
2. **A cloud environment** for the project: [Project settings](#project-settings/environment) → Cloud environment → Add cloud environment.
   - Add the PEM as the secret `ICP_DEPLOYER_PEM`, or base64-encoded (`base64 < claude-deployer.pem | tr -d "\n"`) as `ICP_DEPLOYER_PEM_B64`, which survives settings fields that drop newlines. `deploy-ic.sh` imports it as the `ployball-ci` identity.
   - Allow the hosts `icp-api.io`, `icp0.io` and `ic0.app`, and keep package managers allowed.
3. **Control of the canisters.** Either works:
   - Recommended: you create the canisters with your own identity (step 4 above) and add Claude as a controller. Upgrades are paid from the canister's own cycles, so Claude's identity needs no cycles.
     ```bash
     icp canister settings update backend  --add-controller <claude principal> -e preview
     icp canister settings update frontend --add-controller <claude principal> -e preview
     ```
   - Or send cycles to Claude's identity and let it create the canisters itself, then add your own principal as a controller.

You can take access back at any time with `--remove-controller <claude principal>`. To keep production in your own hands, add Claude as a controller of preview only; Claude then prepares a release, and you run `./scripts/deploy-ic.sh production`.

No chain keys are needed today. Wallet sign-in only checks signatures (smart wallets also need a chain read, see "Solana and smart wallets" below), and the home-chain sync is a stub. When the sync is built, the canister will sign its own transactions with ICP threshold ECDSA, so there is still no private key to hand over.

## 7. Upgrading the canisters

Shipping a new version is the same command as the first deploy: `./scripts/deploy-ic.sh <env>`. It finds the canisters through `.icp/data/mappings/`, builds, and upgrades them in place.

- Only a controller can upgrade. Keep at least two: your own identity plus a backup such as a hardware wallet, and Claude's if it deploys.
- All data is in stable memory, so it survives upgrades. `post_upgrade` re-arms the daily housekeeping timer (`housekeeping_interval_secs` setting, default 24 h; `admin_housekeeping` runs it on demand) and retries any turn still waiting for randomness. Expiry is checked on read, so there is no periodic tick. The only init argument it re-applies is the `chains` list from `icp.yaml`.
- When a stored type changes, add only optional fields, and never reuse a stable `MemoryId`. That keeps old data decoding.
- Test each release on preview first. Before a risky production upgrade, take a snapshot, which you can restore if the upgrade goes wrong:
  ```bash
  icp canister stop backend -e production
  icp canister snapshot create backend -e production
  icp canister start backend -e production
  # if needed: icp canister snapshot restore backend <snapshot id> -e production
  ```

## 8. Day-to-day operations

| Task | Command |
| --- | --- |
| Ship a new version | `./scripts/deploy-ic.sh production` (upgrades in place, state is kept) |
| Health and counters | `icp canister call backend health '()' -e production --query` |
| Cycles left | `icp canister status backend -e production` |
| Top up | `icp canister top-up backend --amount 1T -e production` |
| Current settings | `icp canister call backend get_settings -e production --query` |
| Change a setting | `icp canister call backend admin_update_settings '(record { default_session_ttl_secs = opt (604800 : nat64) })' -e production` |
| Turn a chain off | `admin_update_settings` with the full `chains` list, using `enabled = false` for that chain |
| Passkey RP id | `admin_update_settings '(record { passkey_rp_id = opt "ployball.fun" })'` (`opt ""` clears it). `deploy-ic.sh` sets `ployball.fun` for production and `preview.ployball.fun` for preview when a matching `--domain` is passed. Unset (local, staging): the host the passkey is made on. Changing it later strands passkeys made under the old id. |
| Smart-wallet RPC URLs | `admin_update_settings '(record { evm_rpc_urls = opt vec { record { chain = "eip155:4663"; url = "https://..." } } })'` replaces the whole list (`opt vec {}` clears it). See "Solana and smart wallets" below. |
| Pending chain sync | `icp canister call backend sync_overview -e production --query` |

Settings live in canister state. `init_args` in `icp.yaml` is re-applied on every upgrade, but it only sets the fields it lists (`chains`). Changes made with `admin_update_settings`, such as allowed domains, admins and session length, survive upgrades.

### Solana and smart wallets

**Solana** (Sign In With Solana: the wallet signs the message with ed25519, the canister checks it; no RPC needed). Chains are CAIP-2 ids in the same `chains` setting: Solana mainnet is `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`, devnet is `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1`.

- Local and staging use the built-in defaults, which enable every chain, Solana included.
- Preview and production list their chains in `icp.yaml`, and Solana is **not** in that list, so it is off. To turn it on, add a record to that environment's `chains` and deploy, e.g. `record { chain_id = 0 : nat64; name = "Solana"; testnet = false; enabled = true; caip2 = opt "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" }` (devnet on preview: `name = "Solana Devnet"; testnet = true` and the devnet id). `admin_update_settings` needs the full `chains` list, like for any other chain; `init_args` re-applies the `icp.yaml` list on every upgrade, so keep the two in step.
- `chain_id` is 0 for non-EVM chains; the id is in `caip2`.

**Smart wallets** (Coinbase Smart Wallet, Safe and other contract wallets, also not yet deployed ones) sign with ERC-1271 / ERC-6492. The canister checks them with an `eth_call` through the [EVM RPC canister](https://github.com/dfinity/evm-rpc-canister) (`7hfb6-caaaa-aaaar-qadga-cai` on mainnet). A smart wallet is one account per chain (`eip155:<chainId>:0x...`), because the same address can be a different contract on another chain.

- Base mainnet (`eip155:8453`) uses the EVM RPC canister's built-in providers, so nothing needs configuring.
- Every other EVM chain (Base Sepolia, Robinhood Chain 4663 and 46630) needs a JSON-RPC URL in the `evm_rpc_urls` setting (a list of `chain` + `url`, https only), set by an admin:

  ```bash
  icp canister call backend admin_update_settings '(record { evm_rpc_urls = opt vec {
    record { chain = "eip155:46630"; url = "https://<robinhood testnet rpc>" };
    record { chain = "eip155:4663"; url = "https://<robinhood mainnet rpc>" };
    record { chain = "eip155:84532"; url = "https://<base sepolia rpc>" };
  } })' -e preview
  ```

  The setting survives upgrades (it is not in `icp.yaml`). URLs can carry API keys, so `get_settings` only returns them to admins. Without an entry, a smart-wallet sign-in on that chain fails with a clear message and regular wallets are not affected.
- Each smart-wallet check attaches 5B cycles to the call; the EVM RPC canister refunds what it does not use (a check costs a few hundred million). The backend canister needs a cycles balance for this. Checks are limited to 10 per minute per browser session.
- The RPC provider is trusted for the answer. Use a provider you trust for a chain you enable.

Before upgrading production, test the same build on preview. Stable memory keeps all data across upgrades. If you change a stored type, add only optional fields.

### Email sending

The canister sends password-reset and "password changed" emails itself, with an HTTPS outcall (non-replicated, so one node makes the call) to a mail provider. Providers are data, not code: an admin sets the list per environment and can switch provider later with no deploy. Nothing is sent until at least one enabled provider with a key is set; until then a reset request is accepted but its mail ends up `Failed` in the outbox.

Provider kinds: `Resend`, `Brevo`, `Postmark`, `Cloudflare = record { account_id }` (Cloudflare Email Sending), `Custom` (any HTTPS mail API, no code change, see "Any other provider" below) and `GenericJson` (the older JSON-only form of `Custom`; existing configs keep working). Providers are tried by `priority` (lowest first); a network error, timeout, 5xx or 429 retries the same provider after 30 s and 2 min (3 tries), a 4xx moves straight to the next provider. API keys and secrets are never returned by any query.

Configure Resend first and Brevo as fallback (`admin_set_mail_providers` replaces the whole list):

```bash
icp canister call backend admin_set_mail_providers '(vec {
  record { name = "resend"; kind = variant { Resend }; api_key = "re_..."; from = "PloyBall <no-reply@ployball.fun>"; enabled = true; priority = 10 : nat32 };
  record { name = "brevo"; kind = variant { Brevo }; api_key = "xkeysib-..."; from = "PloyBall <no-reply@ployball.fun>"; enabled = true; priority = 20 : nat32 };
})' -e preview
```

(`dfx canister call backend admin_set_mail_providers '(...)' --network ic` takes the same argument.) A Cloudflare entry is `kind = variant { Cloudflare = record { account_id = "<account id>" } }`. (Fields `api_secret` and `reply_to` are optional and may be left out.) Use the preview environment with `-e preview` and production with `-e production`; each has its own list.

### Any other provider (`Custom`)

Every provider entry has `name`, `kind`, `api_key`, `from`, `enabled`, `priority`, plus the optional `api_secret` and `reply_to` (leave them out, or write `api_secret = null`). On an update, an empty `api_key` keeps the stored one and an absent `api_secret` keeps the stored one (`opt ""` clears it).

`kind = variant { Custom = record { url; headers; body_template; format; token; success_check } }`:

- `url`, header values and `body_template` may use these placeholders: `{to} {subject} {html} {text} {idempotency_key} {from}` (the full `Name <addr>`) `{from_name} {from_address} {reply_to} {api_key} {api_secret} {api_key_base64} {token}`. Values in the URL are percent-encoded; header values are used as they are (a header that renders empty, such as `Reply-To` without a reply-to, is left out); values in the body are escaped for `format`.
- `format = variant { Json }`: values are JSON-escaped, so write placeholders inside quotes (`"to": "{to}"`); the template must render to valid JSON. `variant { Form }`: values are percent-encoded, for `application/x-www-form-urlencoded`. The `Content-Type` header defaults to match; set your own header to override.
- `{api_key_base64}` is base64 of `api_key`, for HTTP Basic auth: store `user:password` as the key and send `Authorization: Basic {api_key_base64}`.
- `token = opt record { url; headers; body_template; format; token_field; expires_field }` adds a first request that trades `api_key` / `api_secret` for a token (OAuth client credentials or refresh token). Its templates may use `{api_key} {api_secret} {api_key_base64}`. The answer's `token_field` (default `access_token`; dotted paths work) becomes `{token}` in the send request; `expires_field` (default `expires_in`, seconds; 50 minutes if missing) sets the cache time. The token is kept in memory until 60 s before it expires, and a 401 on the send drops it and retries once with a new one.
- `success_check = opt record { json_field; equals }`: for APIs that answer 200 even on failure. The send only counts if that JSON field (compared as text, e.g. `"true"`) matches; otherwise the provider is skipped for that mail.

`admin_set_mail_providers` checks the entry: https only, sizes, no control characters, and the templates must render (valid JSON for `Json`) on a sample mail. Test every new provider with `admin_test_mail`.

The examples below are the whole list (the call replaces it); put them together as needed. Field names follow each provider's public API docs as we know them; confirm against the current docs before going live.

Resend and Brevo are built in: see the example above.

Maileroo (API key header; the endpoint and field names are to be confirmed in their docs):

```bash
icp canister call backend admin_set_mail_providers '(vec {
  record { name = "maileroo"; api_key = "<key>"; from = "PloyBall <no-reply@ployball.fun>"; enabled = true; priority = 30 : nat32;
    kind = variant { Custom = record {
      url = "https://smtp.maileroo.com/api/v2/emails";
      headers = vec { record { "X-API-Key"; "{api_key}" } };
      body_template = "{\"from\":{\"address\":\"{from_address}\",\"display_name\":\"{from_name}\"},\"to\":[{\"address\":\"{to}\"}],\"subject\":\"{subject}\",\"html\":\"{html}\",\"plain\":\"{text}\"}";
      format = variant { Json }; token = null; success_check = null } } };
})' -e preview
```

Mailgun (form body plus Basic auth; the key is `api:<your private API key>`; EU accounts use `api.eu.mailgun.net`):

```bash
icp canister call backend admin_set_mail_providers '(vec {
  record { name = "mailgun"; api_key = "api:key-..."; from = "PloyBall <no-reply@mg.ployball.fun>"; enabled = true; priority = 30 : nat32;
    kind = variant { Custom = record {
      url = "https://api.mailgun.net/v3/mg.ployball.fun/messages";
      headers = vec { record { "Authorization"; "Basic {api_key_base64}" } };
      body_template = "from={from}&to={to}&subject={subject}&html={html}&text={text}";
      format = variant { Form }; token = null; success_check = null } } };
})' -e preview
```

SendPulse (token step: client id as `api_key`, client secret as `api_secret`; the send answers 200 with `{"result":false}` on failure, hence the success check; the SMTP API wants the html as base64 in some accounts, so test it):

```bash
icp canister call backend admin_set_mail_providers '(vec {
  record { name = "sendpulse"; api_key = "<client id>"; api_secret = opt "<client secret>"; from = "PloyBall <no-reply@ployball.fun>"; enabled = true; priority = 30 : nat32;
    kind = variant { Custom = record {
      url = "https://api.sendpulse.com/smtp/emails";
      headers = vec { record { "Authorization"; "Bearer {token}" } };
      body_template = "{\"email\":{\"subject\":\"{subject}\",\"html\":\"{html}\",\"text\":\"{text}\",\"from\":{\"name\":\"{from_name}\",\"email\":\"{from_address}\"},\"to\":[{\"email\":\"{to}\"}]}}";
      format = variant { Json };
      token = opt record {
        url = "https://api.sendpulse.com/oauth/access_token"; headers = vec {};
        body_template = "{\"grant_type\":\"client_credentials\",\"client_id\":\"{api_key}\",\"client_secret\":\"{api_secret}\"}";
        format = variant { Json }; token_field = null; expires_field = null };
      success_check = opt record { json_field = "result"; equals = "true" } } } };
})' -e preview
```

Postwing (Bearer token, `https://api.postwing.app/api/send`; the field names below are a guess from the common shape, to be confirmed against their docs before use):

```bash
icp canister call backend admin_set_mail_providers '(vec {
  record { name = "postwing"; api_key = "<key>"; from = "PloyBall <no-reply@ployball.fun>"; enabled = true; priority = 30 : nat32;
    kind = variant { Custom = record {
      url = "https://api.postwing.app/api/send";
      headers = vec { record { "Authorization"; "Bearer {api_key}" } };
      body_template = "{\"from\":\"{from}\",\"to\":\"{to}\",\"subject\":\"{subject}\",\"html\":\"{html}\",\"text\":\"{text}\"}";
      format = variant { Json }; token = null; success_check = null } } };
})' -e preview
```

A generic recipe for a provider not listed: (1) find its "send one email" HTTPS endpoint, the auth scheme and the body fields in its API docs. (2) Put the auth in `headers` (`Bearer {api_key}`, `Basic {api_key_base64}`, or a custom header with `{api_key}`). (3) Write the body in `body_template` with the placeholders above; choose `Json` or `Form`. (4) If it needs an OAuth token first (client credentials or refresh token), fill `token` and use `{token}` in the send; Gmail's refresh-token flow is `url = "https://oauth2.googleapis.com/token"`, form body `client_id={api_key}&client_secret={api_secret}&refresh_token=<refresh token>&grant_type=refresh_token`, then send as Bearer to their messages endpoint (which takes a base64url RFC 822 message, so it is not a fit without a code change). (5) If it answers 200 on failure, add a `success_check`. (6) Run `admin_test_mail` and read `admin_mail_status`.

Not covered: providers that need each request signed (Amazon SES with AWS SigV4, for example) or an RFC 822 message body. Those still need code.

DNS for the sending domain (here `ployball.fun`; use the exact records your provider shows when you add the domain):

- **SPF**: one TXT record on the domain with a single `v=spf1 ...` value that includes every sender you use, e.g. `v=spf1 include:amazonses.com include:spf.brevo.com ~all` (Resend sends through Amazon SES; Brevo, Postmark and Cloudflare list their own include in their dashboards). A domain may have only one SPF record, so merge them.
- **DKIM**: the CNAME/TXT records each provider asks for (selector names differ per provider, so several can coexist).
- **DMARC**: exactly one TXT record on `_dmarc.ployball.fun`, e.g. `v=DMARC1; p=none; rua=mailto:<your inbox>`. Start with `p=none`, move to `quarantine` once reports look clean.
- **Purelymail**: leave the MX records (and the Purelymail SPF include, if you receive mail there) as they are. Providers need no MX on the root domain; if a provider insists on a bounce subdomain, it asks for records on that subdomain only.

Rotate a key: create the new key at the provider, then resend the list with the new `api_key` for that provider, or send the provider with an empty `api_key` to keep the current one (matched by `name`). To switch provider, add the new one with a lower `priority` number, or set `enabled = false` on the old one. Delete the old key at the provider afterwards.

Check it works and what is going on (admin only):

```bash
icp canister call backend admin_test_mail '("you@example.com")' -e preview   # returns a job id
icp canister call backend admin_mail_status '()' -e preview
```

`admin_mail_status` lists the providers (without keys), counts of pending, sent and failed jobs, and the last 20 jobs with masked addresses, per-provider tries, the last error and the provider that sent it. The outbox keeps the last 200 finished jobs. Each outcall attaches cycles (refunded when unused), so the canister needs a cycles balance.

## 9. GitHub workflows and versions

Three workflows live in `.github/workflows/`:

| Workflow | Runs on | What it does |
| --- | --- | --- |
| `ci.yml` | every PR and push to main | Rust tests, canister wasm build, frontend typecheck and build |
| `staging.yml` | on demand: a `/staging` comment on a PR, or Run workflow with a PR number | Deploys the PR to a local ICP network on the runner and serves it at https://staging.ployball.fun |
| `release.yml` | every merge to main that touches `v2/` | Tags a date version, deploys preview, then waits for approval to deploy production |

### Versions

Versions are release dates in UTC: `2026.11.01`, and `2026.11.01-2`, `-3` and so on for later releases on the same day. Each release is a tag `v<version>` with a GitHub Release and generated notes. PR builds on staging get `2026.11.01-pr.52+sha.abc1234`, and nothing is tagged for them. `scripts/version.sh` computes the version from the git tags; nothing is committed back.

The version is baked in at build time (`PLOYBALL_VERSION` for the backend, `NEXT_PUBLIC_APP_VERSION` for the frontend). The home page shows it under the main content, and `health` returns it. Local builds show the crate version and `dev`.

### Staging

There is one staging environment, shared by all PRs. Start it by commenting `/staging` on a PR (people with write access only), or from Actions → Staging → Run workflow with the PR number and optional hours. Claude starts it the same way, through the workflow_dispatch API. A new start for any PR replaces the running one, and closing that PR stops it. Both triggers read the workflow from main. The job:

1. starts a local ICP network (PocketIC) on the GitHub runner, so no mainnet canisters or cycles are used,
2. deploys both canisters and runs the bot smoke test,
3. points staging.ployball.fun at the runner through the `ployball-staging` Cloudflare tunnel (`.github/scripts/staging-tunnel.sh` creates the tunnel and DNS record on first use),
4. comments the link on the PR and keeps it up for 3 hours (`STAGING_HOURS`).

Every run starts with an empty game, because the state lives only in the job. Comment `/staging` again to bring a PR back. Sign-in on staging accepts any domain and every chain, like the local environment.

### Production approval

`release.yml` deploys preview automatically, then the production job waits for a reviewer in the `production` GitHub environment. Before upgrading, it snapshots both canisters (`scripts/snapshot-ic.sh production`, keeps the 3 newest). If a newer version is merged while one is waiting, the newer one replaces it. The job refuses to run if the environment has no required reviewer.

To roll back after a bad upgrade, restore the snapshot printed in the job log:

```bash
icp canister stop backend -e production
icp canister snapshot restore backend <snapshot id> -e production
icp canister start backend -e production
```

### One-time setup

In the repo's Settings:

1. **Secrets and variables → Actions → New repository secret** `CLOUDFLARE_API_TOKEN`. Create the token at https://dash.cloudflare.com/profile/api-tokens with *Account → Cloudflare Tunnel → Edit*, *Zone → Zone → Read* and *Zone → DNS → Edit* for `ployball.fun`.
2. **Environments → New environment** `preview`, with the secret `ICP_DEPLOYER_PEM_B64` (the deploy identity's PEM, base64-encoded as in section 6).
3. **Environments → New environment** `production`, with the same secret, **Required reviewers** set to yourself, and *Deployment branches and tags* limited to `main`.

The deploy identity must control the canisters of both environments.

## 10. What this PoC does not do yet

- **Emails are not verified, and there is no password reset.** The canister would need an HTTPS outcall to a mail provider to send a confirmation or reset link. Until then, anyone can register an address they don't own, and a forgotten password can't be recovered. A signed-in player can change their password with `auth_change_password`.
- **EOA wallets only.** Smart wallets (Coinbase Smart Wallet, Safe) sign with EIP-1271/6492, which the canister cannot check yet, so those users see an "invalid signature" error.
- **Home-chain ledger is a stub.** Finished games are queued per chain in an outbox (`sync_overview`), but nothing is written onchain yet.
- **The Farcaster / Base App mini-app frame is not wired.** The v1 `/.well-known/farcaster.json` route and the Zealy pages needed a server, so they are not in the static export. The app still loads inside the Base App, but that app's smart wallet can't sign in yet (see above).
- **Live updates use polling.** The lobby is polled every 3 s and a running game every 1.5 s. These are query calls, so they are cheap.
- **Robinhood Chain RPC URLs** in `frontend/lib/chains.ts` are only used when a wallet needs to add the chain. Check them, or set `NEXT_PUBLIC_ROBINHOOD_RPC_URL` and `NEXT_PUBLIC_ROBINHOOD_TESTNET_RPC_URL` at build time.
- **No certified queries.** Query answers such as the leaderboard and game views are trusted from one replica. Update calls such as moves and sign-in go through consensus.
- **The leaderboard scans all teams** on each call. That is fine for thousands of teams; at larger scale it needs a sorted index.
- **World ID is hooks only.** Verification records and a per-mode policy exist, but every mode is set to off.
