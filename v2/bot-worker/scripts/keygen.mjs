// Prints a new Ed25519 key for the bot worker. Nothing is written to disk.
import { Ed25519KeyIdentity } from '@icp-sdk/core/identity';
import { randomBytes } from 'node:crypto';

const secret = new Uint8Array(randomBytes(32));
const identity = Ed25519KeyIdentity.fromSecretKey(secret);
console.log(`Principal (for SettingsUpdate.bot_keys): ${identity.getPrincipal().toText()}`);
console.log(`BOT_KEY (secret, base64):                ${Buffer.from(secret).toString('base64')}`);
