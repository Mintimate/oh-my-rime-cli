use crate::{
    input_statistics::{self as stats, Action, Report, Status},
    rime_core,
};
use chrono::{Local, TimeZone};
use std::io::{self, Write};

const USAGE: &str = "用法：
  oh-my-rime-cli --stats [Rime 用户目录] [--hours 1..24] [--json]
  oh-my-rime-cli --stats <Rime 用户目录> --enable --schema <方案 ID> [--schema <其他 ID>]
  oh-my-rime-cli --stats <Rime 用户目录> --pause | --resume | --clear | --uninstall

默认只读，省略目录时读取平台首选路径。仅开启后在本机保存分钟计数，不记录原文或按键。
安装和卸载后请重新部署 Rime。--clear 清空统计，--uninstall 同时删除统计数据。";

fn print_report(report: &Report) {
    let state = match report.status {
        Status::Off => "未安装",
        Status::Active => "已开启",
        Status::Paused => "已暂停",
    };
    println!("\n输入统计 · {state}");
    for msg in &report.notices {
        println!("提示：{msg}");
    }
    for s in &report.schemas {
        if report.status == Status::Off {
            println!("  {} ({})", s.id, s.name);
        } else if s.enabled {
            println!(
                "  {} ({}) · {} · {} 字符 / {} 次",
                s.id,
                s.name,
                if s.deployed { "已部署" } else { "待部署" },
                s.total.chars,
                s.total.commits
            );
        }
    }
    if report.status == Status::Off {
        println!("选择方案后开启。查看命令帮助请运行 oh-my-rime-cli --stats --help");
        return;
    }
    let t = &report.total;
    let rate = if t.choices == 0 {
        "暂无样本".into()
    } else {
        format!(
            "{:.1}%（{}/{}）",
            t.first as f64 * 100.0 / t.choices as f64,
            t.first,
            t.choices
        )
    };
    println!(
        "最近 {} 小时 · 上屏 {} 字符 / {} 次 · 单段中文首选率 {rate}",
        report.hours.len(),
        t.chars,
        t.commits
    );
    println!(
        "汉字 {} · 英文字母 {} · 数字 {} · 其他 {}",
        t.han,
        t.letters,
        t.digits,
        t.chars - t.han - t.letters - t.digits
    );
    println!(
        "每次上屏长度（1 / 2 / 3–4 / 5+ 字符）  {} / {} / {} / {} 次",
        t.lengths[0], t.lengths[1], t.lengths[2], t.lengths[3]
    );
    if t.commits > 0 {
        println!("时段起点（本地）    字符    上屏次数");
        for (i, hour) in report.hours.iter().enumerate() {
            let time = Local
                .timestamp_opt(report.start_time + i as i64 * 3600, 0)
                .unwrap();
            println!(
                "  {}   {:>7}    {:>6}",
                time.format("%m-%d %H:%M"),
                hour.chars,
                hour.commits
            );
        }
    }
    let size = if report.cache_bytes < 1024 {
        format!("{} B", report.cache_bytes)
    } else {
        format!("{:.1} KB", report.cache_bytes as f64 / 1024.0)
    };
    println!("缓存目录：{}（{size}）", report.cache_dir);
    println!("仅统计方案正常上屏。英文直通、以词定字等可能不计入。");
}

pub(super) fn command(args: &[String]) -> Result<(), String> {
    if args == ["--help"] {
        println!("{USAGE}");
        return Ok(());
    }
    let mut args = args.iter();
    let (mut target, mut action, mut hours, mut json) = (None, Action::Report, 24, false);
    let mut ids = vec![];
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--json" => json = true,
            "--schema" => ids.push(args.next().ok_or(USAGE)?.clone()),
            "--hours" => {
                hours = args
                    .next()
                    .ok_or(USAGE)?
                    .parse::<usize>()
                    .map_err(|_| USAGE)?
            }
            value if !value.starts_with('-') && target.is_none() => target = Some(arg.clone()),
            flag if action == Action::Report => {
                action = match flag {
                    "--enable" => Action::Enable,
                    "--pause" => Action::Pause,
                    "--resume" => Action::Resume,
                    "--clear" => Action::Clear,
                    "--uninstall" => Action::Uninstall,
                    _ => return Err(USAGE.into()),
                }
            }
            _ => return Err(USAGE.into()),
        }
    }
    if (action != Action::Report && target.is_none())
        || (action == Action::Enable && ids.is_empty())
        || (action != Action::Enable && !ids.is_empty())
    {
        return Err(USAGE.into());
    }
    let path = match target {
        Some(path) => path,
        None => {
            rime_core::system_info()
                .options
                .into_iter()
                .next()
                .ok_or("未检测到默认 Rime 用户目录，请显式传入路径")?
                .path
        }
    };
    let report = stats::run(&path, action, ids, hours)?;
    if json {
        println!(
            "{}",
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?
        );
    } else {
        if action == Action::Clear {
            println!("统计缓存已清理。");
        }
        print_report(&report);
    }
    Ok(())
}

fn prompt(msg: &str) -> Result<String, String> {
    print!("{msg}");
    io::stdout().flush().map_err(|e| e.to_string())?;
    let mut line = String::new();
    io::stdin()
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    Ok(line.trim().to_owned())
}

pub(super) fn menu(path: &str) -> Result<(), String> {
    let mut report = stats::run(path, Action::Report, vec![], 24)?;
    loop {
        println!("Rime 用户目录：{path}");
        print_report(&report);
        let mut ids = vec![];
        let action = if report.status == Status::Off {
            println!("开启后在本机保存每分钟计数，不记录输入原文或按键。");
            let selected = prompt("输入要开启的方案 ID（多个用空格分隔，回车返回）: ")?;
            if selected.is_empty() {
                return Ok(());
            }
            ids = selected.split_whitespace().map(str::to_owned).collect();
            if !prompt("确认安装 Lua 并合并所选方案补丁？[y/N] ")?.eq_ignore_ascii_case("y")
            {
                return Ok(());
            }
            Action::Enable
        } else {
            let toggle = if report.status == Status::Active {
                "暂停"
            } else {
                "恢复"
            };
            match prompt(&format!(
                "1 {toggle}，2 刷新，3 清理缓存，4 卸载并清空，回车返回: "
            ))?
            .as_str()
            {
                "1" if report.status == Status::Active => Action::Pause,
                "1" => Action::Resume,
                "2" => Action::Report,
                operation @ ("3" | "4") => {
                    if !prompt("将永久删除此目录的全部统计缓存。确认继续？[y/N] ")?
                        .eq_ignore_ascii_case("y")
                    {
                        continue;
                    }
                    if operation == "3" {
                        Action::Clear
                    } else {
                        Action::Uninstall
                    }
                }
                _ => return Ok(()),
            }
        };
        match stats::run(path, action, ids, 24) {
            Ok(next) => {
                report = next;
                if action == Action::Clear {
                    println!("统计缓存已清理。");
                }
                if matches!(action, Action::Enable | Action::Uninstall) {
                    println!("配置已修改，请重新部署 Rime。");
                    return Ok(());
                }
            }
            Err(err) => {
                println!("操作失败：{err}\n");
                // Clearing or uninstalling may already have paused collection.
                report = stats::run(path, Action::Report, vec![], 24)?;
            }
        }
    }
}
