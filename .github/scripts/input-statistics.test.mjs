import assert from "node:assert/strict";
import test from "node:test";
import { runnerImport } from "vite";

const { module: stats } = await runnerImport(
  "./src/input-statistics-report.ts",
  {
    configFile: false,
  },
);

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
