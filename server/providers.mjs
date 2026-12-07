const definitions = {
  youtube: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: ['youtube.readonly', 'yt-analytics.readonly', 'yt-analytics-monetary.readonly']
      .map(name => 'https://www.googleapis.com/auth/' + name).join(' '),
  },
  tiktok: {
    authorize: 'https://www.tiktok.com/v2/auth/authorize/',
    token: 'https://open.tiktokapis.com/v2/oauth/token/',
    scope: 'user.info.basic,video.list',
  },
  instagram: {
    authorize: 'https://www.instagram.com/oauth/authorize',
    token: 'https://api.instagram.com/oauth/access_token',
    scope: 'instagram_business_basic,instagram_business_manage_insights',
  },
};

export const providers = Object.keys(definitions);
export function configured(provider, env) {
  const prefix = provider.toUpperCase();
  return Boolean(env[prefix + '_CLIENT_ID'] && env[prefix + '_CLIENT_SECRET']);
}

export function endpoint(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams(params);
  return url;
}

function client(provider, env) {
  return {
    [provider === 'tiktok' ? 'client_key' : 'client_id']: env[provider.toUpperCase() + '_CLIENT_ID'],
  };
}

export function authorizationUrl(provider, env, redirect, state) {
  const {authorize, scope} = definitions[provider];
  return endpoint(authorize, {
    ...client(provider, env), scope, redirect_uri: redirect, state, response_type: 'code',
    ...(provider === 'youtube' ? {access_type: 'offline', prompt: 'consent'} : {}),
  });
}

export async function readJson(url, init) {
  const response = await fetch(url, {signal: AbortSignal.timeout(10000), ...init, redirect: 'error'});
  if (!response.ok) throw new Error('Upstream request failed');
  const json = await response.json();
  if (json.error && json.error.code !== 'ok') throw new Error('Provider rejected request');
  return json;
}

export function bearer(token) {
  return {Authorization: 'Bearer ' + token};
}

function graph(env) {
  const version = env.INSTAGRAM_API_VERSION || 'v25.0';
  if (!/^v\d+\.\d+$/.test(version)) throw new Error('Invalid Graph API version');
  return 'https://graph.instagram.com/' + version;
}

export async function obtainToken(provider, env, grant) {
  let data;
  if (provider === 'instagram' && grant.refresh_token) {
    data = await readJson(endpoint('https://graph.instagram.com/refresh_access_token', {
      grant_type: 'ig_refresh_token', access_token: grant.refresh_token,
    }));
  } else {
    const params = {
      ...client(provider, env), client_secret: env[provider.toUpperCase() + '_CLIENT_SECRET'], ...grant,
    };
    let body = new URLSearchParams(params);
    if (provider === 'instagram') {
      body = new FormData();
      for (const [key, value] of Object.entries(params)) body.set(key, value);
    }
    data = await readJson(definitions[provider].token, {method: 'POST', body});
    if (provider === 'instagram') {
      const shortToken = (data.data?.[0] ?? data).access_token;
      if (!shortToken) throw new Error('Missing Instagram authorization');
      data = await readJson(endpoint('https://graph.instagram.com/access_token', {
        grant_type: 'ig_exchange_token', client_secret: params.client_secret, access_token: shortToken,
      }));
    }
  }
  if (!data.access_token || !(Number(data.expires_in) > 0)) throw new Error('Missing authorization');
  return {
    access: data.access_token,
    refresh: provider === 'instagram' ? data.access_token : (data.refresh_token || grant.refresh_token || null),
    expires: Date.now() + Number(data.expires_in) * 1000,
  };
}

export async function identity(provider, credentials, env) {
  const init = {headers: bearer(credentials.access)};
  let subject, name;
  if (provider === 'youtube') {
    const response = await readJson(endpoint('https://www.googleapis.com/youtube/v3/channels', {
      part: 'snippet', mine: 'true',
    }), init);
    const channel = response.items?.[0];
    subject = channel?.id;
    name = channel?.snippet?.title;
  } else if (provider === 'tiktok') {
    const response = await readJson(endpoint('https://open.tiktokapis.com/v2/user/info/', {
      fields: 'open_id,display_name',
    }), init);
    subject = response.data?.user?.open_id;
    name = response.data?.user?.display_name;
  } else {
    const response = await readJson(endpoint(graph(env) + '/me', {fields: 'user_id,username'}), init);
    subject = response.user_id;
    name = response.username;
  }
  if (typeof subject !== 'string' || !subject || typeof name !== 'string' || !name)
    throw new Error('Unable to identify connected account');
  return {subject, name};
}

export const instagramGraph = graph;
