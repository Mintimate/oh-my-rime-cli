import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChartColumn,
  BookOpen,
  ClipboardCheck,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  Copy,
  Cpu,
  FolderOpen,
  FolderSearch,
  History,
  Link2,
  LoaderCircle,
  Monitor,
  Moon,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import "./styles.css";
import { AppUpdate } from "./AppUpdate";
import { ModelCheck } from "./ModelCheck";
import { InputStatistics } from "./InputStatistics";
import { ProjectLinks } from "./ProjectLinks";

type TargetOption = { label: string; path: string };
type SystemInfo = { os: string; options: TargetOption[] };
type Progress = { phase: string; percentage: number | null; message: string };
type Result = { success: boolean; error: string | null };
type Action = "main" | "model" | "dict" | "custom";
type Theme = "light" | "system" | "dark";

const appIcon = new URL("../src-tauri/icons/128x128.png", import.meta.url).href;
const PRESERVE_STORAGE_KEY = "oh-my-rime-preserve-files";
const FALLBACK_DEFAULT_PRESERVE_FILES = ["dicts/custom_simple.dict.yaml"];
const themes = [
  { value: "light", label: "亮色", icon: Sun },
  { value: "system", label: "跟随系统", icon: Monitor },
  { value: "dark", label: "暗色", icon: Moon },
] as const;

const actions: {
  id: Action;
  icon: typeof PackageCheck;
  title: string;
  description: string;
  tone: string;
}[] = [
  {
    id: "main",
    icon: PackageCheck,
    title: "薄荷方案",
    description: "同步最新基础方案，保留用户自定义配置。",
    tone: "mint",
  },
  {
    id: "model",
    icon: Cpu,
    title: "万象模型",
    description: "更新 wanxiang-lts-zh-hans.gram 模型文件。",
    tone: "violet",
  },
  {
    id: "dict",
    icon: BookOpen,
    title: "万象词库",
    description: "只更新压缩包中的 dicts 词库目录，保留已存在的忽略文件。",
    tone: "amber",
  },
  {
    id: "custom",
    icon: Link2,
    title: "自定义资源",
    description: "粘贴 zip 或 gram 直链进行更新。",
    tone: "blue",
  },
];

function normalizePreservePath(raw: string): string | null {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\")
  ) {
    return null;
  }
  const segments = trimmed.replace(/\\/g, "/").split("/");
  const parts: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === ".." || segment.includes(":")) return null;
    parts.push(segment);
  }
  return parts.length ? parts.join("/") : null;
}

function loadSavedPreserveFiles(): string[] | null {
  try {
    const raw = localStorage.getItem(PRESERVE_STORAGE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const normalized: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const path = normalizePreservePath(item);
      if (path && !normalized.includes(path)) normalized.push(path);
    }
    return normalized;
  } catch {
    return null;
  }
}

const pageTitles = {
  update: "让输入法保持最新",
  models: "模型检测",
  stats: "输入统计",
  logs: "运行日志",
  help: "安全地管理你的 Rime",
};

function App() {
  const [activeTab, setActiveTab] = useState<keyof typeof pageTitles>(
    window.location.hash === "#stats"
      ? "stats"
      : window.location.hash === "#models"
        ? "models"
        : "update",
  );
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("oh-my-rime-theme");
    return saved === "light" || saved === "dark" ? saved : "system";
  });
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [targetDir, setTargetDir] = useState("");
  const [openingDirectory, setOpeningDirectory] = useState(false);
  const [directoryError, setDirectoryError] = useState<{
    path: string;
    message: string;
  } | null>(null);
  const [customUrl, setCustomUrl] = useState("");
  const [defaultPreserveFiles, setDefaultPreserveFiles] = useState<string[]>(
    FALLBACK_DEFAULT_PRESERVE_FILES,
  );
  const [preserveFiles, setPreserveFiles] = useState<string[]>(
    () => loadSavedPreserveFiles() ?? FALLBACK_DEFAULT_PRESERVE_FILES,
  );
  const [preserveInput, setPreserveInput] = useState("");
  const [preserveError, setPreserveError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [appInstalling, setAppInstalling] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [progress, setProgress] = useState<Progress>({
    phase: "ready",
    percentage: 0,
    message: "准备就绪",
  });
  const [logs, setLogs] = useState<string[]>([]);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (preference.matches ? "dark" : "light") : theme;
    };
    applyTheme();
    localStorage.setItem("oh-my-rime-theme", theme);
    if (theme === "system") {
      preference.addEventListener("change", applyTheme);
      return () => preference.removeEventListener("change", applyTheme);
    }
  }, [theme]);

  useEffect(() => {
    if (!isTauri()) return;
    void invoke<string>("get_app_version")
      .then(setAppVersion)
      .catch((error) => addLog(`读取应用版本失败：${String(error)}`));
    void invoke<SystemInfo>("get_system_info")
      .then((value) => {
        setSystem(value);
        setTargetDir(value.options[0]?.path ?? "");
      })
      .catch((error) => addLog(`读取系统信息失败：${String(error)}`));
    void invoke<string[]>("get_default_preserve_files")
      .then((defaults) => {
        if (!Array.isArray(defaults) || !defaults.length) return;
        setDefaultPreserveFiles(defaults);
        if (loadSavedPreserveFiles() === null) {
          setPreserveFiles(defaults);
        }
      })
      .catch(() => {});
    let stop: UnlistenFn | undefined;
    void listen<Progress>("update-progress", (event) => {
      setProgress(event.payload);
      addLog(`[${event.payload.phase}] ${event.payload.message}`);
    }).then((unlisten) => {
      stop = unlisten;
    });
    return () => stop?.();
  }, []);

  const currentPercent = Math.max(0, Math.min(100, progress.percentage ?? 0));
  const selectedLabel = useMemo(
    () =>
      system?.options.find((option) => option.path === targetDir)?.label ??
      "自定义目录",
    [system, targetDir],
  );

  const isDefaultPreserve = useMemo(
    () =>
      preserveFiles.length === defaultPreserveFiles.length &&
      preserveFiles.every(
        (item, index) => item === defaultPreserveFiles[index],
      ),
    [preserveFiles, defaultPreserveFiles],
  );

  function savePreserveFiles(next: string[]) {
    setPreserveFiles(next);
    try {
      localStorage.setItem(PRESERVE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors in restricted webviews.
    }
  }

  function addPreserveFile() {
    const normalized = normalizePreservePath(preserveInput);
    if (!normalized) {
      setPreserveError(
        "请输入相对于 Rime 目录的路径，不要使用绝对路径、盘符或 ..。",
      );
      return;
    }
    if (preserveFiles.includes(normalized)) {
      setPreserveError(`路径已在忽略列表中：${normalized}`);
      return;
    }
    savePreserveFiles([...preserveFiles, normalized]);
    setPreserveInput("");
    setPreserveError(null);
  }

  function removePreserveFile(target: string) {
    savePreserveFiles(preserveFiles.filter((item) => item !== target));
    setPreserveError(null);
  }

  function resetPreserveFiles() {
    savePreserveFiles(defaultPreserveFiles);
    setPreserveError(null);
  }

  function addLog(message: string) {
    setLogs((items) => [
      ...items.slice(-199),
      `${new Date().toLocaleTimeString()}  ${message}`,
    ]);
  }

  async function chooseDirectory() {
    try {
      const selected = await invoke<string | null>("select_directory");
      if (selected) setTargetDir(selected);
    } catch (error) {
      addLog(`打开目录选择器失败：${String(error)}`);
    }
  }

  async function openTargetDirectory() {
    if (!targetDir.trim() || openingDirectory) return;
    setDirectoryError(null);
    if (!isTauri()) {
      setDirectoryError({
        path: targetDir,
        message: "请在桌面应用中打开本地目录。",
      });
      return;
    }
    setOpeningDirectory(true);
    try {
      await invoke("open_directory_in_manager", { path: targetDir });
    } catch (error) {
      const message = `打开目录失败：${String(error)}`;
      setDirectoryError({ path: targetDir, message });
      addLog(message);
    } finally {
      setOpeningDirectory(false);
    }
  }

  async function runAction(action: Action) {
    if (running || appInstalling) return;
    if (!targetDir.trim()) {
      setActiveTab("update");
      addLog("请先选择或填写 Rime 配置目录");
      return;
    }
    if (action === "custom" && !customUrl.trim()) {
      addLog("请填写 zip 或 gram 资源链接");
      return;
    }
    setRunning(true);
    setActiveTab("update");
    setProgress({ phase: "starting", percentage: 0, message: "正在准备更新" });
    addLog(
      `开始更新：${actions.find((item) => item.id === action)?.title ?? action}`,
    );
    try {
      const result = await invoke<Result>("execute_update", {
        action,
        targetDir,
        customUrl: action === "custom" ? customUrl.trim() : null,
        preserveFiles,
      });
      if (result.success) {
        setProgress({
          phase: "done",
          percentage: 100,
          message: "更新完成，请重新部署 Rime",
        });
        addLog("更新完成，请重新部署 Rime");
      } else {
        setProgress({
          phase: "error",
          percentage: currentPercent,
          message: result.error ?? "更新失败",
        });
        addLog(`更新失败：${result.error ?? "未知错误"}`);
      }
    } catch (error) {
      setProgress({
        phase: "error",
        percentage: currentPercent,
        message: "更新任务异常",
      });
      addLog(`更新任务异常：${String(error)}`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-mark" src={appIcon} alt="" />
          <div>
            <strong>Oh My Rime</strong>
            <span>配置管理器</span>
          </div>
        </div>
        <nav className="nav-list">
          <button
            className={activeTab === "update" ? "nav-item active" : "nav-item"}
            onClick={() => setActiveTab("update")}
          >
            <PackageCheck size={18} />
            方案更新
          </button>
          <button
            className={activeTab === "models" ? "nav-item active" : "nav-item"}
            onClick={() => setActiveTab("models")}
          >
            <ClipboardCheck size={18} />
            模型检测
          </button>
          <button
            className={activeTab === "stats" ? "nav-item active" : "nav-item"}
            onClick={() => setActiveTab("stats")}
          >
            <ChartColumn size={18} />
            输入统计
          </button>
          <button
            className={activeTab === "logs" ? "nav-item active" : "nav-item"}
            onClick={() => setActiveTab("logs")}
          >
            <History size={18} />
            运行日志
          </button>
          <button
            className={activeTab === "help" ? "nav-item active" : "nav-item"}
            onClick={() => setActiveTab("help")}
          >
            <CircleHelp size={18} />
            使用说明
          </button>
        </nav>
        <div className="sidebar-bottom">
          <ProjectLinks />
          <div className="theme-switch" role="group" aria-label="外观">
            {themes.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                className={theme === value ? "selected" : ""}
                aria-pressed={theme === value}
                onClick={() => setTheme(value)}
              >
                <Icon size={15} />
                {label}
              </button>
            ))}
          </div>
          {appVersion && (
            <AppUpdate
              currentVersion={appVersion}
              rimeRunning={running}
              onInstallingChange={setAppInstalling}
            />
          )}
          <span className="version">
            {appVersion ? `v${appVersion} · OMR` : "OMR"}
          </span>
        </div>
      </aside>
      <main className="main-panel" key={activeTab}>
        <header className="topbar">
          <div>
            <p className="eyebrow">RIME WORKSPACE</p>
            <h1>{pageTitles[activeTab]}</h1>
          </div>
          {activeTab === "models" && (
            <span className="check-readonly">
              <ShieldCheck size={14} />
              {isTauri() ? "只读检测" : "Web 预览 · 只读报告"}
            </span>
          )}
          {activeTab === "stats" && (
            <span className="check-readonly">
              <ShieldCheck size={14} />
              {isTauri() ? "仅本机统计 · 不保存原文" : "Web 预览 · 只读报告"}
            </span>
          )}
        </header>
        {activeTab === "stats" && (
          <InputStatistics
            key={targetDir}
            options={system?.options ?? []}
            targetDir={targetDir}
            onSelect={setTargetDir}
            onBrowse={chooseDirectory}
            busy={running || appInstalling}
          />
        )}
        {activeTab === "models" && (
          <ModelCheck
            options={system?.options ?? []}
            targetDir={targetDir}
            onSelect={setTargetDir}
            onBrowse={chooseDirectory}
            busy={running || appInstalling}
          />
        )}
        {activeTab === "update" && (
          <>
            <section className="hero">
              <div className="hero-copy">
                <span className="hero-kicker">SAFE UPDATE PIPELINE</span>
                <h2>先备份，再更新。</h2>
                <p>
                  所有资源先下载到临时文件，更新失败会自动回滚到更新前的备份。
                </p>
              </div>
              <div
                className="hero-pipeline"
                aria-label="更新流程：下载资源，备份配置，安全写入，失败自动回滚"
              >
                <svg
                  viewBox="0 0 384 88"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  role="img"
                  aria-hidden="true"
                >
                  <defs>
                    <marker
                      id="pipeline-arrow"
                      viewBox="0 0 8 8"
                      refX="6"
                      refY="4"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto"
                    >
                      <path
                        d="M1 1.5L6.5 4L1 6.5"
                        stroke="var(--pipeline-line)"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </marker>
                    <marker
                      id="pipeline-rollback-arrow"
                      viewBox="0 0 8 8"
                      refX="6"
                      refY="4"
                      markerWidth="5.5"
                      markerHeight="5.5"
                      orient="auto"
                    >
                      <path
                        d="M1 1.5L6.5 4L1 6.5"
                        stroke="var(--pipeline-rollback)"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </marker>
                  </defs>

                  {/* 步骤间连接线 */}
                  <line
                    x1="106"
                    y1="28"
                    x2="136"
                    y2="28"
                    stroke="var(--pipeline-line)"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                    markerEnd="url(#pipeline-arrow)"
                  />
                  <line
                    x1="238"
                    y1="28"
                    x2="268"
                    y2="28"
                    stroke="var(--pipeline-line)"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                    markerEnd="url(#pipeline-arrow)"
                  />

                  {/* 失败自动回滚虚线 */}
                  <path
                    className={
                      progress.phase === "rollback" ||
                      progress.phase === "error"
                        ? "pipeline-rollback active"
                        : "pipeline-rollback"
                    }
                    d="M324 50 C324 72, 190 72, 190 52"
                    stroke="var(--pipeline-rollback)"
                    strokeWidth="1.35"
                    strokeDasharray="3.5 3"
                    markerEnd="url(#pipeline-rollback-arrow)"
                  />
                  <text
                    x="257"
                    y="80"
                    textAnchor="middle"
                    className={
                      progress.phase === "rollback" ||
                      progress.phase === "error"
                        ? "pipeline-rollback-label active"
                        : "pipeline-rollback-label"
                    }
                  >
                    失败自动回滚
                  </text>

                  {/* 节点 1：下载临时文件 */}
                  <g
                    className={
                      progress.phase === "download" ||
                      progress.phase === "starting"
                        ? "pipeline-node active"
                        : "pipeline-node"
                    }
                  >
                    <rect x="6" y="8" width="98" height="40" rx="11" />
                    <path
                      d="M23 22V32M23 32L19.5 28.5M23 32L26.5 28.5M18 35H28"
                      className="pipeline-node-icon"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <text x="36" y="26" className="pipeline-node-title">
                      下载校验
                    </text>
                    <text x="36" y="39" className="pipeline-node-sub">
                      临时文件
                    </text>
                  </g>

                  {/* 节点 2：备份配置 */}
                  <g
                    className={
                      progress.phase === "backup"
                        ? "pipeline-node active"
                        : "pipeline-node"
                    }
                  >
                    <rect x="138" y="8" width="98" height="40" rx="11" />
                    <path
                      d="M155 21L161 23.2V28C161 31.6 158.5 34.3 155 35.5C151.5 34.3 149 31.6 149 28V23.2L155 21Z"
                      className="pipeline-node-icon"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    />
                    <text x="168" y="26" className="pipeline-node-title">
                      备份目录
                    </text>
                    <text x="168" y="39" className="pipeline-node-sub">
                      保留 3 份
                    </text>
                  </g>

                  {/* 节点 3：安全写入 */}
                  <g
                    className={
                      progress.phase === "apply"
                        ? "pipeline-node active"
                        : progress.phase === "done"
                          ? "pipeline-node done"
                          : "pipeline-node"
                    }
                  >
                    <rect x="270" y="8" width="108" height="40" rx="11" />
                    <path
                      d="M283 28.5L286.5 32L293 24.5"
                      className="pipeline-node-icon"
                      strokeWidth="1.65"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <text x="301" y="26" className="pipeline-node-title">
                      安全写入
                    </text>
                    <text x="301" y="39" className="pipeline-node-sub">
                      保留忽略项
                    </text>
                  </g>
                </svg>
              </div>
            </section>
            <section className="workspace-grid">
              <div className="resource-column">
                <div className="section-heading">
                  <div>
                    <h3>选择更新内容</h3>
                    <p>选择一项操作开始任务</p>
                  </div>
                  <span className="badge">4 项功能</span>
                </div>
                <div className="action-grid">
                  {actions.map(
                    ({ id, icon: Icon, title, description, tone }) => (
                      <button
                        key={id}
                        className={`action-card ${tone}`}
                        onClick={() =>
                          id === "custom"
                            ? document.getElementById("custom-url")?.focus()
                            : void runAction(id)
                        }
                        disabled={running || appInstalling}
                      >
                        <span className="action-icon">
                          <Icon size={21} />
                        </span>
                        <span className="action-copy">
                          <strong>{title}</strong>
                          <small>{description}</small>
                        </span>
                        <ChevronRight size={18} className="action-arrow" />
                      </button>
                    ),
                  )}
                </div>
                <div className="custom-row">
                  <label htmlFor="custom-url">自定义资源链接</label>
                  <div className="input-with-action">
                    <input
                      id="custom-url"
                      value={customUrl}
                      onChange={(event) => setCustomUrl(event.target.value)}
                      placeholder="https://example.com/resource.zip"
                    />
                    <button
                      onClick={() => void runAction("custom")}
                      disabled={running || appInstalling || !customUrl.trim()}
                    >
                      更新
                    </button>
                  </div>
                </div>
                <div className="panel-card preserve-card">
                  <div className="section-heading compact">
                    <div>
                      <h3>忽略覆盖文件</h3>
                      <p>
                        已存在时保留原文件，不存在时写入模板（
                        <span
                          className="tooltip-trigger"
                          tabIndex={0}
                          data-tooltip="Rime 用户补丁文件：所有以 .custom.yaml 结尾的文件在更新时都会自动跳过，始终不会被覆盖。"
                        >
                          <code>*.custom.yaml</code>
                        </span>{" "}
                        始终保留）
                      </p>
                    </div>
                    <button
                      type="button"
                      className="ghost-button preserve-reset-button"
                      onClick={resetPreserveFiles}
                      disabled={running || appInstalling || isDefaultPreserve}
                      title="恢复默认忽略列表"
                    >
                      <RotateCcw size={13} />
                      恢复默认
                    </button>
                  </div>
                  <div className="preserve-list">
                    {preserveFiles.length ? (
                      preserveFiles.map((filePath) => {
                        const isDefaultItem =
                          defaultPreserveFiles.includes(filePath);
                        const tooltipText = isDefaultItem
                          ? "默认保护文件：更新薄荷方案或万象词库时，若目标目录已存在该文件则保留原内容；首次安装不存在时仍会写入默认模板。"
                          : "自定义忽略路径：更新时若目标目录已存在该文件或目录，将保留原内容不被覆盖。";
                        return (
                          <span
                            key={filePath}
                            className={
                              isDefaultItem
                                ? "preserve-chip is-default tooltip-trigger"
                                : "preserve-chip tooltip-trigger"
                            }
                            data-tooltip={tooltipText}
                          >
                            {isDefaultItem && (
                              <span className="preserve-tag">默认</span>
                            )}
                            <code>{filePath}</code>
                            <button
                              type="button"
                              className="preserve-remove"
                              onClick={() => removePreserveFile(filePath)}
                              disabled={running || appInstalling}
                              aria-label={`移除 ${filePath}`}
                            >
                              <X size={13} />
                            </button>
                          </span>
                        );
                      })
                    ) : (
                      <p className="preserve-empty">
                        当前未配置额外忽略文件，仅自动保留{" "}
                        <code>*.custom.yaml</code>。
                      </p>
                    )}
                  </div>
                  <form
                    className="input-with-action"
                    onSubmit={(event) => {
                      event.preventDefault();
                      addPreserveFile();
                    }}
                  >
                    <input
                      id="preserve-file-input"
                      value={preserveInput}
                      onChange={(event) => {
                        setPreserveInput(event.target.value);
                        if (preserveError) setPreserveError(null);
                      }}
                      placeholder="输入相对路径，如 dicts/custom_simple.dict.yaml"
                      disabled={running || appInstalling}
                    />
                    <button
                      type="submit"
                      disabled={
                        running || appInstalling || !preserveInput.trim()
                      }
                    >
                      <Plus size={13} />
                      添加
                    </button>
                  </form>
                  {preserveError && (
                    <p className="preserve-error" role="alert">
                      {preserveError}
                    </p>
                  )}
                </div>
              </div>
              <div className="side-column">
                <div className="panel-card">
                  <div className="section-heading compact">
                    <div>
                      <h3>目标目录</h3>
                      <p>将写入所选 Rime 配置目录</p>
                    </div>
                    <button
                      className="ghost-button choose-directory-button"
                      onClick={() => void chooseDirectory()}
                      title="浏览并选择本地 Rime 配置目录"
                    >
                      <FolderSearch size={14} />
                      选择目录
                    </button>
                  </div>
                  <div className="target-options">
                    {system?.options.map((option) => (
                      <button
                        key={option.path}
                        className={
                          targetDir === option.path
                            ? "target-option selected"
                            : "target-option"
                        }
                        onClick={() => setTargetDir(option.path)}
                      >
                        <span>
                          <strong>{option.label}</strong>
                          <small title={option.path}>{option.path}</small>
                        </span>
                        {targetDir === option.path && (
                          <CheckCircle2 size={18} />
                        )}
                      </button>
                    ))}
                  </div>
                  <label className="field-label" htmlFor="target-dir">
                    自定义路径
                  </label>
                  <input
                    id="target-dir"
                    className="full-input"
                    value={targetDir}
                    onChange={(event) => setTargetDir(event.target.value)}
                    placeholder="/path/to/rime"
                  />
                  <div className="target-footer">
                    <p className="selected-path">当前：{selectedLabel}</p>
                    <button
                      className="ghost-button open-directory-button"
                      onClick={() => void openTargetDirectory()}
                      disabled={!targetDir.trim() || openingDirectory}
                      title={
                        targetDir.trim()
                          ? `在文件管理器中打开：${targetDir}`
                          : "请先选择或填写目标目录"
                      }
                    >
                      {openingDirectory ? (
                        <LoaderCircle size={14} className="spin" />
                      ) : (
                        <FolderOpen size={14} />
                      )}
                      打开目录
                    </button>
                  </div>
                  {directoryError?.path === targetDir && (
                    <p className="directory-error" role="alert">
                      {directoryError.message}
                    </p>
                  )}
                </div>
                <div className="panel-card progress-card">
                  <div className="section-heading compact">
                    <div>
                      <h3>任务进度</h3>
                      <p>{progress.message}</p>
                    </div>
                    {running ? (
                      <LoaderCircle className="spin" size={20} />
                    ) : progress.phase === "error" ? (
                      <XCircle className="danger" size={20} />
                    ) : (
                      <CheckCircle2 className="success" size={20} />
                    )}
                  </div>
                  <div className="progress-track">
                    <span style={{ width: `${currentPercent}%` }} />
                  </div>
                  <div className="progress-meta">
                    <span>{progress.phase}</span>
                    <strong>{currentPercent.toFixed(0)}%</strong>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}
        {activeTab === "logs" && (
          <section className="panel-card log-panel">
            <div className="log-toolbar">
              <div>
                <h3>本次任务日志</h3>
                <p>日志仅保存在当前应用会话中</p>
              </div>
              <button
                className="ghost-button"
                onClick={() => navigator.clipboard.writeText(logs.join("\n"))}
              >
                <Copy size={16} />
                复制
              </button>
            </div>
            <pre>{logs.length ? logs.join("\n") : "还没有运行日志"}</pre>
          </section>
        )}
        {activeTab === "help" && (
          <section className="help-grid">
            <div className="panel-card">
              <BookOpen size={22} />
              <h3>更新流程</h3>
              <p>
                选择资源后，程序会先下载并检查文件，再创建当前目录备份，最后执行更新。出现错误时会尝试恢复备份。
              </p>
            </div>
            <div className="panel-card">
              <RefreshCw size={22} />
              <h3>部署生效</h3>
              <p>
                更新完成后，请使用对应输入法的重新部署功能，让新的方案、词库或模型加载生效。
                随后可在「模型检测」中核对配置；标有 <code>/mx</code>{" "}
                的薄荷全拼或双拼方案，还可在中文状态下输入 <code>/mx</code>{" "}
                验证模型是否生效（第三方方案请参考对应文档）。
              </p>
            </div>
            <div className="panel-card">
              <ShieldCheck size={22} />
              <h3>忽略覆盖规则</h3>
              <p>
                所有 <code>*.custom.yaml</code>{" "}
                会始终跳过。忽略列表中的文件（默认包含{" "}
                <code>dicts/custom_simple.dict.yaml</code>
                ）若已存在则保留原文件，不存在时才写入方案模板，也可手动追加其他相对路径。
              </p>
            </div>
            <div className="panel-card">
              <Terminal size={22} />
              <h3>本地优先</h3>
              <p>
                工具不上传你的 Rime
                配置，也不包含遥测服务。资源下载地址和更新内容可以在日志中查看。
              </p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("找不到应用挂载节点 #root");
}

createRoot(rootElement).render(<App />);
