import {metrics,names,emptyReport,formatMetric,breakdown,dailyPoints,demoReport} from "./metrics.js";
const country = "en-US";
const shortDate = date => new Intl.DateTimeFormat(country, {month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(date + "T00:00:00Z"));
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const name = id => escape(names[id] ?? id);
const symbols = {
 eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
 heart:'<path d="M20.4 4.9a5.2 5.2 0 0 0-7.4 0l-1 1-1-1a5.2 5.2 0 0 0-7.4 7.3l8.4 8.3 8.4-8.3a5.2 5.2 0 0 0 0-7.3Z"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
 wallet:'<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 8V6a2 2 0 0 1 2-2h13m3 7h-6v4h6"/>',
 youtube:'<rect x="2" y="5" width="20" height="14" rx="4" fill="currentColor" stroke="none"/><path d="m10 9 6 3-6 3z" fill="white" stroke="none"/>',
 instagram:'<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/>',
 tiktok:'<path d="M14 3v12.5a5 5 0 1 1-4-5M14 3c1 4 3 5.5 7 6" stroke-width="3"/>',
};
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${symbols[key] ?? ""}</svg>`;
const badge = provider => `<span class="platform-badge ${escape(provider)}">${icon(provider)}</span>`;
const view = document.querySelector("#view");
const announcement = document.querySelector("#announcement");
let session = null;
let days = 30;
let metric = "views";
let report = null;
let failure = "";
let feedback = "";
let requestId = 0;
const page = () => location.hash === "#connections" ? "connections" : "overview";
const demo = () => session && !session.authenticated;
async function api(path, method = "GET") {
  const res = await fetch(path, { method, credentials:"same-origin", headers:{Accept:"application/json"} });
  if (!res.ok) throw new Error("Request failed");
  return res.json();
}
function notice(message, retry = false) {
  return `<div class="notice" role="status"><span>${escape(message)}</span>${retry ? '<button class="button secondary" data-action="retry">Try again</button>' : ""}</div>`;
}
function chart(data) {
  const points = dailyPoints(data, metric, days);
  const reported = points.filter(p => p.value !== null);
  if (!reported.length) return '<div class="empty-state">Daily figures are unavailable for this metric.</div>';
  const width = 640, height = 216, left = 66, right = 14, top = 14, bottom = 20;
  const span = height - top - bottom;
  const min = Math.min(0, ...reported.map(p => p.value));
  const max = Math.max(min === 0 ? 1 : 0, ...reported.map(p => p.value));
  const y = val => top + (max - val) / (max - min) * span;
  const x = i => left + i * (width - left - right) / Math.max(points.length - 1, 1);
  const groups = [];
  let group = [];
  for (const [i,p] of points.entries()) {
    if (p.value !== null) group.push([x(i),y(p.value)]);
    else if (group.length) { groups.push(group); group = []; }
  }
  if (group.length) groups.push(group);
  const grid = Array.from({length:5},(_,i) => {
    const value = min + (max-min)*i/4, level = y(value);
    return `<line x1="${left}" x2="${width-right}" y1="${level}" y2="${level}" stroke="#dbe5e5" stroke-dasharray="3 4"/><text x="${left-8}" y="${level+4}" text-anchor="end" fill="#48636b" font-size="12">${escape(formatMetric(value,metric))}</text>`;
  }).join("");
  const lines = groups.map(g => {
    const path = g.map((p,i) => `${i ? "L":"M"}${p.join(" ")}`).join(" ");
    return `<path d="${path} L${g.at(-1)[0]} ${y(min)} L${g[0][0]} ${y(min)} Z" fill="url(#plot-fill)"/><path d="${path}" fill="none" stroke="#08746f" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>${g.length===1 ? `<circle cx="${g[0][0]}" cy="${g[0][1]}" r="3" fill="#08746f"/>`:""}`;
  }).join("");
  const source = [...new Set(data.series.filter(r => Number.isFinite(r[metric])).map(r => name(r.provider)))].join(", ");
  return `<div class="chart-wrap"><svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="chart-title chart-desc"><title id="chart-title">Daily ${metrics[metric].label.toLowerCase()}</title><desc id="chart-desc">${source} reported ${reported.length} of ${days} days. Values are available in the daily figures table below.</desc><defs><linearGradient id="plot-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#45a6a1" stop-opacity=".26"/><stop offset="100%" stop-color="#45a6a1" stop-opacity=".02"/></linearGradient></defs>${grid}${lines}</svg><div class="chart-axis"><span>${shortDate(points[0].date)}</span><span>${shortDate(points[Math.floor(points.length/2)].date)}</span><span>${shortDate(points.at(-1).date)}</span></div></div>
  <p class="panel-description">Daily figures from ${source} · ${reported.length}/${days} days reported</p>
  <details class="daily-details"><summary>Daily figures</summary><table><thead><tr><th>Date</th><th>${metrics[metric].label}</th></tr></thead><tbody>${points.map(p=>`<tr><td>${shortDate(p.date)}</td><td>${formatMetric(p.value,metric,false)}</td></tr>`).join("")}</tbody></table></details>`;
}
function metricsGrid(data) {
  return `<div class="kpi-grid">${Object.entries(metrics).map(([key,m]) => {
    const rows = breakdown(data,key);
    const total = rows.length ? rows.reduce((sum,row)=>sum+row.value,0) : null;
    return `<button type="button" class="metric-card" data-metric="${key}" aria-pressed="${key===metric}"><span class="metric-label">${icon(m.icon)} ${m.label}</span><strong class="metric-value">${formatMetric(total,key)}</strong><span class="metric-note">${rows.length ? `${rows.length} reporting ${rows.length===1?"channel":"channels"}`:"Unavailable"}</span></button>`;
  }).join("")}</div>`;
}
function lifetime(data) {
  if (!data.snapshots.length) return "";
  return `<section class="panel snapshot-panel"><div class="panel-heading"><div><h2>Public video totals</h2><p class="panel-description">Lifetime views and likes for currently public videos. Removing a video can reduce these totals.</p></div></div><div class="connection-list">${data.snapshots.map(r => `<div class="connection-row">${badge(r.provider)}<div class="connection-copy"><strong>${name(r.provider)}</strong><p>As of ${shortDate(r.date)}</p></div><div>${formatMetric(r.views,"views")} views · ${formatMetric(r.likes,"likes")} likes</div></div>`).join("")}</div></section>`;
}
function overview() {
  const pageHeader = `<header class="page-heading"><div><h1>Performance overview</h1><p class="page-description">Your channel performance, side by side.</p></div><div class="page-actions"><label><span class="sr-only">Reporting period</span><select class="period-select" id="period">${[7,30,90].map(n => `<option value="${n}" ${days===n?"selected":""}>Last ${n} days</option>`).join("")}</select></label><a class="button primary" href="#connections">Connect platform</a></div></header>`;
  if (failure) return pageHeader + notice(failure,true);
  if (!report) return pageHeader + notice("Loading analytics…");
  const rows = breakdown(report,metric);
  const range = `${shortDate(report.startDate)} – ${shortDate(report.endDate)}`;
  const parts = rows.map(row=>`<div class="breakdown-row">${badge(row.provider)}<span class="breakdown-name">${name(row.provider)}</span><strong class="breakdown-value">${formatMetric(row.value,metric)}</strong><span class="bar-track"><progress class="bar-fill" value="${Math.max(0,row.value)}" max="${Math.max(1,...rows.map(r=>r.value))}" aria-label="${name(row.provider)} ${metrics[metric].label}"></progress></span></div>`).join("");
  return pageHeader + (demo() ? notice("You’re exploring sample data. Connect a platform to see your own statistics.") : "") +
    report.errors.map(e=>notice(`${names[e.provider] ?? e.provider} · ${e.message}`)).join("") +
    metricsGrid(report) +
    `<div class="analysis-grid"><section class="panel chart-panel"><div class="panel-heading"><div><h2>${metrics[metric].label} over time</h2><p class="panel-description">${range} · Daily</p></div></div>${chart(report)}</section>
    <section class="panel breakdown-panel"><div class="panel-heading"><div><h2>Channel breakdown</h2><p class="panel-description">${metrics[metric].label} during this period</p></div></div><div class="breakdown-list">${parts || '<p class="empty-state">No channel reported this metric.</p>'}</div></section></div>` + lifetime(report);
}
function connections() {
  const title = `<header class="page-heading"><div><h1>Platform connections</h1><p class="page-description">${demo() ? "Connect your first channel to create an account, or connect a linked channel to sign back in." : "Manage the channels that supply your statistics."}</p></div></header>`;
  if (!session) return title + (failure ? notice(failure,true) : notice("Checking available providers…"));
  return title + `<section class="panel connections-panel"><div class="panel-heading"><h2>Your platforms</h2></div><div class="connection-list">${session.providers.map(p => {
    const connected = session.connections.find(c=>c.provider===p.provider);
    return `<div class="connection-row">${badge(p.provider)}<div class="connection-copy"><strong>${name(p.provider)}</strong><p>${connected ? escape(connected.displayName) : p.enabled ? "Ready to connect" : "Provider setup required"}</p></div>${connected ? `<span class="status">Connected</span>${p.enabled ? `<button class="button secondary" data-connect="${escape(p.provider)}">Reconnect</button>` : ""}` : `<button class="button secondary" data-connect="${escape(p.provider)}" ${p.enabled ? "" : "disabled"}>${p.enabled?"Connect":"Unavailable"}</button>`}</div>`;
  }).join("")}</div></section>`;
}
function render() {
  const active = page(), title = active==="connections" ? "Connections":"Overview";
  document.title = `${title} · Signal Desk`;
  document.querySelector("#breadcrumb-page").textContent = title;
  for (const link of document.querySelectorAll("[data-page]")) {
    if (link.dataset.page === active) link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  }
  document.querySelector("#workspace-tag").textContent = demo() ? "Demo workspace" : session ? "Creator workspace":"";
  document.querySelector("#sidebar-footer").innerHTML = session?.authenticated ? '<button class="button secondary" data-action="logout">Sign out</button>' : "";
  view.innerHTML = (feedback ? notice(feedback) : "") + (active==="connections" ? connections() : overview());
  view.setAttribute("aria-busy",String(!session && !failure || active==="overview" && !failure && !report));
}
async function load() {
  const id = ++requestId;
  report = null;
  failure = "";
  render();
  try {
    const current = session ?? await api("/api/session");
    if (id !== requestId) return;
    session = current;
    if (page()==="overview") {
      const data = demo() ? demoReport(days) : await api(`/api/analytics?days=${days}`);
      if (id !== requestId) return;
      report = {...emptyReport,...data};
    }
  } catch {
    if (id !== requestId) return;
    failure = "We couldn’t load your workspace. Check your connection and try again.";
  }
  render();
}
document.addEventListener("click",async event => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.dataset.metric) {
    metric = button.dataset.metric;
    render();
    view.querySelector(`[data-metric="${metric}"]`).focus({preventScroll:true});
    announcement.textContent = `Showing ${metrics[metric].label.toLowerCase()} over time and by channel.`;
  }
  if (button.dataset.action === "retry") return load();
  if (button.dataset.connect) {
    button.disabled = true;
    button.textContent = "Connecting…";
    try {
      const {url} = await api(`/api/connect/${encodeURIComponent(button.dataset.connect)}`,"POST");
      const destination = new URL(url);
      if (destination.protocol !== "https:") throw new Error("Invalid URL");
      location.assign(destination.href);
    } catch {
      feedback = "We couldn’t start this connection. Try connecting again.";
      render();
    }
  }
  if (button.dataset.action === "logout") {
    button.disabled = true;
    try {
      const res = await fetch("/api/logout",{method:"POST",credentials:"same-origin"});
      if (!res.ok) throw new Error("Logout failed");
      session = null;
      feedback = "You’ve signed out.";
      await load();
    } catch {
      feedback = "We couldn’t sign you out. Try again.";
      render();
    }
  }
});
document.addEventListener("change",async event=>{
  if (event.target.id !== "period") return;
  days = Number(event.target.value);
  await load();
  view.querySelector("#period")?.focus({preventScroll:true});
});
window.addEventListener("hashchange",()=>{
  feedback = "";
  load();
  document.querySelector("#main-content").focus({preventScroll:true});
});
const callback = new URL(location.href);
if (callback.searchParams.has("connection")) {
  const connected = callback.searchParams.get("connection")==="success";
  feedback = connected ? "Platform connected." : "Connection was unsuccessful. You can try again.";
  callback.searchParams.delete("connection");
  if (!connected) callback.hash = "connections";
  history.replaceState(null,"",callback);
}
load();
