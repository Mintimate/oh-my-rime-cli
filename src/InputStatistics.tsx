import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  ChartColumn,
  ChevronRight,
  CirclePause,
  Clock3,
  Download,
  Keyboard,
  LoaderCircle,
  Play,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { DirectoryToolbar, type DirectoryProps } from "./DirectoryToolbar";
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
};
type Series = { total: Counts; hours: Counts[] };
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
  status: "off" | "active" | "paused";
  schemas: Schema[];
  notices: string[];
};
type Action = "enable" | "pause" | "resume" | "clear" | "uninstall";
type Run = (action: Action, schemas?: string[]) => void;

const HOUR_OPTIONS = [6, 12, 24] as const;
const number = (n: number) => n.toLocaleString("zh-CN");
const compactAxis = (n: number) =>
  n >= 10000 ? (n / 10000).toFixed(n % 10000 === 0 ? 0 : 1) + "万" : number(n);
const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};
const time = (seconds: number, day = false) =>
  new Date(seconds * 1000).toLocaleString("zh-CN", {
    ...(day ? { month: "2-digit", day: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
const groups = ["汉字", "英文字母", "数字", "其他"];
const split = (row: Counts) => [
  row.han,
  row.letters,
  row.digits,
  row.chars - row.han - row.letters - row.digits,
];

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
          <h2>了解最近 24 小时的输入习惯</h2>
          <p>
            查看每小时上屏量、字符构成、单次上屏长度和首选率。OMR
            关闭后也能统计。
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
          <strong>数据留在本机</strong>
          <p>
            仅按分钟保存分类计数，不保存原文、拼音或按键，不上传。数据保存在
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

function Hourly({
  series,
  start,
  end,
}: {
  series: Series;
  start: number;
  end: number;
}) {
  const { hours, total } = series;
  const peak = hours.reduce(
    (best, v, i) => (v.chars > hours[best].chars ? i : best),
    0,
  );
  const [picked, setPicked] = useState<number | null>(null);
  const index = picked ?? peak;
  const at = (i: number) => start + i * 3600;
  const range = (i: number) =>
    time(at(i), true) + " – " + time(Math.min(at(i + 1), end));
  const maximum = hours[peak].chars;
  const step = Math.pow(
    10,
    Math.max(0, Math.floor(Math.log10(maximum || 1)) - 1),
  );
  const top = Math.max(2, Math.ceil(maximum / (2 * step)) * 2 * step);
  const labelStride = hours.length <= 6 ? 1 : 2;
  return (
    <>
      <div className="stats-values">
        <div>
          上屏字符<strong>{number(total.chars)}</strong>
        </div>
        <div>
          上屏次数<strong>{number(total.commits)}</strong>
        </div>
        <div>
          首选率
          <strong>
            {total.choices
              ? ((100 * total.first) / total.choices).toFixed(1) + "%"
              : "—"}
          </strong>
        </div>
      </div>
      <div className="stats-row">
        <h3>
          <ChartColumn size={16} />
          每小时上屏字符
        </h3>
        {!!maximum && (
          <span className="stats-peak">
            峰值 {time(at(peak))} · {number(maximum)} 字符
          </span>
        )}
      </div>
      {maximum ? (
        <>
          <div className="stats-plot">
            {[0, 1, 2].map((n) => (
              <span key={n} aria-hidden="true" style={{ bottom: n * 50 + "%" }}>
                <b>{compactAxis((n * top) / 2)}</b>
              </span>
            ))}
            {hours.map((row, i) => (
              <button
                key={at(i)}
                aria-pressed={index === i}
                aria-label={
                  range(i) +
                  "，" +
                  row.chars +
                  " 个字符，" +
                  row.commits +
                  " 次上屏"
                }
                onMouseEnter={() => setPicked(i)}
                onClick={() => setPicked(i)}
                onFocus={() => setPicked(i)}
              >
                {split(row).map((value, j) =>
                  value > 0 ? (
                    <i
                      key={j}
                      className={"stats-color-" + j}
                      style={{ height: (value / top) * 100 + "%" }}
                    />
                  ) : null,
                )}
                {i % labelStride === 0 && <small>{time(at(i))}</small>}
              </button>
            ))}
          </div>
          <div className="stats-detail">
            <strong>{range(index)}</strong>
            {split(hours[index]).map((v, i) => (
              <span key={i}>
                <i className={"stats-color-" + i} />
                {groups[i]} <b>{number(v)}</b>
              </span>
            ))}
            <span>
              上屏 <b>{number(hours[index].commits)} 次</b>
            </span>
          </div>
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

function Dashboard({
  report,
  hours,
  onHoursChange,
  desktop,
  disabled,
}: {
  report: Report;
  hours: number;
  onHoursChange: (hours: number) => void;
  desktop: boolean;
  disabled: boolean;
}) {
  const [filter, setFilter] = useState("");
  const enabled = report.schemas.filter((s) => s.enabled);
  const selected = enabled.find((s) => s.id === filter);
  const series = selected ?? report;
  const t = series.total;
  return (
    <section className="panel-card stats-report">
      <div className="stats-row">
        <div>
          <h3>
            <Clock3 size={16} />
            最近 {report.hours.length} 小时
          </h3>
          <p>
            {time(report.startTime, true)} – {time(report.generatedAt, true)}
          </p>
        </div>
        <div className="stats-controls">
          {desktop && (
            <div className="stats-hours" role="group" aria-label="统计时段">
              {HOUR_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  disabled={disabled}
                  aria-pressed={hours === option}
                  onClick={() => onHoursChange(option)}
                >
                  {option}h
                </button>
              ))}
            </div>
          )}
          {enabled.length > 1 && (
            <select
              value={selected?.id ?? ""}
              aria-label="筛选统计方案"
              onChange={(e) => setFilter(e.target.value)}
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
      <Hourly
        key={`${selected?.id ?? ""}:${report.hours.length}:${report.generatedAt}`}
        series={series}
        start={report.startTime}
        end={report.generatedAt}
      />
      {t.commits > 0 && (
        <>
          <div className="stats-row stats-length">
            <h3>
              <Keyboard size={16} />
              单次上屏长度
            </h3>
            <span>平均 {(t.chars / t.commits).toFixed(2)} 字符 / 次</span>
          </div>
          <div className="stats-range">
            {t.lengths.map((value, i) => (
              <div key={i}>
                <span>
                  {["1", "2", "3–4", "5+"][i]} 字符{" "}
                  <b>{((value / t.commits) * 100).toFixed(1)}%</b>
                </span>
                <div>
                  <i style={{ width: (value / t.commits) * 100 + "%" }} />
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <p className="stats-caption">
        首选率仅计单段中文选词
        {t.choices > 0 && `（${number(t.first)} / ${number(t.choices)}）`}
        。英文直通、粘贴及「以词定字」等可能不计入上屏。
      </p>
    </section>
  );
}

function Manage({
  report,
  run,
  onExport,
  disabled,
}: {
  report: Report;
  run: Run;
  onExport: () => void;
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
              ? "永久清理此目录全部方案的本地统计缓存（重置计数文件），保留当前开关状态且无需重新部署？"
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
            脚本按 Unicode
            码点统计字符类别、上屏长度和单段中文首选次数。每个方案的
            <code>stats-&lt;方案&gt;.bin</code> 按分钟循环保存 1,440 格计数（24
            小时）。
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
            「清理缓存」会重置此目录全部方案的计数，保留开启或暂停状态，无需重新部署
            Rime。 导出的 JSON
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
  const [hours, setHours] = useState<number>(24);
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
        }[action],
      );
    } catch (e) {
      setError(String(e));
      // A failed uninstall may have already paused the extension.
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
                onExport={() => void exportReport()}
                disabled={loading}
              />
            )}
            <Dashboard
              report={report}
              hours={hours}
              onHoursChange={setHours}
              desktop={desktop}
              disabled={loading}
            />
            <PrincipleCard
              report={report}
              desktop={desktop}
              disabled={loading}
              onClear={() => void run("clear")}
            />
          </>
        ))
      )}
    </div>
  );
}
