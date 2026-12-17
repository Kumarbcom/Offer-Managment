/**
 * Secure in-browser OAuth token encryption & storage.
 * Uses Web Crypto API (AES-GCM 256-bit with random IV per write) stored in sessionStorage only,
 * so email tokens are never saved in plaintext, never written to localStorage, and never synced to DB.
 */

export interface EmailTokenPayload {
  provider: 'gmail' | 'outlook';
  accessToken: string;
  expiresAt: number; // epoch ms
  accountEmail?: string;
  scope?: string;
  issuedAt: number;
}

const TOKEN_STORAGE_PREFIX = 'siddhi_enc_oauth_v1_';
const SESSION_SALT_KEY = 'siddhi_oauth_session_salt';

function getSessionSalt(): string {
  let salt = sessionStorage.getItem(SESSION_SALT_KEY);
  if (!salt) {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    salt = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(SESSION_SALT_KEY, salt);
  }
  return salt;
}

async function deriveAesKey(userName: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const material = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(`${userName}::${window.location.origin}::${getSessionSalt()}`),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(`siddhi_mail_${userName}`),
      iterations: 10000,
      hash: 'SHA-256'
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function getKeyName(provider: 'gmail' | 'outlook', userName: string): string {
  return `${TOKEN_STORAGE_PREFIX}${provider}_${(userName || 'anon').toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
}

export async function saveEncryptedEmailToken(
  provider: 'gmail' | 'outlook',
  userName: string,
  payload: EmailTokenPayload
): Promise<void> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Secure Web Crypto API is not available in this browser context.');
  }
  const key = await deriveAesKey(userName);
  const iv = new Uint8Array(12);
  window.crypto.getRandomValues(iv);

  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  const record = JSON.stringify({
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(ciphertext))
  });
  sessionStorage.setItem(getKeyName(provider, userName), record);
}

export async function loadEncryptedEmailToken(
  provider: 'gmail' | 'outlook',
  userName: string
): Promise<EmailTokenPayload | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const raw = sessionStorage.getItem(getKeyName(provider, userName));
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    const key = await deriveAesKey(userName);
    const iv = fromBase64(parsed.iv);
    const ct = fromBase64(parsed.ct);
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ct
    );
    const payload = JSON.parse(new TextDecoder().decode(decrypted)) as EmailTokenPayload;
    if (!payload.accessToken || Date.now() >= payload.expiresAt - 15000) {
      sessionStorage.removeItem(getKeyName(provider, userName));
      return null;
    }
    return payload;
  } catch {
    sessionStorage.removeItem(getKeyName(provider, userName));
    return null;
  }
}

export async function revokeAndClearEmailToken(
  provider: 'gmail' | 'outlook',
  userName: string
): Promise<void> {
  const existing = await loadEncryptedEmailToken(provider, userName);
  if (existing && provider === 'gmail') {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(existing.accessToken)}`, {
        method: 'POST'
      });
    } catch (_) {}
  }
  sessionStorage.removeItem(getKeyName(provider, userName));
}

export function clearAllEmailTokens(): void {
  if (typeof window === 'undefined') return;
  const keysToRemove: string[] = [];
  for (let i = 0; i < sessionStorage.length; i++) {
    const k = sessionStorage.key(i);
    if (k && k.startsWith(TOKEN_STORAGE_PREFIX)) {
      keysToRemove.push(k);
    }
  }
  keysToRemove.forEach(k => sessionStorage.removeItem(k));
  sessionStorage.removeItem(SESSION_SALT_KEY);
}
