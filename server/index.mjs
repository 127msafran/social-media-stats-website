import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {extname, resolve, relative, isAbsolute} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {analytics, range} from './analytics.mjs';
import {providers, configured, authorizationUrl, obtainToken, identity} from './providers.mjs';
import {createStore, digest} from './store.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const types = {
  '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.woff2':'font/woff2',
  '.ico':'image/x-icon', '.webp':'image/webp', '.jpg':'image/jpeg',
};

function json(res, status, body) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(body));
}

async function serveStatic(path, res, head) {
  const target = resolve(publicDir, '.' + (path === '/' ? '/index.html' : decodeURIComponent(path)));
  const child = relative(publicDir, target);
  const mime = types[extname(target)];
  if (!mime || child.startsWith('..') || isAbsolute(child) || child.includes(':'))
    return json(res, 404, {error:'File not found.'});
  try {
    const data = await readFile(target);
    res.writeHead(200, {'Content-Type':mime});
    res.end(head ? undefined : data);
  } catch { json(res, 404, {error:'File not found.'}); }
}

export function makeServer(env = process.env, options = {}) {
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://localhost:' + (env.PORT || 3000));
  if (origin.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(origin.hostname))
    throw Error('PUBLIC_ORIGIN must use HTTPS in production');
  const secure = origin.protocol === 'https:';
  const sessionName = secure ? '__Host-creator_session' : 'creator_session';
  const flowName = secure ? '__Host-creator_flow' : 'creator_flow';
  const cookie = (name, value, age) => name + '=' + value + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + age + (secure ? '; Secure' : '');
  const ready = env.SUPABASE_URL && (env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY) && env.APP_ENCRYPTION_KEY;
  const store = options.store ?? (ready ? createStore(env) : null);
  const callback = provider => origin.origin + '/api/callback/' + provider;
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const url = new URL(req.url, origin);
      if (!url.pathname.startsWith('/api/')) {
        if (!['GET','HEAD'].includes(req.method)) return json(res, 405, {error:'Method not allowed.'});
        return await serveStatic(url.pathname, res, req.method === 'HEAD');
      }
      if (req.method === 'POST' && req.headers.origin !== origin.origin)
        return json(res, 403, {error:'Request origin is invalid.'});
      const cookies = new Map((req.headers.cookie || '').split(/;\s*/).map(pair => {
        const split = pair.indexOf('=');
        return [pair.slice(0,split), pair.slice(split+1)];
      }));
      const sessionToken = cookies.get(sessionName) || '';
      const account = store && sessionToken ? await store.session(sessionToken) : null;
      if (url.pathname === '/api/session' && req.method === 'GET') {
        const connections = account ? await store.connections(account) : [];
        return json(res, 200, {
          authenticated: Boolean(account),
          connections: connections.map(({provider, display_name}) => ({provider, displayName: display_name})),
          providers: providers.map(provider => ({provider, enabled: Boolean(store) && configured(provider, env)})),
        });
      }
      const route = /^\/api\/(connect|callback)\/(youtube|instagram|tiktok)$/.exec(url.pathname);
      if (route) {
        const [, action, provider] = route;
        if (!store || !configured(provider, env)) return json(res, 503, {error:'This connection is not configured.'});
        if (action === 'connect' && req.method === 'POST') {
          const state = randomBytes(32).toString('base64url');
          const flow = store.box.seal({
            state, provider, account, session: digest(sessionToken), expires: Date.now() + 600000,
          }, 'oauth-state');
          res.setHeader('Set-Cookie', cookie(flowName, flow, 600));
          return json(res, 200, {url: authorizationUrl(provider, env, callback(provider), state).href});
        }
        if (action === 'callback' && req.method === 'GET') {
          const headers = [cookie(flowName, '', 0)];
          let result = 'failed';
          try {
            const flow = store.box.open(cookies.get(flowName), 'oauth-state');
            if (flow.expires <= Date.now() || flow.provider !== provider || flow.account !== account ||
                flow.session !== digest(sessionToken) || flow.state !== url.searchParams.get('state'))
              throw Error('Invalid authorization state');
            const code = url.searchParams.get('code');
            if (!code || url.searchParams.has('error')) throw Error('Authorization declined');
            const credentials = await obtainToken(provider, env, {code, grant_type:'authorization_code', redirect_uri:callback(provider)});
            const owner = await identity(provider, credentials, env);
            const token = randomBytes(32).toString('base64url');
            await store.complete(account, provider, owner, credentials, token);
            headers.push(cookie(sessionName, token, 30 * 86400));
            result = 'success';
          } catch { /* Provider credentials and codes must never appear in a redirect or log. */ }
          res.writeHead(303, {Location:'/?connection=' + result, 'Set-Cookie':headers});
          return res.end();
        }
        return json(res, 405, {error:'Method not allowed.'});
      }
      if (url.pathname === '/api/logout' && req.method === 'POST') {
        if (account) await store.logout(sessionToken);
        res.setHeader('Set-Cookie', [cookie(sessionName, '', 0),cookie(flowName, '', 0)]);
        return json(res, 200, {ok:true});
      }
      if (url.pathname === '/api/analytics' && req.method === 'GET') {
        if (!account) return json(res, 401, {error:'Connect an account to view analytics.'});
        const days = Number(url.searchParams.get('days') ?? 30);
        if (![7,30,90].includes(days)) return json(res, 400, {error:'Choose 7, 30, or 90 days.'});
        const dates = range(days);
        const connections = await store.connections(account, true);
        const results = await Promise.all(connections.map(async connection => {
          try {
            const token = await store.access(account, connection);
            return await analytics(connection, token, dates, env);
          } catch {
            return {errors:[{provider:connection.provider, message:'Could not load metrics. Retry or reconnect this account.'}]};
          }
        }));
        const body = {days, ...dates};
        for (const key of ['series','periodTotals','snapshots','errors']) body[key] = results.flatMap(result => result[key] || []);
        return json(res, 200, body);
      }
      json(res, 404, {error:'Endpoint not found.'});
    } catch { json(res, 503, {error:'The service is temporarily unavailable.'}); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 3000);
  makeServer().listen(port, () => console.log('Creator analytics listening on port ' + port));
}
