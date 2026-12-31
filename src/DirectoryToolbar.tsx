import { isTauri } from "@tauri-apps/api/core";
import { ChevronDown, FolderOpen, FolderSearch, RefreshCw } from "lucide-react";
import "./model-check.css";
export type Directory = { label: string; path: string };
export type DirectoryProps = {
  options: Directory[];
  targetDir: string;
  onSelect: (path: string) => void;
  onBrowse: () => Promise<void>;
  busy: boolean;
};

export function DirectoryToolbar({
  directories,
  path,
  onBrowse,
  onSelect,
  busy,
  loading,
  onRefresh,
  refreshLabel,
}: Omit<DirectoryProps, "targetDir" | "options"> & {
  directories: Directory[];
  path: string;
  loading: boolean;
  onRefresh: () => void;
  refreshLabel: string;
}) {
  const desktop = isTauri();
  const custom = !directories.some((d) => d.path === path);
  return (
    <section className="panel-card check-toolbar" aria-label="Rime 目录">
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
            onChange={(e) => onSelect(e.target.value)}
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
        disabled={busy || loading || (desktop && !path.trim())}
        onClick={() => onRefresh()}
      >
        <RefreshCw size={15} className={loading ? "spin" : ""} />
        {refreshLabel}
      </button>
    </section>
  );
}
