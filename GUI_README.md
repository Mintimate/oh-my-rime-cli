# Oh My Rime 桌面端使用说明

当前桌面端使用 Tauri 2 + React + TypeScript + Rust 构建。

## 功能

- 更新薄荷方案
- 更新万象模型
- 只读检测已部署方案的模型配置、用户目录中的模型文件和薄荷 `/mx` 自检入口
- 按需安装输入统计扩展，按方案查看分时报告和每日汇总
- 更新万象词库
- 使用自定义 `.zip` 或 `.gram` 链接
- 选择 macOS、Linux、Windows 的 Rime 配置目录
- 更新前自动创建备份
- 更新失败时尝试恢复备份
- 实时进度与运行日志
- 亮色、跟随系统、暗色主题
- 应用更新检查、下载进度与签名校验

## 开发

```bash
npm install
npm run dev
```

## 构建

```bash
npm run build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

macOS 上只验证应用 Bundle：

```bash
npx tauri build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

GUI 安装包只包含桌面程序；独立 CLI 通过 `cli` Cargo feature 单独构建。macOS 已在 `src-tauri/tauri.conf.json` 中默认配置 ad-hoc 签名（`bundle.macOS.signingIdentity: "-"`），本地打包和 CI 使用相同方式，macOS ad-hoc 签名无需证书；生成自动更新产物时还需提供独立的更新私钥：

```bash
TAURI_SIGNING_PRIVATE_KEY="/path/to/updater.key" npm run build -- --bundles app,dmg
```

ad-hoc 签名不包含 Apple 公证。首次打开下载的应用时，如提示“Apple 无法验证”，请确认来源后到“系统设置 → 隐私与安全 → 仍要打开”确认，按系统提示输入 Mac 登录密码或使用触控 ID。具体提示取决于 macOS 版本和安全策略。

构建后可检查应用签名；签名后不要再修改 Bundle 内容：

```bash
codesign --verify --deep --strict --verbose=2 "src-tauri/target/release/bundle/macos/Oh My Rime.app"
codesign --display --verbose=4 "src-tauri/target/release/bundle/macos/Oh My Rime.app"
```

验证应成功，默认签名信息应包含 `Signature=adhoc`。交叉编译时需在 `target/` 后加入对应的 target triple。应用自动更新所用的 `TAURI_SIGNING_PRIVATE_KEY` 需要单独配置，与这里的 macOS 签名不同，不能代替 Developer ID 签名和 Apple 公证。

### Linux ARM64 构建

在 fork 的默认分支合入工作流后，可从 **Actions → Test Build → Run workflow** 手动构建。下载 `linux-arm64-test` 获取 CLI 和未签名的桌面测试包，无需发布私钥。解压后用 `chmod +x` 为 CLI 和 AppImage 恢复执行权限。

在 ARM64 Ubuntu 22.04 上安装 Rust stable、Node.js 22.12+ 及下列依赖后，可以在仓库根目录原生构建。GitHub Actions 使用 `ubuntu-22.04-arm`。CLI 与桌面端共用 Cargo 依赖，单独编译 CLI 时也需要 GTK 和 WebKitGTK 开发包。

```bash
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libssl-dev libgtk-3-dev libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils
cargo build --locked --manifest-path src-tauri/Cargo.toml --release --features cli --bin oh-my-rime-cli
npm ci
npm run build -- --bundles deb,rpm,appimage --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

可执行文件位于 `src-tauri/target/release/`，桌面安装包位于其 `bundle/` 子目录。发布文件名使用 `arm64`，更新清单使用 `linux-aarch64` 及各安装格式对应的键。Arch Linux 包仅提供 x64 版本。

### Arch Linux 打包

在 x86_64 Linux 上安装 Docker 和 Tauri 构建依赖后，在仓库根目录执行以下命令。

```bash
npm run tauri -- build --no-bundle --features pacman
bash .github/scripts/build-pacman.sh "$(node -p 'require("./package.json").version')" src-tauri/target/release/oh-my-rime dist/arch
```

`pacman` feature 让未经过 Tauri 打包器的 GUI 选择 `linux-x86_64-pacman` 更新项。构建脚本用隔离的 Arch 容器运行 `makepkg`，保留桌面入口和图标。候选版 `4.1.0-rc.1` 的 Pacman 版本为 `4.1.0pre.rc.1-1`，低于正式版 `4.1.0-1`。应用和更新清单仍使用原始 SemVer。

## 更新流程

1. 选择 Rime 目标目录。
2. 选择方案、模型、词库或自定义资源。
3. 程序先下载到临时文件。
4. 下载完成后创建目标目录备份。
5. 执行安全解压或模型替换。
6. 失败时尝试恢复备份。
7. 成功后重新部署 Rime 配置。

## CLI

GUI 和 CLI 共用同一个 Rust 更新核心：

```bash
cargo run --manifest-path src-tauri/Cargo.toml --features cli --bin oh-my-rime-cli
```

### 模型检测

在左侧「模型检测」中切换用户目录，或在 CLI 菜单选择 `6`，展开方案即可查看关联的模型文件与排查建议。此处仅核对已部署配置与本地文件头，模型是否实际生效仍需在输入法中验证。

重新部署后，切换至标有 `/mx` 的薄荷全拼或双拼方案，在中文状态下直接输入 `/mx` 即可自检：若候选框提示「语言模型已生效」，说明模型已正常参与造句，按 `Esc` 即可取消输入。薄荷五笔等形码方案默认未内置此功能；第三方方案请参考对应文档确认。

指定目录检测并输出 JSON 报告的示例

```bash
oh-my-rime-cli --check-model ~/.local/share/fcitx5/rime --json
```

Web 预览可以读取与 `index.html` 同目录的 `model-check.json`。将上面的输出保存到本地预览目录，访问 `/#models` 即可。浏览器的「刷新报告」只会重新读取该文件。报告含本地方案和模型名称，请勿将其提交到仓库或放入发布包。

### 输入统计

打开「输入统计」或选择 CLI 菜单 `7`。默认关闭，只有选中方案并确认安装后才写入 Lua 和方案补丁。安装、升级脚本和卸载后请重新部署 Rime。详见[启用方式与统计范围](README.md#输入统计可选)。

桌面端可以按方案查看最近 6、12、24 小时或近 7、30 天的统计。点「分享」选择配色和卡片内容，可隐藏方案名称、热力图和长期里程碑。确认预览后点「保存 PNG 图片」。「导出全部 JSON」会保存全部方案的分时计数和最多 365 天的每日汇总，图表筛选不会隐藏其中的方案或每日历史。展开「统计原理与本机缓存」可查看缓存目录和大小。暂停会保留统计，清理缓存会重置所选用户目录中所有方案的计数，保持开启或暂停状态，无需重新部署。

点「管理方案」可添加或移除统计方案。**确认移除会永久删除被移除方案的分钟计数和每日历史**，其余方案保留原有记录。若统计补丁被删除，点「修复补丁」可按当前列表补回。更改方案或修复补丁后请重新部署 Rime。若提示方案已被其他操作更改，请刷新并重新核对。

独立 CLI 可运行 `oh-my-rime-cli --stats --help` 查看完整用法。将桌面端导出的报告或 `--stats <目录> --json` 的输出保存为本地预览目录中的 `input-statistics.json`，访问 `/#stats` 检查只读报告。报告包含本机缓存路径、方案名称、分时计数和每日汇总，请勿将它放进公开目录或发布包。

## 应用自动更新

桌面端启动后自动检查新版本，左下角的“检查应用更新”可手动检查。发现更新后可以查看版本说明，点击“下载并安装”；应用会验证签名，安装成功后重新启动。Rime 配置更新进行中不能安装应用更新，失败时可重试。

- 默认接收正式版；测试版安装包首次运行默认接收测试版。可以在更新窗口切换“接收测试版”，选择会保存在本机。
- 「更新源」和「接收测试版」分别保存在本机。切换任一选项后会重新检查。开发模式不安装更新。
- **自动** 模式优先使用 GitHub。GitHub 版本查询被限流或连接失败时，自动改用 CNB。已选定版本后，清单和下载的备用地址会锁定在同一个版本。安装包下载遇到网络错误时可从 CNB 重试一次，沿用原签名，验签或安装失败时停止。
- **GitHub** 模式只使用 GitHub 的发布渠道，从最近 100 个 Release 中选择带 `latest.json` 的版本，按 SemVer 比较版本号。
- **CNB 镜像** 模式独立读取[正式版清单](https://cnb.cool/Mintimate/rime/oh-my-rime-cli/-/releases/latest/download/latest.json)，无需登录。开启测试版后还会读取 CNB 公开的 Git 标签，按 SemVer 从新到旧核对至多 5 个更新的候选标签，跳过尚未发布清单的版本。检查和下载均不依赖 GitHub API。
- 联网验签测试可通过 `cargo test --manifest-path src-tauri/Cargo.toml --lib public_cnb_download_and_verify -- --ignored --nocapture` 单独运行。它会下载当前平台的更新包并在内存中验签，不执行安装。
- macOS 建议从 DMG 拖到“应用程序”后运行，不要直接在只读 DMG 中安装更新。
- Linux 按安装格式选择更新包。RPM 在有 DNF 的系统上使用 DNF，Arch 包使用 pacman。两者均在 Tauri 验签后通过 `pkexec` 请求一次系统授权。取消、权限不足或本地包策略拒绝时，应用会显示错误并停止安装。AppImage、deb 和没有 DNF 的 RPM 系统继续使用 Tauri 安装流程。
- Tauri 的 `.sig` 供应用验签使用。若管理员要求本地包具有可信的 OpenPGP 签名，原生包管理器仍可能拒绝安装。此时可选用 AppImage。
- 独立 CLI 不自动更新。没有更新功能的旧桌面版本需要先手动安装一次新版本。

## 发布签名更新

1. 在对应发布线上最近一次发版的提交基础上，运行 `npm ci` 安装开发依赖，再用 `npm run bump 4.1.0-rc.1` 同步 npm、Tauri 和 Cargo 版本。提交后推送匹配的 `v4.1.0-rc.1` 标签。正式版同理。
2. GitHub Actions 需要仓库 Secret `TAURI_SIGNING_PRIVATE_KEY`（私钥文件内容）；如果私钥加密，还需 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。公钥在 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey` 中。
3. CI 构建各平台安装包及 `.sig`，统一生成 `latest.json`，使用嵌入的公钥验证上传产物，全部通过后才公开 Release。任何签名缺失或验证失败均保留草稿，不能进入自动更新渠道。

私钥不可提交到仓库，必须安全备份并在后续版本继续使用；随意更换公钥会使已安装版本无法验证新更新。macOS ad-hoc 签名与 updater 签名是两套独立机制。

本地只检查 UI 和应用 Bundle 时使用上面的 `createUpdaterArtifacts: false` 覆盖配置；正式发布始终启用更新产物和签名。

## CNB 产物镜像

- GitHub 为源码及安装包构建来源。合并到 `main` 后，`同步到 CNB` 工作流把源码同步到 `Mintimate/rime/oh-my-rime-cli`。
- `Release` 工作流成功公开版本后，再同步该版本标签，触发 CNB 的 `.cnb.yml`。
- CNB 拉取 28 个产物（12 个安装包、5 个 CLI、10 个签名及更新清单），再次验签，改写清单下载地址，上传齐全后才公开 CNB Release。
- GitHub 仓库需要 `CNB_GIT_PASSWORD` Actions Secret。CNB 构建使用平台提供的 `CNB_TOKEN` 上传附件，不需要复制 updater 私钥。
- 同步采用普通推送，遇到 CNB 分支分叉或同名标签冲突会失败，不会强制覆盖历史。
- 附件上传后逐个通过下载接口验证 SHA-256，包括 `latest.json`；不依赖 Release 汇总接口的附件列表。短暂不可见会有限重试，校验失败仍保留草稿。
- 如果镜像脚本在发布后修复，应在 CNB 选择 **main → 手动运行（web_trigger）**：使用 main 的新脚本恢复 `tauri.conf.json` 中当前版本的镜像，不修改公开标签。直接重跑旧标签仍会使用旧脚本。
- 恢复历史版本时，草稿校验和 CNB 镜像按标签选择产物清单。v4.0.4 和此前已有的 v4.0.x 标签各校验原有的 21 个附件。新版本和新候选版均须包含 Linux ARM64 的两个构建任务和全部 28 个附件，缺少产物时不会自动降级。
- CNB 镜像更新清单保留原签名，仅替换下载 URL。两种更新源使用同一公钥。
