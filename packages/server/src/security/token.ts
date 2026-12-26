import { createHash, randomBytes } from 'node:crypto';

const DEFAULT_TOKEN_BYTES = 32;

export interface TokenPair {
  rawToken: string;
  tokenHash: string;
}

export function generateOpaqueToken(byteLength: number = DEFAULT_TOKEN_BYTES): string {
  return randomBytes(byteLength).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function createTokenPair(byteLength: number = DEFAULT_TOKEN_BYTES): TokenPair {
  const rawToken = generateOpaqueToken(byteLength);
  return {
    rawToken,
    tokenHash: hashToken(rawToken),
  };
}
