import type { AstroCookies } from 'astro';
import bcrypt from 'bcryptjs';
import { env } from 'cloudflare:workers';
import { db, schema } from '../db';
import { eq, or } from 'drizzle-orm';
import type { User } from '../db/schema';

const SESSION_COOKIE = 'sipusba_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_SECONDS = 15 * 60; // 15 minutes

// Pre-computed dummy bcrypt hash (cost 10) for constant-time login failure
const DUMMY_BCRYPT_HASH = '$2b$10$A578PchThiRNypresZjaCOq0wxYJi0NjWT29xzVnuNGLFwuGL1/pS';

export interface SessionData {
  userId: number;
  role: 'student' | 'admin';
  name: string;
  exp: number;
}

interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

function getSessionKv(): KvNamespaceLike | null {
  try {
    if (typeof env !== 'undefined' && env?.SESSION && typeof env.SESSION.get === 'function') {
      return env.SESSION as KvNamespaceLike;
    }
  } catch {
    // Ignore outside Cloudflare request context
  }
  const globalKv = (globalThis as any)?.SESSION;
  if (globalKv && typeof globalKv.get === 'function') {
    return globalKv as KvNamespaceLike;
  }
  return null;
}

let devEphemeralSecret: string | null = null;

function getHmacSecret(): string | null {
  try {
    if (typeof env !== 'undefined' && typeof env?.SESSION_SECRET === 'string' && env.SESSION_SECRET.length >= 16) {
      return env.SESSION_SECRET;
    }
  } catch {
    // Ignore outside Cloudflare request context
  }
  if (typeof process !== 'undefined' && process.env?.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  if (!import.meta.env.PROD) {
    if (!devEphemeralSecret) {
      devEphemeralSecret = generateRandomHex(32);
    }
    return devEphemeralSecret;
  }
  return null;
}

function generateRandomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signSessionToken(data: SessionData, secret: string): Promise<string> {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(data));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuffer));
  return `hmac.${payloadB64}.${sigB64}`;
}

async function verifySignedSessionToken(token: string, secret: string): Promise<SessionData | null> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'hmac') return null;

  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return null;

    const payloadJson = new TextDecoder().decode(fromBase64Url(payloadB64));
    const data = JSON.parse(payloadJson) as SessionData;
    if (!data?.userId || typeof data.exp !== 'number' || data.exp <= Date.now()) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function shouldUseSecureCookie(request?: Request): boolean {
  if (request) {
    try {
      const url = new URL(request.url);
      if (url.protocol === 'https:') return true;
      if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return false;
    } catch {
      // Fall through to PROD check
    }
  }
  return Boolean(import.meta.env.PROD);
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hashed: string): Promise<boolean> {
  return bcrypt.compare(plain, hashed);
}

export async function createSession(cookies: AstroCookies, user: User, request?: Request): Promise<void> {
  userCache.delete(cookies);

  const data: SessionData = {
    userId: user.id,
    role: user.role as 'student' | 'admin',
    name: user.name,
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
  };

  let cookieValue: string;
  const kv = getSessionKv();

  if (kv) {
    const sessionId = generateRandomHex(32);
    await kv.put(`sess:${sessionId}`, JSON.stringify(data), {
      expirationTtl: SESSION_TTL_SECONDS,
    });
    cookieValue = `kv.${sessionId}`;
  } else {
    const secret = getHmacSecret();
    if (!secret) {
      throw new Error('Session store (KV) atau SESSION_SECRET belum dikonfigurasi.');
    }
    cookieValue = await signSessionToken(data, secret);
  }

  cookies.set(SESSION_COOKIE, cookieValue, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(request),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function destroySession(cookies: AstroCookies): Promise<void> {
  userCache.delete(cookies);
  const existing = cookies.get(SESSION_COOKIE)?.value;
  if (existing?.startsWith('kv.')) {
    const kv = getSessionKv();
    const sessionId = existing.slice(3);
    if (kv && sessionId) {
      try {
        await kv.delete(`sess:${sessionId}`);
      } catch {
        // Best-effort cleanup
      }
    }
  }
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

// Astro creates one AstroCookies instance per request, so this caches the user
// lookup for the lifetime of a single request (page + layout share the result).
const userCache = new WeakMap<AstroCookies, Promise<User | null>>();

export function getCurrentUser(cookies: AstroCookies): Promise<User | null> {
  let pending = userCache.get(cookies);
  if (!pending) {
    pending = loadCurrentUser(cookies);
    userCache.set(cookies, pending);
  }
  return pending;
}

async function loadCurrentUser(cookies: AstroCookies): Promise<User | null> {
  const cookie = cookies.get(SESSION_COOKIE);
  if (!cookie || !cookie.value) return null;

  const rawToken = cookie.value;
  let data: SessionData | null = null;

  try {
    if (rawToken.startsWith('kv.')) {
      const kv = getSessionKv();
      const sessionId = rawToken.slice(3);
      if (!kv || !sessionId) return null;

      const stored = await kv.get(`sess:${sessionId}`);
      if (!stored) return null;

      const parsed = JSON.parse(stored) as SessionData;
      if (!parsed?.userId || (typeof parsed.exp === 'number' && parsed.exp <= Date.now())) {
        return null;
      }
      data = parsed;
    } else if (rawToken.startsWith('hmac.')) {
      const secret = getHmacSecret();
      if (!secret) return null;
      data = await verifySignedSessionToken(rawToken, secret);
    } else {
      // Reject legacy unsigned base64 cookies immediately
      return null;
    }

    if (!data?.userId) return null;

    const user = await db.select().from(schema.users).where(eq(schema.users.id, data.userId)).get();
    return user || null;
  } catch {
    return null;
  }
}

export async function authenticateUser(identifier: string, pass: string): Promise<{ user?: User; error?: string }> {
  const trimmed = identifier.trim();
  const user = await db
    .select()
    .from(schema.users)
    .where(or(eq(schema.users.nim_nip, trimmed), eq(schema.users.email, trimmed.toLowerCase()), eq(schema.users.email, trimmed)))
    .get();

  if (!user) {
    // Run dummy bcrypt compare to reduce timing side-channel
    await verifyPassword(pass, DUMMY_BCRYPT_HASH);
    return { error: 'NIM/NIP, Email, atau Kata Sandi tidak sesuai.' };
  }

  const valid = await verifyPassword(pass, user.password);
  if (!valid) {
    return { error: 'NIM/NIP, Email, atau Kata Sandi tidak sesuai.' };
  }

  return { user };
}

// ============================================================================
// Login Rate Limiting (KV-backed with in-memory fallback)
// ============================================================================

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const memoryRateLimit = new Map<string, RateLimitEntry>();

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return 'unknown';
}

function buildRateLimitKey(request: Request, identifier: string): string {
  const ip = getClientIp(request);
  const normId = identifier.trim().toLowerCase().slice(0, 64);
  return `rl:login:${ip}:${normId}`;
}

export async function checkLoginRateLimit(
  request: Request,
  identifier: string
): Promise<{ allowed: boolean; retryAfterSeconds?: number }> {
  const key = buildRateLimitKey(request, identifier);
  const now = Date.now();
  const kv = getSessionKv();

  if (kv) {
    try {
      const raw = await kv.get(key);
      if (!raw) return { allowed: true };
      const entry = JSON.parse(raw) as RateLimitEntry;
      if (entry.resetAt <= now) return { allowed: true };
      if (entry.count >= LOGIN_MAX_ATTEMPTS) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
      }
      return { allowed: true };
    } catch {
      return { allowed: true };
    }
  }

  const entry = memoryRateLimit.get(key);
  if (!entry || entry.resetAt <= now) {
    memoryRateLimit.delete(key);
    return { allowed: true };
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

export async function recordLoginFailure(request: Request, identifier: string): Promise<void> {
  const key = buildRateLimitKey(request, identifier);
  const now = Date.now();
  const kv = getSessionKv();

  if (kv) {
    try {
      const raw = await kv.get(key);
      let entry: RateLimitEntry = { count: 0, resetAt: now + LOGIN_WINDOW_SECONDS * 1000 };
      if (raw) {
        const parsed = JSON.parse(raw) as RateLimitEntry;
        if (parsed.resetAt > now) {
          entry = parsed;
        }
      }
      entry.count += 1;
      const ttl = Math.max(60, Math.ceil((entry.resetAt - now) / 1000));
      await kv.put(key, JSON.stringify(entry), { expirationTtl: ttl });
      return;
    } catch {
      // Fallback below
    }
  }

  const existing = memoryRateLimit.get(key);
  if (!existing || existing.resetAt <= now) {
    memoryRateLimit.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_SECONDS * 1000 });
  } else {
    existing.count += 1;
  }
}

export async function clearLoginRateLimit(request: Request, identifier: string): Promise<void> {
  const key = buildRateLimitKey(request, identifier);
  const kv = getSessionKv();
  if (kv) {
    try {
      await kv.delete(key);
    } catch {
      // Best-effort
    }
  }
  memoryRateLimit.delete(key);
}
