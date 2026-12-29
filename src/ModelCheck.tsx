import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FolderOpen,
  FolderSearch,
  Info,
  Keyboard,
  Layers3,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import "./model-check.css";

const statusLabels = {
  configured: "已配置",
  unconfigured: "未配置",
  pending: "待复查",
  missing: "未找到文件",
  invalid: "配置或文件异常",
  unknown: "无法判断",
};

type SchemaCheck = {
  id: string;
  name: string;
  model: string | null;
  mxEntry: boolean;
  status: keyof typeof statusLabels;
  detail: string;
};

type Report = {
  models: { filename: string; size: number | null; issue: string | null }[];
  schemas: SchemaCheck[];
  notices: string[];
};

type Directory = { label: string; path: string };
type Props = {
  options: Directory[];
  targetDir: string;
  onSelect: (path: string) => void;
  onBrowse: () => Promise<void>;
  busy: boolean;
};

function SelfCheckGuide() {
  return (
    <section className="panel-card check-guide">
      <h3>
        <Keyboard size={17} />
        模型自检说明
      </h3>
      <p>
        重新部署后，切换至标有 <code>/mx</code> 的
        <strong>薄荷全拼或双拼</strong>方案，在中文状态下直接输入{" "}
        <code>/mx</code> 即可自检。
      </p>
      <p>
        若候选框提示「语言模型已生效」，说明模型已正常参与造句；按{" "}
        <kbd>Esc</kbd> 即可取消输入。
      </p>
      <p className="check-guide-scope">
        <strong>薄荷五笔</strong>等形码方案默认未内置此功能；
        <strong>第三方方案</strong>请参考对应文档确认。
      </p>
    </section>
  );
}

function SchemaList({ schemas }: { schemas: SchemaCheck[] }) {
  const configured = schemas.filter((s) => s.status === "configured");
  const [onlyConfigured, setOnlyConfigured] = useState(false);
  return (
    <section className="panel-card check-schemas">
      <div className="check-heading">
        <h3>
          <Layers3 size={17} />
          输入方案 <span>{schemas.length}</span>
        </h3>
        {configured.length > 0 && (
          <button
            className="check-filter"
            aria-pressed={onlyConfigured}
            onClick={() => setOnlyConfigured(!onlyConfigured)}
          >
            {onlyConfigured ? "显示全部" : "只看已配置"} ·{" "}
            {onlyConfigured ? schemas.length : configured.length}
          </button>
        )}
      </div>
      {!schemas.length && <p className="check-empty">暂无可检测的已部署方案</p>}
      {(onlyConfigured ? configured : schemas).map((s) => (
        <details className="check-schema" key={s.id}>
          <summary>
            <span className="check-schema-text">
              <strong>{s.name}</strong>
              <small>
                {s.id}
                {s.mxEntry && (
                  <span title="支持输入 /mx 自检模型状态">/mx</span>
                )}
              </small>
            </span>
            <span className={`check-status ${s.status}`}>
              {statusLabels[s.status]}
            </span>
            <ChevronRight size={15} />
          </summary>
          <div className="check-detail">
            {s.model && <code>{s.model}</code>}
            <p>{s.detail}</p>
          </div>
        </details>
      ))}
    </section>
  );
}

function FileList({ models, schemas }: Report) {
  return (
    <section className="panel-card check-files">
      <h3>
        <Cpu size={17} />
        模型文件 <span>{models.length}</span>
      </h3>
      {!models.length && (
        <p className="check-empty">所选目录中没有 .gram 文件。</p>
      )}
      {models.map((file) => {
        const count = schemas.filter((s) => s.model === file.filename).length;
        return (
          <div className="check-file" key={file.filename}>
            <strong>{file.filename}</strong>
            <p>
              {file.size !== null && (
                <span>{(file.size / 1048576).toFixed(1)} MiB</span>
              )}
              <span>{count > 0 ? `${count} 个方案引用` : "未检测到引用"}</span>
            </p>
            {file.issue ? (
              <div className="check-problem">
                <AlertCircle size={14} />
                {file.issue}
              </div>
            ) : (
              <div className="check-good">
                <CheckCircle2 size={14} />
                文件头正常
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

// A browser can display local CLI reports supplied by the preview host.
// Only the desktop application has access to the selected Rime directory.
type Preview = Directory & { report: Report };

function isReport(data: Report) {
  return (
    Array.isArray(data?.schemas) &&
    Array.isArray(data.models) &&
    Array.isArray(data.notices)
  );
}

async function previewReports(): Promise<Preview[]> {
  const response = await fetch("./model-check.json", { cache: "no-store" });
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  ) {
    throw new Error("未找到预览报告，请在桌面应用中检测本地目录。");
  }
  const data: Preview[] | Report = await response.json();
  if (Array.isArray(data)) {
    if (
      data.length &&
      data.every((item) => item?.label && item.path && isReport(item.report))
    )
      return data;
  } else if (isReport(data)) {
    return [{ label: "CLI 报告", path: "model-check.json", report: data }];
  }
  throw new Error(
    "预览报告格式有误，请使用 CLI 的 --check-model 和 --json 参数重新生成。",
  );
}

export function ModelCheck({
  options,
  targetDir,
  onSelect,
  onBrowse,
  busy,
}: Props) {
  const desktop = isTauri();
  const [preview, setPreview] = useState<Preview[]>([]);
  const [previewDir, setPreviewDir] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const directories = desktop ? options : preview;
  const selected = preview.find((d) => d.path === previewDir) ?? preview[0];
  const path = desktop ? targetDir : (selected?.path ?? "");
  const results = desktop ? report : selected?.report;
  const custom = !directories.some((d) => d.path === path);

  useEffect(() => {
    if (busy || (desktop && !targetDir.trim())) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    async function load() {
      if (desktop) {
        const result = await invoke<Report>("check_model_config", {
          targetDir,
        });
        if (!cancelled) setReport(result);
      } else {
        const data = await previewReports();
        if (!cancelled) setPreview(data);
      }
    }
    void load()
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, targetDir, revision, busy]);

  return (
    <div className="model-check">
      <section className="panel-card check-toolbar" aria-label="检测目录">
        <div className="check-location">
          <FolderOpen size={18} />
          <div className="check-picker">
            <select
              aria-label="Rime 用户目录"
              value={path}
              disabled={
                busy ||
                loading ||
                !directories.length ||
                (!desktop && directories.length === 1)
              }
              onChange={(e) =>
                desktop
                  ? onSelect(e.target.value)
                  : setPreviewDir(e.target.value)
              }
            >
              {custom && (
                <option value={path}>{path ? "自定义目录" : "选择目录"}</option>
              )}
              {directories.map((d) => (
                <option value={d.path} key={d.path}>
                  {d.label}
                </option>
              ))}
            </select>
            <ChevronDown size={14} />
          </div>
          <span className="check-path" title={path}>
            {path}
          </span>
        </div>
        {desktop && (
          <button
            className="ghost-button choose-directory-button"
            disabled={busy || loading}
            onClick={() => void onBrowse()}
          >
            <FolderSearch size={15} />
            选择目录
          </button>
        )}
        <button
          className="check-rescan"
          disabled={busy || loading || (desktop && !targetDir.trim())}
          onClick={() => setRevision(revision + 1)}
        >
          <RefreshCw size={15} className={loading ? "spin" : ""} />
          {desktop ? "重新检测" : "刷新报告"}
        </button>
      </section>
      <p className="check-note">
        <Info size={14} />
        此处仅核对已部署方案与用户目录中的模型文件；模型是否实际生效，需在输入法中验证。
      </p>
      {busy || loading ? (
        <p role="status" className="panel-card check-message">
          <LoaderCircle className="spin" size={16} />
          {busy ? "更新完成后将自动检测" : "正在读取配置…"}
        </p>
      ) : error ? (
        <p role="alert" className="panel-card check-message check-problem">
          <AlertCircle size={16} />
          {error}
        </p>
      ) : !path || !results ? (
        <p role="status" className="panel-card check-message">
          请先选择 Rime 用户目录。
        </p>
      ) : (
        <>
          {results.notices.map((notice) => (
            <p
              role="status"
              className="panel-card check-message check-problem"
              key={notice}
            >
              <AlertCircle size={16} />
              {notice}
            </p>
          ))}
          <div className="check-grid" key={path}>
            <SchemaList key={revision} schemas={results.schemas} />
            <div className="side-column">
              <FileList {...results} />
              <SelfCheckGuide />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
