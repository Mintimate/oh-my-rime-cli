<div align="center">

<img src="./src-tauri/icons/128x128@2x.png" alt="Oh My Rime" width="128" height="128" />

<h1>Oh My Rime · OMR</h1>

<p>用于更新和维护薄荷输入法 Oh-my-rime 配置的跨平台桌面工具与独立 CLI。</p>

<p>
  <strong><a href="https://www.mintimate.cc">官方网站</a></strong> ·
  <strong><a href="https://github.com/Mintimate/oh-my-rime-cli/releases">GitHub 下载</a></strong> ·
  <strong><a href="https://cnb.cool/Mintimate/rime/oh-my-rime-cli/-/releases">CNB 镜像</a></strong> ·
  <strong><a href="GUI_README.md">使用与发布说明</a></strong> ·
  <strong><a href="README_en.md">English</a></strong>
</p>

<p>
  <a href="#界面演示">界面演示</a> ·
  <a href="#功能">功能</a> ·
  <a href="#下载与安装">下载与安装</a> ·
  <a href="#更新-rime-配置">更新 Rime 配置</a> ·
  <a href="#更新-omr-应用">更新 OMR 应用</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="#发布版本">发布版本</a>
</p>

</div>

本项目是 [薄荷输入法 Oh-my-rime](https://github.com/Mintimate/oh-my-rime) 的配套配置维护工具，支持 macOS、Windows 和 Linux，同时提供图形化桌面端与独立 CLI。程序会自动检测平台对应的 Rime 配置目录，支持一键更新薄荷方案、万象模型、万象词库及自定义资源，并在覆盖前自动备份且保留 `*.custom.yaml` 等受保护文件。v4.0.0 起采用 Tauri 2 + React + TypeScript + Rust 重构，桌面端内置签名自动更新；旧版 Go/Wails 用户需手动安装一次新版后即可使用自动更新。

## 界面演示

以下为 macOS 原始分辨率实机截图（2240 × 1520，无损 PNG）。主界面支持亮色、跟随系统和暗色模式，截图随文档页面主题切换。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/img/usingAppDark.png">
  <source media="(prefers-color-scheme: light)" srcset="assets/img/usingApp.png">
  <img alt="OMR 桌面端：方案更新、目标目录、任务进度与三段式主题切换" src="assets/img/usingApp.png">
</picture>

[查看亮色界面](assets/img/usingApp.png) · [查看暗色界面](assets/img/usingAppDark.png)

## 功能

- 更新薄荷方案、万象模型和万象词库，也支持自定义 `.zip`、`.gram` 资源链接。
- 自动检测平台并提供 Rime 目录预设，支持手动选择目录。
- 「模型检测」逐个检查已部署方案的模型配置、文件头和薄荷 `/mx` 自检入口，只读操作。
- 「输入统计」可选开启，按方案查看最近 24 小时的输入明细和最多 365 天的每日汇总。默认不安装扩展。
- 下载到临时目录后再备份和更新，失败时尝试恢复；主方案更新保留 `*.custom.yaml`。
- 显示任务进度和本次会话日志，支持复制日志。
- 亮色 / 跟随系统 / 暗色三段式切换，保存外观偏好。
- 自动检查应用新版本，查看更新说明，下载、验签、安装并重启；可选择接收测试版。
- GUI 与独立 CLI 共用 Rust 更新核心；不上传用户配置，不包含遥测。

## 下载与安装

在 [Releases](https://github.com/Mintimate/oh-my-rime-cli/releases) 中选择对应平台和架构。下面是 Rust 版产物命名；测试版本标记为 **Pre-release**。

| 平台 | 桌面安装包 | 独立 CLI |
| --- | --- | --- |
| macOS Apple Silicon | `Oh-My-Rime_<版本>_macOS_arm64.dmg` | `cli-macos-arm64` |
| macOS Intel | `Oh-My-Rime_<版本>_macOS_x64.dmg` | `cli-macos-x64` |
| Windows x64 | `Oh-My-Rime_<版本>_Windows_x64-setup.exe` | `cli-windows-x64.exe` |
| Linux x64 | `.AppImage`、`.deb`、`.rpm` 或 `.pkg.tar.zst` | `cli-linux-x64` |
| Linux ARM64 | `.AppImage`、`.deb` 或 `.rpm` | `cli-linux-arm64` |

`.app.tar.gz`、`.sig` 和 `latest.json` 供应用自动更新使用；macOS 手动安装请选择 DMG。

### Fedora 与 Arch Linux

从 Release 下载对应的桌面安装包，在下载目录运行下列命令之一。将 `<版本>` 替换为文件名中的实际版本。

```bash
# Fedora（ARM64 请将 x64 换成 arm64）
sudo dnf install './Oh-My-Rime_<版本>_Linux_x64.rpm'

# Arch Linux / Manjaro
sudo pacman -U './Oh-My-Rime_<版本>_Linux_x64.pkg.tar.zst'
```

Fedora 45 用户从 v4.0.3 或更早版本升级时，请先用 DNF 手动安装一次包含修复的版本。后续应用内更新会先验证 Tauri 签名，再调用 DNF 安装本地包，保留系统的签名校验策略。

Arch 包可通过「检查应用更新」或再次运行 `pacman -U` 升级。手动安装只需下载 `.pkg.tar.zst`，对应的 `.tauri.sig` 供应用内更新验签使用。

### macOS 首次打开

安装包采用 ad-hoc 签名，尚未使用 Developer ID 证书或通过 Apple 公证。

1. 将 `Oh My Rime.app` 拖入“应用程序”文件夹，再尝试打开。
2. 如提示无法验证开发者，确认下载来源后，在 **系统设置 → 隐私与安全 → 仍要打开** 中确认，按系统提示输入 Mac 登录密码或使用触控 ID。

具体提示取决于 macOS 版本和安全策略。若提示“已损坏”，请重新下载并检查签名。参见 [Apple 官方说明](https://support.apple.com/zh-cn/102445) 和 [签名检查命令](GUI_README.md#构建)。

Windows 安装包目前未配置代码签名，请从本项目 Releases 下载并核对来源后再运行。

## 更新 Rime 配置

1. 在“方案更新”页选择或填写 Rime 配置目录。
2. 选择薄荷方案、万象模型或万象词库；自定义资源需先填写下载链接。
3. 查看任务进度，必要时打开“运行日志”查看详细信息。
4. 更新成功后，使用对应输入法的“重新部署”功能使更改生效。

平台目录预设：

- Windows：优先读取 `HKEY_CURRENT_USER\Software\Rime\Weasel` 的 `RimeUserDir`，失败后回退到 `%APPDATA%\Rime`。
- macOS：鼠须管、小企鹅 Fcitx5。
- Linux：iBus、Fcitx5、Fcitx5 Flatpak。

### 检查语言模型

在「模型检测」中选择 Rime 用户目录，展开输入方案查看检测依据。工具按 `build/default.yaml` 的方案列表读取已部署的 `grammar/language`，核对用户目录中对应的 `.gram` 文件。修改补丁后请重新部署，再点「重新检测」。模型放在共享目录时，需在输入法中另行确认。

「已配置」仅代表部署配置与本地模型文件头校验通过。重新部署后，可切换至标有 `/mx` 的薄荷全拼或双拼方案，在中文状态下直接输入 `/mx` 自检：若候选框提示「语言模型已生效」，说明模型已正常参与造句，按 `Esc` 即可取消输入。薄荷五笔等形码方案默认未内置此功能；第三方方案请参考对应文档确认。详见[薄荷语言模型配置指南](https://www.mintimate.cc/zh/guide/languageModel.html)。

独立 CLI 可选择菜单 `6`，也可运行 `oh-my-rime-cli --check-model <Rime 用户目录>`。追加 `--json` 可输出结构化报告。

### 输入统计（可选）

打开「输入统计」，选择 Rime 用户目录，勾选要统计的已部署方案，再点「安装并开启统计」。**重新部署 Rime** 后开始计数，OMR 关闭后仍可统计。此功能需要支持 `librime-lua` 的输入法。

使用对应方案输入后点「刷新报告」，可按方案查看最近 6、12、24 小时或近 7、30 天的统计。日统计按本地自然日计算，包含今天。展开「统计原理与本机缓存」可查看缓存位置、占用大小或清理计数。

点「分享」可预览当前时段和方案的卡片，选择配色和展示内容，再点「保存 PNG 图片」。卡片默认展示方案名称、近一年热力图和长期里程碑，分享前可分别取消勾选。图片不含缓存路径。「导出全部 JSON」和 CLI 的 `--json` 都包含本机缓存路径、全部方案的名称、分时计数和最多 365 天的每日汇总。**切换图表或缩短小时范围不会缩短 JSON 中的每日历史**，分享前请检查。

独立 CLI 可用菜单 `7`。以下以鼠须管为例，其他平台请替换目录。先用只读命令查看方案 ID，按需重复 `--schema`。

```bash
oh-my-rime-cli --stats ~/Library/Rime
oh-my-rime-cli --stats ~/Library/Rime --enable --schema rime_mint --schema double_pinyin_flypy
# 重新部署后使用所选输入方案，再查看报告
oh-my-rime-cli --stats ~/Library/Rime --hours 24 --json
```

- `--stats` 默认查询最近 24 小时，`--hours` 可选 1 至 24。省略目录时只读平台首选目录。所有管理命令都需要明确指定目录。
- 在 `--stats <目录>` 后加 `--pause` 暂停或 `--resume` 恢复。加 `--clear` 清空该目录下所有方案的计数并保持当前开关状态。这三项无需重新部署。
- 旧版用户可点「升级脚本」或运行 `oh-my-rime-cli --stats ~/Library/Rime --upgrade`，然后重新部署 Rime。升级保留分钟缓存和暂停状态，每日汇总从新版脚本生效后开始积累。旧版分钟数据可在最近 24 小时内补充显示，无法补齐更早的历史。
- 桌面端点「管理方案」增减统计方案。若只需恢复缺失的统计补丁，点「修复补丁」即可。保存后请重新部署 Rime，原来的开启或暂停状态不变。
- CLI 使用 `--configure` 指定**保存后要统计的全部方案**。例如，`oh-my-rime-cli --stats ~/Library/Rime --configure --schema rime_mint --schema double_pinyin_flypy` 会保留或启用这两个方案，并尝试修复缺失的补丁。**未列出的已开启方案会移除补丁并永久删除分钟计数和每日历史**。建议先用 `--stats <目录>` 核对当前列表，保存后重新部署 Rime。
- `--uninstall` 会清空统计并移除脚本及 OMR 追加的补丁，请再次部署。

**存储与范围。** 只有开启后才安装 `lua/omr_input_statistics.lua` 并合并对应的 `<方案 ID>.custom.yaml`。每个方案循环保存最近 1,440 分钟的计数和最多 365 天的每日汇总，不保存原文、按键或拼音，不上传。统计文件夹放在 Rime 用户目录旁，例如 `~/Library/Rime.omr-stats`，不进入 OMR 的配置备份。若上级目录由第三方云盘同步，请自行排除该文件夹。过期时段不进入报告，闲置期间旧计数可能仍在磁盘上，继续输入时会被覆盖或清理。

活跃分钟指有上屏记录的分钟。多个方案在同一分钟上屏时，小时报告只计一次。若仅剩每日汇总，无法判断活跃分钟是否重叠，报告会标明按方案合计，峰值取各方案中的最大值。

字符按 Unicode 码点计数。首选率只看可判断候选位置的单段中文选词。候选位和词源分布仅使用新版样本。第 6 位及以后表示候选序号，实际翻页取决于每页候选数。英文直通、粘贴和「以词定字」等可能绕过上屏通知。无法回溯开启前的输入，也不跟踪应用内的删除和修改。Windows 下若 Rime 用户目录路径包含中文或非 ASCII 字符且系统未开启 UTF-8 支持，Lua 标准 `io.open` 可能无法写入统计缓存。

## 更新 OMR 应用

应用启动后自动检查新版本，也可点击左下角 **检查应用更新**。发现新版本后，查看更新说明，点击 **下载并安装**；应用验证签名后安装并重新启动。Rime 配置更新进行中不能安装应用更新。

![应用更新窗口：当前版本、测试版渠道与检查结果](assets/img/appUpdate.png)

截图展示尚无可用更新的状态，未模拟新版本或下载进度。

- 正式版默认仅接收正式版；测试版首次运行默认接收测试版，可通过 **接收测试版** 切换，设置会保留。
- **更新源** 默认选「自动」，优先使用 GitHub。遇到 API 限流或连接失败时，会尝试 CNB 镜像。也可固定选择「GitHub」或「CNB 镜像」，应用会记住选择并重新检查。
- 选择「CNB 镜像」后，版本检查和安装包下载均通过 CNB 完成，无需登录。镜像同步可能稍有延迟。两种来源共用原有更新公钥，验签失败会停止安装。
- 只识别带更新清单的发布，旧 Go 版不会作为 Rust 桌面端更新。
- 网络错误不影响其他功能，可稍后重新检查。
- 没有自动更新功能的旧版本需要先手动安装一次新版；独立 CLI 仍需手动更新。
- macOS 请从“应用程序”运行，不要在只读 DMG 中安装更新。

## 本地开发

需要 Node.js 20.19+（或 22.12+）、Rust stable，以及 Tauri 2 对应的系统构建依赖。桌面端源码位于 `src/`，共享更新核心位于 `src-tauri/src/rime_core.rs`。

```bash
npm ci
npm run dev
```

无需更新私钥的本地构建：

```bash
npm run build -- --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

运行独立 CLI：

```bash
cargo run --manifest-path src-tauri/Cargo.toml --features cli --bin oh-my-rime-cli
```

检查与测试：

```bash
npm run typecheck
npm run build:web
npm run test:release
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --features cli
```

## 发布版本

运行 `npm ci` 安装开发依赖，再用 `npm run bump <版本>` 同步 npm、Tauri 和 Cargo 的版本。例如，运行 `npm run bump 4.1.0-rc.1` 后，提交改动并推送匹配的 `v4.1.0-rc.1` 标签。

GitHub Actions 会构建安装包和 CLI，签署更新产物，生成 `latest.json`，验证全部更新包后才公开 Release。仓库需配置 `TAURI_SIGNING_PRIVATE_KEY` Secret；加密私钥还需配置对应密码。私钥不得提交到仓库，后续版本须继续使用同一套签名密钥。

GitHub 发布成功后会自动同步标签到 CNB，由 `.cnb.yml` 拉取同一批安装包、CLI 和签名并创建 CNB Release。桌面端也可直接使用 CNB 镜像检查和下载更新。

完整流程见 [发布签名更新](GUI_README.md#发布签名更新)。

## 贡献与许可

使用 MIT License，欢迎提交 Issue 和 PR。

## 支持

- [Mintimate's Blog](https://www.mintimate.cn)
- [爱发电：支持创造](https://afdian.net/a/mintimate)
- [Bilibili：@Mintimate](https://space.bilibili.com/355567627)
- [YouTube：@Mintimate](https://www.youtube.com/channel/UCI7LLdUGNzkcKOE7grAqCoA)
