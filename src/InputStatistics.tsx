import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUpCircle,
  BookOpen,
  CalendarDays,
  ChartColumn,
  ChevronRight,
  CirclePause,
  Clock3,
  Download,
  Flame,
  ImageDown,
  Keyboard,
  Layers,
  LoaderCircle,
  Play,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  X,
} from "lucide-react";
import { DirectoryToolbar, type DirectoryProps } from "./DirectoryToolbar";
import { renderStatisticsCardPng } from "./input-statistics-card";
import "./input-statistics.css";

type Counts = {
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

type Activity = {
  activeMinutes: number;
  peakMinuteChars: number;
  peakMinuteTime?: number | null;
  longestStreakMinutes: number;
};

type DailyRecord = {
  dayIndex: number;
  date: string;
  total: Counts;
  activeMinutes: number;
  peakMinuteChars: number;
  periods: [number, number, number, number];
};

type HistorySummary = {
  days: DailyRecord[];
  streakDays: number;
  totalDaysActive: number;
  bestDayChars: number;
  bestDayDate?: string | null;
  allTimeChars: number;
  allTimeCommits: number;
  periods: [number, number, number, number];
};

type Series = {
  total: Counts;
  hours: Counts[];
  buckets?: Counts[];
  activity?: Activity;
  history?: HistorySummary;
};

type Schema = Series & {
  id: string;
  name: string;
  enabled: boolean;
  deployed: boolean;
};

type Report = Series & {
  startTime: number;
  generatedAt: number;
  cacheDir?: string;
  cacheBytes?: number;
  scriptOutdated?: boolean;
  bucketMinutes?: number;
  status: "off" | "active" | "paused";
  schemas: Schema[];
  notices: string[];
};

type Action = "enable" | "pause" | "resume" | "clear" | "uninstall" | "upgrade";
type Run = (action: Action, schemas?: string[]) => void;
type RangeKey = "6h" | "12h" | "24h" | "7d" | "30d";
type ChartMetric = "chars" | "firstRate" | "commits";

const RANGE_OPTIONS: { key: RangeKey; label: string; hours?: number }[] = [
  { key: "6h", label: "6h", hours: 6 },
  { key: "12h", label: "12h", hours: 12 },
  { key: "24h", label: "24h", hours: 24 },
  { key: "7d", label: "7天" },
  { key: "30d", label: "30天" },
];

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

const number = (n: number) => n.toLocaleString("zh-CN");
const compactAxis = (n: number) =>
  n >= 10000 ? (n / 10000).toFixed(n % 10000 === 0 ? 0 : 1) + "万" : number(n);
const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};
const formatDuration = (minutes: number) => {
  if (minutes <= 0) return "0 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
};
const time = (seconds: number, day = false) =>
  new Date(seconds * 1000).toLocaleString("zh-CN", {
    ...(day ? { month: "2-digit", day: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

const groups = ["汉字", "英文字母", "数字", "其他"];
const split4 = (row: Counts) => [
  row.han,
  row.letters,
  row.digits,
  Math.max(0, row.chars - row.han - row.letters - row.digits),
];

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

function dayIndexToDateStr(dayIndex: number): string {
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

function hasExtendedChoiceData(c: Counts): boolean {
  return (
    (c.rank23 ?? 0) +
      (c.rank45 ?? 0) +
      (c.rankPage ?? 0) +
      (c.srcPhrase ?? 0) +
      (c.srcUser ?? 0) +
      (c.srcSentence ?? 0) >
    0
  );
}

function buildComposition(c: Counts) {
  const cjkP = c.cjkPunct ?? 0;
  const asciiP = c.asciiPunct ?? 0;
  const emoji = c.emoji ?? 0;
  const hasDetailed = cjkP + asciiP + emoji > 0;
  const other = Math.max(
    0,
    c.chars - c.han - c.letters - c.digits - cjkP - asciiP - emoji,
  );
  if (hasDetailed) {
    return [
      { key: "han", label: "汉字", value: c.han, color: "var(--stats-han)", hex: "#3976df" },
      { key: "letters", label: "英文", value: c.letters, color: "var(--stats-letter)", hex: "#24ac90" },
      { key: "digits", label: "数字", value: c.digits, color: "var(--stats-digit)", hex: "#9475d7" },
      { key: "cjkP", label: "中文标点", value: cjkP, color: "var(--stats-cjk-punct)", hex: "#e5933a" },
      { key: "asciiP", label: "英文标点", value: asciiP, color: "var(--stats-ascii-punct)", hex: "#df6b8f" },
      { key: "emoji", label: "Emoji", value: emoji, color: "var(--stats-emoji)", hex: "#eab308" },
      { key: "other", label: "其他", value: other, color: "var(--stats-other)", hex: "#a2afc6" },
    ];
  }
  return [
    { key: "han", label: "汉字", value: c.han, color: "var(--stats-han)", hex: "#3976df" },
    { key: "letters", label: "英文字母", value: c.letters, color: "var(--stats-letter)", hex: "#24ac90" },
    { key: "digits", label: "数字", value: c.digits, color: "var(--stats-digit)", hex: "#9475d7" },
    { key: "other", label: "其他", value: other, color: "var(--stats-other)", hex: "#a2afc6" },
  ];
}

function buildInsight(
  rangeLabel: string,
  total: Counts,
  activeMinutes: number,
  peakMinuteChars: number,
  longestStreak: number,
): string {
  if (total.chars === 0) {
    return `${rangeLabel}暂无上屏记录，切换至已开启统计的方案打字后刷新即可查看。`;
  }
  const parts: string[] = [];
  if (activeMinutes > 0) {
    const cpm = Math.round(total.chars / activeMinutes);
    parts.push(
      `活跃 ${formatDuration(activeMinutes)}，均速 ${cpm} 字/分${
        peakMinuteChars > 0 ? `（峰值 ${peakMinuteChars} 字/分）` : ""
      }`,
    );
  }
  if (longestStreak >= 3) {
    parts.push(`最长连续专注 ${longestStreak} 分钟`);
  }
  if (total.choices > 0) {
    const firstRate = (100 * total.first) / total.choices;
    if (firstRate >= 95) parts.push(`盲打级首选率 ${firstRate.toFixed(1)}%`);
    else if (firstRate >= 85) parts.push(`首选流畅度 ${firstRate.toFixed(1)}%`);
  }
  if (total.chars >= 1000) {
    const essays = (total.chars / 1000).toFixed(1);
    parts.push(`输出量约等于 ${essays} 篇千字短文`);
  } else {
    const hanPct = ((100 * total.han) / total.chars).toFixed(1);
    parts.push(`汉字占比 ${hanPct}%`);
  }
  return parts.join(" · ");
}

function Setup({
  schemas,
  run,
  disabled,
}: {
  schemas: Schema[];
  run: Run;
  disabled: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const selectable = schemas.filter((s) => !s.deployed);
  const ids = selected.filter((id) => selectable.some((s) => s.id === id));
  const allSelected = selectable.length > 0 && ids.length === selectable.length;
  return (
    <section className="panel-card stats-setup">
      <div className="stats-intro">
        <div className="stats-icon">
          <ChartColumn size={24} />
        </div>
        <div>
          <h2>全方位了解你的 Rime 输入习惯</h2>
          <p>
            查看实时打字速度、字符构成、候选翻页率、词源占比、时段画像与年度输入热力图。OMR
            关闭后也能持续统计。
          </p>
        </div>
      </div>
      <fieldset disabled={disabled}>
        <legend>
          选择要统计的方案 <span>已选 {ids.length} 项</span>
          {selectable.length > 1 && (
            <button
              type="button"
              className="stats-select-all"
              disabled={disabled}
              onClick={() =>
                setSelected(allSelected ? [] : selectable.map((s) => s.id))
              }
            >
              {allSelected ? "取消全选" : "全选"}
            </button>
          )}
        </legend>
        <div className="stats-options">
          {schemas.map((s) => (
            <label key={s.id}>
              <input
                type="checkbox"
                disabled={s.deployed}
                checked={ids.includes(s.id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...ids, s.id]
                      : ids.filter((id) => id !== s.id),
                  )
                }
              />
              <span>
                {s.name}
                <small>
                  {s.id}
                  {s.deployed ? " · 请先重新部署" : ""}
                </small>
              </span>
            </label>
          ))}
        </div>
        {!schemas.length && <p>未找到可用方案，请确认目录并重新部署 Rime。</p>}
      </fieldset>
      <div className="stats-privacy">
        <ShieldCheck size={17} />
        <div>
          <strong>数据完全留在本机</strong>
          <p>
            仅保存分钟与按天分类计数，绝不保存原文、拼音、按键或单次上屏时间，也不上传数据。数据保存在
            Rime 用户目录旁以 .omr-stats 结尾的文件夹，可随时暂停或清空。
          </p>
          <p>
            OMR 将安装 Lua 脚本，向所选方案的 .custom.yaml
            追加统计补丁。需要支持 librime-lua 的输入法，开启后请重新部署。
          </p>
        </div>
      </div>
      <button
        className="check-rescan"
        disabled={disabled || !ids.length}
        onClick={() => run("enable", ids)}
      >
        <Play size={15} />
        安装并开启统计
      </button>
    </section>
  );
}

type PlotItem = {
  key: string;
  axisLabel: string;
  rangeLabel: string;
  counts: Counts;
  activeMinutes?: number;
};

function TrendChart({
  items,
  metric,
  onMetricChange,
  title,
}: {
  items: PlotItem[];
  metric: ChartMetric;
  onMetricChange: (m: ChartMetric) => void;
  title: string;
}) {
  const valueOf = (row: Counts) => {
    if (metric === "commits") return row.commits;
    if (metric === "firstRate")
      return row.choices > 0 ? (100 * row.first) / row.choices : 0;
    return row.chars;
  };
  const peak = items.reduce(
    (best, item, i) => (valueOf(item.counts) > valueOf(items[best].counts) ? i : best),
    0,
  );
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked !== null && picked < items.length ? picked : peak;
  const maximum = items.length ? valueOf(items[peak].counts) : 0;

  let top = 100;
  if (metric !== "firstRate") {
    const step = Math.pow(
      10,
      Math.max(0, Math.floor(Math.log10(maximum || 1)) - 1),
    );
    top = Math.max(2, Math.ceil(maximum / (2 * step)) * 2 * step);
  }
  const labelStride =
    items.length <= 7 ? 1 : items.length <= 16 ? 2 : Math.ceil(items.length / 8);

  const selected = items[index];
  return (
    <>
      <div className="stats-row stats-chart-header">
        <h3>
          <ChartColumn size={16} />
          {title}
        </h3>
        <div className="stats-chart-right">
          {maximum > 0 && selected && (
            <span className="stats-peak">
              峰值 {items[peak].axisLabel} ·{" "}
              {metric === "firstRate"
                ? `${maximum.toFixed(1)}%`
                : metric === "commits"
                  ? `${number(maximum)} 次`
                  : `${number(maximum)} 字符`}
            </span>
          )}
          <div className="stats-metric-switch" role="group" aria-label="图表指标">
            {(
              [
                ["chars", "字符"],
                ["commits", "次数"],
                ["firstRate", "首选率"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={metric === k}
                onClick={() => onMetricChange(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {maximum > 0 ? (
        <>
          <div className="stats-plot">
            {[0, 1, 2].map((n) => (
              <span key={n} aria-hidden="true" style={{ bottom: n * 50 + "%" }}>
                <b>
                  {metric === "firstRate"
                    ? `${(n * 50).toFixed(0)}%`
                    : compactAxis((n * top) / 2)}
                </b>
              </span>
            ))}
            {items.map((item, i) => {
              const row = item.counts;
              const val = valueOf(row);
              return (
                <button
                  key={item.key}
                  aria-pressed={index === i}
                  aria-label={`${item.rangeLabel}，${row.chars} 个字符，${row.commits} 次上屏`}
                  onMouseEnter={() => setPicked(i)}
                  onClick={() => setPicked(i)}
                  onFocus={() => setPicked(i)}
                >
                  {metric === "chars" ? (
                    split4(row).map((value, j) =>
                      value > 0 ? (
                        <i
                          key={j}
                          className={"stats-color-" + j}
                          style={{ height: (value / top) * 100 + "%" }}
                        />
                      ) : null,
                    )
                  ) : val > 0 ? (
                    <i
                      className={
                        metric === "firstRate" ? "stats-color-1" : "stats-color-0"
                      }
                      style={{ height: (val / top) * 100 + "%" }}
                    />
                  ) : null}
                  {i % labelStride === 0 && <small>{item.axisLabel}</small>}
                </button>
              );
            })}
          </div>
          {selected && (
            <div className="stats-detail">
              <strong>{selected.rangeLabel}</strong>
              {split4(selected.counts).map((v, i) => (
                <span key={i}>
                  <i className={"stats-color-" + i} />
                  {groups[i]} <b>{number(v)}</b>
                </span>
              ))}
              <span>
                上屏 <b>{number(selected.counts.commits)} 次</b>
              </span>
              {selected.counts.choices > 0 && (
                <span>
                  首选率{" "}
                  <b>
                    {(
                      (100 * selected.counts.first) /
                      selected.counts.choices
                    ).toFixed(1)}
                    %
                  </b>
                </span>
              )}
              {selected.activeMinutes !== undefined &&
                selected.activeMinutes > 0 && (
                  <span>
                    活跃 <b>{formatDuration(selected.activeMinutes)}</b>
                  </span>
                )}
            </div>
          )}
        </>
      ) : (
        <div className="stats-empty">
          <Keyboard size={22} />
          此时段暂无上屏记录。使用已开启的方案输入后，点击「刷新报告」。
        </div>
      )}
    </>
  );
}

function CompositionBar({ total }: { total: Counts }) {
  const segments = buildComposition(total);
  if (total.chars <= 0) return null;
  return (
    <div className="stats-composition">
      <div className="stats-row">
        <h4>字符构成</h4>
        <span>共 {number(total.chars)} 字符</span>
      </div>
      <div className="stats-stacked-bar" aria-label="字符构成占比">
        {segments.map(
          (seg) =>
            seg.value > 0 && (
              <span
                key={seg.key}
                style={{
                  width: `${(seg.value / total.chars) * 100}%`,
                  background: seg.color,
                }}
                title={`${seg.label}：${number(seg.value)}（${((seg.value / total.chars) * 100).toFixed(1)}%）`}
              />
            ),
        )}
      </div>
      <div className="stats-legend">
        {segments.map(
          (seg) =>
            seg.value > 0 && (
              <span key={seg.key}>
                <i style={{ background: seg.color }} />
                {seg.label}
                <b>{((seg.value / total.chars) * 100).toFixed(1)}%</b>
                <em>({number(seg.value)})</em>
              </span>
            ),
        )}
      </div>
    </div>
  );
}

function DeepInsights({
  total,
  periods,
  schemas,
  selectedSchemaId,
  scriptOutdated,
}: {
  total: Counts;
  periods: [number, number, number, number];
  schemas: Schema[];
  selectedSchemaId: string;
  scriptOutdated: boolean;
}) {
  const extended = hasExtendedChoiceData(total);
  const rankItems = [
    { label: "首选 (第 1 位)", value: total.first, color: "var(--stats-han)" },
    { label: "次选 (2–3 位)", value: total.rank23 ?? 0, color: "var(--stats-letter)" },
    { label: "靠后 (4–5 位)", value: total.rank45 ?? 0, color: "var(--stats-digit)" },
    { label: "翻页 (6+ 位)", value: total.rankPage ?? 0, color: "var(--stats-cjk-punct)" },
  ];
  const pageTurnRate =
    extended && total.choices > 0
      ? ((100 * (total.rankPage ?? 0)) / total.choices).toFixed(1)
      : null;

  const sourceItems = [
    { label: "系统词库", value: total.srcPhrase ?? 0, color: "var(--stats-han)" },
    { label: "用户自造词", value: total.srcUser ?? 0, color: "var(--stats-letter)" },
    { label: "整句组词", value: total.srcSentence ?? 0, color: "var(--stats-digit)" },
  ];
  const sourceTotal = sourceItems.reduce((s, x) => s + x.value, 0);

  const periodLabels = [
    { label: "凌晨 0–6", tag: "熬夜输出" },
    { label: "上午 6–12", tag: "早起高效" },
    { label: "下午 12–18", tag: "午后主力" },
    { label: "晚上 18–24", tag: "夜猫子" },
  ];
  const periodTotal = periods.reduce((s, x) => s + x, 0);
  const topPeriodIdx = periods.reduce(
    (best, v, i) => (v > periods[best] ? i : best),
    0,
  );

  const enabledSchemas = schemas.filter((s) => s.enabled);
  const showSchemaShare = !selectedSchemaId && enabledSchemas.length > 1;
  const schemaTotalChars = enabledSchemas.reduce((s, x) => s + x.total.chars, 0);

  return (
    <div className="stats-two-col">
      <section className="panel-card stats-subcard">
        <div className="stats-row">
          <h3>
            <Target size={16} />
            选词效率与来源
          </h3>
          {pageTurnRate !== null && (
            <span className="stats-pill">翻页率 {pageTurnRate}%</span>
          )}
        </div>
        {total.choices > 0 ? (
          extended ? (
            <>
              <div className="stats-bars-list">
                {rankItems.map((item) => {
                  const pct = (item.value / total.choices) * 100;
                  return (
                    <div key={item.label} className="stats-bar-item">
                      <div className="stats-bar-meta">
                        <span>{item.label}</span>
                        <span>
                          <b>{pct.toFixed(1)}%</b> · {number(item.value)}
                        </span>
                      </div>
                      <div className="stats-bar-track">
                        <i
                          style={{
                            width: `${pct}%`,
                            background: item.color,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              {sourceTotal > 0 && (
                <div className="stats-subsection">
                  <div className="stats-row">
                    <h4>词源构成</h4>
                    <span>单段中文选词 {number(sourceTotal)} 次</span>
                  </div>
                  <div className="stats-stacked-bar">
                    {sourceItems.map(
                      (s) =>
                        s.value > 0 && (
                          <span
                            key={s.label}
                            style={{
                              width: `${(s.value / sourceTotal) * 100}%`,
                              background: s.color,
                            }}
                          />
                        ),
                    )}
                  </div>
                  <div className="stats-legend">
                    {sourceItems.map((s) => (
                      <span key={s.label}>
                        <i style={{ background: s.color }} />
                        {s.label}
                        <b>{((s.value / sourceTotal) * 100).toFixed(1)}%</b>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="stats-upgrade-hint">
              <p>
                当前时段共有 {number(total.choices)} 次中文选词，首选率{" "}
                <b>{((100 * total.first) / total.choices).toFixed(1)}%</b>。
              </p>
              <p>
                {scriptOutdated
                  ? "升级至新版统计脚本并重新部署 Rime 后，可解锁候选位分布、翻页率与系统词库 / 用户词 / 整句来源占比。"
                  : "已开启新版脚本，重新部署 Rime 并开始新输入后将展示候选位与词源构成。"}
              </p>
            </div>
          )
        ) : (
          <div className="stats-empty compact">暂无单段中文选词记录</div>
        )}
      </section>

      <section className="panel-card stats-subcard">
        <div className="stats-row">
          <h3>
            <Keyboard size={16} />
            单次上屏与时段画像
          </h3>
          {total.commits > 0 && (
            <span>
              均 {(total.chars / total.commits).toFixed(2)} 字/次
              {(total.maxLen ?? 0) > 0 && ` · 最长 ${total.maxLen} 字`}
            </span>
          )}
        </div>
        {total.commits > 0 ? (
          <div className="stats-range compact">
            {total.lengths.map((value, i) => (
              <div key={i}>
                <span>
                  {["1", "2", "3–4", "5+"][i]} 字符{" "}
                  <b>{((value / total.commits) * 100).toFixed(1)}%</b>
                </span>
                <div>
                  <i style={{ width: (value / total.commits) * 100 + "%" }} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="stats-empty compact">暂无上屏长度记录</div>
        )}

        <div className="stats-subsection">
          <div className="stats-row">
            <h4>时段画像</h4>
            {periodTotal > 0 && (
              <span className="stats-pill">
                {periodLabels[topPeriodIdx].tag}
              </span>
            )}
          </div>
          {periodTotal > 0 ? (
            <div className="stats-periods">
              {periods.map((v, i) => {
                const pct = (v / periodTotal) * 100;
                return (
                  <div key={i} className="stats-period-cell">
                    <span>{periodLabels[i].label}</span>
                    <strong>{pct.toFixed(0)}%</strong>
                    <div>
                      <i style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="stats-muted-note">暂无时段分布数据</p>
          )}
        </div>

        {showSchemaShare && schemaTotalChars > 0 && (
          <div className="stats-subsection">
            <div className="stats-row">
              <h4>
                <Layers size={13} /> 方案占比
              </h4>
            </div>
            <div className="stats-legend">
              {enabledSchemas.map((s, idx) => (
                <span key={s.id}>
                  <i className={`stats-color-${idx % 4}`} />
                  {s.name}
                  <b>
                    {((s.total.chars / schemaTotalChars) * 100).toFixed(1)}%
                  </b>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function HeatmapCard({
  history,
  generatedAt,
}: {
  history: HistorySummary;
  generatedAt: number;
}) {
  const todayIdx = localDayIndex(new Date(generatedAt * 1000));
  const dayMap = useMemo(() => {
    const map = new Map<number, DailyRecord>();
    for (const d of history.days) map.set(d.dayIndex, d);
    return map;
  }, [history.days]);

  // 26 weeks ending on the Saturday of today's week
  const todayDow = new Date(todayIdx * 86400000).getUTCDay(); // 0=Sun..6=Sat
  const endIdx = todayIdx + (6 - todayDow);
  const totalCols = 26;
  const startIdx = endIdx - totalCols * 7 + 1;

  const nonZeroChars = history.days
    .map((d) => d.total.chars)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const q = (p: number) =>
    nonZeroChars.length
      ? nonZeroChars[Math.min(nonZeroChars.length - 1, Math.floor(nonZeroChars.length * p))]
      : 0;
  const t1 = Math.max(1, q(0.25));
  const t2 = Math.max(t1 + 1, q(0.55));
  const t3 = Math.max(t2 + 1, q(0.82));

  const levelOf = (chars: number) => {
    if (chars <= 0) return 0;
    if (chars <= t1) return 1;
    if (chars <= t2) return 2;
    if (chars <= t3) return 3;
    return 4;
  };

  const [pickedDay, setPickedDay] = useState<number>(todayIdx);
  const activeRec = dayMap.get(pickedDay);
  const pickedDate = dayIndexToDateStr(pickedDay);

  const monthLabels: { col: number; text: string }[] = [];
  let lastMonth = -1;
  for (let col = 0; col < totalCols; col++) {
    const d = new Date((startIdx + col * 7) * 86400000);
    const m = d.getUTCMonth();
    if (m !== lastMonth) {
      monthLabels.push({ col, text: `${m + 1}月` });
      lastMonth = m;
    }
  }

  return (
    <section className="panel-card stats-heatmap-card">
      <div className="stats-row">
        <h3>
          <CalendarDays size={16} />
          近半年输入热力图
        </h3>
        <div className="stats-heat-scale" aria-hidden="true">
          <span>少</span>
          {[0, 1, 2, 3, 4].map((lv) => (
            <i key={lv} className={`heat-lv-${lv}`} />
          ))}
          <span>多</span>
        </div>
      </div>

      <div className="stats-heatmap-scroll">
        <div className="stats-heatmap-months">
          <span className="stats-dow-spacer" />
          <div
            className="stats-month-grid"
            style={{ gridTemplateColumns: `repeat(${totalCols}, 1fr)` }}
          >
            {monthLabels.map((m) => (
              <span key={m.col} style={{ gridColumnStart: m.col + 1 }}>
                {m.text}
              </span>
            ))}
          </div>
        </div>
        <div className="stats-heatmap-body">
          <div className="stats-dow-labels" aria-hidden="true">
            <span></span>
            <span>一</span>
            <span></span>
            <span>三</span>
            <span></span>
            <span>五</span>
            <span></span>
          </div>
          <div
            className="stats-heatmap-grid"
            style={{ gridTemplateColumns: `repeat(${totalCols}, 1fr)` }}
          >
            {Array.from({ length: totalCols * 7 }, (_, idx) => {
              const col = Math.floor(idx / 7);
              const row = idx % 7;
              const dayIdx = startIdx + col * 7 + row;
              const future = dayIdx > todayIdx;
              const rec = dayMap.get(dayIdx);
              const chars = rec?.total.chars ?? 0;
              const lv = future ? -1 : levelOf(chars);
              return (
                <button
                  key={dayIdx}
                  type="button"
                  disabled={future}
                  className={`heat-cell ${future ? "future" : `heat-lv-${lv}`}${pickedDay === dayIdx ? " selected" : ""}`}
                  style={{ gridColumn: col + 1, gridRow: row + 1 }}
                  aria-label={`${dayIndexToDateStr(dayIdx)}，${chars} 字符`}
                  onMouseEnter={() => !future && setPickedDay(dayIdx)}
                  onClick={() => !future && setPickedDay(dayIdx)}
                />
              );
            })}
          </div>
        </div>
      </div>

      <div className="stats-detail stats-heat-detail">
        <strong>{pickedDate}</strong>
        {activeRec && activeRec.total.chars > 0 ? (
          <>
            <span>
              上屏 <b>{number(activeRec.total.chars)} 字符</b>
            </span>
            <span>
              次数 <b>{number(activeRec.total.commits)} 次</b>
            </span>
            {activeRec.activeMinutes > 0 && (
              <span>
                活跃 <b>{formatDuration(activeRec.activeMinutes)}</b>
              </span>
            )}
            {activeRec.total.choices > 0 && (
              <span>
                首选率{" "}
                <b>
                  {(
                    (100 * activeRec.total.first) /
                    activeRec.total.choices
                  ).toFixed(1)}
                  %
                </b>
              </span>
            )}
          </>
        ) : (
          <span>当日暂无上屏记录</span>
        )}
      </div>

      <div className="stats-milestones">
        <div>
          <span>
            <Flame size={13} /> 连续活跃
          </span>
          <strong>{history.streakDays} 天</strong>
        </div>
        <div>
          <span>累计活跃</span>
          <strong>{history.totalDaysActive} 天</strong>
        </div>
        <div>
          <span>单日最高</span>
          <strong>
            {history.bestDayChars > 0 ? number(history.bestDayChars) : "—"}
            {history.bestDayDate && <small>{history.bestDayDate}</small>}
          </strong>
        </div>
        <div>
          <span>历史累计</span>
          <strong>{compactAxis(history.allTimeChars)} 字</strong>
        </div>
      </div>
    </section>
  );
}

function Dashboard({
  report,
  range,
  onRangeChange,
  filter,
  onFilterChange,
  desktop,
  disabled,
}: {
  report: Report;
  range: RangeKey;
  onRangeChange: (r: RangeKey) => void;
  filter: string;
  onFilterChange: (id: string) => void;
  desktop: boolean;
  disabled: boolean;
}) {
  const [metric, setMetric] = useState<ChartMetric>("chars");
  const enabled = report.schemas.filter((s) => s.enabled);
  const selected = enabled.find((s) => s.id === filter);
  const series = selected ?? report;
  const history = series.history ?? EMPTY_HISTORY;
  const todayIdx = localDayIndex(new Date(report.generatedAt * 1000));

  const isDailyRange = range === "7d" || range === "30d";
  const dailyWindow = range === "7d" ? 7 : 30;

  // Build data for current range
  const {
    rangeTitle,
    rangeSubtitle,
    total,
    activeMinutes,
    peakMinuteChars,
    longestStreak,
    plotItems,
    chartTitle,
    periods,
  } = useMemo(() => {
    if (!isDailyRange) {
      const bucketMins = report.bucketMinutes ?? 60;
      const buckets =
        series.buckets && series.buckets.length > 0
          ? series.buckets
          : series.hours;
      const at = (i: number) => report.startTime + i * bucketMins * 60;
      const items: PlotItem[] = buckets.map((counts, i) => ({
        key: String(at(i)),
        axisLabel: time(at(i)),
        rangeLabel: `${time(at(i), true)} – ${time(Math.min(at(i + 1), report.generatedAt))}`,
        counts,
      }));
      const act = series.activity ?? EMPTY_ACTIVITY;
      // Approximate 24h periods from history or hourly buckets
      const p: [number, number, number, number] = [0, 0, 0, 0];
      series.hours.forEach((row, i) => {
        const h = new Date((report.startTime + i * 3600) * 1000).getHours();
        p[Math.min(3, Math.floor(h / 6))] += row.chars;
      });
      return {
        rangeTitle: `最近 ${report.hours.length} 小时`,
        rangeSubtitle: `${time(report.startTime, true)} – ${time(report.generatedAt, true)}`,
        total: series.total,
        activeMinutes: act.activeMinutes,
        peakMinuteChars: act.peakMinuteChars,
        longestStreak: act.longestStreakMinutes,
        plotItems: items,
        chartTitle:
          bucketMins < 60
            ? `每 ${bucketMins} 分钟上屏趋势`
            : "每小时上屏趋势",
        periods: history.periods.some((x) => x > 0) ? history.periods : p,
      };
    }

    const dayMap = new Map<number, DailyRecord>();
    for (const d of history.days) dayMap.set(d.dayIndex, d);
    const startDay = todayIdx - dailyWindow + 1;
    let sum = { ...EMPTY_COUNTS };
    let sumActive = 0;
    let maxPeak = 0;
    const sumPeriods: [number, number, number, number] = [0, 0, 0, 0];
    const items: PlotItem[] = [];

    for (let d = startDay; d <= todayIdx; d++) {
      const rec = dayMap.get(d);
      const counts = rec?.total ?? EMPTY_COUNTS;
      if (rec) {
        sum = addCounts(sum, rec.total);
        sumActive += rec.activeMinutes;
        if (rec.peakMinuteChars > maxPeak) maxPeak = rec.peakMinuteChars;
        for (let k = 0; k < 4; k++) sumPeriods[k] += rec.periods[k];
      }
      items.push({
        key: String(d),
        axisLabel: dayIndexToShortStr(d),
        rangeLabel: dayIndexToDateStr(d),
        counts,
        activeMinutes: rec?.activeMinutes ?? 0,
      });
    }
    return {
      rangeTitle: `最近 ${dailyWindow} 天`,
      rangeSubtitle: `${dayIndexToDateStr(startDay)} – ${dayIndexToDateStr(todayIdx)}`,
      total: sum,
      activeMinutes: sumActive,
      peakMinuteChars: maxPeak,
      longestStreak: 0,
      plotItems: items,
      chartTitle: "每日上屏趋势",
      periods: sumPeriods,
    };
  }, [
    isDailyRange,
    dailyWindow,
    report.bucketMinutes,
    report.startTime,
    report.generatedAt,
    report.hours.length,
    series,
    history,
    todayIdx,
  ]);

  const insight = buildInsight(
    rangeTitle,
    total,
    activeMinutes,
    peakMinuteChars,
    longestStreak,
  );
  const avgSpeed =
    activeMinutes > 0 ? Math.round(total.chars / activeMinutes) : 0;
  const pageTurnPct =
    hasExtendedChoiceData(total) && total.choices > 0
      ? ((100 * (total.rankPage ?? 0)) / total.choices).toFixed(1)
      : null;

  return (
    <>
      <section className="panel-card stats-report">
        <div className="stats-row">
          <div>
            <h3>
              <Clock3 size={16} />
              {rangeTitle}
            </h3>
            <p>{rangeSubtitle}</p>
          </div>
          <div className="stats-controls">
            <div className="stats-hours" role="group" aria-label="统计时段">
              {RANGE_OPTIONS.map((option) => {
                const blockedInWeb = !desktop && option.hours && option.hours !== report.hours.length;
                return (
                  <button
                    key={option.key}
                    type="button"
                    disabled={disabled || Boolean(blockedInWeb)}
                    aria-pressed={range === option.key}
                    onClick={() => onRangeChange(option.key)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            {enabled.length > 1 && (
              <select
                value={selected?.id ?? ""}
                aria-label="筛选统计方案"
                onChange={(e) => onFilterChange(e.target.value)}
              >
                <option value="">全部方案</option>
                {enabled.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="stats-insight-bar">
          <Sparkles size={14} />
          <span>{insight}</span>
        </div>

        <div className="stats-values stats-values-4">
          <div>
            <span>上屏字符</span>
            <strong>{number(total.chars)}</strong>
            <small>
              {total.chars > 0
                ? `汉字 ${((100 * total.han) / total.chars).toFixed(0)}%`
                : "暂无记录"}
            </small>
          </div>
          <div>
            <span>上屏次数</span>
            <strong>{number(total.commits)}</strong>
            <small>
              {total.commits > 0
                ? `均 ${(total.chars / total.commits).toFixed(2)} 字/次`
                : "—"}
            </small>
          </div>
          <div>
            <span>首选率</span>
            <strong>
              {total.choices
                ? ((100 * total.first) / total.choices).toFixed(1) + "%"
                : "—"}
            </strong>
            <small>
              {pageTurnPct !== null
                ? `翻页率 ${pageTurnPct}%`
                : total.choices > 0
                  ? `${number(total.first)} / ${number(total.choices)}`
                  : "暂无样本"}
            </small>
          </div>
          <div>
            <span>活跃时长</span>
            <strong>{formatDuration(activeMinutes)}</strong>
            <small>
              {avgSpeed > 0
                ? `均 ${avgSpeed} · 峰 ${peakMinuteChars} 字/分`
                : "按活跃分钟计"}
            </small>
          </div>
        </div>

        <TrendChart
          key={`${selected?.id ?? ""}:${range}:${report.generatedAt}:${metric}`}
          items={plotItems}
          metric={metric}
          onMetricChange={setMetric}
          title={chartTitle}
        />

        <CompositionBar total={total} />

        <p className="stats-caption">
          首选率仅计单段中文选词
          {total.choices > 0 &&
            `（${number(total.first)} / ${number(total.choices)}）`}
          。英文直通、粘贴及「以词定字」等可能不计入上屏。
        </p>
      </section>

      <DeepInsights
        total={total}
        periods={periods}
        schemas={report.schemas}
        selectedSchemaId={selected?.id ?? ""}
        scriptOutdated={Boolean(report.scriptOutdated)}
      />

      <HeatmapCard history={history} generatedAt={report.generatedAt} />
    </>
  );
}

function Manage({
  report,
  run,
  onExport,
  onExportImage,
  disabled,
}: {
  report: Report;
  run: Run;
  onExport: () => void;
  onExportImage: () => void;
  disabled: boolean;
}) {
  const [confirm, setConfirm] = useState<"clear" | "uninstall" | null>(null);
  const paused = report.status === "paused";
  const enabledSchemas = report.schemas.filter((s) => s.enabled);
  const pending = enabledSchemas.some((s) => !s.deployed);
  return (
    <section className="panel-card stats-management">
      <div className="stats-row">
        <div>
          <h3>
            <i
              className={"stats-dot" + (paused || pending ? " pending" : "")}
            />
            {paused ? "已暂停" : pending ? "等待重新部署" : "已开启"}
          </h3>
          <p className="stats-schema-tags">
            {enabledSchemas.map((s, i) => (
              <span key={s.id}>
                {i > 0 && "、"}
                {s.name}
                {!s.deployed && <em className="stats-pending-tag">待部署</em>}
              </span>
            ))}
          </p>
        </div>
        <div className="stats-buttons">
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={() => run(paused ? "resume" : "pause")}
          >
            {paused ? <Play size={14} /> : <CirclePause size={14} />}
            {paused ? "恢复" : "暂停"}
          </button>
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={onExportImage}
            title="生成不含原文和本机路径的统计卡片图片"
          >
            <ImageDown size={14} />
            保存图片
          </button>
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={onExport}
            title="导出当前时段的全部方案，报告包含本机缓存路径"
          >
            <Download size={14} />
            导出 JSON
          </button>
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={() => setConfirm("clear")}
          >
            <Trash2 size={14} />
            清理缓存
          </button>
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={() => setConfirm("uninstall")}
          >
            <X size={14} />
            卸载
          </button>
        </div>
      </div>
      {confirm && (
        <div className="stats-row stats-confirm" role="alert">
          <span>
            {confirm === "clear"
              ? "永久清理此目录全部方案的本地统计缓存（重置分钟与每日历史文件），保留当前开关状态且无需重新部署？"
              : "卸载扩展并清空全部统计缓存？将移除 OMR 脚本及补丁，之后请重新部署。"}
          </span>
          <div className="stats-buttons">
            <button
              className="ghost-button"
              disabled={disabled}
              onClick={() => setConfirm(null)}
            >
              取消
            </button>
            <button
              className="check-rescan"
              disabled={disabled}
              onClick={() => {
                setConfirm(null);
                run(confirm);
              }}
            >
              {confirm === "clear" ? "确认清理" : "确认卸载"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function PrincipleCard({
  report,
  desktop,
  disabled,
  onClear,
}: {
  report: Report;
  desktop: boolean;
  disabled: boolean;
  onClear: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  return (
    <details className="panel-card stats-principle">
      <summary>
        <ChevronRight size={15} className="stats-chevron" />
        <BookOpen size={15} />
        <strong>统计原理与本机缓存</strong>
        {typeof report.cacheBytes === "number" && (
          <span className="stats-cache-badge">
            缓存 {formatBytes(report.cacheBytes)}
          </span>
        )}
      </summary>
      <div className="stats-principle-body">
        <ul>
          <li>
            方案中的 Lua 脚本 <code>lua/omr_input_statistics.lua</code> 通过
            Rime 的 <code>commit_notifier</code> 接收上屏通知。
            <strong>只有文字上屏时才计数</strong>，不干预候选和按键。关闭 OMR
            后仍可统计。
          </li>
          <li>
            每个方案维护两个固定大小的循环缓存：<code>stats-&lt;方案&gt;.bin</code>
            （按分钟保存 24 小时明细）与 <code>daily-&lt;方案&gt;.bin</code>
            （按天保存最多 365 天汇总与时段分布）。
            <strong>
              不记录原文、拼音、按键或单次上屏的精确时间，也不上传数据。
            </strong>
          </li>
          <li>
            {report.cacheDir ? (
              <>
                缓存保存在 Rime 目录旁的 <code>{report.cacheDir}</code>
                （不进入 OMR 配置备份）。
              </>
            ) : (
              <>
                缓存保存在 Rime 用户目录旁以 <code>.omr-stats</code>{" "}
                结尾的文件夹（不进入 OMR 配置备份）。
              </>
            )}
            「保存图片」生成的卡片仅包含聚合数字，不含本机路径；导出的 JSON
            包含本机缓存路径、方案名称和分时计数，请谨慎分享。
          </li>
        </ul>
        {desktop && (
          <div className="stats-principle-actions">
            {!confirmClear ? (
              <button
                type="button"
                className="ghost-button"
                disabled={disabled}
                onClick={() => setConfirmClear(true)}
              >
                <Trash2 size={14} />
                清理统计缓存
              </button>
            ) : (
              <div className="stats-row stats-confirm" role="alert">
                <span>确认立即重置此目录全部方案的统计缓存文件？</span>
                <div className="stats-buttons">
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={disabled}
                    onClick={() => setConfirmClear(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="check-rescan"
                    disabled={disabled}
                    onClick={() => {
                      setConfirmClear(false);
                      onClear();
                    }}
                  >
                    确认清理
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

function validCounts(row: Counts) {
  return (
    Array.isArray(row?.lengths) &&
    row.lengths.length === 4 &&
    [
      row.chars,
      row.han,
      row.letters,
      row.digits,
      row.first,
      row.choices,
      row.commits,
      ...row.lengths,
    ].every((n) => Number.isSafeInteger(n) && n >= 0)
  );
}

async function request(
  path: string,
  action: Action | "report",
  schemas: string[] = [],
  hours = 24,
): Promise<Report> {
  if (isTauri())
    return invoke<Report>("input_statistics", {
      targetDir: path,
      action,
      schemas,
      hours,
    });
  if (action !== "report") throw new Error("请在桌面应用中管理统计。");
  const response = await fetch("./input-statistics.json", {
    cache: "no-store",
  });
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  )
    throw new Error(
      "请在桌面应用中管理输入统计。Web 预览可读取 CLI 导出的 input-statistics.json。",
    );
  const data = (await response.json()) as Report;
  if (
    !validCounts(data?.total) ||
    !Number.isFinite(data.startTime) ||
    !Number.isFinite(data.generatedAt) ||
    (data.cacheDir !== undefined && typeof data.cacheDir !== "string") ||
    (data.cacheBytes !== undefined &&
      (!Number.isSafeInteger(data.cacheBytes) || data.cacheBytes < 0)) ||
    !Array.isArray(data.hours) ||
    !data.hours.length ||
    data.hours.length > 24 ||
    !data.hours.every(validCounts) ||
    !Array.isArray(data.schemas) ||
    !data.schemas.every(
      (s) =>
        typeof s?.name === "string" &&
        typeof s.id === "string" &&
        (!s.enabled ||
          (validCounts(s.total) &&
            Array.isArray(s.hours) &&
            s.hours.length === data.hours.length &&
            s.hours.every(validCounts))),
    ) ||
    !Array.isArray(data.notices) ||
    !data.notices.every((n) => typeof n === "string")
  )
    throw new Error(
      "预览报告格式有误，请使用 CLI 的 --stats 和 --json 重新生成。",
    );
  return data;
}

export function InputStatistics({
  options,
  targetDir,
  onSelect,
  onBrowse,
  busy,
}: DirectoryProps) {
  const desktop = isTauri();
  const path = desktop ? targetDir : "input-statistics.json";
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState<RangeKey>("24h");
  const [hours, setHours] = useState<number>(24);
  const [filter, setFilter] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (busy || !path.trim()) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setMessage("");
    void request(path, "report", [], hours)
      .then((r) => {
        if (!cancelled) setReport(r);
      })
      .catch((e) => {
        if (!cancelled) {
          setReport(null);
          setError(String(e));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, hours, revision, busy]);

  function handleRangeChange(next: RangeKey) {
    setRange(next);
    const opt = RANGE_OPTIONS.find((o) => o.key === next);
    if (opt?.hours && opt.hours !== hours) {
      setHours(opt.hours);
    }
  }

  async function run(action: Action, schemas?: string[]) {
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const next = await request(path, action, schemas, hours);
      setReport(next);
      if (
        (action === "enable" || action === "uninstall") &&
        next.schemas.some((s) => s.enabled !== s.deployed)
      )
        return;
      setMessage(
        {
          enable: "统计扩展已安装，请重新部署 Rime 后刷新。",
          pause: "已暂停，保留现有统计。",
          resume: "已恢复统计。",
          clear: "已清理此目录全部方案的统计缓存。",
          uninstall: "已卸载并清空统计，请重新部署 Rime。",
          upgrade: "统计脚本已升级至最新版，请重新部署 Rime 以生效。",
        }[action],
      );
    } catch (e) {
      setError(String(e));
      setReport(await request(path, "report", [], hours).catch(() => null));
    } finally {
      setLoading(false);
    }
  }

  async function exportReport() {
    if (!report) return;
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const saved = await invoke<string | null>("export_input_statistics", {
        report,
      });
      if (saved) setMessage(`报告已导出至 ${saved}`);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  async function exportCardImage() {
    if (!report) return;
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const enabled = report.schemas.filter((s) => s.enabled);
      const selected = enabled.find((s) => s.id === filter);
      const series = selected ?? report;
      const history = series.history ?? EMPTY_HISTORY;
      const isDaily = range === "7d" || range === "30d";
      const daysWin = range === "7d" ? 7 : 30;
      const todayIdx = localDayIndex(new Date(report.generatedAt * 1000));

      let total = series.total;
      let activeMinutes = series.activity?.activeMinutes ?? 0;
      let peakMinuteChars = series.activity?.peakMinuteChars ?? 0;
      let longestStreak = series.activity?.longestStreakMinutes ?? 0;
      let title = `最近 ${report.hours.length} 小时`;
      let subtitle = `${time(report.startTime, true)} – ${time(report.generatedAt, true)}`;
      let bars: { label: string; value: number }[] = [];

      if (isDaily) {
        const dayMap = new Map<number, DailyRecord>();
        for (const d of history.days) dayMap.set(d.dayIndex, d);
        const startDay = todayIdx - daysWin + 1;
        total = { ...EMPTY_COUNTS };
        activeMinutes = 0;
        peakMinuteChars = 0;
        longestStreak = 0;
        title = `最近 ${daysWin} 天`;
        subtitle = `${dayIndexToDateStr(startDay)} – ${dayIndexToDateStr(todayIdx)}`;
        for (let d = startDay; d <= todayIdx; d++) {
          const rec = dayMap.get(d);
          if (rec) {
            total = addCounts(total, rec.total);
            activeMinutes += rec.activeMinutes;
            if (rec.peakMinuteChars > peakMinuteChars)
              peakMinuteChars = rec.peakMinuteChars;
          }
          bars.push({
            label: dayIndexToShortStr(d),
            value: rec?.total.chars ?? 0,
          });
        }
      } else {
        const bucketMins = report.bucketMinutes ?? 60;
        const buckets =
          series.buckets && series.buckets.length > 0
            ? series.buckets
            : series.hours;
        bars = buckets.map((row, i) => ({
          label: time(report.startTime + i * bucketMins * 60),
          value: row.chars,
        }));
      }

      const avgSpeed =
        activeMinutes > 0 ? Math.round(total.chars / activeMinutes) : 0;
      const dark =
        document.documentElement.getAttribute("data-theme") === "dark";
      const pngBytes = await renderStatisticsCardPng({
        title,
        subtitle,
        schemaLabel: selected
          ? selected.name
          : enabled.map((s) => s.name).join(" / ") || "全部方案",
        insight: buildInsight(
          title,
          total,
          activeMinutes,
          peakMinuteChars,
          longestStreak,
        ),
        kpis: [
          {
            label: "上屏字符",
            value: number(total.chars),
            sub:
              total.chars > 0
                ? `汉字 ${((100 * total.han) / total.chars).toFixed(0)}%`
                : "暂无记录",
          },
          {
            label: "上屏次数",
            value: number(total.commits),
            sub:
              total.commits > 0
                ? `均 ${(total.chars / total.commits).toFixed(2)} 字/次`
                : "—",
          },
          {
            label: "首选率",
            value: total.choices
              ? `${((100 * total.first) / total.choices).toFixed(1)}%`
              : "—",
            sub:
              hasExtendedChoiceData(total) && total.choices > 0
                ? `翻页率 ${((100 * (total.rankPage ?? 0)) / total.choices).toFixed(1)}%`
                : total.choices > 0
                  ? `${number(total.first)} / ${number(total.choices)}`
                  : "暂无样本",
          },
          {
            label: "活跃时长",
            value: formatDuration(activeMinutes),
            sub:
              avgSpeed > 0
                ? `均 ${avgSpeed} · 峰 ${peakMinuteChars} 字/分`
                : "按活跃分钟计",
          },
        ],
        segments: buildComposition(total).map((s) => ({
          label: s.label,
          value: s.value,
          color: s.hex,
        })),
        bars,
        footerLeft: `连续活跃 ${history.streakDays} 天 · 历史累计 ${compactAxis(history.allTimeChars)} 字`,
        footerRight: "Oh My Rime · mintimate.cc",
        dark,
      });

      if (desktop) {
        const saved = await invoke<string | null>(
          "export_input_statistics_image",
          { bytes: Array.from(pngBytes) },
        );
        if (saved) setMessage(`统计卡片已保存至 ${saved}`);
      } else {
        const blob = new Blob([pngBytes.slice().buffer], { type: "image/png" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "omr-input-statistics.png";
        a.click();
        URL.revokeObjectURL(url);
        setMessage("统计卡片已下载。");
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="model-check input-stats" aria-busy={busy || loading}>
      <DirectoryToolbar
        path={path}
        directories={desktop ? options : [{ label: "CLI 报告", path }]}
        busy={busy}
        loading={loading}
        onSelect={onSelect}
        onBrowse={onBrowse}
        refreshLabel="刷新报告"
        onRefresh={() => setRevision((v) => v + 1)}
      />
      {error && (
        <p role="alert" className="stats-notice error">
          <AlertCircle size={15} />
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="stats-notice success">
          {message}
        </p>
      )}
      {desktop && report?.scriptOutdated && (
        <div role="status" className="stats-notice stats-upgrade-banner">
          <ArrowUpCircle size={16} />
          <span>
            检测到旧版统计脚本：一键升级后可解锁按天历史热力图、候选翻页率、词源占比与标点/Emoji
            细分（保留现有数据）。
          </span>
          <button
            type="button"
            className="check-rescan"
            disabled={loading}
            onClick={() => run("upgrade")}
          >
            升级脚本
          </button>
        </div>
      )}
      {report?.notices.map((note, i) => (
        <p role="status" key={i} className="stats-notice">
          <AlertCircle size={15} />
          {note}
        </p>
      ))}
      {busy || (!report && loading) ? (
        <p className="panel-card check-message" role="status">
          <LoaderCircle size={16} className="spin" />
          {busy ? "更新完成后将自动刷新" : "正在读取统计…"}
        </p>
      ) : !path.trim() ? (
        <p className="panel-card">请先选择 Rime 用户目录。</p>
      ) : (
        report &&
        (report.status === "off" ? (
          desktop ? (
            <Setup schemas={report.schemas} run={run} disabled={loading} />
          ) : (
            <p className="panel-card">该目录尚未安装输入统计。</p>
          )
        ) : (
          <>
            {desktop && (
              <Manage
                report={report}
                run={run}
                onExport={exportReport}
                onExportImage={exportCardImage}
                disabled={loading}
              />
            )}
            <Dashboard
              report={report}
              range={range}
              onRangeChange={handleRangeChange}
              filter={filter}
              onFilterChange={setFilter}
              desktop={desktop}
              disabled={loading}
            />
            <PrincipleCard
              report={report}
              desktop={desktop}
              disabled={loading}
              onClear={() => run("clear")}
            />
          </>
        ))
      )}
    </div>
  );
}
