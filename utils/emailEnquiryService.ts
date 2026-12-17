import type { User } from '../types';
import {
  saveEncryptedEmailToken,
  loadEncryptedEmailToken,
  revokeAndClearEmailToken,
  type EmailTokenPayload
} from './secureTokenStorage';
import { logQuotationActivity } from './activityLogger';

export interface EmailAttachmentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
}

export interface EmailEnquiryMessage {
  id: string;
  provider: 'gmail' | 'outlook';
  subject: string;
  from: string;
  date: string;
  snippet: string;
  bodyText: string;
  hasAttachments: boolean;
  attachments: EmailAttachmentMeta[];
}

const OAUTH_CLIENT_CONFIG_KEY = 'siddhi_oauth_client_config';

export interface OAuthClientConfig {
  googleClientId: string;
  outlookClientId: string;
  outlookTenantId: string;
}

export function getOAuthClientConfig(): OAuthClientConfig {
  const envGoogle = (import.meta as any).env?.VITE_GOOGLE_OAUTH_CLIENT_ID || '';
  const envOutlook = (import.meta as any).env?.VITE_OUTLOOK_OAUTH_CLIENT_ID || '';
  const envTenant = (import.meta as any).env?.VITE_OUTLOOK_TENANT_ID || 'common';
  try {
    const raw = localStorage.getItem(OAUTH_CLIENT_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        googleClientId: parsed.googleClientId || envGoogle,
        outlookClientId: parsed.outlookClientId || envOutlook,
        outlookTenantId: parsed.outlookTenantId || envTenant || 'common'
      };
    }
  } catch (_) {}
  return { googleClientId: envGoogle, outlookClientId: envOutlook, outlookTenantId: envTenant };
}

export function saveOAuthClientConfig(cfg: Partial<OAuthClientConfig>) {
  const current = getOAuthClientConfig();
  const next = { ...current, ...cfg };
  localStorage.setItem(OAUTH_CLIENT_CONFIG_KEY, JSON.stringify(next));
}

/**
 * Enforces account-level email permissions configured on the User account.
 */
export function checkAccountEmailPermission(
  user: User | null | undefined,
  provider: 'gmail' | 'outlook'
): { allowed: boolean; reason?: string } {
  if (!user) return { allowed: false, reason: 'Please log in first.' };

  if (user.emailPermissions) {
    if (provider === 'gmail' && !user.emailPermissions.allowGmail) {
      return { allowed: false, reason: `Gmail access is disabled for account "${user.name}". Contact Admin in User Management.` };
    }
    if (provider === 'outlook' && !user.emailPermissions.allowOutlook) {
      return { allowed: false, reason: `Outlook access is disabled for account "${user.name}". Contact Admin in User Management.` };
    }
    return { allowed: true };
  }

  // Default role policy when explicit flags haven't been customized yet
  if (user.role === 'Customer' || user.role === 'Viewer') {
    return { allowed: false, reason: `Role "${user.role}" does not have email enquiry permissions by default.` };
  }
  return { allowed: true };
}

function validateAllowedEmailDomain(user: User, emailAddress?: string) {
  const domains = user.emailPermissions?.allowedDomains?.map(d => d.trim().toLowerCase()).filter(Boolean);
  if (!domains || domains.length === 0 || !emailAddress) return;
  const emailDomain = emailAddress.split('@')[1]?.toLowerCase() || '';
  if (!domains.includes(emailDomain)) {
    throw new Error(`Email account "${emailAddress}" is not in allowed domains (${domains.join(', ')}) for user "${user.name}".`);
  }
}

function decodeHtmlToText(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return (doc.body?.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function base64UrlToUint8Array(b64Url: string): Uint8Array {
  const b64 = b64Url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function base64UrlToUtf8(b64Url: string): string {
  const bytes = base64UrlToUint8Array(b64Url);
  return new TextDecoder().decode(bytes);
}

async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  const verifier = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return { verifier, challenge };
}

function loadScriptOnce(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load OAuth library: ${src}`));
    document.head.appendChild(s);
  });
}

// ==========================================
// GMAIL AUTHORIZED OAUTH 2.0 (READ-ONLY)
// ==========================================

export async function connectGmailOAuth(user: User, clientIdOverride?: string): Promise<EmailTokenPayload> {
  const perm = checkAccountEmailPermission(user, 'gmail');
  if (!perm.allowed) throw new Error(perm.reason);

  const cfg = getOAuthClientConfig();
  const clientId = (clientIdOverride || cfg.googleClientId || '').trim();
  if (!clientId) {
    throw new Error('Google OAuth Client ID is not configured. Open "Email OAuth Setup" to enter your Google Cloud Client ID.');
  }

  await loadScriptOnce('https://accounts.google.com/gsi/client');
  const googleAccounts = (window as any).google?.accounts?.oauth2;
  if (!googleAccounts) {
    throw new Error('Google Identity Services failed to initialize in browser.');
  }

  const tokenResp: { access_token: string; expires_in: number; scope?: string } = await new Promise((resolve, reject) => {
    const client = googleAccounts.initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      callback: (resp: any) => {
        if (resp?.error) {
          reject(new Error(resp.error_description || resp.error || 'Google OAuth authorization declined.'));
        } else if (resp?.access_token) {
          resolve(resp);
        } else {
          reject(new Error('No access token returned by Google OAuth.'));
        }
      },
      error_callback: (err: any) => {
        reject(new Error(err?.message || 'Google OAuth popup was closed or blocked.'));
      }
    });
    client.requestAccessToken({ prompt: 'select_account' });
  });

  // Verify Gmail profile & enforce domain permissions
  const profRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${tokenResp.access_token}` }
  });
  let accountEmail = '';
  if (profRes.ok) {
    const prof = await profRes.json();
    accountEmail = prof.emailAddress || '';
  }

  try {
    validateAllowedEmailDomain(user, accountEmail);
  } catch (err) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenResp.access_token)}`, { method: 'POST' }).catch(() => {});
    throw err;
  }

  const payload: EmailTokenPayload = {
    provider: 'gmail',
    accessToken: tokenResp.access_token,
    expiresAt: Date.now() + (Number(tokenResp.expires_in) || 3500) * 1000,
    accountEmail,
    scope: tokenResp.scope || 'gmail.readonly',
    issuedAt: Date.now()
  };

  await saveEncryptedEmailToken('gmail', user.name, payload);
  await logQuotationActivity(user, {
    action: 'email_oauth_connect',
    source: 'Gmail',
    summary: `Authorized read-only Gmail OAuth connection (${accountEmail || 'account connected'})`
  });

  return payload;
}

export async function searchGmailEnquiries(user: User, searchQuery: string, maxResults = 15): Promise<EmailEnquiryMessage[]> {
  const perm = checkAccountEmailPermission(user, 'gmail');
  if (!perm.allowed) throw new Error(perm.reason);

  const token = await loadEncryptedEmailToken('gmail', user.name);
  if (!token) {
    throw new Error('Gmail session not connected or expired. Please authorize Gmail OAuth first.');
  }

  const q = (searchQuery || '').trim() || 'enquiry OR quotation OR quote OR rfq OR lapp OR cable';
  const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(q)}&maxResults=${maxResults}`;
  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${token.accessToken}` }
  });

  if (listRes.status === 401) {
    await revokeAndClearEmailToken('gmail', user.name);
    throw new Error('Gmail access token expired. Please reconnect Gmail OAuth.');
  }
  if (!listRes.ok) {
    throw new Error(`Gmail API error (${listRes.status}): ${await listRes.text()}`);
  }

  const listData = await listRes.json();
  const msgRefs: Array<{ id: string }> = listData.messages || [];
  if (msgRefs.length === 0) return [];

  const extractPartInfo = (part: any, bodies: { plain: string[]; html: string[] }, atts: EmailAttachmentMeta[]) => {
    if (!part) return;
    if (part.filename && part.body?.attachmentId) {
      atts.push({
        id: part.body.attachmentId,
        fileName: part.filename,
        mimeType: part.mimeType || 'application/octet-stream',
        size: Number(part.body.size) || 0
      });
    } else if (part.body?.data) {
      if (part.mimeType === 'text/plain') {
        bodies.plain.push(base64UrlToUtf8(part.body.data));
      } else if (part.mimeType === 'text/html') {
        bodies.html.push(base64UrlToUtf8(part.body.data));
      }
    }
    if (Array.isArray(part.parts)) {
      part.parts.forEach((p: any) => extractPartInfo(p, bodies, atts));
    }
  };

  const messages = await Promise.all(
    msgRefs.slice(0, maxResults).map(async (ref) => {
      const msgRes = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${ref.id}?format=full`, {
        headers: { Authorization: `Bearer ${token.accessToken}` }
      });
      if (!msgRes.ok) return null;
      const msg = await msgRes.json();
      const headers: Array<{ name: string; value: string }> = msg.payload?.headers || [];
      const getHeader = (n: string) => headers.find(h => h.name.toLowerCase() === n.toLowerCase())?.value || '';

      const bodies = { plain: [] as string[], html: [] as string[] };
      const atts: EmailAttachmentMeta[] = [];
      extractPartInfo(msg.payload, bodies, atts);

      const bodyText = bodies.plain.join('\n').trim() || decodeHtmlToText(bodies.html.join('\n')) || msg.snippet || '';

      return {
        id: msg.id,
        provider: 'gmail' as const,
        subject: getHeader('Subject') || '(No Subject)',
        from: getHeader('From') || 'Unknown Sender',
        date: getHeader('Date') || '',
        snippet: msg.snippet || '',
        bodyText,
        hasAttachments: atts.length > 0,
        attachments: atts
      };
    })
  );

  const valid = messages.filter((m): m is EmailEnquiryMessage => Boolean(m));
  await logQuotationActivity(user, {
    action: 'gmail_search',
    source: 'Gmail',
    summary: `Searched Gmail enquiries for "${q}" → found ${valid.length} email(s)`
  });

  return valid;
}

export async function downloadGmailAttachment(user: User, messageId: string, attachmentId: string): Promise<ArrayBuffer> {
  const token = await loadEncryptedEmailToken('gmail', user.name);
  if (!token) throw new Error('Gmail OAuth session expired.');

  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { headers: { Authorization: `Bearer ${token.accessToken}` } }
  );
  if (!res.ok) throw new Error(`Failed to fetch Gmail attachment (${res.status}).`);
  const data = await res.json();
  const bytes = base64UrlToUint8Array(data.data || '');
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

// ==========================================
// OUTLOOK / MICROSOFT 365 OAUTH 2.0 PKCE (READ-ONLY)
// ==========================================

export async function connectOutlookOAuth(user: User, clientIdOverride?: string, tenantOverride?: string): Promise<EmailTokenPayload> {
  const perm = checkAccountEmailPermission(user, 'outlook');
  if (!perm.allowed) throw new Error(perm.reason);

  const cfg = getOAuthClientConfig();
  const clientId = (clientIdOverride || cfg.outlookClientId || '').trim();
  const tenant = (tenantOverride || cfg.outlookTenantId || 'common').trim() || 'common';
  if (!clientId) {
    throw new Error('Microsoft Outlook App (Client) ID is not configured. Open "Email OAuth Setup" to enter your Azure App Client ID.');
  }

  const { verifier, challenge } = await generatePkcePair();
  const state = `outlook_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const redirectUri = `${window.location.origin}/?oauth_callback=outlook`;

  const authUrl = new URL(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize`);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_mode', 'query');
  authUrl.searchParams.set('scope', 'openid profile email User.Read Mail.Read');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');

  const popup = window.open(authUrl.toString(), 'siddhi_outlook_oauth', 'width=540,height=680');
  if (!popup) {
    throw new Error('Popup blocked! Please allow popups for this site to authorize Outlook OAuth.');
  }

  const authCode: string = await new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (popup.closed) {
        clearInterval(timer);
        window.removeEventListener('message', onMessage);
        reject(new Error('Outlook authorization window was closed before completing login.'));
      }
    }, 400);

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'siddhi_outlook_oauth_callback') {
        clearInterval(timer);
        window.removeEventListener('message', onMessage);
        if (event.data.state !== state) {
          reject(new Error('OAuth state mismatch. Please try authorizing again.'));
          return;
        }
        if (event.data.error) {
          reject(new Error(event.data.errorDescription || event.data.error));
          return;
        }
        resolve(event.data.code);
      }
    };
    window.addEventListener('message', onMessage);
  });

  // Exchange authorization code + PKCE verifier for access token
  const tokenBody = new URLSearchParams({
    client_id: clientId,
    scope: 'User.Read Mail.Read',
    code: authCode,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: verifier
  });

  const tokenRes = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody.toString()
  });

  if (!tokenRes.ok) {
    throw new Error(`Outlook token exchange failed (${tokenRes.status}): ${await tokenRes.text()}`);
  }

  const tokenData = await tokenRes.json();

  // Verify Outlook account profile & enforce domain restrictions
  let accountEmail = '';
  const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` }
  });
  if (meRes.ok) {
    const me = await meRes.json();
    accountEmail = me.mail || me.userPrincipalName || '';
  }

  validateAllowedEmailDomain(user, accountEmail);

  const payload: EmailTokenPayload = {
    provider: 'outlook',
    accessToken: tokenData.access_token,
    expiresAt: Date.now() + (Number(tokenData.expires_in) || 3500) * 1000,
    accountEmail,
    scope: tokenData.scope || 'Mail.Read',
    issuedAt: Date.now()
  };

  await saveEncryptedEmailToken('outlook', user.name, payload);
  await logQuotationActivity(user, {
    action: 'email_oauth_connect',
    source: 'Outlook',
    summary: `Authorized read-only Outlook OAuth connection (${accountEmail || 'account connected'})`
  });

  return payload;
}

export async function searchOutlookEnquiries(user: User, searchQuery: string, maxResults = 15): Promise<EmailEnquiryMessage[]> {
  const perm = checkAccountEmailPermission(user, 'outlook');
  if (!perm.allowed) throw new Error(perm.reason);

  const token = await loadEncryptedEmailToken('outlook', user.name);
  if (!token) {
    throw new Error('Outlook session not connected or expired. Please authorize Outlook OAuth first.');
  }

  const q = (searchQuery || '').trim();
  const baseUrl = q
    ? `https://graph.microsoft.com/v1.0/me/messages?$search="${encodeURIComponent(q)}"&$top=${maxResults}&$select=id,subject,from,receivedDateTime,bodyPreview,body,hasAttachments`
    : `https://graph.microsoft.com/v1.0/me/messages?$top=${maxResults}&$orderby=receivedDateTime desc&$select=id,subject,from,receivedDateTime,bodyPreview,body,hasAttachments`;

  const res = await fetch(baseUrl, {
    headers: { Authorization: `Bearer ${token.accessToken}` }
  });

  if (res.status === 401) {
    await revokeAndClearEmailToken('outlook', user.name);
    throw new Error('Outlook access token expired. Please reconnect Outlook OAuth.');
  }
  if (!res.ok) {
    throw new Error(`Microsoft Graph error (${res.status}): ${await res.text()}`);
  }

  const json = await res.json();
  const rawMsgs: any[] = json.value || [];

  const enriched: EmailEnquiryMessage[] = await Promise.all(
    rawMsgs.map(async (m) => {
      let atts: EmailAttachmentMeta[] = [];
      if (m.hasAttachments) {
        try {
          const attRes = await fetch(
            `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(m.id)}/attachments?$select=id,name,contentType,size`,
            { headers: { Authorization: `Bearer ${token.accessToken}` } }
          );
          if (attRes.ok) {
            const attJson = await attRes.json();
            atts = (attJson.value || []).map((a: any) => ({
              id: a.id,
              fileName: a.name || 'attachment',
              mimeType: a.contentType || 'application/octet-stream',
              size: Number(a.size) || 0
            }));
          }
        } catch (_) {}
      }

      const bodyText = m.body?.contentType === 'html'
        ? decodeHtmlToText(m.body?.content || '')
        : (m.body?.content || m.bodyPreview || '');

      return {
        id: m.id,
        provider: 'outlook' as const,
        subject: m.subject || '(No Subject)',
        from: m.from?.emailAddress?.address
          ? `${m.from.emailAddress.name || ''} <${m.from.emailAddress.address}>`.trim()
          : 'Unknown Sender',
        date: m.receivedDateTime || '',
        snippet: m.bodyPreview || '',
        bodyText,
        hasAttachments: atts.length > 0,
        attachments: atts
      };
    })
  );

  await logQuotationActivity(user, {
    action: 'outlook_search',
    source: 'Outlook',
    summary: `Searched Outlook enquiries for "${q || 'recent'}" → found ${enriched.length} email(s)`
  });

  return enriched;
}

export async function downloadOutlookAttachment(user: User, messageId: string, attachmentId: string): Promise<ArrayBuffer> {
  const token = await loadEncryptedEmailToken('outlook', user.name);
  if (!token) throw new Error('Outlook OAuth session expired.');

  const res = await fetch(
    `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { headers: { Authorization: `Bearer ${token.accessToken}` } }
  );
  if (!res.ok) throw new Error(`Failed to fetch Outlook attachment (${res.status}).`);
  const att = await res.json();
  const bin = atob(att.contentBytes || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export async function getActiveEmailSessionStatus(user: User | null | undefined): Promise<{
  gmail: EmailTokenPayload | null;
  outlook: EmailTokenPayload | null;
}> {
  if (!user) return { gmail: null, outlook: null };
  const [gmail, outlook] = await Promise.all([
    loadEncryptedEmailToken('gmail', user.name),
    loadEncryptedEmailToken('outlook', user.name)
  ]);
  return { gmail, outlook };
}

export async function disconnectEmailSession(user: User, provider: 'gmail' | 'outlook'): Promise<void> {
  await revokeAndClearEmailToken(provider, user.name);
  await logQuotationActivity(user, {
    action: 'email_oauth_revoke',
    source: provider === 'gmail' ? 'Gmail' : 'Outlook',
    summary: `Disconnected and cleared encrypted ${provider} OAuth token`
  });
}
