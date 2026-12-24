/// <reference types="node" />
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { corsHeaders } from '../src/http';
import { parseSecretKey } from '../src/key';

describe('parseSecretKey', () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const seed = Buffer.from(privateKey.export({ format: 'jwk' }).d!, 'base64url');

  it('reads base64 and PEM', () => {
    const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    expect(Buffer.from(parseSecretKey(`${seed.toString('base64')}\n`))).toEqual(seed);
    expect(Buffer.from(parseSecretKey(pem))).toEqual(seed);
    expect(Buffer.from(parseSecretKey(pem.replace(/\n/g, '\\n')))).toEqual(seed);
  });

  it('rejects other lengths without echoing the input', () => {
    expect(() => parseSecretKey('c2VjcmV0')).toThrow('32 bytes');
    expect(() => parseSecretKey('!!!')).toThrow('base64');
  });
});

describe('corsHeaders', () => {
  it('allows only the game origins', () => {
    expect(corsHeaders('https://play.ployball.fun')['Access-Control-Allow-Origin']).toBe('https://play.ployball.fun');
    expect(corsHeaders('https://evil.example')['Access-Control-Allow-Origin']).toBeUndefined();
  });
});
