import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  Info,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const sources = [
  { id: "auto", label: "自动" },
  { id: "github", label: "GitHub" },
  { id: "cnb", label: "CNB 镜像" },
] as const;
type Source = (typeof sources)[number]["id"];

type CheckResult = {
  status: "unsupported" | "upToDate" | "noRelease" | "available" | "error";
  source: Exclude<Source, "auto"> | null;
  currentVersion: string;
  version: string | null;
  body: string | null;
  reason: string | null;
};
type UpdateEvent =
  | { event: "switchedToCnb" }
  | { event: "started"; data: { contentLength: number | null } }
  | { event: "progress"; data: { chunkLength: number } }
  | { event: "finished" };

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function AppUpdate({
  currentVersion,
  rimeRunning,
  onInstallingChange,
}: {
  currentVersion: string;
  rimeRunning: boolean;
  onInstallingChange: (value: boolean) => void;
}) {
  const [source, setSource] = useState<Source>(() => {
    const saved = localStorage.getItem("omr-update-source");
    return saved === "github" || saved === "cnb" ? saved : "auto";
  });
  const [includePrerelease, setIncludePrerelease] = useState(() => {
    const saved = localStorage.getItem("omr-update-prerelease");
    return saved === null ? currentVersion.includes("-") : saved === "true";
  });
  const [result, setResult] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState({
    downloaded: 0,
    total: 0,
    finished: false,
  });
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const scheduledCheck = useRef<number>();

  const checkUpdate = useCallback(
    async (silent = false) => {
      if (busy.current) return;
      window.clearTimeout(scheduledCheck.current);
      busy.current = true;
      setChecking(true);
      setError("");
      setResult(null);
      if (!silent) setOpen(true);
      try {
        const next = await invoke<CheckResult>("check_app_update", {
          includePrerelease,
          source: source === "auto" ? null : source,
        });
        setResult(next);
        if (next.status === "error")
          setError(next.reason ?? "检查更新失败，请稍后重试");
      } catch (err) {
        setError(String(err));
      } finally {
        busy.current = false;
        setChecking(false);
      }
    },
    [includePrerelease, source],
  );

  useEffect(() => {
    localStorage.setItem("omr-update-prerelease", String(includePrerelease));
    localStorage.setItem("omr-update-source", source);
    scheduledCheck.current = window.setTimeout(
      () => void checkUpdate(true),
      dialog.current?.open ? 0 : 1500,
    );
    return () => window.clearTimeout(scheduledCheck.current);
  }, [includePrerelease, source, checkUpdate]);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<UpdateEvent>("app-update-event", ({ payload }) => {
      if (payload.event === "switchedToCnb") {
        setResult((previous) => previous && { ...previous, source: "cnb" });
        setProgress({ downloaded: 0, total: 0, finished: false });
      } else if (payload.event === "started") {
        setProgress({
          downloaded: 0,
          total: payload.data.contentLength ?? 0,
          finished: false,
        });
      } else if (payload.event === "progress") {
        setProgress((value) => ({
          ...value,
          downloaded: value.downloaded + payload.data.chunkLength,
        }));
      } else {
        setProgress((value) => ({ ...value, finished: true }));
      }
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      })
      .catch((err) => setError(`无法读取更新进度：${String(err)}`));
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  async function install() {
    if (busy.current || rimeRunning || result?.status !== "available") return;
    busy.current = true;
    setInstalling(true);
    onInstallingChange(true);
    setError("");
    setProgress({ downloaded: 0, total: 0, finished: false });
    try {
      await invoke("install_app_update");
      // Keep the dialog locked while the installed application restarts.
    } catch (err) {
      setError(String(err));
      busy.current = false;
      setInstalling(false);
      onInstallingChange(false);
    }
  }

  const available = result?.status === "available";
  const channelLabel = includePrerelease ? "正式版和测试版" : "正式版";
  const sourceHint =
    source === "auto"
      ? result?.source === "cnb"
        ? "GitHub 暂不可用，已自动切换至 CNB 镜像"
        : "优先使用 GitHub，检查或下载失败时自动切换至 CNB 镜像"
      : source === "cnb"
        ? "通过 CNB 镜像检查版本并下载更新包"
        : "仅通过 GitHub 检查版本并下载更新包";
  const percentage =
    progress.total > 0
      ? Math.min(100, (progress.downloaded / progress.total) * 100)
      : undefined;

  return (
    <>
      <button
        className={`app-update-link${available ? " available" : ""}`}
        onClick={() => (available ? setOpen(true) : void checkUpdate())}
        disabled={checking || installing}
      >
        <RefreshCw size={13} className={checking ? "spin" : undefined} />
        {checking
          ? "正在检查更新"
          : available
            ? `发现新版本 v${result.version}`
            : "检查应用更新"}
      </button>
      <dialog
        ref={dialog}
        className="app-update-dialog"
        aria-labelledby="app-update-title"
        onClick={(event) => {
          if (event.target === dialog.current && !installing) setOpen(false);
        }}
        onCancel={(event) => {
          if (installing) event.preventDefault();
          else setOpen(false);
        }}
      >
        <div className="app-update-heading">
          <div className="app-update-title-group">
            <span className="app-update-badge-icon" aria-hidden="true">
              <Sparkles size={18} />
            </span>
            <div>
              <h2 id="app-update-title">应用更新</h2>
              <div className="app-update-version-meta">
                <span>当前版本</span>
                <span className="app-version-pill">v{currentVersion}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭更新窗口"
            disabled={installing}
            onClick={() => setOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <div className="update-preferences">
          <div className="update-source">
            <div className="update-source-row">
              <strong>更新源</strong>
              <div
                className="update-source-options"
                role="group"
                aria-label="更新源"
              >
                {sources.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={id === source}
                    disabled={checking || installing}
                    onClick={() => {
                      if (source === id) return;
                      setResult(null);
                      setError("");
                      setSource(id);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <small role="status">{sourceHint}</small>
          </div>
          <label className="update-channel">
            <span className="update-channel-copy">
              <strong>接收测试版</strong>
              <small>开启后同时检查正式版和测试版更新</small>
            </span>
            <span className="toggle-switch">
              <input
                type="checkbox"
                checked={includePrerelease}
                disabled={checking || installing}
                onChange={(event) => {
                  setIncludePrerelease(event.target.checked);
                  setResult(null);
                  setError("");
                }}
              />
              <span className="toggle-track" aria-hidden="true" />
            </span>
          </label>
        </div>

        <div className="app-update-message" role="status">
          {checking && (
            <div className="app-update-status is-checking">
              <span className="status-icon" aria-hidden="true">
                <LoaderCircle size={18} className="spin" />
              </span>
              <div className="status-copy">
                <strong>正在检查新版本…</strong>
                <p>正在获取{channelLabel}的发布信息</p>
              </div>
            </div>
          )}

          {!checking && result?.status === "upToDate" && (
            <div className="app-update-status is-success">
              <span className="status-icon" aria-hidden="true">
                <CheckCircle2 size={18} />
              </span>
              <div className="status-copy">
                <strong>当前已是最新版本</strong>
                <p>
                  已通过 {result.source === "cnb" ? "CNB 镜像" : "GitHub"} 检查
                  {channelLabel}更新
                </p>
              </div>
            </div>
          )}

          {!checking && result?.status === "noRelease" && (
            <div className="app-update-status is-neutral">
              <span className="status-icon" aria-hidden="true">
                <Info size={18} />
              </span>
              <div className="status-copy">
                <strong>暂无可用更新</strong>
                <p>当前渠道还没有发布可用的应用更新包。</p>
              </div>
            </div>
          )}

          {!checking && result?.status === "unsupported" && (
            <div className="app-update-status is-warning">
              <span className="status-icon" aria-hidden="true">
                <Terminal size={18} />
              </span>
              <div className="status-copy">
                <strong>
                  {result.reason
                    ? "当前安装包不支持应用内更新"
                    : "开发模式不支持应用内更新"}
                </strong>
                <p>{result.reason ?? "请使用正式安装包检查并安装应用更新。"}</p>
              </div>
            </div>
          )}

          {!checking && available && (
            <div className="app-update-release">
              <div className="app-update-release-header">
                <div className="app-update-release-title">
                  <span className="release-dot" aria-hidden="true" />
                  <h3>发现新版本</h3>
                </div>
                <div className="app-version-diff">
                  <span className="app-version-pill">v{currentVersion}</span>
                  <ArrowRight size={12} aria-hidden="true" />
                  <span className="app-version-pill is-new">
                    v{result.version}
                  </span>
                </div>
              </div>
              <pre className="app-release-notes">
                {result.body || "此版本暂无更新说明。"}
              </pre>
            </div>
          )}

          {installing && (
            <div className="app-download-progress">
              <div className="app-download-header">
                <span>
                  {progress.finished
                    ? "正在验证并安装，完成后将重新启动…"
                    : "正在下载更新包…"}
                </span>
                <strong>
                  {progress.finished
                    ? "100%"
                    : percentage === undefined
                      ? "下载中"
                      : `${percentage.toFixed(0)}%`}
                </strong>
              </div>
              <div
                className={`app-progress-track${!progress.finished && percentage === undefined ? " is-indeterminate" : ""}`}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  progress.finished
                    ? 100
                    : percentage === undefined
                      ? undefined
                      : Math.round(percentage)
                }
              >
                <span
                  style={{
                    width: progress.finished
                      ? "100%"
                      : percentage === undefined
                        ? "38%"
                        : `${percentage}%`,
                  }}
                />
              </div>
              {progress.total > 0 && !progress.finished && (
                <p className="app-download-bytes">
                  {formatBytes(progress.downloaded)} /{" "}
                  {formatBytes(progress.total)}
                </p>
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="app-update-error" role="alert">
            <AlertCircle size={15} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {available && !installing && (
          <p className="app-update-hint">
            <Info size={13} aria-hidden="true" />
            <span>
              安装完成后会重新启动应用。
              {rimeRunning
                ? "请先等待 Rime 更新任务完成。"
                : "请保存其他未完成的操作。"}
            </span>
          </p>
        )}

        <div className="app-update-actions">
          <button
            type="button"
            className="ghost-button app-update-recheck"
            disabled={checking || installing}
            onClick={() => void checkUpdate()}
          >
            <RefreshCw size={13} className={checking ? "spin" : undefined} />
            重新检查
          </button>
          {available && (
            <button
              type="button"
              className="install-update-button"
              disabled={checking || installing || rimeRunning}
              onClick={() => void install()}
            >
              <Download size={14} />
              {installing ? "正在安装…" : "下载并安装"}
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
