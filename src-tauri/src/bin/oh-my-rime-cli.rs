#[path = "../input_statistics/mod.rs"]
mod input_statistics;
#[path = "../model_check.rs"]
mod model_check;
#[path = "../rime_core.rs"]
mod rime_core;
#[path = "oh-my-rime-cli/stats.rs"]
mod stats;

use model_check::Status;
use rime_core::{Action, UpdateProgress};
use std::io::{self, Write};

fn check_models(target: &str, json: bool) -> Result<(), String> {
    let report = model_check::inspect(target)?;
    if json {
        println!(
            "{}",
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?
        );
        return Ok(());
    }
    println!("\n模型配置检测 · {target}（只读）");
    if report.models.is_empty() {
        println!("用户目录中未找到 .gram 文件。");
    }
    for file in report.models {
        let size = file
            .size
            .map(|n| format!(" · {:.1} MiB", n as f64 / 1048576.0))
            .unwrap_or_default();
        println!(
            "{}{} · {}",
            file.filename,
            size,
            file.issue.as_deref().unwrap_or("文件头正常")
        );
    }
    for notice in report.notices {
        println!("提示：{notice}");
    }
    for schema in report.schemas {
        let label = match schema.status {
            Status::Configured => "已配置",
            Status::Unconfigured => "未配置",
            Status::Pending => "待复查",
            Status::Missing => "未找到文件",
            Status::Invalid => "配置或文件异常",
            Status::Unknown => "无法判断",
        };
        let model = schema.model.map(|m| format!(" → {m}")).unwrap_or_default();
        let mx = if schema.mx_entry { " · /mx" } else { "" };
        println!("[{label}] {} ({}){model}{mx}", schema.name, schema.id);
        if !matches!(schema.status, Status::Configured | Status::Unconfigured) {
            println!("  {}", schema.detail);
        }
    }
    println!("提示：此处仅核对本地配置与模型文件。重新部署后，可切换至标有 /mx 的薄荷全拼或双拼方案，在中文状态下输入 /mx 验证模型是否生效（按 Esc 取消输入）。");
    println!("薄荷五笔等形码方案默认未内置此功能；第三方方案请参考对应文档确认。");
    Ok(())
}

fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|arg| arg == "--stats") {
        if let Err(error) = stats::command(&args[1..]) {
            eprintln!("输入统计失败：{error}");
            std::process::exit(1);
        }
        return;
    }
    if args.first().is_some_and(|arg| arg == "--check-model") {
        let json = args.len() == 3 && args[2] == "--json";
        if args.len() != 2 && !json {
            eprintln!("用法：oh-my-rime-cli --check-model <Rime 用户目录> [--json]");
            std::process::exit(2);
        }
        if let Err(error) = check_models(&args[1], json) {
            eprintln!("检测失败：{error}");
            std::process::exit(1);
        }
        return;
    }
    let mut preserve_files = rime_core::default_preserve_files();
    println!("Oh My Rime CLI {}", env!("CARGO_PKG_VERSION"));
    println!(
        "输入 1 更新薄荷方案，2 更新万象模型，3 更新万象词库，4 自定义，5 忽略覆盖文件设置，6 模型检测，7 输入统计，q 退出"
    );
    loop {
        print!("\n请选择操作: ");
        let _ = io::stdout().flush();
        let mut choice = String::new();
        if matches!(io::stdin().read_line(&mut choice), Err(_) | Ok(0)) {
            return;
        }
        let choice = choice.trim();
        if choice == "q" {
            return;
        }
        if choice == "5" {
            configure_preserve_files(&mut preserve_files);
            continue;
        }
        if choice == "6" {
            if let Err(error) = check_models(&choose_target(), false) {
                eprintln!("检测失败：{error}");
            }
            continue;
        }
        if choice == "7" {
            if let Err(error) = stats::menu(&choose_target()) {
                eprintln!("输入统计失败：{error}");
            }
            continue;
        }
        let action = match choice {
            "1" => Action::Main,
            "2" => Action::Model,
            "3" => Action::Dict,
            "4" => {
                print!("请输入 zip 或 gram URL: ");
                let _ = io::stdout().flush();
                let mut url = String::new();
                if io::stdin().read_line(&mut url).is_err() {
                    continue;
                }
                Action::Custom {
                    url: url.trim().to_string(),
                }
            }
            _ => {
                println!("无效选项");
                continue;
            }
        };
        let target = choose_target();
        println!("目标目录: {target}");
        let result = rime_core::execute_update_with_preserve(
            action,
            target,
            &preserve_files,
            |progress: UpdateProgress| {
                println!("[{}] {}", progress.phase, progress.message);
            },
        );
        match result {
            Ok(_) => println!("更新完成，请重新部署 Rime。"),
            Err(error) => eprintln!("更新失败: {error}"),
        }
    }
}

fn configure_preserve_files(preserve_files: &mut Vec<String>) {
    loop {
        println!("\n当前忽略覆盖文件（目标目录已存在时保留，*.custom.yaml 始终自动保留）:");
        if preserve_files.is_empty() {
            println!("  (无)");
        } else {
            for (index, item) in preserve_files.iter().enumerate() {
                println!("  {}: {}", index + 1, item);
            }
        }
        println!("输入 a 添加路径，d 删除编号，r 恢复默认，b 返回");
        print!("请选择: ");
        let _ = io::stdout().flush();
        let mut cmd = String::new();
        if io::stdin().read_line(&mut cmd).is_err() {
            return;
        }
        match cmd.trim() {
            "b" | "" => return,
            "a" => {
                print!("请输入相对于 Rime 目录的路径（如 dicts/custom_simple.dict.yaml）: ");
                let _ = io::stdout().flush();
                let mut input = String::new();
                if io::stdin().read_line(&mut input).is_err() {
                    return;
                }
                match rime_core::normalize_preserve_path(&input) {
                    Some(normalized) => {
                        if preserve_files.contains(&normalized) {
                            println!("路径已存在: {normalized}");
                        } else {
                            preserve_files.push(normalized.clone());
                            println!("已添加: {normalized}");
                        }
                    }
                    None => println!("无效路径，请填写相对路径且不要包含 '..'"),
                }
            }
            "d" => {
                print!("请输入要删除的编号: ");
                let _ = io::stdout().flush();
                let mut input = String::new();
                if io::stdin().read_line(&mut input).is_err() {
                    return;
                }
                if let Ok(index) = input.trim().parse::<usize>() {
                    if index >= 1 && index <= preserve_files.len() {
                        let removed = preserve_files.remove(index - 1);
                        println!("已删除: {removed}");
                        continue;
                    }
                }
                println!("无效编号");
            }
            "r" => {
                *preserve_files = rime_core::default_preserve_files();
                println!("已恢复默认忽略列表");
            }
            _ => println!("无效选项"),
        }
    }
}

fn choose_target() -> String {
    let info = rime_core::system_info();
    if info.options.len() == 1 {
        return info.options[0].path.clone();
    }
    for (index, option) in info.options.iter().enumerate() {
        println!("{}: {} ({})", index + 1, option.label, option.path);
    }
    print!("选择目录，默认 1: ");
    let _ = io::stdout().flush();
    let mut input = String::new();
    let _ = io::stdin().read_line(&mut input);
    input
        .trim()
        .parse::<usize>()
        .ok()
        .and_then(|index| info.options.get(index.saturating_sub(1)))
        .map(|option| option.path.clone())
        .unwrap_or_else(|| info.options[0].path.clone())
}
