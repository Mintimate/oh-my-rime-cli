import assert from "node:assert/strict";
import test from "node:test";
import { checkReleaseJobs } from "./check-release-jobs.mjs";

const original = [
  "Test",
  "Prepare draft release",
  "CLI macOS arm64",
  "CLI macOS x64",
  "CLI Linux x64",
  "CLI Windows x64",
  "macOS Apple Silicon",
  "macOS Intel",
  "Linux x64",
  "Windows x64",
].map((name) => ({ name, conclusion: "success" }));
const arm = ["Linux arm64", "CLI Linux arm64"].map((name) => ({
  name,
  conclusion: "success",
}));

test("草稿恢复按版本核对构建任务，允许重试失败的发布阶段", () => {
  const jobs = [
    ...original,
    { name: "Publish release", conclusion: "failure" },
  ];
  for (const version of ["4.0.3-rc.2", "4.0.3", "4.0.4"]) {
    checkReleaseJobs(version, jobs);
    assert.throws(() => checkReleaseJobs(version, jobs.slice(1)), /Test/);
  }
  for (const version of ["4.0.5-rc.1", "4.0.5", "4.1.0"]) {
    checkReleaseJobs(version, [...jobs, ...arm]);
    assert.throws(() => checkReleaseJobs(version, jobs), /arm64/);
    for (const job of arm) {
      const partial = [...jobs, ...arm.filter((j) => j !== job)];
      assert.throws(() => checkReleaseJobs(version, partial), /arm64/);
      for (const conclusion of ["failure", "skipped", "cancelled", null]) {
        assert.throws(
          () => checkReleaseJobs(version, [...partial, { ...job, conclusion }]),
          /arm64/,
        );
      }
    }
  }
});
