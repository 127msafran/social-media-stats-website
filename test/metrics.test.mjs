import test from "node:test";
import assert from "node:assert/strict";
import {breakdown, dailyPoints, emptyReport, formatMetric} from "../public/metrics.js";

test("period totals supersede overlapping daily figures and exclude lifetime counts", () => {
  const data = {
    ...emptyReport,
    series: [{provider:"youtube",views:12},{provider:"instagram",views:4}],
    periodTotals: [{provider:"instagram",views:20},{provider:"other",views:null}],
    snapshots: [{provider:"tiktok",views:4000}],
  };
  assert.deepEqual(breakdown(data,"views"), [
    {provider:"instagram",value:20},{provider:"youtube",value:12},
  ]);
});

test("the trend retains genuine zero counts and leaves unreported days empty", () => {
  const data = {...emptyReport, endDate:"2026-01-02", series:[
    {provider:"youtube",date:"2025-12-31",likes:0},
    {provider:"youtube",date:"2026-01-01",likes:null},
    {provider:"youtube",date:"2026-01-02",likes:6},
  ]};
  assert.deepEqual(dailyPoints(data,"likes",3), [
    {date:"2025-12-31",value:0},{date:"2026-01-01",value:null},{date:"2026-01-02",value:6},
  ]);
  assert.equal(formatMetric(null,"likes"),"—");
  assert.equal(formatMetric(90,"watchMinutes"),"1.5 h");
});
