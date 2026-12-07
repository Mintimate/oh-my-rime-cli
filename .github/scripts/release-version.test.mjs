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
    setWix(wix) {
      const config = json(configPath);
      config.bundle.windows = { ...config.bundle.windows, wix };
      write(configPath, JSON.stringify(config));
    },
    snapshot: () => Object.keys(files).map(read),
  };
}

test("从旧版迁移，RC 和正式版依次分配 MSI 版本，重复 bump 不改变版本", (t) => {
  const fixture = releaseFixture(t);
  for (const [version, wixVersion] of [
    ["4.0.3-rc.1", "4.0.3"],
    ["4.0.3-rc.1", "4.0.3"],
    ["4.0.3-rc.2", "4.0.4"],
    ["4.0.3", "4.0.5"],
    ["4.1.7-test.10", "4.1.7"],
    ["5.0.0", "5.0.0"],
  ]) {
    fixture.bump(version);
    fixture.check(`v${version}`);
    const wix = fixture.json(configPath).bundle.windows.wix;
    assert.equal(wix.version, wixVersion);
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

test("bump 保留已有 WiX 选项，拒绝超出 MSI 范围或无效的原版本且不写入文件", (t) => {
  const fixture = releaseFixture(t);
  fixture.setWix({ language: "zh-CN", version: "4.0.2" });
  fixture.bump("4.0.3-rc.1");
  assert.deepEqual(fixture.json(configPath).bundle.windows.wix, {
    language: "zh-CN",
    version: "4.0.3",
  });
  const before = fixture.snapshot();
  for (const version of ["4.0.2", "4.0.65536", "4.256.0", "256.0.0"]) {
    assert.throws(() => fixture.bump(version));
    assert.deepEqual(fixture.snapshot(), before);
  }
  for (const version of ["4.0.65535", "invalid"]) {
    fixture.setWix({ version });
    const before = fixture.snapshot();
    assert.throws(() => fixture.bump("4.0.3-rc.2"));
    assert.deepEqual(fixture.snapshot(), before);
  }
});

test("发布检查拒绝缺失或无效的 MSI 版本", (t) => {
  const fixture = releaseFixture(t);
  for (const wix of [
    undefined,
    {},
    { version: "4.0.3-rc.1" },
    { version: "4.0.65536" },
  ]) {
    fixture.setWix(wix);
    assert.throws(() => fixture.check("v4.0.2"));
  }
});
