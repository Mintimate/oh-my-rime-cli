import { readFileSync, writeFileSync } from "node:fs";
import semver from "semver";
import { validateMsiVersion } from "./msi-version.mjs";

const version = process.argv[2];
const target = semver.parse(version);
if (!target || target.version !== version) {
  throw new Error(
    "请输入有效版本号，例如 npm run bump 2.1.1-test.1（不带 v 前缀）",
  );
}

function nextMsiVersion(config, target) {
  const previous = new semver.SemVer(config.version);
  const previousMsi =
    config.bundle.windows?.wix?.version ??
    `${previous.major}.${previous.minor}.${previous.patch}`;
  const previousBuild = validateMsiVersion(config.version, previousMsi);
  let build = target.patch;
  if (previous.major === target.major && previous.minor === target.minor) {
    const order = target.compare(previous);
    if (order < 0) {
      throw new Error(
        `应用版本 ${target.version} 早于当前版本 ${config.version}，无法分配递增的 MSI 版本。`,
      );
    }
    build =
      order === 0 ? previousBuild : Math.max(target.patch, previousBuild + 1);
  }
  const msiVersion = `${target.major}.${target.minor}.${build}`;
  validateMsiVersion(target.version, msiVersion);
  return msiVersion;
}

const files = new Map();
for (const path of [
  "package.json",
  "package-lock.json",
  "src-tauri/tauri.conf.json",
]) {
  const json = JSON.parse(readFileSync(path, "utf8"));
  if (path === "src-tauri/tauri.conf.json") {
    json.bundle.windows ??= {};
    json.bundle.windows.wix ??= {};
    json.bundle.windows.wix.version = nextMsiVersion(json, target);
  }
  json.version = version;
  if (path === "package-lock.json") json.packages[""].version = version;
  files.set(path, `${JSON.stringify(json, null, 2)}\n`);
}
for (const [path, pattern] of [
  ["src-tauri/Cargo.toml", /(\[package\][\s\S]*?^version = ")[^"]+("$)/m],
  [
    "src-tauri/Cargo.lock",
    /(\[\[package\]\]\nname = "oh-my-rime"\nversion = ")[^"]+("$)/m,
  ],
]) {
  const content = readFileSync(path, "utf8");
  if (!pattern.test(content)) throw new Error(`无法定位 ${path} 中的应用版本`);
  files.set(path, content.replace(pattern, `$1${version}$2`));
}
for (const [path, content] of files) writeFileSync(path, content);
console.log(
  `应用版本已同步为 ${version}。提交后推送 v${version} 标签即可发布。`,
);
