// WebAuthn in the browser, in the canister's types. The canister runs the
// ceremony's checks itself; this file only starts the browser ceremony and
// converts between base64url (what @simplewebauthn/browser speaks) and bytes.

import { base64URLStringToBuffer, browserSupportsWebAuthn, bufferToBase64URLString, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { PasskeyAssertion, PasskeyOptions, PasskeyRegistration } from '@/lib/backend';

export const passkeysSupported = (): boolean => typeof window !== 'undefined' && browserSupportsWebAuthn();

export const toB64 = (b: ArrayBuffer | Uint8Array): string => bufferToBase64URLString(b instanceof Uint8Array ? (b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) : b);
export const fromB64 = (s: string): Uint8Array => new Uint8Array(base64URLStringToBuffer(s));

/** The credential id of a `passkey:<b64url>` identity. */
export const credentialIdOf = (identity: string): Uint8Array => fromB64(identity.slice('passkey:'.length));

const PARAMS = [{ type: 'public-key' as const, alg: -7 }, { type: 'public-key' as const, alg: -8 }, { type: 'public-key' as const, alg: -257 }];

/** A browser ceremony the player closed or refused. */
export function isPasskeyCancel(e: unknown): boolean {
  const name = (e as { name?: string; cause?: { name?: string } } | null)?.cause?.name ?? (e as { name?: string } | null)?.name;
  return name === 'NotAllowedError' || name === 'AbortError';
}

export function passkeyErrorText(e: unknown): string {
  if (isPasskeyCancel(e)) return 'The passkey request was cancelled or timed out. Try again.';
  const name = (e as { name?: string } | null)?.name;
  if (name === 'InvalidStateError') return 'This device already has a passkey for this account.';
  if (name === 'SecurityError') return 'Passkeys do not work on this address.';
  return (e as Error)?.message ?? 'The passkey could not be used.';
}

export async function createPasskey(o: PasskeyOptions, userName: string): Promise<PasskeyRegistration> {
  const handle = o.user_handle;
  if (!handle) throw new Error('The server sent no passkey user handle');
  const rpId = o.rp_id ?? window.location.hostname;
  const res = await startRegistration({
    optionsJSON: {
      rp: { id: rpId, name: 'PloyBall' },
      user: { id: toB64(handle), name: userName, displayName: userName },
      challenge: toB64(o.challenge),
      pubKeyCredParams: PARAMS,
      timeout: 120_000,
      attestation: 'none',
      excludeCredentials: o.exclude_credentials.map((id) => ({ id: toB64(id), type: 'public-key' as const })),
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    },
  });
  return {
    credential_id: fromB64(res.id),
    attestation_object: fromB64(res.response.attestationObject),
    client_data_json: fromB64(res.response.clientDataJSON),
    transports: res.response.transports ?? [],
  };
}

/** Signs the challenge with a passkey. `allow` limits it to those credential ids (none = any passkey for this site). */
export async function getPasskey(o: PasskeyOptions, allow?: Uint8Array[]): Promise<PasskeyAssertion> {
  const ids = allow ?? o.allow_credentials;
  const res = await startAuthentication({
    optionsJSON: {
      rpId: o.rp_id ?? window.location.hostname,
      challenge: toB64(o.challenge),
      timeout: 120_000,
      userVerification: 'required',
      allowCredentials: ids.map((id) => ({ id: toB64(id), type: 'public-key' as const })),
    },
  });
  return {
    credential_id: fromB64(res.id),
    authenticator_data: fromB64(res.response.authenticatorData),
    client_data_json: fromB64(res.response.clientDataJSON),
    signature: fromB64(res.response.signature),
    user_handle: res.response.userHandle ? fromB64(res.response.userHandle) : undefined,
  };
}

/** "iPhone · Safari": labels this browser's session on the Account page. */
export function deviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Browser';
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS|HeadlessChrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${browser}`;
}
