import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  expectedUpdaterAssetNames,
  generateUpdaterManifest,
} from "./generate-updater-manifest.mjs";

function createFixture(version = "1.2.3") {
  const directory = mkdtempSync(join(tmpdir(), "omr-updater-manifest-"));
  const names = expectedUpdaterAssetNames(version);
  const assets = names.map((name, index) => ({
    id: index + 1,
    name,
    label: name,
    state: "uploaded",
    size: 100,
    browser_download_url: `https://github.com/Mintimate/oh-my-rime-cli/releases/download/v${version}/${name}`,
  }));

  for (const name of names.filter((name) => name.endsWith(".sig"))) {
    writeFileSync(join(directory, name), `signature:${name}\n`);
  }

  return {
    directory,
    release: {
      tag_name: `v${version}`,
      body: "release notes",
      assets,
    },
  };
}

test("生成完整的跨平台 updater 清单", (t) => {
  const { directory, release } = createFixture();
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const manifest = generateUpdaterManifest({
    version: "1.2.3",
    tag: "v1.2.3",
    release,
    signatureDirectory: directory,
    pubDate: "2026-09-02T00:00:00.000Z",
  });

  assert.equal(manifest.version, "1.2.3");
  assert.equal(manifest.notes, "release notes");
  assert.equal(Object.keys(manifest.platforms).length, 15);
  for (const [key, arch, suffix, signature] of [
    ["linux-x86_64-rpm", "x64", ".rpm", ".sig"],
    ["linux-x86_64-pacman", "x64", ".pkg.tar.zst", ".tauri.sig"],
    ["linux-aarch64-appimage", "arm64", ".AppImage", ".sig"],
    ["linux-aarch64-deb", "arm64", ".deb", ".sig"],
    ["linux-aarch64-rpm", "arm64", ".rpm", ".sig"],
  ]) {
    const name = `Oh-My-Rime_1.2.3_Linux_${arch}${suffix}`;
    assert.deepEqual(manifest.platforms[key], {
      url: `https://github.com/Mintimate/oh-my-rime-cli/releases/download/v1.2.3/${name}`,
      signature: `signature:${name}${signature}\n`,
    });
  }
  assert.deepEqual(
    manifest.platforms["windows-x86_64"],
    manifest.platforms["windows-x86_64-nsis"],
  );
  assert.deepEqual(
    manifest.platforms["linux-x86_64"],
    manifest.platforms["linux-x86_64-appimage"],
  );
  assert.deepEqual(
    manifest.platforms["linux-aarch64"],
    manifest.platforms["linux-aarch64-appimage"],
  );
  assert.equal(manifest.platforms["linux-aarch64-pacman"], undefined);
  assert.equal(
    manifest.platforms["darwin-aarch64"].url,
    "https://github.com/Mintimate/oh-my-rime-cli/releases/download/v1.2.3/Oh-My-Rime_1.2.3_macOS_arm64.app.tar.gz",
  );
});

test("缺少安装资产时拒绝生成清单", (t) => {
  const { directory, release } = createFixture();
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  release.assets = release.assets.filter(
    (asset) => !asset.name.endsWith("Linux_x64.rpm"),
  );

  assert.throws(
    () =>
      generateUpdaterManifest({
        version: "1.2.3",
        tag: "v1.2.3",
        release,
        signatureDirectory: directory,
      }),
    /Linux_x64\.rpm/,
  );
});

test("草稿占位 URL 转换为正式标签 URL", (t) => {
  const { directory, release } = createFixture();
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  release.draft = true;
  for (const asset of release.assets) {
    asset.browser_download_url = asset.browser_download_url.replace(
      "/v1.2.3/",
      "/untagged-release-956758B34bc613619b45/",
    );
  }
  const manifest = generateUpdaterManifest({
    version: "1.2.3",
    tag: "v1.2.3",
    release,
    signatureDirectory: directory,
  });
  for (const entry of Object.values(manifest.platforms)) {
    assert.ok(entry.url.includes("/download/v1.2.3/"));
    assert.ok(!entry.url.includes("untagged-"));
  }
  release.draft = false;
  assert.throws(
    () =>
      generateUpdaterManifest({
        version: "1.2.3",
        tag: "v1.2.3",
        release,
        signatureDirectory: directory,
      }),
    /下载地址不匹配/,
  );
});

test("版本与标签不一致时拒绝生成清单", (t) => {
  const { directory, release } = createFixture();
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  assert.throws(
    () =>
      generateUpdaterManifest({
        version: "1.2.3",
        tag: "v1.2.4",
        release,
        signatureDirectory: directory,
      }),
    /版本 1\.2\.3 与标签 v1\.2\.4 不一致/,
  );
});

for (const [label, mutate] of [
  [
    "缺少 Linux ARM64 RPM 更新签名",
    (r) => {
      r.assets = r.assets.filter(
        (a) => !a.name.endsWith("Linux_arm64.rpm.sig"),
      );
    },
  ],
  [
    "缺少 Pacman 更新签名",
    (r) => {
      r.assets = r.assets.filter(
        (a) => !a.name.endsWith(".pkg.tar.zst.tauri.sig"),
      );
    },
  ],
  [
    "缺少签名",
    (r) => {
      r.assets = r.assets.filter(
        (a) => !a.name.endsWith("Windows_x64-setup.exe.sig"),
      );
    },
  ],
  [
    "重复产物",
    (r) => {
      r.assets.push(r.assets[0]);
    },
  ],
  [
    "空产物",
    (r) => {
      r.assets[0].size = 0;
    },
  ],
  [
    "错误下载地址",
    (r) => {
      r.assets[0].browser_download_url = "https://example.com/wrong";
    },
  ],
]) {
  test(`${label}时拒绝发布`, (t) => {
    const { directory, release } = createFixture();
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    mutate(release);
    assert.throws(() =>
      generateUpdaterManifest({
        version: "1.2.3",
        tag: "v1.2.3",
        release,
        signatureDirectory: directory,
      }),
    );
  });
}

test("保留测试版 SemVer", (t) => {
  const version = "2.1.1-test.4";
  const { directory, release } = createFixture(version);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.equal(
    generateUpdaterManifest({
      version,
      tag: `v${version}`,
      release,
      signatureDirectory: directory,
    }).version,
    version,
  );
});
