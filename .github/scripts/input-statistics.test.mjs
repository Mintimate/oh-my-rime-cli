import assert from "node:assert/strict";
import test from "node:test";
import { runnerImport } from "vite";

const { module: stats } = await runnerImport(
  "./src/input-statistics-report.ts",
  {
    configFile: false,
  },
);
const { module: share } = await runnerImport(
  "./src/input-statistics-share.ts",
  {
    configFile: false,
  },
);
const { module: card } = await runnerImport("./src/input-statistics-card.ts", {
  configFile: false,
});

function counts(chars) {
  return {
    chars,
    han: chars,
    letters: 0,
    digits: 0,
    lengths: [chars, 0, 0, 0],
    commits: chars,
    choices: chars,
    first: 0,
  };
}

const today = 20000;
test("schema selection excludes inactive deployed processors and case aliases", () => {
  const schemas = [
    { id: "a", enabled: true, deployed: true, patched: true },
    { id: "b", enabled: false, deployed: true },
    { id: "c", enabled: false, deployed: false },
    { id: "A", enabled: false, deployed: false },
  ];
  const result = stats.schemaSelection(schemas, [
    "a",
    "b",
    "c",
    "A",
    "c",
    "gone",
  ]);
  assert.deepEqual(result.ids, ["a", "c"]);
  assert.deepEqual(result.removed, []);
  assert.ok(result.pending);
  assert.ok(result.hasChanges);
  assert.deepEqual(stats.schemaSelection(schemas, ["c"]).removed, ["a"]);
});

test("patch repair is available without changing the selected schemas", () => {
  const schemas = [{ id: "a", enabled: true, deployed: true, patched: false }];
  const repair = stats.schemaSelection(schemas, ["a"]);
  assert.ok(repair.missingPatch && repair.hasChanges);
  assert.deepEqual(repair.removed, []);
  schemas[0].patched = true;
  assert.equal(stats.schemaSelection(schemas, ["a"]).hasChanges, false);
  const data = report();
  assert.ok(stats.validReport(data));
  data.schemas[0].patched = "false";
  assert.equal(stats.validReport(data), false);
});

function series(chars, days) {
  return {
    total: counts(chars),
    hours: [counts(chars)],
    activity: {
      activeMinutes: 1,
      peakMinuteChars: chars,
      longestStreakMinutes: 1,
      periods: [0, chars, 0, 0],
    },
    history: {
      days: days.map(([offset, value]) => ({
        dayIndex: today + offset,
        total: counts(value),
        activeMinutes: 1,
        peakMinuteChars: value,
        periods: [0, 0, value, 0],
      })),
      streakDays: 1,
      totalDaysActive: days.length,
      bestDayChars: 100,
      allTimeChars: 120,
      allTimeCommits: 120,
      periods: [0, 0, 120, 0],
    },
  };
}

function report() {
  return {
    status: "active",
    todayIndex: today,
    notices: [],
    generatedAt: today * 86400 - 1,
    startTime: today * 86400 - 3600,
    ...series(3, [
      [-7, 100],
      [-6, 15],
      [0, 5],
    ]),
    schemas: [
      {
        name: "A",
        id: "a",
        enabled: true,
        ...series(1, [
          [-7, 100],
          [-6, 15],
        ]),
      },
      { name: "B", id: "b", enabled: true, ...series(2, [[0, 5]]) },
    ],
  };
}

test("the hourly profile uses the selected period, not a year of history", () => {
  const data = report();
  assert.ok(stats.validReport(data));
  assert.deepEqual(stats.statisticsRange(data, "1h", "").periods, [0, 3, 0, 0]);
  assert.deepEqual(
    stats.statisticsRange(data, "1h", "b").periods,
    [0, 2, 0, 0],
  );
});

test("daily totals, shares and card bars follow the same local calendar window", () => {
  const data = report();
  const week = stats.statisticsRange(data, "7d", "");
  assert.equal(week.total.chars, 20);
  assert.deepEqual(
    week.shares.map((s) => s.chars),
    [15, 5],
  );
  assert.deepEqual(week.periods, [0, 0, 20, 0]);
  assert.deepEqual(
    week.plotItems.map((i) => i.counts.chars),
    [15, 0, 0, 0, 0, 0, 5],
  );
  const month = stats.statisticsRange(data, "30d", "a");
  assert.equal(month.total.chars, 115);
  assert.deepEqual(month.shares, []);
});

test("ranks exclude legacy choices without source data", () => {
  assert.deepEqual(
    stats.choiceRanks({
      ...counts(10),
      first: 7,
      rank23: 1,
      rankPage: 1,
      srcPhrase: 3,
      srcUser: 1,
    }),
    { samples: 4, first: 2, laterPercent: "25.0" },
  );
  assert.equal(stats.choiceRanks(counts(10)).laterPercent, null);
});

test("preview accepts old reports and rejects malformed nested data", () => {
  const data = report();
  delete data.activity;
  delete data.history;
  assert.ok(stats.validReport(data));
  assert.equal(stats.statisticsRange(data, "1h", "").total.chars, 3);
  assert.equal(stats.validReport({ ...data, buckets: [null] }), false);
  assert.equal(stats.validReport({ ...data, history: {} }), false);
  data.schemas[0].history.days[0].periods = null;
  assert.equal(stats.validReport(data), false);
});

const options = {
  theme: "mint_light_blue",
  showPersona: true,
  showKpis: true,
  showTrend: true,
  showComposition: true,
  showInsights: true,
  showHeatmap: true,
  showSchema: true,
  showMilestones: true,
};

test("hidden share modules leave no counts, schema names or streaks in the header", () => {
  const data = report();
  data.cacheDir = "/local/private-cache";
  data.schemas[0].name = "private schema";
  data.schemas[0].history.streakDays = 27;
  const prepared = share.prepareShareCard(data, "7d", "a");
  const full = share.buildCardPayload(prepared, options);
  assert.equal(full.schemaLabel, "private schema");
  assert.equal(full.kpis[0].value, "15");
  assert.match(full.persona.title, /27 天/);
  assert.equal(full.bars.length, 7);
  assert.doesNotMatch(JSON.stringify(full), /private-cache/);

  const hidden = { ...options, showMilestones: false, showSchema: false };
  assert.doesNotMatch(
    JSON.stringify(share.buildCardPayload(prepared, hidden)),
    /private schema|27 天/,
  );
  for (const key of Object.keys(hidden))
    if (key.startsWith("show")) hidden[key] = false;
  const minimal = share.buildCardPayload(prepared, hidden);
  assert.doesNotMatch(minimal.title, /\d|%/);
  for (const key of [
    "persona",
    "kpis",
    "bars",
    "segments",
    "insights",
    "heatmap",
    "schemaLabel",
  ]) {
    assert.equal(minimal[key], undefined);
  }
});

test("share card uses eligible v2 samples for ranks and sources and never infers pagination", () => {
  const data = report();
  data.total = {
    ...counts(100),
    first: 16,
    srcSentence: 8,
    srcPhrase: 12,
    rankPage: 4,
  };
  data.activity.periods = [0, 0, 100, 0];
  const payload = share.buildCardPayload(
    share.prepareShareCard(data, "1h", ""),
    options,
  );
  assert.equal(payload.persona.badge, "整句大师");
  assert.match(payload.insights.rankSummary, /第 6 位及以后占 20.0%/);
  assert.match(payload.insights.sourceSummary, /整句 40%/);
  assert.equal(payload.kpis[2].value, "16.0%");
  assert.doesNotMatch(JSON.stringify(payload), /首页|翻页/);

  data.total = { ...counts(100), first: 1, srcPhrase: 1 };
  const mixed = share.buildCardPayload(
    share.prepareShareCard(data, "1h", ""),
    options,
  );
  assert.doesNotMatch(mixed.persona.funFacts.join(), /前五位|首页|翻页/);
});

test("annual share heatmap shows exactly 365 days for every weekday", () => {
  for (let day = today; day < today + 7; day++) {
    const data = report();
    data.todayIndex = day;
    data.history.days = [day - 364, day].map((dayIndex) => ({
      dayIndex,
      total: counts(10),
    }));
    const prepared = share.prepareShareCard(data, "1h", "");
    const cells = prepared.heatmap.cells.filter((c) => c.level >= 0);
    assert.equal(cells.length, 365);
    assert.ok(cells[0].level > 0 && cells[364].level > 0);
    assert.equal(cells.filter((c) => c.level > 0).length, 2);
  }
});

test("legacy reports do not invent history or rank data", () => {
  const data = report();
  delete data.history;
  const payload = share.buildCardPayload(
    share.prepareShareCard(data, "1h", ""),
    options,
  );
  assert.equal(payload.heatmap, undefined);
  assert.doesNotMatch(payload.footerLeft, /打卡|连续|一年/);
  assert.doesNotMatch(payload.insights.rankSummary, /第 6 位|前五位/);
});

test("PNG encoding rejects failure and can retry the current canvas", async () => {
  const png = new Blob(["retry"], { type: "image/png" });
  const results = [null, png];
  const canvas = { toBlob: (callback) => callback(results.shift()) };
  await assert.rejects(card.encodeStatisticsCard(canvas), /生成 PNG 失败/);
  assert.equal(await card.encodeStatisticsCard(canvas), png);
});
