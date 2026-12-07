export const metrics = {
  views: { label: "Views", unit: "", icon: "eye" },
  likes: { label: "Likes", unit: "", icon: "heart" },
  watchMinutes: { label: "Watch time", unit: " h", icon: "clock" },
  earningsUsd: { label: "Earnings", unit: "", icon: "wallet" },
};

export const names = { youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok" };
export const emptyReport = { series: [], periodTotals: [], snapshots: [], errors: [] };
const dayMs = 86400000;

export function rangeDates(days, endDate) {
  const last = endDate ? Date.parse(endDate + "T00:00:00Z") : Date.now() - dayMs;
  return Array.from({ length: days }, (_, i) =>
    new Date(last - (days - i - 1) * dayMs).toISOString().slice(0, 10));
}

export function formatMetric(value, key, compact = true) {
  if (!Number.isFinite(value)) return "—";
  const number = key === "watchMinutes" ? value / 60 : value;
  const options = {
    notation: compact && Math.abs(number) >= 10000 ? "compact" : "standard",
    maximumFractionDigits: key === "earningsUsd" && !compact ? 2 : 1,
  };
  if (key === "earningsUsd") Object.assign(options, { style: "currency", currency: "USD" });
  return new Intl.NumberFormat("en-US", options).format(number) + metrics[key].unit;
}

export function breakdown(report, key) {
  const totals = new Map();
  for (const row of report.series) {
    if (Number.isFinite(row[key])) totals.set(row.provider, (totals.get(row.provider) ?? 0) + row[key]);
  }
  // A provider's period total, when supplied, covers the same window as its daily rows.
  for (const row of report.periodTotals) {
    if (Number.isFinite(row[key])) totals.set(row.provider, row[key]);
  }
  return [...totals].map(([provider, value]) => ({ provider, value })).sort((a, b) => b.value - a.value);
}

export function dailyPoints(report, key, days) {
  const totals = new Map();
  for (const row of report.series) {
    if (Number.isFinite(row[key])) totals.set(row.date, (totals.get(row.date) ?? 0) + row[key]);
  }
  return rangeDates(days, report.endDate).map(date => ({ date, value: totals.get(date) ?? null }));
}

export function demoReport(days) {
  const dates = rangeDates(days);
  const series = dates.map(date => {
    const day = Date.parse(date) / dayMs;
    const views = Math.round(9400 + 2450 * Math.sin(day / 2.1) + 1320 * Math.sin(day / 0.81) + 1120 * Math.cos(day / 6));
    return { date, provider: "youtube", views, likes: Math.round(views * .046), watchMinutes: Math.round(views * 2.4), earningsUsd: Math.round(views * .29) / 100 };
  });
  const periodTotals = [{ provider: "instagram", views: Math.round(days * 5881), likes: Math.round(days * 294), watchMinutes: null, earningsUsd: null }];
  return { days, startDate: dates[0], endDate: dates.at(-1), series, periodTotals,
    snapshots: [{ provider: "tiktok", date: dates.at(-1), views: 684102, likes: 24009 }], errors: [] };
}
