import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const configPath = "src-tauri/tauri.conf.json";
const dependency =
  '\n[[package]]\nname = "same-version-fixture"\nversion = "4.0.2"\n';

function releaseFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "omr-release-version-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(join(directory, "src-tauri"));
  const version = "4.0.2";
  const files = {
    "package.json": JSON.stringify({ version }),
    "package-lock.json": JSON.stringify({
      version,
      packages: { "": { version } },
    }),
    [configPath]: JSON.stringify({ version, bundle: {} }),
    "src-tauri/Cargo.toml": `[package]\nname = "oh-my-rime"\nversion = "${version}"\n`,
    "src-tauri/Cargo.lock": `[[package]]\nname = "oh-my-rime"\nversion = "${version}"\n${dependency}`,
  };
  const write = (path, content) =>
    writeFileSync(join(directory, path), content);
  for (const [path, content] of Object.entries(files)) write(path, content);

  const read = (path) => readFileSync(join(directory, path), "utf8");
  const json = (path) => JSON.parse(read(path));
  const run = (script, arg) =>
    execFileSync(process.execPath, [resolve(script), arg], {
      cwd: directory,
      stdio: "pipe",
    });
  return {
    read,
    json,
    bump: (version) => run("script/bump-version.mjs", version),
    check: (tag) => run(".github/scripts/check-release-version.mjs", tag),
    snapshot: () => Object.keys(files).map(read),
  };
}

test("同步测试版和正式版，保留第三方依赖版本，并拒绝错误标签", (t) => {
  const fixture = releaseFixture(t);
  for (const version of [
    "4.0.3-rc.1",
    "4.0.3-rc.2",
    "4.0.3",
    "4.1.0-test.1",
    "5.0.0",
  ]) {
    fixture.bump(version);
    fixture.check(`v${version}`);
    for (const path of ["package.json", "package-lock.json", configPath]) {
      assert.equal(fixture.json(path).version, version);
    }
    assert.equal(
      fixture.json("package-lock.json").packages[""].version,
      version,
    );
    assert.ok(
      fixture
        .read("src-tauri/Cargo.lock")
        .includes(`name = "oh-my-rime"\nversion = "${version}"`),
    );
  }
  assert.ok(fixture.read("src-tauri/Cargo.lock").endsWith(dependency));
  assert.throws(() => fixture.check("v4.0.3"));
});

test("bump 拒绝无效 SemVer 且不写入文件", (t) => {
  const fixture = releaseFixture(t);
  const before = fixture.snapshot();
  for (const version of ["v4.0.3", "4.0", "4.0.3-rc.01", "invalid"]) {
    assert.throws(() => fixture.bump(version));
    assert.deepEqual(fixture.snapshot(), before);
  }
});
