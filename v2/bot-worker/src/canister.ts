import { HttpAgent } from '@icp-sdk/core/agent';
import { Ed25519KeyIdentity } from '@icp-sdk/core/identity';
import { createActor, type Backend } from './bindings/backend';
import { parseSecretKey } from './key';

export function connect(env: { CANISTER_ID: string; IC_HOST?: string; BOT_KEY?: string }): Backend {
  if (!env.CANISTER_ID) throw new Error('CANISTER_ID is not set (deploy with --env preview or --env prod)');
  if (!env.BOT_KEY) throw new Error('BOT_KEY secret is not set');
  const host = env.IC_HOST || 'https://icp-api.io';
  const agent = HttpAgent.createSync({
    host,
    identity: Ed25519KeyIdentity.fromSecretKey(parseSecretKey(env.BOT_KEY)),
    // Workers reject a `fetch` that is called as another object's method.
    fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input as RequestInfo, init),
    shouldFetchRootKey: /localhost|127\.0\.0\.1/.test(host),
  });
  return createActor(env.CANISTER_ID, { agent });
}
