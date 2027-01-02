export type Counts = {
  chars: number;
  han: number;
  letters: number;
  digits: number;
  lengths: [number, number, number, number];
  commits: number;
  choices: number;
  first: number;
  rank23?: number;
  rank45?: number;
  rankPage?: number;
  srcPhrase?: number;
  srcUser?: number;
  srcSentence?: number;
  cjkPunct?: number;
  asciiPunct?: number;
  emoji?: number;
  maxLen?: number;
};

export type Activity = {
  activeMinutes: number;
  peakMinuteChars: number;
  peakMinuteTime?: number | null;
  longestStreakMinutes: number;
  periods?: [number, number, number, number];
};

export type DailyRecord = {
  dayIndex: number;
  activityBySchema?: boolean;
  date: string;
  total: Counts;
  activeMinutes: number;
  peakMinuteChars: number;
  periods: [number, number, number, number];
};

export type HistorySummary = {
  days: DailyRecord[];
  streakDays: number;
  totalDaysActive: number;
  bestDayChars: number;
  bestDayDate?: string | null;
  allTimeChars: number;
  allTimeCommits: number;
  periods: [number, number, number, number];
};

export type Series = {
  total: Counts;
  hours: Counts[];
  buckets?: Counts[];
  activity?: Activity;
  history?: HistorySummary;
};

export type Schema = Series & {
  id: string;
  name: string;
  enabled: boolean;
  deployed: boolean;
  patched?: boolean;
};

export type Report = Series & {
  startTime: number;
  generatedAt: number;
  todayIndex?: number;
  cacheDir?: string;
  cacheBytes?: number;
  scriptOutdated?: boolean;
  bucketMinutes?: number;
  status: "off" | "active" | "paused";
  schemas: Schema[];
  notices: string[];
};

export type RangeKey = `${number}h` | "7d" | "30d";
export type PlotItem = {
  key: string;
  axisLabel: string;
  rangeLabel: string;
  counts: Counts;
  activeMinutes?: number;
};

const EMPTY_COUNTS: Counts = {
  chars: 0,
  han: 0,
  letters: 0,
  digits: 0,
  lengths: [0, 0, 0, 0],
  commits: 0,
  choices: 0,
  first: 0,
  rank23: 0,
  rank45: 0,
  rankPage: 0,
  srcPhrase: 0,
  srcUser: 0,
  srcSentence: 0,
  cjkPunct: 0,
  asciiPunct: 0,
  emoji: 0,
  maxLen: 0,
};

const EMPTY_ACTIVITY: Activity = {
  activeMinutes: 0,
  peakMinuteChars: 0,
  peakMinuteTime: null,
  longestStreakMinutes: 0,
};

const EMPTY_HISTORY: HistorySummary = {
  days: [],
  streakDays: 0,
  totalDaysActive: 0,
  bestDayChars: 0,
  bestDayDate: null,
  allTimeChars: 0,
  allTimeCommits: 0,
  periods: [0, 0, 0, 0],
};

const time = (seconds: number, day = false) =>
  new Date(seconds * 1000).toLocaleString("zh-CN", {
    ...(day ? { month: "2-digit", day: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

function addCounts(a: Counts, b: Counts): Counts {
  return {
    chars: a.chars + b.chars,
    han: a.han + b.han,
    letters: a.letters + b.letters,
    digits: a.digits + b.digits,
    lengths: [
      a.lengths[0] + b.lengths[0],
      a.lengths[1] + b.lengths[1],
      a.lengths[2] + b.lengths[2],
      a.lengths[3] + b.lengths[3],
    ],
    commits: a.commits + b.commits,
    choices: a.choices + b.choices,
    first: a.first + b.first,
    rank23: (a.rank23 ?? 0) + (b.rank23 ?? 0),
    rank45: (a.rank45 ?? 0) + (b.rank45 ?? 0),
    rankPage: (a.rankPage ?? 0) + (b.rankPage ?? 0),
    srcPhrase: (a.srcPhrase ?? 0) + (b.srcPhrase ?? 0),
    srcUser: (a.srcUser ?? 0) + (b.srcUser ?? 0),
    srcSentence: (a.srcSentence ?? 0) + (b.srcSentence ?? 0),
    cjkPunct: (a.cjkPunct ?? 0) + (b.cjkPunct ?? 0),
    asciiPunct: (a.asciiPunct ?? 0) + (b.asciiPunct ?? 0),
    emoji: (a.emoji ?? 0) + (b.emoji ?? 0),
    maxLen: Math.max(a.maxLen ?? 0, b.maxLen ?? 0),
  };
}

function localDayIndex(date: Date): number {
  const utc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.floor(utc / 86400000);
}

export function dayIndexToDateStr(dayIndex: number): string {
  const d = new Date(dayIndex * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayIndexToShortStr(dayIndex: number): string {
  const d = new Date(dayIndex * 86400000);
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function reportDay(report: Report) {
  return (
    report.todayIndex ?? localDayIndex(new Date(report.generatedAt * 1000))
  );
}

// Legacy samples only distinguish first from non-first choices. Restrict
// the detailed distribution and its denominator to the same v2 population.
export function choiceRanks(c: Counts) {
  const samples = (c.srcPhrase ?? 0) + (c.srcUser ?? 0) + (c.srcSentence ?? 0);
  const later = c.rankPage ?? 0;
  return {
    samples,
    first: samples - (c.rank23 ?? 0) - (c.rank45 ?? 0) - later,
    laterPercent: samples ? ((100 * later) / samples).toFixed(1) : null,
  };
}

export function statisticsRange(
  report: Report,
  range: RangeKey,
  filter: string,
) {
  const enabled = report.schemas.filter((s) => s.enabled);
  const selected = enabled.find((s) => s.id === filter);
  const series = selected ?? report;
  const history = series.history ?? EMPTY_HISTORY;
  const todayIdx = reportDay(report);
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 0;
  const startDay = todayIdx - days + 1;
  const shares =
    selected || enabled.length < 2
      ? []
      : enabled.map((schema) => ({
          id: schema.id,
          name: schema.name,
          chars: days
            ? (schema.history?.days ?? []).reduce(
                (sum, d) =>
                  d.dayIndex >= startDay && d.dayIndex <= todayIdx
                    ? sum + d.total.chars
                    : sum,
                0,
              )
            : schema.total.chars,
        }));
  const common = { selected, enabled, history, shares, todayIdx };
  if (!days) {
    const fine = !!series.buckets?.length;
    const bucketMins = fine ? (report.bucketMinutes ?? 60) : 60;
    const buckets = fine ? series.buckets! : series.hours;
    const at = (i: number) => report.startTime + i * bucketMins * 60;
    const act = series.activity ?? EMPTY_ACTIVITY;
    const periods: DailyRecord["periods"] = act.periods ?? [0, 0, 0, 0];
    const plotItems: PlotItem[] = buckets.map((counts, i) => {
      if (!act.periods) {
        const hour = new Date(at(i) * 1000).getHours();
        periods[Math.floor(hour / 6)] += counts.chars;
      }
      return {
        key: String(at(i)),
        axisLabel: time(at(i)),
        rangeLabel: `${time(at(i), true)} – ${time(Math.min(at(i + 1), report.generatedAt))}`,
        counts,
      };
    });
    return {
      ...common,
      rangeTitle: `最近 ${report.hours.length} 小时`,
      rangeSubtitle: `${time(report.startTime, true)} – ${time(report.generatedAt, true)}`,
      total: series.total,
      activeMinutes: act.activeMinutes,
      peakMinuteChars: act.peakMinuteChars,
      longestStreak: act.longestStreakMinutes,
      activityBySchema: false,
      plotItems,
      chartTitle:
        bucketMins < 60 ? `每 ${bucketMins} 分钟上屏趋势` : "每小时上屏趋势",
      periods,
    };
  }

  const dayMap = new Map(history.days.map((d) => [d.dayIndex, d]));
  let total = EMPTY_COUNTS;
  let activeMinutes = 0;
  let peakMinuteChars = 0;
  let activityBySchema = false;
  const periods: DailyRecord["periods"] = [0, 0, 0, 0];
  const plotItems: PlotItem[] = [];
  for (let d = startDay; d <= todayIdx; d++) {
    const rec = dayMap.get(d);
    if (rec) {
      total = addCounts(total, rec.total);
      activeMinutes += rec.activeMinutes;
      peakMinuteChars = Math.max(peakMinuteChars, rec.peakMinuteChars);
      activityBySchema ||= !!rec.activityBySchema;
      for (let k = 0; k < 4; k++) periods[k] += rec.periods[k];
    }
    plotItems.push({
      key: String(d),
      axisLabel: dayIndexToShortStr(d),
      rangeLabel: dayIndexToDateStr(d),
      counts: rec?.total ?? EMPTY_COUNTS,
      activeMinutes: rec?.activeMinutes ?? 0,
    });
  }
  return {
    ...common,
    rangeTitle: `最近 ${days} 天`,
    rangeSubtitle: `${dayIndexToDateStr(startDay)} – ${dayIndexToDateStr(todayIdx)}`,
    total,
    activeMinutes,
    peakMinuteChars,
    activityBySchema,
    longestStreak: 0,
    plotItems,
    chartTitle: "每日上屏趋势",
    periods,
  };
}

const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const validFour = (a: number[]) =>
  Array.isArray(a) && a.length === 4 && a.every(count);
const validDay = (n: number) => Number.isInteger(n) && Math.abs(n) < 99_999_000;

function validCounts(row: Counts) {
  return (
    validFour(row?.lengths) &&
    [
      row.chars,
      row.han,
      row.letters,
      row.digits,
      row.first,
      row.choices,
      row.commits,
    ].every(count) &&
    [
      row.rank23,
      row.rank45,
      row.rankPage,
      row.srcPhrase,
      row.srcUser,
      row.srcSentence,
      row.cjkPunct,
      row.asciiPunct,
      row.emoji,
      row.maxLen,
    ].every((v) => v === undefined || count(v))
  );
}

function validSeries(series: Series, hours: number, bucketMinutes: number) {
  const { activity, history, buckets } = series;
  return (
    validCounts(series.total) &&
    Array.isArray(series.hours) &&
    series.hours.length === hours &&
    series.hours.every(validCounts) &&
    (buckets === undefined ||
      (Array.isArray(buckets) &&
        (buckets.length === 0 ||
          buckets.length === (hours * 60) / bucketMinutes) &&
        buckets.every(validCounts))) &&
    (activity === undefined ||
      (activity != null &&
        [
          activity.activeMinutes,
          activity.peakMinuteChars,
          activity.longestStreakMinutes,
        ].every(count) &&
        (activity.periods === undefined || validFour(activity.periods)))) &&
    (history === undefined ||
      (history != null &&
        [
          history.streakDays,
          history.totalDaysActive,
          history.bestDayChars,
          history.allTimeChars,
          history.allTimeCommits,
        ].every(count) &&
        (history.bestDayDate == null ||
          typeof history.bestDayDate === "string") &&
        validFour(history.periods) &&
        Array.isArray(history.days) &&
        history.days.length <= 365 &&
        history.days.every(
          (d) =>
            validDay(d?.dayIndex) &&
            validCounts(d.total) &&
            count(d.activeMinutes) &&
            count(d.peakMinuteChars) &&
            validFour(d.periods) &&
            (d.activityBySchema === undefined ||
              typeof d.activityBySchema === "boolean"),
        )))
  );
}

export function validReport(data: Report) {
  if (
    !Array.isArray(data?.hours) ||
    !data.hours.length ||
    data.hours.length > 24
  )
    return false;
  const hours = data.hours.length;
  const bucketMinutes = data.bucketMinutes ?? 60;
  return (
    ["off", "active", "paused"].includes(data.status) &&
    [data.startTime, data.generatedAt].every(
      (t) => Number.isSafeInteger(t) && Math.abs(t) < 8.63e12,
    ) &&
    (data.todayIndex === undefined || validDay(data.todayIndex)) &&
    (data.cacheDir === undefined || typeof data.cacheDir === "string") &&
    (data.cacheBytes === undefined || count(data.cacheBytes)) &&
    [15, 30, 60].includes(bucketMinutes) &&
    validSeries(data, hours, bucketMinutes) &&
    Array.isArray(data.schemas) &&
    data.schemas.every(
      (s) =>
        typeof s?.name === "string" &&
        typeof s.id === "string" &&
        typeof s.enabled === "boolean" &&
        (s.patched === undefined || typeof s.patched === "boolean") &&
        (!s.enabled || validSeries(s, hours, bucketMinutes)),
    ) &&
    Array.isArray(data.notices) &&
    data.notices.every((n) => typeof n === "string")
  );
}

export function schemaSelection(schemas: Schema[], draft: string[]) {
  const enabled = schemas.filter((s) => s.enabled);
  const enrolled = new Set(enabled.map((s) => s.id.toLowerCase()));
  const selectable = schemas.filter(
    (s) => s.enabled || (!s.deployed && !enrolled.has(s.id.toLowerCase())),
  );
  const selected = new Set(draft);
  const ids = selectable.filter((s) => selected.has(s.id)).map((s) => s.id);
  const removed = enabled.filter((s) => !selected.has(s.id)).map((s) => s.id);
  const missingPatch = enabled.some((s) => s.patched === false);
  const pending = schemas.some((s) =>
    s.enabled ? s.patched !== false && !s.deployed : s.deployed,
  );
  return {
    ids,
    removed,
    selectable,
    missingPatch,
    pending,
    hasChanges:
      missingPatch || removed.length > 0 || ids.length !== enabled.length,
  };
}

export const formatNumber = (n: number) => n.toLocaleString("zh-CN");
export const compactAxis = (n: number) =>
  n >= 10000
    ? (n / 10000).toFixed(n % 10000 === 0 ? 0 : 1) + "万"
    : formatNumber(n);
export const formatDuration = (minutes: number) => {
  if (minutes <= 0) return "0 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
};

export function buildComposition(c: Counts) {
  const cjkP = c.cjkPunct ?? 0;
  const asciiP = c.asciiPunct ?? 0;
  const emoji = c.emoji ?? 0;
  const hasDetailed = cjkP + asciiP + emoji > 0;
  const other = Math.max(
    0,
    c.chars - c.han - c.letters - c.digits - cjkP - asciiP - emoji,
  );
  const segments = [
    {
      key: "han",
      label: "汉字",
      value: c.han,
      color: "var(--stats-han)",
      hex: "#3976df",
    },
    {
      key: "letters",
      label: hasDetailed ? "英文" : "英文字母",
      value: c.letters,
      color: "var(--stats-letter)",
      hex: "#24ac90",
    },
    {
      key: "digits",
      label: "数字",
      value: c.digits,
      color: "var(--stats-digit)",
      hex: "#9475d7",
    },
  ];
  if (hasDetailed) {
    segments.push(
      {
        key: "cjkP",
        label: "中文标点",
        value: cjkP,
        color: "var(--stats-cjk-punct)",
        hex: "#e5933a",
      },
      {
        key: "asciiP",
        label: "英文标点",
        value: asciiP,
        color: "var(--stats-ascii-punct)",
        hex: "#df6b8f",
      },
      {
        key: "emoji",
        label: "Emoji",
        value: emoji,
        color: "var(--stats-emoji)",
        hex: "#eab308",
      },
    );
  }
  segments.push({
    key: "other",
    label: "其他",
    value: other,
    color: "var(--stats-other)",
    hex: "#a2afc6",
  });
  return segments;
}

export function heatmapScale(days: DailyRecord[]) {
  const nonZeroChars = days
    .map((d) => d.total.chars)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const q = (p: number) =>
    nonZeroChars.length
      ? nonZeroChars[
          Math.min(nonZeroChars.length - 1, Math.floor(nonZeroChars.length * p))
        ]
      : 0;
  const t1 = Math.max(1, q(0.25));
  const t2 = Math.max(t1 + 1, q(0.55));
  const t3 = Math.max(t2 + 1, q(0.82));

  return (chars: number) => {
    if (chars <= 0) return 0;
    if (chars <= t1) return 1;
    if (chars <= t2) return 2;
    if (chars <= t3) return 3;
    return 4;
  };
}
