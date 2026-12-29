# AGENTS.md

本文件面向在本仓库协作的 AI Agent 与开发者，说明项目架构、构建测试命令及发版约束。

## 项目概览

**Oh My Rime · OMR** 是 [薄荷输入法 Oh-my-rime](https://github.com/Mintimate/oh-my-rime) 的跨平台配置维护工具，使用 **Tauri 2 + React 18 + TypeScript + Vite + Rust** 构建。

- 桌面 GUI 与独立 CLI 共用同一个 Rust 更新核心（`src-tauri/src/rime_core.rs`）。
- 桌面安装包仅包含 GUI 可执行文件；独立 CLI 通过 Cargo feature `cli` 单独编译（`--features cli --bin oh-my-rime-cli`）。

## 目录结构

- `src/`：前端 React + TypeScript 源码（`AppUpdate.tsx`、`ProjectLinks.tsx`、`styles.css` 等）
- `src-tauri/src/`：Rust 后端与核心逻辑
  - `rime_core.rs`：共享的 Rime 目录检测、下载、备份/回滚、保护文件与解压核心
  - `app_update.rs`：应用自动更新渠道（正式版 / 测试版 SemVer 筛选与签名校验）
  - `bin/oh-my-rime-cli.rs`：独立交互式 CLI 入口（需 `--features cli`）
- `src-tauri/tauri.conf.json`：Tauri 应用、打包目标与 updater 公钥配置
- `script/bump-version.mjs`：统一同步所有版本文件的脚本
- `.github/workflows/`：
  - `test-build.yml`：PR / 主分支测试与 CLI 构建检查
  - `release.yml`：打 tag（`v*`）后的全平台构建、签名、验签与发布流程
  - `finalize-release.yml`：从已有草稿恢复校验并完成发布
  - `mirror-to-cnb.yml`：将源码与已发布 tag 同步至 CNB
- `.github/scripts/`：版本校验、更新清单生成与验签脚本及 `node:test` 单元测试
- `.cnb/` 与 `.cnb.yml`：CNB 镜像流水线，拉取 GitHub Release 产物并校验后发布到 CNB Release
- `docs/release-notes/`：按 tag 命名的发布说明（如 `v4.0.3.md`）

## 常用开发与验证命令

提交修改前建议运行以下检查（与 `.github/workflows/test-build.yml` 对齐）：

```bash
npm ci
npm run typecheck
npm run build:web
npm run test:release
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --features cli
```

其他常用命令：

```bash
# 启动桌面端开发模式
npm run dev

# 本地测试打包（无需 updater 私钥）
npm run build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'

# 运行独立 CLI
cargo run --manifest-path src-tauri/Cargo.toml --features cli --bin oh-my-rime-cli

# 同步版本号（不带 v 前缀，支持 SemVer 预发布如 4.1.0-rc.1）
npm run bump 4.1.0-rc.1
```

## 关键架构与发版约定

1. **Windows 仅打包 NSIS（`-setup.exe`），不打包 MSI**
   - Windows Installer（MSI）的 `ProductVersion` 仅支持三段纯数字且升级要求严格递增，与 SemVer 预发布版本（`-rc.x`）冲突，容易导致内外版本号漂移。
   - 因此 `src-tauri/tauri.conf.json` 与 `.github/workflows/release.yml` 仅保留 `nsis`，**不要重新引入 `msi` 或 `bundle.windows.wix.version`**。

2. **Linux AppImage Wayland/EGL 兼容性**
   - `@tauri-apps/cli` 需保持 `>= 2.12.6`（包含新版 `linuxdeploy` / `linuxdeploy-plugin-gtk`），确保不将 `libwayland-client.so*` 打入 AppImage。
   - `release.yml` 中保留了 `--appimage-extract` 校验步骤，防止回归。

3. **版本文件一致性**
   - 严禁只手改单个文件的版本号，必须使用 `npm run bump <version>` 同步更新以下 5 处：
     - `package.json`
     - `package-lock.json`
     - `src-tauri/tauri.conf.json`
     - `src-tauri/Cargo.toml`
     - `src-tauri/Cargo.lock`
   - CI 通过 `.github/scripts/check-release-version.mjs` 强制校验 tag 与上述版本一致。

4. **发布产物清单与 CNB 镜像同步（共 28 个产物）**
   - 每次发布包含 10 个更新安装包（macOS arm64/x64 `.app.tar.gz`、Windows x64 `-setup.exe`、Linux x64 `.AppImage`/`.deb`/`.rpm`/`.pkg.tar.zst`、Linux arm64 `.AppImage`/`.deb`/`.rpm`）+ 10 个对应 `.sig` + 2 个 macOS `.dmg` + 5 个独立 CLI + `latest.json`。
   - Arch Linux GUI 通过 `--no-bundle --features pacman` 单独编译，由 `.github/scripts/build-pacman.sh` 打包。其 Tauri 签名使用 `.pkg.tar.zst.tauri.sig` 后缀，避免与 pacman 的 OpenPGP 签名文件同名。
   - 如增减打包产物，必须同步更新：
     - `.github/workflows/release.yml`（`required_assets`）
     - `.github/scripts/generate-updater-manifest.mjs`（`TARGETS`）
     - `.cnb/scripts/mirror-manifest.mjs`（`expectedReleaseAssets`）
     - `.github/scripts/*.test.mjs`

5. **签名密钥与安全**
   - `TAURI_SIGNING_PRIVATE_KEY` 仅配置在 GitHub Actions Secrets，绝不可提交到仓库。
   - 不可随意更改 `src-tauri/tauri.conf.json` 中的 `plugins.updater.pubkey`，否则已安装客户端将无法验证后续更新。
   - macOS 使用 ad-hoc 签名（`signingIdentity: "-"`），与 updater 签名相互独立。

6. **双端仓库与提交规范**
   - GitHub（`Mintimate/oh-my-rime-cli`）是 CI 构建与自动更新源，CNB（`Mintimate/rime/oh-my-rime-cli`）负责源码与 Release 镜像。
   - Git commit message 采用 Conventional Commits 风格，使用简洁英文（如 `feat:`、`fix:`、`ci:`、`docs:`、`style:`、`release: prepare vX.Y.Z`）。
