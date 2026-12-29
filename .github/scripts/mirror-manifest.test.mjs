import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { generateUpdaterManifest } from "./generate-updater-manifest.mjs";
import {
  expectedReleaseAssets,
  mirrorManifest,
} from "../../.cnb/scripts/mirror-manifest.mjs";

function fixture(t, version = "4.0.5") {
  const directory = mkdtempSync(join(tmpdir(), "omr-mirror-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const names = expectedReleaseAssets(version);
  for (const name of names)
    writeFileSync(join(directory, name), `content:${name}`);
  const release = {
    tag_name: `v${version}`,
    body: "Release notes",
    assets: names.map((name) => ({
      name,
      size: 1,
      state: "uploaded",
      browser_download_url: `https://github.com/Mintimate/oh-my-rime-cli/releases/download/v${version}/${name}`,
    })),
  };
  const manifest = generateUpdaterManifest({
    version,
    tag: `v${version}`,
    release,
    signatureDirectory: directory,
  });
  return { directory, version, manifest };
}

test("镜像全部 28 个产物且只替换下载地址", (t) => {
  const { directory, version, manifest } = fixture(t);
  const mirrored = mirrorManifest(
    manifest,
    version,
    "Mintimate/rime/oh-my-rime-cli",
    directory,
  );
  assert.equal(expectedReleaseAssets(version).length, 28);
  assert.equal(Object.keys(mirrored.platforms).length, 15);
  assert.ok(
    mirrored.platforms["linux-x86_64-pacman"].url.endsWith(".pkg.tar.zst"),
  );
  assert.equal(mirrored.notes, manifest.notes);
  for (const [key, entry] of Object.entries(mirrored.platforms)) {
    assert.equal(entry.signature, manifest.platforms[key].signature);
    assert.ok(
      entry.url.startsWith(
        `https://cnb.cool/Mintimate/rime/oh-my-rime-cli/-/releases/download/v${version}/`,
      ),
    );
  }
});

for (const version of [
  "4.0.0",
  "4.0.1",
  "4.0.2",
  "4.0.3-rc.1",
  "4.0.3-rc.2",
  "4.0.3",
  "4.0.4",
]) {
  test(`恢复 v${version} 的 21 个历史附件，保留原有平台与签名`, (t) => {
    const { directory, manifest } = fixture(t, version);
    const names = expectedReleaseAssets(version);
    const pacman = version === "4.0.4";
    const archive = pacman
      ? `Oh-My-Rime_${version}_Linux_x64.pkg.tar.zst`
      : `Oh-My-Rime_${version}_Windows_x64.msi`;
    const sig = archive + (pacman ? ".tauri.sig" : ".sig");
    assert.equal(new Set(names).size, 21);
    assert.ok(names.includes(sig));
    assert.ok(!names.some((name) => /Linux_arm64|cli-linux-arm64/.test(name)));
    const mirrored = mirrorManifest(manifest, version, "repo", directory);
    assert.equal(Object.keys(mirrored.platforms).length, 11);
    assert.equal("linux-x86_64-pacman" in mirrored.platforms, pacman);
    assert.equal("windows-x86_64-msi" in mirrored.platforms, !pacman);
    assert.equal(mirrored.platforms["linux-aarch64"], undefined);
    rmSync(join(directory, sig));
    assert.throws(() => mirrorManifest(manifest, version, "repo", directory));
  });
}

test("新版及候选版缺少整组 ARM64 产物时仍拒绝镜像", (t) => {
  for (const version of ["4.0.5", "4.0.5-rc.1", "4.1.0"]) {
    const { directory, manifest } = fixture(t, version);
    const arm = expectedReleaseAssets(version).filter((name) =>
      /Linux_arm64|cli-linux-arm64/.test(name),
    );
    assert.equal(arm.length, 7);
    for (const name of arm) rmSync(join(directory, name));
    for (const key of Object.keys(manifest.platforms)) {
      if (key.startsWith("linux-aarch64")) delete manifest.platforms[key];
    }
    assert.throws(
      () => mirrorManifest(manifest, version, "repo", directory),
      /Linux_arm64/,
    );
  }
});

test("拒绝将 Arch 的 OpenPGP 签名作为 Tauri 更新签名", (t) => {
  const { directory, version, manifest } = fixture(t);
  const pkg = join(directory, `Oh-My-Rime_${version}_Linux_x64.pkg.tar.zst`);
  rmSync(`${pkg}.tauri.sig`);
  writeFileSync(`${pkg}.sig`, "OpenPGP");
  assert.throws(() => mirrorManifest(manifest, version, "repo", directory));
});

for (const cli of ["cli-linux-x64", "cli-linux-arm64"]) {
  test(`缺少 ${cli} 时拒绝镜像`, (t) => {
    const { directory, version, manifest } = fixture(t);
    rmSync(join(directory, cli));
    assert.throws(() => mirrorManifest(manifest, version, "repo", directory));
  });
}

test("更新包 URL 或签名不一致时拒绝镜像", (t) => {
  const { directory, version, manifest } = fixture(t);
  const key = "darwin-aarch64";
  const invalidUrl = structuredClone(manifest);
  invalidUrl.platforms[key].url = "https://example.com/wrong";
  assert.throws(
    () => mirrorManifest(invalidUrl, version, "repo", directory),
    /不匹配/,
  );
  manifest.platforms[key].signature = "invalid signature";
  assert.throws(
    () => mirrorManifest(manifest, version, "repo", directory),
    /不匹配/,
  );
});
