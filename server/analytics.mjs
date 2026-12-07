import {bearer, endpoint, instagramGraph, readJson} from './providers.mjs';

const dayMs = 86400000;
const isoDate = time => new Date(time).toISOString().slice(0, 10);

export function range(days, now = Date.now()) {
  const until = Math.floor(now / dayMs) * dayMs;
  return {startDate: isoDate(until - days * dayMs), endDate: isoDate(until - dayMs)};
}

const blank = {views: null, likes: null, watchMinutes: null, earningsUsd: null};
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

async function youtube(token, dates) {
  function report(metrics) {
    return readJson(endpoint('https://youtubeanalytics.googleapis.com/v2/reports', {
      ids: 'channel==MINE', dimensions: 'day', metrics, ...dates, currency: 'USD', sort: 'day',
    }), {headers: bearer(token)});
  }
  const [activity, money] = await Promise.allSettled([
    report('views,likes,estimatedMinutesWatched'), report('estimatedRevenue'),
  ]);
  if (activity.status === 'rejected' && money.status === 'rejected') throw Error('Reports unavailable');
  const byDay = new Map();
  function day(date) {
    if (!byDay.has(date)) byDay.set(date, {...blank, date, provider: 'youtube'});
    return byDay.get(date);
  }
  for (const [date, views, likes, minutes] of activity.value?.rows ?? []) {
    Object.assign(day(date), {views: number(views), likes: number(likes), watchMinutes: number(minutes)});
  }
  for (const [date, usd] of money.value?.rows ?? []) day(date).earningsUsd = number(usd);
  const errors = [];
  if (activity.status === 'rejected') errors.push({provider: 'youtube', message: 'Activity data is unavailable.'});
  if (money.status === 'rejected') errors.push({provider: 'youtube', message: 'Revenue data is unavailable.'});
  return {series: [...byDay.values()].sort((a,b) => a.date.localeCompare(b.date)), errors};
}

async function instagram(token, subject, dates, env) {
  const start = Date.parse(dates.startDate);
  const stop = Date.parse(dates.endDate) + dayMs;
  const totals = {provider: 'instagram', ...blank, views: 0, likes: 0};
  for (let since = start; since < stop; since += 30 * dayMs) {
    const until = Math.min(since + 30 * dayMs, stop);
    const result = await readJson(endpoint(instagramGraph(env) + '/' + encodeURIComponent(subject) + '/insights', {
      metric: 'views,likes', metric_type: 'total_value', period: 'day',
      since: String(since / 1000), until: String(until / 1000),
    }), {headers: bearer(token)});
    for (const metric of ['views', 'likes']) {
      const value = number(result.data?.find(row => row.name === metric)?.total_value?.value);
      totals[metric] = value == null || totals[metric] == null ? null : totals[metric] + value;
    }
  }
  return {periodTotals: [totals]};
}

async function tiktok(token) {
  const snapshot = {...blank, provider: 'tiktok', date: isoDate(Date.now()), views: 0, likes: 0};
  const videos = new Set();
  let cursor;
  // Return an error instead of presenting an incomplete catalogue as a lifetime total.
  for (let page = 0; page < 100; page++) {
    const result = await readJson(endpoint('https://open.tiktokapis.com/v2/video/list/', {
      fields: 'id,view_count,like_count',
    }), {
      method: 'POST', headers: {...bearer(token), 'Content-Type': 'application/json'},
      body: JSON.stringify({cursor, max_count: 20}),
    });
    if (!Array.isArray(result.data?.videos)) throw Error('Video data unavailable');
    for (const video of result.data.videos) {
      if (videos.has(video.id)) continue;
      videos.add(video.id);
      for (const [source, dest] of [['view_count','views'], ['like_count','likes']]) {
        const value = number(video[source]);
        snapshot[dest] = snapshot[dest] == null || value == null ? null : snapshot[dest] + value;
      }
    }
    if (!result.data.has_more) return {snapshots: [snapshot]};
    if (!result.data.cursor || cursor === result.data.cursor) break;
    cursor = result.data.cursor;
  }
  throw Error('Public video list incomplete');
}

export async function analytics(connection, token, dates, env) {
  switch (connection.provider) {
    case 'youtube': return youtube(token, dates);
    case 'instagram': return instagram(token, connection.subject, dates, env);
    case 'tiktok': return tiktok(token);
    default: throw Error('Provider unavailable');
  }
}
