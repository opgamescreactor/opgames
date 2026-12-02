import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type http from 'http';
import type express from 'express';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  name: string | null;
  isAnonymous: boolean;
}

let cachedProjectId = '';

function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  try {
    const configPath = path.resolve('firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
      if (parsed?.projectId) {
        cachedProjectId = String(parsed.projectId).trim();
        return cachedProjectId;
      }
    }
  } catch {}
  cachedProjectId = String(process.env.FIREBASE_PROJECT_ID || 'modular-pointer-dh7nb').trim();
  return cachedProjectId;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let certCache: Record<string, string> = {};
let certCacheExpiresAt = 0;
let pendingCertFetch: Promise<Record<string, string>> | null = null;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(certCache).length > 0 && now < certCacheExpiresAt) {
    return certCache;
  }
  if (pendingCertFetch) return pendingCertFetch;

  pendingCertFetch = (async () => {
    try {
      const res = await fetch(GOOGLE_CERTS_URL, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) {
        throw new Error(`Failed to load Google public certs (${res.status})`);
      }
      const data = (await res.json()) as Record<string, string>;
      const cc = res.headers.get('cache-control') || '';
      const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
      const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
      if (data && typeof data === 'object' && Object.keys(data).length > 0) {
        certCache = data;
        certCacheExpiresAt = Date.now() + maxAgeSec * 1000;
      }
      return certCache;
    } finally {
      pendingCertFetch = null;
    }
  })();

  return pendingCertFetch;
}

function decodeBase64UrlJson<T = Record<string, unknown>>(segment: string): T | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const raw = Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function decodeBase64UrlBuffer(segment: string): Buffer | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    return Buffer.from(padded + '='.repeat(padLen), 'base64');
  } catch {
    return null;
  }
}

export async function verifyRawFirebaseToken(token: unknown): Promise<VerifiedFirebaseUser | null> {
  if (typeof token !== 'string') return null;
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 8192) return null;

  const parts = trimmed.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    user_id?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email?: unknown;
    name?: unknown;
    firebase?: { sign_in_provider?: unknown };
  }>(payloadB64);

  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const projectId = getFirebaseProjectId();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.aud !== projectId) return null;
  if (payload.iss !== expectedIssuer) return null;

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub || !/^[a-zA-Z0-9_-]{1,128}$/.test(sub)) return null;

  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) return null;

  const signatureBuf = decodeBase64UrlBuffer(signatureB64);
  if (!signatureBuf || signatureBuf.length === 0) return null;

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) return null;

  const signingInput = `${headerB64}.${payloadB64}`;
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(signingInput);
  verifier.end();

  let validSig = false;
  try {
    validSig = verifier.verify(certPem, signatureBuf);
  } catch {
    validSig = false;
  }
  if (!validSig) return null;

  return {
    uid: sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    name: typeof payload.name === 'string' ? payload.name : null,
    isAnonymous: payload.firebase?.sign_in_provider === 'anonymous'
  };
}

export async function verifyFirebaseBearerHeader(
  req: http.IncomingMessage
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return null;
  return verifyRawFirebaseToken(match[1]);
}

function normalizeHost(raw: string | undefined): string {
  return String(raw || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
}

export function isAllowedSameOriginRequest(req: http.IncomingMessage): boolean {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!originHeader) {
    // Allow direct non-CORS/same-origin requests unless Sec-Fetch-Site explicitly signals cross-site
    const fetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].toLowerCase() : '';
    return fetchSite !== 'cross-site';
  }

  let originHost = '';
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    originHost = parsed.host.toLowerCase();
  } catch {
    return false;
  }

  const forwardedHost = normalizeHost(
    typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined
  );
  const directHost = normalizeHost(req.headers.host);

  if (forwardedHost && originHost === forwardedHost) return true;
  if (directHost && originHost === directHost) return true;

  // Support localhost / 127.0.0.1 loopback equivalents on the same port
  const localOriginMatch = /^(localhost|127\.0\.0\.1)(:\d+)?$/.exec(originHost);
  const localDirectMatch = /^(localhost|127\.0\.0\.1)(:\d+)?$/.exec(directHost);
  if (localOriginMatch && localDirectMatch && (localOriginMatch[2] || '') === (localDirectMatch[2] || '')) {
    return true;
  }

  return false;
}

export function requireSameOriginMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (!isAllowedSameOriginRequest(req)) {
    return res.status(403).json({ ok: false, error: 'Cross-origin request rejected.' });
  }
  return next();
}
