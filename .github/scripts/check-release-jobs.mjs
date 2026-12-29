import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { requiresLinuxArm64 } from "./generate-updater-manifest.mjs";

export function checkReleaseJobs(version, jobs) {
  const required = [
    "Test",
    "Prepare draft release",
    "CLI macOS x64",
    "CLI macOS arm64",
    "CLI Windows x64",
    "CLI Linux x64",
    "macOS Intel",
    "macOS Apple Silicon",
    "Windows x64",
    "Linux x64",
  ];
  if (requiresLinuxArm64(version))
    required.push("CLI Linux arm64", "Linux arm64");

  for (const name of required) {
    const matches = jobs.filter((job) => job.name === name);
    if (matches.length !== 1 || matches[0].conclusion !== "success") {
      throw new Error(`v${version} 发布任务缺失、重复或未成功：${name}`);
    }
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const [version, path] = process.argv.slice(2);
  checkReleaseJobs(version, JSON.parse(readFileSync(path, "utf8")).jobs);
}
