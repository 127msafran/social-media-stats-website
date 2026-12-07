import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {analytics, range} from './analytics.mjs';
import {makeServer} from './index.mjs';
import {encryption} from './store.mjs';

const testKey = Buffer.alloc(32, 1).toString('base64');
const response = data => Response.json(data);

test('data envelopes bind credentials to their original provider identity', () => {
  const box = encryption(testKey);
  const encrypted = box.seal({access:'private'}, 'youtube/123');
  assert.deepEqual(box.open(encrypted, 'youtube/123'), {access:'private'});
  assert.throws(() => box.open(encrypted, 'youtube/234'));
  assert.throws(() => encryption(Buffer.alloc(32,2).toString('base64')).open(encrypted, 'youtube/123'));
});

test('reports use complete calendar days', () => {
  assert.deepEqual(range(7, Date.parse('2025-01-02T23:00:00Z')), {
    startDate: '2024-12-26', endDate: '2025-01-01',
  });
});

test('YouTube retains actual zeros when revenue is unavailable', async t => {
  t.mock.method(globalThis, 'fetch', async url =>
    url.searchParams.get('metrics') === 'estimatedRevenue' ? new Response(null, {status:403})
      : response({rows:[['2024-12-31',4,0,0]]}));
  const result = await analytics({provider:'youtube'}, 'access', range(7), {});
  assert.deepEqual(result.series[0], {
    provider:'youtube', date:'2024-12-31', views:4, likes:0, watchMinutes:0, earningsUsd:null,
  });
  assert.equal(result.errors.length, 1);
});

test('TikTok paginates and deduplicates public video lifetime counters', async t => {
  t.mock.method(globalThis, 'fetch', async (_, args) => response({data:
    JSON.parse(args.body).cursor
      ? {videos:[{id:'a',view_count:2,like_count:0},{id:'b',view_count:8,like_count:3}],has_more:false}
      : {videos:[{id:'a',view_count:2,like_count:0}],cursor:123,has_more:true},
  }));
  const result = await analytics({provider:'tiktok'}, 'access', range(7), {});
  assert.equal(result.snapshots[0].views, 10);
  assert.equal(result.snapshots[0].likes, 3);
  assert.equal(result.series, undefined);
});

test('Instagram adds disjoint period totals and preserves missing metrics', async t => {
  const windows = [];
  t.mock.method(globalThis, 'fetch', async url => {
    windows.push([url.searchParams.get('since'),url.searchParams.get('until')]);
    const data = [{name:'views',total_value:{value:40}}];
    if (windows.length > 1) data.push({name:'likes',total_value:{value:12}});
    return response({data});
  });
  const result = await analytics({provider:'instagram',subject:'42'}, 'access', range(90), {});
  assert.equal(windows.length,3);
  assert.equal(windows[0][1], windows[1][0]);
  assert.equal(result.periodTotals[0].views,120);
  assert.equal(result.periodTotals[0].likes,null);
});

test('provider-first account creation requires matching callback state and verified channel', async t => {
  const localFetch = globalThis.fetch;
  const origin = 'http://localhost:3000';
  let completed;
  const store = {
    box:encryption(testKey), session:async () => null,
    complete:async (...args) => { completed = args; },
  };
  const server = makeServer({PUBLIC_ORIGIN:origin,YOUTUBE_CLIENT_ID:'id',YOUTUBE_CLIENT_SECRET:'secret'}, {store});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const session = await (await localFetch(base + '/api/session')).json();
  assert.equal(session.authenticated,false);
  assert.equal(session.providers.filter(p => p.enabled).length,1);
  assert.equal((await localFetch(base + '/api/analytics')).status,401);
  assert.equal((await localFetch(base + '/api/connect/youtube', {method:'POST'})).status,403);
  const start = await localFetch(base + '/api/connect/youtube', {method:'POST', headers:{Origin:origin}});
  const cookie = start.headers.getSetCookie()[0].split(';')[0];
  const state = new URL((await start.json()).url).searchParams.get('state');
  let providerCalls = 0;
  t.mock.method(globalThis,'fetch',async url => {
    providerCalls++;
    return String(url).includes('/channels?')
      ? response({items:[{id:'channel-id',snippet:{title:'Test creator'}}]})
      : response({access_token:'access',refresh_token:'refresh',expires_in:3600});
  });
  const callback = async state => localFetch(base + '/api/callback/youtube?code=test&state=' + state, {
    redirect:'manual', headers:{Cookie:cookie},
  });
  assert.equal((await callback('wrong')).headers.get('location'),'/?connection=failed');
  assert.equal(providerCalls,0);
  assert.equal((await callback(state)).headers.get('location'),'/?connection=success');
  assert.equal(completed[0],null);
  assert.equal(completed[2].subject,'channel-id');
  assert.equal(completed[4].length,43);
});
