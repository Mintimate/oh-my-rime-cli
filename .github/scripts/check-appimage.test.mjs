import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test(
  "AppImage 校验拒绝捆绑 Wayland 客户端库及解包失败",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "omr-appimage-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const script = resolve(".github/scripts/check-appimage.sh");
    const name = "Oh My Rime.AppImage";
    function check(extract) {
      writeFileSync(
        join(dir, name),
        `#!/usr/bin/env bash
set -eu
test "$1" = --appimage-extract
mkdir -p squashfs-root/usr/lib
${extract}
`,
        { mode: 0o755 },
      );
      const result = spawnSync("bash", [script, name], {
        cwd: dir,
        env: { ...process.env, TMPDIR: dir },
        encoding: "utf8",
      });
      assert.deepEqual(readdirSync(dir), [name]);
      return result;
    }
    assert.equal(
      check("touch squashfs-root/usr/lib/libwayland-server.so").status,
      0,
    );
    for (const command of [
      "touch squashfs-root/usr/lib/libwayland-client.so.0.23",
      "ln -s absent squashfs-root/usr/lib/libwayland-client.so",
    ]) {
      const result = check(command);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /libwayland-client/);
    }
    assert.notEqual(check("exit 2").status, 0);
  },
);
