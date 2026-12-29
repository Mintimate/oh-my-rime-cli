use semver::Version;
use serde::{Deserialize, Serialize};
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[cfg(any(target_os = "linux", all(test, unix)))]
mod linux;
mod source;
use source::UpdateSource;

const UPDATE_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const UPDATE_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, Deserialize)]
struct ReleaseAsset {
    name: String,
}

#[derive(Debug, Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<ReleaseAsset>,
}

// Old Go releases have no updater manifest. Never offer them to the Rust app.
fn select_release(releases: &[Release], include_prerelease: bool) -> Option<(&Release, Version)> {
    releases
        .iter()
        .filter(|release| {
            !release.draft
                && release
                    .assets
                    .iter()
                    .filter(|asset| asset.name == "latest.json")
                    .count()
                    == 1
        })
        .filter_map(|release| {
            let version = Version::parse(release.tag_name.strip_prefix('v')?).ok()?;
            if !include_prerelease && (release.prerelease || !version.pre.is_empty()) {
                return None;
            }
            Some((release, version))
        })
        .max_by(|a, b| a.1.cmp(&b.1))
}

struct PendingUpdate {
    update: Update,
    mirror: Option<reqwest::Url>,
}

pub struct AppUpdateState {
    pending: Mutex<Option<PendingUpdate>>,
    pub task_gate: tokio::sync::Mutex<()>,
    operation_gate: tokio::sync::Mutex<()>,
}

impl Default for AppUpdateState {
    fn default() -> Self {
        Self {
            pending: Mutex::new(None),
            task_gate: tokio::sync::Mutex::new(()),
            operation_gate: tokio::sync::Mutex::new(()),
        }
    }
}

impl AppUpdateState {
    fn clear_pending(&self) -> Result<(), String> {
        *self
            .pending
            .lock()
            .map_err(|error| format!("更新状态锁已失效: {error}"))? = None;
        Ok(())
    }

    fn store_pending(&self, update: PendingUpdate) -> Result<(), String> {
        *self
            .pending
            .lock()
            .map_err(|error| format!("更新状态锁已失效: {error}"))? = Some(update);
        Ok(())
    }

    fn take_pending(&self) -> Result<PendingUpdate, String> {
        self.pending
            .lock()
            .map_err(|error| format!("更新状态锁已失效: {error}"))?
            .take()
            .ok_or_else(|| "没有待安装的 Oh My Rime 更新，请先检查更新".to_string())
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AppUpdateStatus {
    Unsupported,
    UpToDate,
    NoRelease,
    Available,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateCheckResult {
    pub status: AppUpdateStatus,
    pub source: Option<UpdateSource>,
    pub current_version: String,
    pub version: Option<String>,
    pub body: Option<String>,
    pub date: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
enum AppUpdateEvent {
    SwitchedToCnb,
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
}

fn result(status: AppUpdateStatus, reason: Option<String>) -> AppUpdateCheckResult {
    AppUpdateCheckResult {
        status,
        source: None,
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        version: None,
        body: None,
        date: None,
        reason,
    }
}

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    state: State<'_, AppUpdateState>,
    include_prerelease: bool,
    source: Option<UpdateSource>,
) -> Result<AppUpdateCheckResult, String> {
    let _guard = state.operation_gate.lock().await;
    state.clear_pending()?;

    if tauri::is_dev() {
        return Ok(result(AppUpdateStatus::Unsupported, None));
    }

    #[cfg(any(target_os = "linux", all(test, unix)))]
    let target = match linux::Package::current_target() {
        Ok(target) => target,
        Err(reason) => return Ok(result(AppUpdateStatus::Unsupported, Some(reason))),
    };

    let current = Version::parse(env!("CARGO_PKG_VERSION")).expect("valid package version");
    let (provider, version) = source::discover(source, |provider| {
        provider.lookup(&current, include_prerelease, source.is_none())
    })
    .await?;
    let Some(version) = version else {
        return Ok(AppUpdateCheckResult {
            source: Some(provider),
            ..result(AppUpdateStatus::NoRelease, None)
        });
    };
    if version <= current {
        return Ok(AppUpdateCheckResult {
            source: Some(provider),
            ..result(AppUpdateStatus::UpToDate, None)
        });
    }

    // Pin both manifests to the selected version, even during mirror sync.
    let providers = source::manifest_sources(source, provider);
    let endpoints = providers.iter().map(|p| p.manifest(&version)).collect();
    let builder = app.updater_builder();
    #[cfg(any(target_os = "linux", all(test, unix)))]
    let builder = match target {
        Some(target) => builder.target(target),
        None => builder,
    };
    let updater = builder
        .configure_client(|client| client.connect_timeout(Duration::from_secs(10)))
        .endpoints(endpoints)
        .and_then(|builder| builder.timeout(UPDATE_CHECK_TIMEOUT).build())
        .map_err(|err| format!("无法初始化更新检查：{err}"))?;
    let mut update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return Err("更新清单与发布版本不一致，请重新检查".into()),
        Err(_) => {
            return Ok(result(
                AppUpdateStatus::Error,
                Some("未能获取当前平台的更新清单。请切换更新源或稍后重试。".into()),
            ))
        }
    };
    if update.version != version.to_string() {
        return Err("更新清单版本与发布标签不一致".into());
    }

    let (actual, mirror) = source::package_urls(providers, &version, &update.download_url)?;
    update.timeout = Some(UPDATE_DOWNLOAD_TIMEOUT);

    let check_result = AppUpdateCheckResult {
        status: AppUpdateStatus::Available,
        source: Some(actual),
        current_version: update.current_version.clone(),
        version: Some(update.version.clone()),
        body: update.body.clone(),
        date: update.date.as_ref().map(ToString::to_string),
        reason: None,
    };
    state.store_pending(PendingUpdate { update, mirror })?;
    Ok(check_result)
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    state: State<'_, AppUpdateState>,
) -> Result<bool, String> {
    let _guard = state.operation_gate.lock().await;
    let _task = state
        .task_gate
        .try_lock()
        .map_err(|_| "正在更新 Rime 配置，请等待任务完成后再安装应用更新".to_string())?;
    let mut pending = state.take_pending()?;
    let bytes = loop {
        match download(&app, &pending.update).await {
            Ok(bytes) => break bytes,
            Err(error) => {
                // Reuse the same version, platform and signature. Verification
                // errors and installation failures never trigger another attempt.
                if source::can_retry_download(&error) {
                    if let Some(url) = pending.mirror.take() {
                        pending.update.download_url = url;
                        let _ = app.emit("app-update-event", AppUpdateEvent::SwitchedToCnb);
                        continue;
                    }
                }
                state.store_pending(pending)?;
                return Err(if source::can_retry_download(&error) {
                    "下载更新包失败，请检查网络或切换更新源。".into()
                } else {
                    format!("更新包验证失败：{error}")
                });
            }
        }
    };

    // Tauri verifies the original updater signature before returning the bytes.
    if let Err(error) = install_verified(&pending.update, bytes).await {
        state.store_pending(pending)?;
        return Err(error);
    }
    app.request_restart();
    Ok(true)
}

async fn download(app: &AppHandle, update: &Update) -> tauri_plugin_updater::Result<Vec<u8>> {
    let mut started = false;
    update
        .download(
            |chunk_length, content_length| {
                if !started {
                    let _ = app.emit(
                        "app-update-event",
                        AppUpdateEvent::Started { content_length },
                    );
                    started = true;
                }
                let _ = app.emit(
                    "app-update-event",
                    AppUpdateEvent::Progress { chunk_length },
                );
            },
            || {
                let _ = app.emit("app-update-event", AppUpdateEvent::Finished);
            },
        )
        .await
}

async fn install_verified(update: &Update, bytes: Vec<u8>) -> Result<(), String> {
    // Use the target selected at check time, even if available tools change.
    #[cfg(any(target_os = "linux", all(test, unix)))]
    if let Some(package) = linux::Package::for_target(&update.target) {
        return tauri::async_runtime::spawn_blocking(move || package.install(&bytes))
            .await
            .map_err(|error| format!("安装任务异常：{error}"))?;
    }
    update.install(bytes).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, prerelease: bool, draft: bool, manifest: bool) -> Release {
        Release {
            tag_name: tag.into(),
            prerelease,
            draft,
            assets: if manifest {
                vec![ReleaseAsset {
                    name: "latest.json".into(),
                }]
            } else {
                vec![]
            },
        }
    }

    #[test]
    fn ignores_old_go_releases_and_incomplete_drafts() {
        let releases = vec![
            release("v3.0.0", false, false, false),
            release("v4.0.0", false, true, true),
        ];
        assert!(select_release(&releases, true).is_none());
    }

    #[test]
    fn stable_channel_excludes_all_prereleases() {
        let releases = vec![
            release("v2.2.0-test.1", true, false, true),
            release("v2.3.0-test.1", false, false, true),
            release("v2.4.0", true, false, true),
            release("v2.1.1", false, false, true),
        ];
        assert_eq!(
            select_release(&releases, false).unwrap().0.tag_name,
            "v2.1.1"
        );
    }

    #[test]
    fn preview_channel_uses_semver_not_publication_order() {
        let releases = vec![
            release("v2.2.0-test.2", true, false, true),
            release("v2.1.9", false, false, true),
            release("v2.2.0-test.10", true, false, true),
        ];
        assert_eq!(
            select_release(&releases, true).unwrap().0.tag_name,
            "v2.2.0-test.10"
        );
    }

    #[test]
    fn stable_release_supersedes_its_preview() {
        let releases = vec![
            release("v2.2.0-test.10", true, false, true),
            release("v2.2.0", false, false, true),
        ];
        assert_eq!(
            select_release(&releases, true).unwrap().0.tag_name,
            "v2.2.0"
        );
    }

    #[test]
    fn rejects_invalid_tags_and_duplicate_manifests() {
        let mut duplicate = release("v2.2.0", false, false, true);
        duplicate.assets.push(ReleaseAsset {
            name: "latest.json".into(),
        });
        let releases = vec![release("../../other", false, false, true), duplicate];
        assert!(select_release(&releases, true).is_none());
    }
}
