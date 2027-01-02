# Oh My Rime · OMR

[简体中文](README.md) · [Desktop and release guide](GUI_README.md) · [GitHub downloads](https://github.com/Mintimate/oh-my-rime-cli/releases) · [CNB mirror](https://cnb.cool/Mintimate/rime/oh-my-rime-cli/-/releases)

A desktop application and standalone CLI for maintaining [Oh-my-rime](https://github.com/Mintimate/oh-my-rime) configurations on macOS, Windows, and Linux.

> Starting with v4.0.0, OMR uses Tauri 2, React, TypeScript, and Rust. Older Go/Wails versions need one manual installation before they can use the application updater.

## Preview

Native-resolution macOS screenshots of the desktop application (2240 × 1520, lossless PNG). The preview follows the document's color scheme; the app offers Light, System, and Dark modes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/img/usingAppDark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/img/usingApp.png">
  <img alt="OMR desktop: configuration updates, target directories, progress and theme controls" src="assets/img/usingApp.png">
</picture>

[Light theme](assets/img/usingApp.png) · [Dark theme](assets/img/usingAppDark.png)

## Features

- Update the Mintimate scheme, Wanxiang model and dictionary, or a custom `.zip` or `.gram` URL.
- Detect platform-specific Rime directories or select a directory manually.
- Inspect model references in deployed schemas, local `.gram` file headers and the Oh My Rime `/mx` self-check entry without modifying files.
- Download to a temporary directory, back up before changing files, and attempt rollback on failure. Scheme updates preserve `*.custom.yaml` files.
- View progress and copy logs from the current session.
- Choose Light, System, or Dark appearance with saved preferences.
- Check for application updates, read release notes, download, verify signatures, install and restart. Prerelease updates are optional.
- Share the Rust update core between the GUI and CLI, without uploading user configurations or collecting telemetry.
- Opt in to local input statistics for selected schemas with 24 hours of minute counts and up to 365 days of daily totals.

## Download and install

Choose your platform and architecture on the [Releases page](https://github.com/Mintimate/oh-my-rime-cli/releases). Rust packages use the following names; test releases are marked **Pre-release**.

| Platform | Desktop installer | Standalone CLI |
| --- | --- | --- |
| macOS Apple Silicon | `Oh-My-Rime_<version>_macOS_arm64.dmg` | `cli-macos-arm64` |
| macOS Intel | `Oh-My-Rime_<version>_macOS_x64.dmg` | `cli-macos-x64` |
| Windows x64 | `Oh-My-Rime_<version>_Windows_x64-setup.exe` | `cli-windows-x64.exe` |
| Linux x64 | `.AppImage`, `.deb`, `.rpm` or `.pkg.tar.zst` | `cli-linux-x64` |
| Linux ARM64 | `.AppImage`, `.deb` or `.rpm` | `cli-linux-arm64` |

The `.app.tar.gz`, `.sig` and `latest.json` files serve the application updater. Use the DMG for manual macOS installation.

### Fedora and Arch Linux

Download the desktop package from Releases. In the download directory, run the command for your distribution, replacing `<version>` with the version in the file name.

```bash
# Fedora (replace x64 with arm64 on ARM64)
sudo dnf install './Oh-My-Rime_<version>_Linux_x64.rpm'

# Arch Linux / Manjaro
sudo pacman -U './Oh-My-Rime_<version>_Linux_x64.pkg.tar.zst'
```

On Fedora 45, upgrade v4.0.3 or earlier manually once with DNF to a release containing the fix. Subsequent in-app updates verify the Tauri signature and use DNF under your system's local package policy.

Arch users can upgrade in the app or repeat `pacman -U` with the new package. Manual installation only requires the `.pkg.tar.zst` file. The updater uses the accompanying `.tauri.sig` file for verification.

### First launch on macOS

macOS bundles use ad-hoc signing and are not Apple-notarized.

1. Copy `Oh My Rime.app` into Applications and attempt to open it.
2. If Apple cannot verify the developer, confirm the download source and use **System Settings → Privacy & Security → Open Anyway**. Enter your Mac login password or use Touch ID when prompted.

The exact behavior depends on your macOS version and security policy. If the app is reported as damaged, redownload it and verify its signature. See [Apple's instructions](https://support.apple.com/en-us/102445) and the [signature verification guide](GUI_README.md#构建).

Windows installers are currently unsigned. Download them from this project's Releases page and verify their source before running them.

## Update Rime configurations

1. Open **方案更新** and select or enter a Rime configuration directory.
2. Choose a scheme, model or dictionary update, or enter a custom resource URL.
3. Follow the progress and open **运行日志** for details.
4. After success, use your input method's reload/redeploy action to apply the changes.

Directory detection supports Weasel on Windows (registry, then `%APPDATA%\Rime`), Squirrel and Fcitx5 on macOS, and iBus, Fcitx5 and Fcitx5 Flatpak on Linux.

### Check language models

Open **模型检测** and select your Rime user directory, or choose CLI option `6`. For scripts, run `oh-my-rime-cli --check-model <directory> --json`. The check reads the deployed schema list and each schema's `grammar/language` setting. It looks for model files only in the user directory. Redeploy after editing a patch and run the check again.

**已配置** means the deployed reference matches a local file with the expected header. After redeploying, switch to an Oh My Rime full Pinyin or double Pinyin schema marked `/mx` and type `/mx` in Chinese mode. **语言模型已生效** confirms the model contributed to sentence scoring during the check. Press Esc to dismiss it. Oh My Rime’s Wubi schemas omit this command by default. For third-party schemas, consult the schema’s documentation.

### Optional input statistics

Open **输入统计** or choose CLI option `7`. Select the deployed schemas to count, install the extension and redeploy Rime. This requires `librime-lua`. OMR can stay closed while you type. The extension is off by default.

On the desktop, click **刷新报告** to refresh the last 6, 12 or 24 hours or the last 7 or 30 local calendar days including today. Filter the charts by schema. Expand **统计原理与本机缓存** to see the cache location and size or clear the counters.

Click **分享** to preview the selected range and schema, choose a theme and select the sections to include. Schema names, the annual heatmap and historical milestones are shown by default. Uncheck any of these before clicking **保存 PNG 图片** to save a local copy. **导出全部 JSON** and the CLI's `--json` include the local cache path, all schema names, hourly counts and up to 365 days of daily totals. Chart filters and `--hours` do not limit the daily history in JSON. Review these details before sharing.

```bash
oh-my-rime-cli --stats ~/Library/Rime
oh-my-rime-cli --stats ~/Library/Rime --enable --schema rime_mint
# After redeploying Rime
oh-my-rime-cli --stats ~/Library/Rime --hours 24 --json
```

Replace the example path with your Rime user directory. Repeat `--schema` to select multiple schemas. Use `--hours` to select 1–24 hours of detail. Append `--pause`, `--resume`, or `--clear` to `--stats <directory>` to pause, resume, or erase counters for all selected schemas. Append `--uninstall` to delete counters, remove the script and undo OMR's patch entries. Redeploy after uninstalling.

Use **管理方案** to change the selected schemas or **修复补丁** to restore missing patch entries. On the CLI, check the current list with `--stats <directory>`, then pass the **complete list** to `--configure`, repeating `--schema` for each schema to keep or add. **Omitting an enabled schema removes its patch and permanently deletes its minute and daily counters.** The pause setting and retained schemas’ counters are preserved. Redeploy Rime after saving.

To upgrade an earlier version, click **升级脚本** or run `oh-my-rime-cli --stats ~/Library/Rime --upgrade`, then redeploy Rime. Upgrades preserve minute counts and the pause setting. The new script starts collecting daily totals after deployment. Older minute counts can fill gaps for up to 24 hours.

Only explicit installation adds `lua/omr_input_statistics.lua` and changes selected `*.custom.yaml` files. The extension stores 24 hours of minute counts and up to 365 days of daily totals per schema in a sibling directory such as `~/Library/Rime.omr-stats`. It saves no text, Pinyin or keystrokes and sends no data to OMR servers. Exclude that directory from any external sync tool. Old slots expire from reports and are overwritten as typing continues. Clear the counters for immediate removal.

Hourly reports count a minute once even if multiple schemas were active. When only daily totals remain, the report flags summed activity across schemas. Minutes may overlap and the peak is the highest individual schema peak.

Character counts use Unicode code points. The first-choice rate covers eligible single-segment Chinese selections. Candidate position and source distributions use only samples from the new script. Positions six and above may still be on the first page, depending on page size. Pass-through typing, pastes and direct commits such as picking a character from a phrase can bypass the counter. On Windows, if your Rime user directory path contains non-ASCII characters and system UTF-8 support is not enabled, Lua's `io.open` may silently skip writing statistics cache files.

## Update the OMR application

The app checks for updates at startup. Click **检查应用更新** in the sidebar to check manually. When a new version is available, read its notes and click **下载并安装** to download, verify and install it. The app restarts after installation. Installation is blocked while a Rime configuration update is running.

![Application updater with current version, prerelease preference and check result](assets/img/appUpdate.png)

This screenshot shows the real state with no available update; it does not simulate a release or download progress.

- Stable installations default to stable releases; prerelease installations default to including prereleases on first use. Toggle **接收测试版** to change this preference.
- **更新源** defaults to **自动** (Auto). The app tries GitHub first and falls back to CNB if GitHub rate-limits requests or cannot be reached. Selecting **GitHub** or **CNB 镜像** pins both checks and downloads to that source. The choice is saved locally.
- CNB works without a GitHub connection or a CNB account. Newly published releases may take a little longer to appear on the mirror. Both sources use the same signing key. Signature failures stop installation.
- Only releases with updater manifests are considered, excluding older Go packages.
- Network failures do not block other functionality; retry the check later.
- Older versions without updater support need one manual installation. The standalone CLI must still be updated manually.
- On macOS, run the app from Applications, not from a read-only DMG.

## Development

Requirements: Node.js 20.19+ (or 22.12+), stable Rust, and the platform dependencies for Tauri 2. Frontend code is in `src/`; the shared update core is in `src-tauri/src/rime_core.rs`.

```bash
npm ci
npm run dev
```

Build locally without an updater signing key:

```bash
npm run build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

Run the CLI:

```bash
cargo run --manifest-path src-tauri/Cargo.toml --features cli --bin oh-my-rime-cli
```

Validation:

```bash
npm run typecheck
npm run build:web
npm run test:release
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --features cli
```

## Publishing

Run `npm ci` to install the development dependencies. Then run `npm run bump <version>` to synchronize the npm, Tauri and Cargo versions. For example, after `npm run bump 4.1.0-rc.1`, commit the changes and push the matching `v4.1.0-rc.1` tag.

GitHub Actions builds the installers and CLI, signs updater packages, generates `latest.json`, and verifies the uploaded packages before publishing. Configure the `TAURI_SIGNING_PRIVATE_KEY` repository Secret; encrypted keys also require their password. Never commit the private key, and retain the same signing key for future updates.

After a successful GitHub release, Actions mirrors its tag to CNB. The `.cnb.yml` pipeline downloads and verifies the same installers, CLI files and signatures before publishing them on CNB. The desktop updater can use either source.

See the [signed release guide](GUI_README.md#发布签名更新) for details.

## Contributing and license

MIT License. Issues and pull requests are welcome.

## Support

- [Mintimate's Blog](https://www.mintimate.cn)
- [Support on Afdian](https://afdian.net/a/mintimate)
- [Bilibili](https://space.bilibili.com/355567627)
- [YouTube](https://www.youtube.com/channel/UCI7LLdUGNzkcKOE7grAqCoA)
