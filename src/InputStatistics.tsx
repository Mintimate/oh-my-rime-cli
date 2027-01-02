import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { DirectoryToolbar, type DirectoryProps } from "./DirectoryToolbar";
import {
  CARD_THEMES,
  drawStatisticsCard,
  encodeStatisticsCard,
  type ShareOptions,
} from "./input-statistics-card";
import "./input-statistics.css";

import { buildCardPayload, prepareShareCard } from "./input-statistics-share";
import {
  buildComposition,
  compactAxis,
  formatDuration,
  formatNumber as number,
  heatmapScale,
  choiceRanks,
  dayIndexToDateStr,
  statisticsRange,
  schemaSelection,
  validReport,
  type Counts,
  type DailyRecord,
  type HistorySummary,
  type PlotItem,
  type RangeKey,
  type Report,
  type Schema,
} from "./input-statistics-report";

type Action =
  | "enable"
  | "configure"
  | "pause"
  | "resume"
  | "clear"
  | "uninstall"
  | "upgrade";
type Run = (action: Action, schemas?: string[]) => void;
type ChartMetric = "chars" | "firstRate" | "commits";

const RANGE_OPTIONS: { key: RangeKey; label: string; hours?: number }[] = [
  { key: "6h", label: "6h", hours: 6 },
  { key: "12h", label: "12h", hours: 12 },
  { key: "24h", label: "24h", hours: 24 },
  { key: "7d", label: "7天" },
  { key: "30d", label: "30天" },
];

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};
const groups = ["汉字", "英文字母", "数字", "其他"];
const split4 = (row: Counts) => [
  row.han,
  row.letters,
  row.digits,
  Math.max(0, row.chars - row.han - row.letters - row.digits),
];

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
            查看活跃分钟均速、字符构成、候选位分布、词源占比、时段画像与近半年输入热力图。OMR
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
            仅保存最近 24 小时的分钟计数和最多 365
            天的每日汇总，绝不保存原文、拼音、按键或单次上屏时间，也不上传数据。数据保存在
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
  const peak = items.reduce((best, item, i) => {
    if (metric === "firstRate" && !item.counts.choices) return best;
    return best === -1 || valueOf(item.counts) > valueOf(items[best].counts)
      ? i
      : best;
  }, -1);
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked !== null && picked < items.length ? picked : peak;
  const maximum = peak >= 0 ? valueOf(items[peak].counts) : 0;
  const hasData = metric === "firstRate" ? peak >= 0 : maximum > 0;

  let top = 100;
  if (metric !== "firstRate") {
    const step = Math.pow(
      10,
      Math.max(0, Math.floor(Math.log10(maximum || 1)) - 1),
    );
    top = Math.max(2, Math.ceil(maximum / (2 * step)) * 2 * step);
  }
  const labelStride =
    items.length <= 7
      ? 1
      : items.length <= 16
        ? 2
        : Math.ceil(items.length / 8);

  const selected = items[index];
  return (
    <>
      <div className="stats-row stats-chart-header">
        <h3>
          <ChartColumn size={16} />
          {title}
        </h3>
        <div className="stats-chart-right">
          {hasData && selected && (
            <span className="stats-peak">
              峰值 {items[peak].axisLabel} ·{" "}
              {metric === "firstRate"
                ? `${maximum.toFixed(1)}%`
                : metric === "commits"
                  ? `${number(maximum)} 次`
                  : `${number(maximum)} 字符`}
            </span>
          )}
          <div
            className="stats-metric-switch"
            role="group"
            aria-label="图表指标"
          >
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
      {hasData ? (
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
                        metric === "firstRate"
                          ? "stats-color-1"
                          : "stats-color-0"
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
          {metric === "firstRate"
            ? "此时段暂无单段中文选词样本。"
            : "此时段暂无上屏记录。使用已开启的方案输入后，点击「刷新报告」。"}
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
  shares,
  scriptOutdated,
}: {
  total: Counts;
  periods: [number, number, number, number];
  shares: { id: string; name: string; chars: number }[];
  scriptOutdated: boolean;
}) {
  const { samples, first, laterPercent } = choiceRanks(total);
  const rankItems = [
    { label: "首选 (第 1 位)", value: first, color: "var(--stats-han)" },
    {
      label: "次选 (2–3 位)",
      value: total.rank23 ?? 0,
      color: "var(--stats-letter)",
    },
    {
      label: "靠后 (4–5 位)",
      value: total.rank45 ?? 0,
      color: "var(--stats-digit)",
    },
    {
      label: "第 6 位及以后",
      value: total.rankPage ?? 0,
      color: "var(--stats-cjk-punct)",
    },
  ];
  const sourceItems = [
    {
      label: "系统词库",
      value: total.srcPhrase ?? 0,
      color: "var(--stats-han)",
    },
    {
      label: "用户自造词",
      value: total.srcUser ?? 0,
      color: "var(--stats-letter)",
    },
    {
      label: "整句组词",
      value: total.srcSentence ?? 0,
      color: "var(--stats-digit)",
    },
  ];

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

  const schemaTotalChars = shares.reduce((s, x) => s + x.chars, 0);

  return (
    <div className="stats-two-col">
      <section className="panel-card stats-subcard">
        <div className="stats-row">
          <h3>
            <Target size={16} />
            选词效率与来源
          </h3>
          {laterPercent !== null && (
            <span className="stats-pill">第 6 位及以后占 {laterPercent}%</span>
          )}
        </div>
        {total.choices > 0 ? (
          samples > 0 ? (
            <>
              <div className="stats-bars-list">
                {rankItems.map((item) => {
                  const pct = (item.value / samples) * 100;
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
              <div className="stats-subsection">
                <div className="stats-row">
                  <h4>词源构成</h4>
                  <span>新版样本 {number(samples)} 次</span>
                </div>
                <div className="stats-stacked-bar">
                  {sourceItems.map(
                    (s) =>
                      s.value > 0 && (
                        <span
                          key={s.label}
                          style={{
                            width: `${(s.value / samples) * 100}%`,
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
                      <b>{((s.value / samples) * 100).toFixed(1)}%</b>
                    </span>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="stats-upgrade-hint">
              <p>
                当前时段共有 {number(total.choices)} 次中文选词，首选率{" "}
                <b>{((100 * total.first) / total.choices).toFixed(1)}%</b>。
              </p>
              <p>
                {scriptOutdated
                  ? "升级至新版统计脚本并重新部署 Rime 后，可解锁候选位分布与系统词库 / 用户词 / 整句来源占比。"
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

        {schemaTotalChars > 0 && (
          <div className="stats-subsection">
            <div className="stats-row">
              <h4>
                <Layers size={13} /> 方案占比
              </h4>
            </div>
            <div className="stats-legend">
              {shares.map((s, idx) => (
                <span key={s.id}>
                  <i className={`stats-color-${idx % 4}`} />
                  {s.name}
                  <b>{((s.chars / schemaTotalChars) * 100).toFixed(1)}%</b>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

const HeatmapCard = memo(function HeatmapCard({
  history,
  todayIdx,
}: {
  history: HistorySummary;
  todayIdx: number;
}) {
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

  const levelOf = useMemo(() => heatmapScale(history.days), [history.days]);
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
                  onFocus={() => setPickedDay(dayIdx)}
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
                {activeRec.activityBySchema ? "各方案活跃合计" : "活跃"}{" "}
                <b>{formatDuration(activeRec.activeMinutes)}</b>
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
          <span>近 365 天累计</span>
          <strong>{compactAxis(history.allTimeChars)} 字</strong>
        </div>
      </div>
    </section>
  );
});

function Dashboard({
  report,
  range,
  onRangeChange,
  filter,
  onFilterChange,
  onExportImage,
  desktop,
  disabled,
}: {
  report: Report;
  range: RangeKey;
  onRangeChange: (r: RangeKey) => void;
  filter: string;
  onFilterChange: (id: string) => void;
  onExportImage: React.MouseEventHandler<HTMLButtonElement>;
  desktop: boolean;
  disabled: boolean;
}) {
  const [metric, setMetric] = useState<ChartMetric>("chars");
  const {
    enabled,
    selected,
    history,
    todayIdx,
    rangeTitle,
    rangeSubtitle,
    total,
    activeMinutes,
    peakMinuteChars,
    longestStreak,
    plotItems,
    chartTitle,
    periods,
    shares,
    activityBySchema,
  } = useMemo(
    () => statisticsRange(report, range, filter),
    [report, range, filter],
  );

  const insight = buildInsight(
    rangeTitle,
    total,
    activeMinutes,
    peakMinuteChars,
    longestStreak,
  );
  const avgSpeed =
    activeMinutes > 0 ? Math.round(total.chars / activeMinutes) : 0;
  const { laterPercent } = choiceRanks(total);
  const options = desktop
    ? RANGE_OPTIONS
    : [
        {
          key: `${report.hours.length}h` as const,
          label: `${report.hours.length}h`,
        },
        ...RANGE_OPTIONS.filter((option) => !option.hours && report.history),
      ];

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
              {options.map((option) => {
                return (
                  <button
                    key={option.key}
                    type="button"
                    disabled={disabled}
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
                disabled={disabled}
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
            {!desktop && (
              <button
                className="ghost-button"
                disabled={disabled}
                onClick={onExportImage}
              >
                <Share2 size={14} /> 分享
              </button>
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
              {laterPercent !== null
                ? `第 6 位及以后占 ${laterPercent}%`
                : total.choices > 0
                  ? `${number(total.first)} / ${number(total.choices)}`
                  : "暂无样本"}
            </small>
          </div>
          <div>
            <span>
              {activityBySchema ? "活跃时长（含方案合计）" : "活跃时长"}
            </span>
            <strong>
              {total.chars && !activeMinutes
                ? "—"
                : formatDuration(activeMinutes)}
            </strong>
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
          。候选位分布仅使用新版样本。英文直通、粘贴及「以词定字」等可能不计入上屏。
          {activityBySchema &&
            "部分日期只有各方案汇总，重叠的活跃分钟可能重复计算，峰值取各方案中的最大值。"}
        </p>
      </section>

      <DeepInsights
        total={total}
        periods={periods}
        shares={shares}
        scriptOutdated={Boolean(report.scriptOutdated)}
      />

      {report.history && (
        <HeatmapCard key={todayIdx} history={history} todayIdx={todayIdx} />
      )}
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
  onExportImage: React.MouseEventHandler<HTMLButtonElement>;
  disabled: boolean;
}) {
  const [confirm, setConfirm] = useState<"clear" | "uninstall" | null>(null);
  const [editingSchemas, setEditingSchemas] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const enabledSchemas = report.schemas.filter((s) => s.enabled);
  const enabledIds = enabledSchemas.map((s) => s.id);
  const [draftIds, setDraftIds] = useState<string[]>(enabledIds);

  const paused = report.status === "paused";
  const {
    ids: normalizedDraft,
    removed,
    selectable,
    pending,
    missingPatch,
    hasChanges,
  } = schemaSelection(report.schemas, draftIds);
  const allSelected =
    selectable.length > 0 && normalizedDraft.length === selectable.length;
  const tooMany = normalizedDraft.length > 128;

  function changeDraft(ids: string[]) {
    setConfirmRemoval(false);
    setDraftIds(ids);
  }

  function openSchemaEditor() {
    setConfirm(null);
    changeDraft(enabledIds);
    setEditingSchemas((v) => !v);
  }

  return (
    <section className="panel-card stats-management">
      <div className="stats-row">
        <div>
          <h3>
            <i
              className={
                "stats-dot" +
                (missingPatch
                  ? " missing"
                  : paused || pending
                    ? " pending"
                    : "")
              }
            />
            {paused
              ? "已暂停"
              : missingPatch
                ? "补丁缺失"
                : pending
                  ? "等待重新部署"
                  : "已开启"}
          </h3>
          <p className="stats-schema-tags">
            {enabledSchemas.map((s, i) => (
              <span key={s.id}>
                {i > 0 && "、"}
                {s.name}
                {s.patched === false ? (
                  <em className="stats-pending-tag missing">缺补丁</em>
                ) : (
                  !s.deployed && <em className="stats-pending-tag">待部署</em>
                )}
              </span>
            ))}
          </p>
        </div>
        <div className="stats-buttons">
          {missingPatch && (
            <button
              className="check-rescan stats-repair-btn"
              disabled={disabled}
              onClick={() => {
                setConfirm(null);
                setEditingSchemas(false);
                run("configure", enabledIds);
              }}
              title="向缺失补丁的 .custom.yaml 重新写入统计处理器，保留现有统计数据"
            >
              <Wrench size={14} />
              修复补丁
            </button>
          )}
          <button
            className="ghost-button"
            disabled={disabled}
            aria-expanded={editingSchemas}
            onClick={openSchemaEditor}
            title="追加或移除统计方案，保留未移除方案的历史数据"
          >
            <SlidersHorizontal size={14} />
            管理方案
          </button>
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
            title="定制并保存趣味统计分享卡片（不含原文与本机路径）"
          >
            <Share2 size={14} />
            分享
          </button>
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={onExport}
            title={`导出全部方案的 ${report.hours.length} 小时明细、最多 365 天的每日汇总和本机缓存路径`}
          >
            <Download size={14} />
            导出全部 JSON
          </button>
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={() => {
              setEditingSchemas(false);
              setConfirm("clear");
            }}
          >
            <Trash2 size={14} />
            清理缓存
          </button>
          <button
            className="ghost-button"
            disabled={disabled}
            onClick={() => {
              setEditingSchemas(false);
              setConfirm("uninstall");
            }}
          >
            <X size={14} />
            卸载
          </button>
        </div>
      </div>

      {editingSchemas && (
        <div className="stats-schema-editor">
          <div className="stats-row">
            <strong>
              管理统计方案 <span>已选 {normalizedDraft.length} 项</span>
            </strong>
            {selectable.length > 1 && (
              <button
                type="button"
                className="stats-select-all"
                disabled={disabled}
                onClick={() =>
                  changeDraft(allSelected ? [] : selectable.map((s) => s.id))
                }
              >
                {allSelected ? "取消全选" : "全选"}
              </button>
            )}
          </div>
          <div className="stats-options">
            {selectable.map((s) => (
              <label key={s.id}>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={normalizedDraft.includes(s.id)}
                  onChange={(e) =>
                    changeDraft(
                      e.target.checked
                        ? [...normalizedDraft, s.id]
                        : normalizedDraft.filter((id) => id !== s.id),
                    )
                  }
                />
                <span>
                  {s.name}
                  <small>
                    {s.id}
                    {s.enabled && s.patched === false
                      ? " · 补丁缺失，保存将自动修复"
                      : s.enabled
                        ? " · 已开启"
                        : ""}
                  </small>
                </span>
              </label>
            ))}
          </div>
          {report.schemas.length > selectable.length && (
            <span className="stats-editor-hint">
              已移除但仍在部署中或 ID
              与已启用方案仅大小写不同的方案暂不可选。请核对方案并重新部署
              Rime。
            </span>
          )}
          <div
            className={
              "stats-row stats-editor-footer" +
              (confirmRemoval ? " stats-confirm" : "")
            }
          >
            <span
              className="stats-editor-hint"
              role={confirmRemoval ? "alert" : "status"}
            >
              {tooMany
                ? "最多可选择 128 个方案。"
                : !normalizedDraft.length
                  ? "请至少保留一个方案。若要全部关闭，请使用卸载。"
                  : removed.length > 0
                    ? `将移除 ${removed.join("、")} 的补丁，并永久删除这些方案的分钟计数和每日历史。其余方案的数据会保留。`
                    : "添加方案或修复补丁会保留已有统计，保存后请重新部署 Rime。"}
            </span>
            <div className="stats-buttons">
              <button
                type="button"
                className="ghost-button"
                disabled={disabled}
                onClick={() => setEditingSchemas(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="check-rescan"
                disabled={
                  disabled || tooMany || !normalizedDraft.length || !hasChanges
                }
                onClick={() => {
                  if (removed.length > 0 && !confirmRemoval) {
                    setConfirmRemoval(true);
                    return;
                  }
                  setEditingSchemas(false);
                  run("configure", normalizedDraft);
                }}
              >
                {confirmRemoval ? "确认移除并删除历史" : "保存方案更改"}
              </button>
            </div>
          </div>
        </div>
      )}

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
        <div className="stats-flow-canvas" aria-label="输入统计本地数据流向图">
          <svg
            className="stats-flow-svg"
            viewBox="0 0 840 164"
            role="img"
            aria-label="上屏触发 → 本地脱敏计数 → 双环形缓存 → 本机展示分享；固定体积循环覆写，不存原文与按键"
          >
            {/* Dashed arrows between nodes */}
            <g className="flow-arrow-line">
              <path d="M 188 64 L 222 64" />
              <path
                d="M 216 59 L 223 64 L 216 69"
                className="flow-arrow-head"
              />

              <path d="M 402 64 L 436 64" />
              <path
                d="M 430 59 L 437 64 L 430 69"
                className="flow-arrow-head"
              />

              <path d="M 616 64 L 650 64" />
              <path
                d="M 644 59 L 651 64 L 644 69"
                className="flow-arrow-head"
              />

              {/* Bottom curved privacy / ring loop */}
              <path d="M 526 102 Q 420 142 314 102" />
              <path
                d="M 317 110 L 313 101 L 323 102"
                className="flow-arrow-head"
              />
            </g>

            {/* Node 1: Commit */}
            <g transform="translate(14, 30)">
              <rect width="172" height="68" rx="18" className="flow-node-box" />
              <g transform="translate(20, 22)" className="flow-node-icon">
                <rect x="2" y="5" width="20" height="14" rx="2.5" />
                <path d="M 6 9 h 0.01 M 10 9 h 0.01 M 14 9 h 0.01 M 18 9 h 0.01 M 7 14 h 10" />
              </g>
              <text x="54" y="31" className="flow-node-title">
                上屏触发
              </text>
              <text x="54" y="50" className="flow-node-sub">
                commit_notifier
              </text>
            </g>

            {/* Node 2: Local Lua count */}
            <g transform="translate(228, 30)">
              <rect width="172" height="68" rx="18" className="flow-node-box" />
              <g transform="translate(20, 22)" className="flow-node-icon">
                <path d="M 12 2 L 4 5.5 V 11.5 C 4 16.5 7.4 20.6 12 22 C 16.6 20.6 20 16.5 20 11.5 V 5.5 Z" />
                <path d="M 9 12 L 11 14 L 15.5 9.5" />
              </g>
              <text x="54" y="31" className="flow-node-title">
                脱敏计数
              </text>
              <text x="54" y="50" className="flow-node-sub">
                仅记分类数字
              </text>
            </g>

            {/* Node 3: Ring cache */}
            <g transform="translate(442, 30)">
              <rect width="172" height="68" rx="18" className="flow-node-box" />
              <g transform="translate(20, 22)" className="flow-node-icon">
                <ellipse cx="12" cy="6" rx="8" ry="3" />
                <path d="M 4 6 V 18 C 4 19.7 7.6 21 12 21 C 16.4 21 20 19.7 20 18 V 6" />
                <path d="M 4 12 C 4 13.7 7.6 15 12 15 C 16.4 15 20 13.7 20 12" />
              </g>
              <text x="54" y="31" className="flow-node-title">
                双环形缓存
              </text>
              <text x="54" y="50" className="flow-node-sub">
                24h + 365天
              </text>
            </g>

            {/* Node 4: Local view & share */}
            <g transform="translate(656, 30)">
              <rect width="172" height="68" rx="18" className="flow-node-box" />
              <g transform="translate(20, 22)" className="flow-node-icon">
                <path d="M 5 13 L 10 18 L 19 7" />
              </g>
              <text x="54" y="31" className="flow-node-title">
                本机展示
              </text>
              <text x="54" y="50" className="flow-node-sub">
                零上传 · 不进备份
              </text>
            </g>

            {/* Bottom caption along the curve */}
            <text
              x="420"
              y="144"
              textAnchor="middle"
              className="flow-loop-text"
            >
              固定体积循环覆写 · 不存原文与按键
            </text>
          </svg>
        </div>

        <div className="stats-principle-footer">
          <div className="stats-cache-meta">
            <span className="stats-cache-path">
              缓存目录：
              <code>{report.cacheDir || "<Rime 用户目录>.omr-stats"}</code>
            </span>
            <span className="stats-cache-note">
              关闭 OMR 后，<code>lua/omr_input_statistics.lua</code>{" "}
              仍可统计。「分享」可隐藏方案名称。JSON
              包含本机路径、全部方案和最多 365 天的每日汇总，请谨慎分享。
            </span>
          </div>
          {desktop &&
            (!confirmClear ? (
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
            ))}
        </div>
      </div>
    </details>
  );
}

function ShareDialog({
  report,
  range,
  filter,
  onClose,
  onSave,
}: {
  report: Report;
  range: RangeKey;
  filter: string;
  onClose: () => void;
  onSave: (blob: Blob) => Promise<void>;
}) {
  const card = useMemo(
    () => prepareShareCard(report, range, filter),
    [report, range, filter],
  );
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const [opts, setOpts] = useState<ShareOptions>({
    theme: isDark ? "mint_dark_blue" : "mint_light_blue",
    showPersona: true,
    showKpis: true,
    showTrend: true,
    showComposition: true,
    showInsights: true,
    showHeatmap: Boolean(card.heatmap),
    showSchema: true,
    showMilestones: Boolean(card.heatmap),
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [saving, setSaving] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [saveError, setSaveError] = useState("");

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useLayoutEffect(() => {
    setSaveError("");
    try {
      drawStatisticsCard(canvas.current!, buildCardPayload(card, opts));
      setPreviewError("");
    } catch (e) {
      // Never display or save a previous selection after a failed redraw.
      setPreviewError(`无法生成预览，请调整选项后重试。${String(e)}`);
    }
  }, [card, opts]);

  async function save() {
    if (saving || previewError || !canvas.current) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSave(await encodeStatisticsCard(canvas.current));
    } catch (e) {
      setSaveError(`保存图片失败，请重试。${String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const toggles: {
    key: keyof Omit<ShareOptions, "theme">;
    label: string;
    hidden?: boolean;
  }[] = [
    { key: "showPersona", label: "趣味称号与换算" },
    { key: "showKpis", label: "核心数据指标" },
    { key: "showTrend", label: "趋势分布柱状图" },
    { key: "showComposition", label: "字符构成占比" },
    { key: "showInsights", label: "选词效率与时段画像" },
    { key: "showHeatmap", label: "近一年输入热力图", hidden: !card.heatmap },
    { key: "showSchema", label: "显示方案名称" },
    { key: "showMilestones", label: "底部长期里程碑", hidden: !card.heatmap },
  ];

  const anySelected = toggles.some((t) => !t.hidden && opts[t.key]);

  return (
    <dialog
      ref={dialog}
      className="stats-share-dialog"
      aria-label="分享输入统计卡片"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
      onClick={(e) => {
        if (!saving && e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stats-modal">
        <div className="stats-modal-header">
          <div>
            <h3>
              <Share2 size={16} />
              定制分享卡片
            </h3>
            <p>勾选想要展示的模块，生成的图片不含原文和本机路径。</p>
          </div>
          <button
            type="button"
            className="ghost-button stats-modal-close"
            aria-label="关闭"
            disabled={saving}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="stats-modal-body">
          <div className="stats-share-preview">
            <canvas
              ref={canvas}
              role="img"
              aria-label="输入统计分享卡片预览"
              hidden={!!previewError}
            />
            {previewError && <span role="alert">{previewError}</span>}
          </div>

          <fieldset
            className="stats-share-controls"
            disabled={saving}
            aria-label="卡片选项"
          >
            <div className="stats-share-group">
              <h4>卡片风格</h4>
              <div className="stats-theme-grid">
                {CARD_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={opts.theme === t.id}
                    onClick={() => {
                      if (opts.theme !== t.id)
                        setOpts({ ...opts, theme: t.id });
                    }}
                  >
                    <i style={{ background: t.swatch }} />
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="stats-share-group">
              <h4>包含内容</h4>
              <div className="stats-share-checks">
                {toggles
                  .filter((t) => !t.hidden)
                  .map((t) => (
                    <label key={t.key}>
                      <input
                        type="checkbox"
                        checked={opts[t.key]}
                        onChange={(e) =>
                          setOpts({ ...opts, [t.key]: e.currentTarget.checked })
                        }
                      />
                      <span>{t.label}</span>
                    </label>
                  ))}
              </div>
            </div>
          </fieldset>
        </div>

        <div className="stats-modal-footer">
          {saveError ? (
            <span role="alert">{saveError}</span>
          ) : (
            <span className="stats-modal-tip">
              {!anySelected
                ? "未选择统计模块，仅保留标题、时间范围和页脚"
                : "高分辨率 2× PNG，适合直接分享到社区或朋友圈"}
            </span>
          )}
          <div className="stats-buttons">
            <button
              type="button"
              className="ghost-button"
              disabled={saving}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="check-rescan"
              disabled={saving || !!previewError}
              onClick={save}
            >
              <ImageDown size={15} />
              {saving ? "正在保存…" : "保存 PNG 图片"}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

async function request(
  path: string,
  action: Action | "report",
  schemas: string[] = [],
  hours = 24,
  expectedSchemas?: string[],
): Promise<Report> {
  if (isTauri())
    return invoke<Report>("input_statistics", {
      targetDir: path,
      action,
      schemas,
      hours,
      expectedSchemas,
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
  if (!validReport(data))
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
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => {
    if (busy || !path.trim()) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setMessage("");
    void request(path, "report", [], hours)
      .then((r) => {
        if (cancelled) return;
        setReport(r);
        if (!desktop) {
          setRange((prev) =>
            r.history && prev.endsWith("d") ? prev : `${r.hours.length}h`,
          );
        }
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
  }, [path, hours, revision, busy, desktop]);

  useEffect(() => {
    if (
      filter &&
      report &&
      !report.schemas.some((s) => s.enabled && s.id === filter)
    ) {
      setFilter("");
    }
  }, [filter, report]);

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
      const expected =
        action === "configure"
          ? report?.schemas.filter((s) => s.enabled).map((s) => s.id)
          : undefined;
      const next = await request(path, action, schemas, hours, expected);
      setReport(next);
      if (
        (action === "enable" || action === "uninstall") &&
        next.schemas.some((s) => s.enabled !== s.deployed)
      )
        return;
      setMessage(
        {
          enable: "统计扩展已安装，请重新部署 Rime 后刷新。",
          configure: "统计方案与补丁已更新，请重新部署 Rime 后刷新。",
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

  function openShareDialog(event: React.MouseEvent<HTMLButtonElement>) {
    // WebKit does not focus buttons on click. Give the modal a return target.
    event.currentTarget.focus({ preventScroll: true });
    setShareOpen(true);
  }

  async function saveShareBlob(png: Blob) {
    setError("");
    setMessage("");
    if (desktop) {
      const saved = await invoke<string | null>(
        "export_input_statistics_image",
        await png.arrayBuffer(),
      );
      if (saved) {
        setMessage(`统计卡片已保存至 ${saved}`);
        setShareOpen(false);
      }
    } else {
      const url = URL.createObjectURL(png);
      const a = document.createElement("a");
      a.href = url;
      a.download = "omr-input-statistics.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage("统计卡片已下载。");
      setShareOpen(false);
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
      {desktop && !busy && report?.scriptOutdated && (
        <div role="status" className="stats-notice stats-upgrade-banner">
          <ArrowUpCircle size={16} />
          <span>
            检测到旧版统计脚本：一键升级后可解锁按天历史热力图、候选位分布、词源占比与标点/Emoji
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
                key={report.schemas
                  .filter((s) => s.enabled)
                  .map((s) => s.id)
                  .join(",")}
                report={report}
                run={run}
                onExport={exportReport}
                onExportImage={openShareDialog}
                disabled={loading}
              />
            )}
            <Dashboard
              report={report}
              onExportImage={openShareDialog}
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
            {shareOpen && (
              <ShareDialog
                report={report}
                range={range}
                filter={filter}
                onClose={() => setShareOpen(false)}
                onSave={saveShareBlob}
              />
            )}
          </>
        ))
      )}
    </div>
  );
}
