#[path = "../rime_core.rs"]
mod rime_core;

use rime_core::{Action, UpdateProgress};
use std::io::{self, Write};

fn main() {
    let mut preserve_files = rime_core::default_preserve_files();
    println!("Oh My Rime CLI 2.1");
    println!(
        "输入 1 更新薄荷方案，2 更新万象模型，3 更新万象词库，4 自定义，5 忽略覆盖文件设置，q 退出"
    );
    loop {
        print!("\n请选择操作: ");
        let _ = io::stdout().flush();
        let mut choice = String::new();
        if io::stdin().read_line(&mut choice).is_err() {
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
