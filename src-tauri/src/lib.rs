mod app_update;
mod input_statistics;
mod model_check;
pub mod rime_core;

use rime_core::{Action, SystemInfo, UpdateProgress};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateResult {
    success: bool,
    error: Option<String>,
}

#[tauri::command]
fn get_system_info() -> SystemInfo {
    rime_core::system_info()
}

#[tauri::command]
fn get_default_preserve_files() -> Vec<String> {
    rime_core::default_preserve_files()
}

#[tauri::command]
async fn check_model_config(
    state: tauri::State<'_, app_update::AppUpdateState>,
    target_dir: String,
) -> Result<model_check::Report, String> {
    let _task = state
        .task_gate
        .try_lock()
        .map_err(|_| "已有任务正在执行，请稍后重新检测".to_string())?;
    tauri::async_runtime::spawn_blocking(move || model_check::inspect(&target_dir))
        .await
        .map_err(|e| format!("模型检测异常（{e}）"))?
}

#[tauri::command]
async fn input_statistics(
    state: tauri::State<'_, app_update::AppUpdateState>,
    target_dir: String,
    action: input_statistics::Action,
    schemas: Vec<String>,
    expected_schemas: Option<Vec<String>>,
    hours: Option<usize>,
) -> Result<input_statistics::Report, String> {
    let _task = state
        .task_gate
        .try_lock()
        .map_err(|_| "已有任务正在执行，请稍后重试".to_string())?;
    let hours = hours.unwrap_or(24);
    tauri::async_runtime::spawn_blocking(move || {
        if action == input_statistics::Action::Configure {
            let expected = expected_schemas.ok_or("请刷新统计报告后重新选择方案。")?;
            input_statistics::run_checked(&target_dir, action, schemas, hours, Some(&expected))
        } else {
            input_statistics::run(&target_dir, action, schemas, hours)
        }
    })
    .await
    .map_err(|e| format!("输入统计异常（{e}）"))?
}

fn save_statistics_report(
    path: &std::path::Path,
    report: &input_statistics::Report,
) -> std::io::Result<()> {
    use std::io::Write;

    let dir = path.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(&serde_json::to_vec_pretty(report)?)?;
    file.write_all(b"\n")?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

#[tauri::command]
async fn export_input_statistics(
    report: input_statistics::Report,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = rfd::FileDialog::new()
            .set_title("导出统计报告")
            .set_file_name("input-statistics.json")
            .add_filter("JSON", &["json"])
            .save_file()
        else {
            return Ok(None);
        };
        save_statistics_report(&path, &report).map_err(|e| format!("写入文件失败（{e}）"))?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| format!("导出任务异常（{e}）"))?
}

fn statistics_png(body: &tauri::ipc::InvokeBody) -> Result<Vec<u8>, String> {
    use serde::Deserialize;
    use tauri::ipc::InvokeBody;
    const LIMIT: usize = 10 * 1024 * 1024;
    const INVALID: &str = "导出图片数据异常";
    let bytes = match body {
        InvokeBody::Raw(bytes) if bytes.len() <= LIMIT => bytes.clone(),
        // WebViews that block the custom IPC protocol fall back to postMessage.
        InvokeBody::Json(value @ serde_json::Value::Array(items)) if items.len() <= LIMIT => {
            Vec::<u8>::deserialize(value).map_err(|_| INVALID)?
        }
        _ => return Err(INVALID.into()),
    };
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err(INVALID.into());
    }
    Ok(bytes)
}

#[tauri::command]
async fn export_input_statistics_image(
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let bytes = statistics_png(request.body())?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        let Some(path) = rfd::FileDialog::new()
            .set_title("保存输入统计卡片")
            .set_file_name("omr-input-statistics.png")
            .add_filter("PNG 图片", &["png"])
            .save_file()
        else {
            return Ok(None);
        };
        let dir = path
            .parent()
            .ok_or_else(|| "无法确定保存目录".to_string())?;
        let mut file =
            tempfile::NamedTempFile::new_in(dir).map_err(|e| format!("创建临时文件失败（{e}）"))?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|e| format!("写入图片失败（{e}）"))?;
        file.persist(&path)
            .map_err(|e| format!("保存图片失败（{}）", e.error))?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| format!("导出图片任务异常（{e}）"))?
}

#[tauri::command]
async fn execute_update(
    app: AppHandle,
    state: tauri::State<'_, app_update::AppUpdateState>,
    action: String,
    target_dir: String,
    custom_url: Option<String>,
    preserve_files: Option<Vec<String>>,
) -> Result<UpdateResult, String> {
    let _task = state
        .task_gate
        .try_lock()
        .map_err(|_| "已有更新任务正在执行，请稍后再试".to_string())?;
    let action = match action.as_str() {
        "main" => Action::Main,
        "model" => Action::Model,
        "dict" => Action::Dict,
        "custom" => Action::Custom {
            url: custom_url.unwrap_or_default(),
        },
        _ => {
            return Ok(UpdateResult {
                success: false,
                error: Some("未知的更新类型".into()),
            })
        }
    };
    let preserve_files = preserve_files.unwrap_or_else(rime_core::default_preserve_files);
    let result = tauri::async_runtime::spawn_blocking(move || {
        rime_core::execute_update_with_preserve(
            action,
            target_dir,
            &preserve_files,
            |progress: UpdateProgress| {
                let _ = app.emit("update-progress", progress);
            },
        )
    })
    .await;
    Ok(match result {
        Ok(Ok(())) => UpdateResult {
            success: true,
            error: None,
        },
        Ok(Err(error)) => UpdateResult {
            success: false,
            error: Some(error),
        },
        Err(error) => UpdateResult {
            success: false,
            error: Some(format!("更新任务异常: {error}")),
        },
    })
}

#[tauri::command]
async fn select_directory() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("选择 Rime 配置目录")
            .pick_folder()
            .map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
async fn open_directory_in_manager(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if path.trim().is_empty() {
            return Err("请先选择或填写目标目录".into());
        }
        let path = rime_core::expand_home(&path)
            .canonicalize()
            .map_err(|error| format!("目录不存在或无法访问：{error}"))?;
        if !path.is_dir() {
            return Err("所选路径不是目录".into());
        }
        tauri_plugin_opener::open_path(&path, None::<&str>)
            .map_err(|error| format!("无法启动文件管理器：{error}"))
    })
    .await
    .map_err(|error| format!("打开目录任务异常：{error}"))?
}

pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(app_update::AppUpdateState::default())
        .invoke_handler(tauri::generate_handler![
            get_system_info,
            get_default_preserve_files,
            check_model_config,
            input_statistics,
            export_input_statistics,
            export_input_statistics_image,
            execute_update,
            select_directory,
            open_directory_in_manager,
            app_update::get_app_version,
            app_update::check_app_update,
            app_update::install_app_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running Oh My Rime");
}

#[test]
fn statistics_png_accepts_binary_and_postmessage_transports() {
    use tauri::ipc::InvokeBody;
    let png = include_bytes!("../icons/128x128.png").to_vec();
    let json = InvokeBody::Json(serde_json::json!(png));
    assert_eq!(statistics_png(&json).unwrap(), png);
    assert_eq!(statistics_png(&InvokeBody::Raw(png.clone())).unwrap(), png);
    assert!(statistics_png(&InvokeBody::Json(serde_json::json!([256]))).is_err());
    assert!(statistics_png(&InvokeBody::Raw(b"invalid".to_vec())).is_err());
}

#[test]
fn exported_statistics_match_the_cli_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let report = input_statistics::run(
        dir.path().to_str().unwrap(),
        input_statistics::Action::Report,
        vec![],
        6,
    )
    .unwrap();
    let path = dir.path().join("input-statistics.json");
    std::fs::write(&path, "previous report").unwrap();
    let snapshot = serde_json::to_value(&report).unwrap();
    save_statistics_report(&path, &serde_json::from_value(snapshot).unwrap()).unwrap();
    assert_eq!(
        std::fs::read_to_string(path).unwrap(),
        format!("{}\n", serde_json::to_string_pretty(&report).unwrap())
    );
}
