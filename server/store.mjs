import {createCipheriv, createDecipheriv, createHash, randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {obtainToken} from './providers.mjs';

export const digest = raw => createHash('sha256').update(raw).digest('hex');

export function encryption(keyString) {
  const key = Buffer.from(keyString || '', 'base64');
  if (key.length !== 32) throw Error('APP_ENCRYPTION_KEY must contain 32 bytes');
  return {
    seal(data, purpose) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(purpose));
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
      return [iv, encrypted, cipher.getAuthTag()].map(b => b.toString('base64url')).join('.');
    },
    open(value, purpose) {
      const [iv, ciphertext, tag] = value.split('.').map(part => Buffer.from(part, 'base64url'));
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(purpose));
      decipher.setAuthTag(tag);
      return JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString());
    },
  };
}

export function createStore(env) {
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  const box = encryption(env.APP_ENCRYPTION_KEY);

  async function db(path, query = {}, method = 'GET', data, returning = false) {
    const url = new URL('/rest/v1/' + path, env.SUPABASE_URL);
    url.search = new URLSearchParams(query);
    const headers = {apikey: key, 'Content-Type': 'application/json'};
    if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
    if (returning) headers.Prefer = 'return=representation';
    const res = await fetch(url, {
      method, headers, body: JSON.stringify(data), signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    if (!res.ok) throw Error('Database request failed');
    const body = await res.text();
    return body ? JSON.parse(body) : null;
  }

  async function session(token) {
    if (!token) return null;
    const [row] = await db('sessions', {
      token_hash: 'eq.' + digest(token), expires_at: 'gt.' + new Date().toISOString(), select: 'account_id',
    });
    return row?.account_id || null;
  }

  function connections(account, credentials = false) {
    return db('connections', {
      account_id: 'eq.' + account, select: credentials ? 'provider,display_name,subject,credentials' : 'provider,display_name',
      order: 'provider.asc',
    });
  }

  async function access(account, connection) {
    const purpose = connection.provider + '/' + connection.subject;
    const auth = box.open(connection.credentials, purpose);
    if (auth.expires > Date.now() + 120000) return auth.access;
    const where = {account_id: 'eq.' + account, provider: 'eq.' + connection.provider, subject: 'eq.' + connection.subject};
    // Only the lease holder may exchange a rotating provider refresh token.
    for (let attempt = 0; attempt < 16; attempt++) {
      const lease = new Date(Date.now() + 60000).toISOString();
      const rows = await db('connections', {
        ...where, or: '(refresh_lease_until.is.null,refresh_lease_until.lt.' + new Date().toISOString() + ')',
        select: 'credentials',
      }, 'PATCH', {refresh_lease_until: lease}, true);
      if (!rows.length) { await delay(750); continue; }
      const held = {...where, refresh_lease_until: 'eq.' + lease};
      try {
        const latest = box.open(rows[0].credentials, purpose);
        if (latest.expires > Date.now() + 120000) return latest.access;
        if (!latest.refresh) throw Error('Reconnect required');
        const fresh = await obtainToken(connection.provider, env, {grant_type: 'refresh_token', refresh_token: latest.refresh});
        const updated = await db('connections', {...held, select: 'subject'}, 'PATCH', {
          credentials: box.seal(fresh, purpose), refresh_lease_until: null,
        }, true);
        if (!updated?.length) throw Error('Connection changed during refresh');
        return fresh.access;
      } finally {
        await db('connections', held, 'PATCH', {refresh_lease_until: null});
      }
    }
    throw Error('Refresh already in progress');
  }

  return {
    box, session, connections, access,
    logout: token => db('sessions', {token_hash: 'eq.' + digest(token)}, 'DELETE'),
    complete: (account, provider, identity, credentials, sessionToken) => db('rpc/complete_connection', {}, 'POST', {
      p_account_id: account, p_provider: provider, p_subject: identity.subject, p_display_name: identity.name,
      p_credentials: box.seal(credentials, provider + '/' + identity.subject), p_session_hash: digest(sessionToken),
    }),
  };
}
