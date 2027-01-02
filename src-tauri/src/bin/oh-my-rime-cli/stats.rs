use crate::{
    input_statistics::{self as stats, Action, Report, Status},
    rime_core,
};
use chrono::{Local, TimeZone};
use std::io::{self, Write};

const USAGE: &str = "用法：
  oh-my-rime-cli --stats [Rime 用户目录] [--hours 1..24] [--json]
  oh-my-rime-cli --stats <Rime 用户目录> --enable --schema <方案 ID> [--schema <其他 ID>]
  oh-my-rime-cli --stats <Rime 用户目录> --configure --schema <方案 ID> [--schema <其他 ID>]
  oh-my-rime-cli --stats <Rime 用户目录> --pause | --resume | --upgrade | --clear | --uninstall

默认只读，省略目录时读取平台首选路径。仅开启后在本机保存分钟与每日计数，不记录原文或按键。
--hours 仅筛选小时明细，JSON 另含最多 365 天的每日汇总和本机路径。
--configure 使用完整方案列表并修复缺失补丁。未列出的已开启方案将移除补丁并永久删除统计历史。
安装、更改方案、升级和卸载后请重新部署 Rime。--clear 清空统计，--uninstall 同时删除统计数据。";

fn print_report(report: &Report) {
    let state = match report.status {
        Status::Off => "未安装",
        Status::Active => "已开启",
        Status::Paused => "已暂停",
    };
    println!("\n输入统计 · {state}");
    if report.script_outdated {
        println!(
            "提示：检测到旧版统计脚本，可运行 --upgrade 升级以解锁历史热力图、候选位分布与词源统计。"
        );
    }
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
                if !s.patched {
                    "缺补丁"
                } else if s.deployed {
                    "已部署"
                } else {
                    "待部署"
                },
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
    if report.activity.active_minutes > 0 {
        let avg = (t.chars as f64 / report.activity.active_minutes as f64).round() as u64;
        println!(
            "活跃 {} 分钟 · 均速 {} 字/分 · 峰值 {} 字/分 · 最长连续 {} 分钟",
            report.activity.active_minutes,
            avg,
            report.activity.peak_minute_chars,
            report.activity.longest_streak_minutes
        );
    }
    if t.cjk_punct + t.ascii_punct + t.emoji > 0 {
        let other = t
            .chars
            .saturating_sub(t.han + t.letters + t.digits + t.cjk_punct + t.ascii_punct + t.emoji);
        println!(
            "汉字 {} · 英文 {} · 数字 {} · 中文标点 {} · 英文标点 {} · Emoji {} · 其他 {}",
            t.han, t.letters, t.digits, t.cjk_punct, t.ascii_punct, t.emoji, other
        );
    } else {
        println!(
            "汉字 {} · 英文字母 {} · 数字 {} · 其他 {}",
            t.han,
            t.letters,
            t.digits,
            t.chars - t.han - t.letters - t.digits
        );
    }
    let samples = t.src_phrase + t.src_user + t.src_sentence;
    if samples > 0 {
        let first = samples - t.rank_2_3 - t.rank_4_5 - t.rank_page;
        let later_rate = t.rank_page as f64 * 100.0 / samples as f64;
        println!(
            "候选位（1 / 2–3 / 4–5 / 6+）  {} / {} / {} / {}（第 6 位及以后占 {:.1}%，共 {} 次新版样本）",
            first, t.rank_2_3, t.rank_4_5, t.rank_page, later_rate, samples
        );
        println!(
            "词源构成（系统词库 / 用户词 / 整句）  {} / {} / {}",
            t.src_phrase, t.src_user, t.src_sentence
        );
    }
    let max_suffix = if t.max_len > 0 {
        format!(" · 最长单次 {} 字", t.max_len)
    } else {
        String::new()
    };
    println!(
        "每次上屏长度（1 / 2 / 3–4 / 5+ 字符）  {} / {} / {} / {} 次{max_suffix}",
        t.lengths[0], t.lengths[1], t.lengths[2], t.lengths[3]
    );
    if report.history.total_days_active > 0 {
        let best = report
            .history
            .best_day_date
            .as_deref()
            .map(|d| format!("（{d}）"))
            .unwrap_or_default();
        println!(
            "近 365 天：连续活跃 {} 天 · 累计 {} 天 · 总计 {} 字 · 单日最高 {} 字{best}",
            report.history.streak_days,
            report.history.total_days_active,
            report.history.all_time_chars,
            report.history.best_day_chars
        );
    }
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
                    "--configure" => Action::Configure,
                    "--pause" => Action::Pause,
                    "--resume" => Action::Resume,
                    "--upgrade" => Action::Upgrade,
                    "--clear" => Action::Clear,
                    "--uninstall" => Action::Uninstall,
                    _ => return Err(USAGE.into()),
                }
            }
            _ => return Err(USAGE.into()),
        }
    }
    if (action != Action::Report && target.is_none())
        || (matches!(action, Action::Enable | Action::Configure) == ids.is_empty())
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
        } else if action == Action::Configure {
            println!("已保存统计方案，请重新部署 Rime。");
        } else if action == Action::Upgrade {
            println!("统计脚本已升级至最新版，请重新部署 Rime。");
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
            println!(
                "开启后在本机保存 24 小时分钟计数和最多 365 天的每日汇总，不记录输入原文或按键。"
            );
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
            let upgrade = if report.script_outdated {
                "，5 升级统计脚本"
            } else {
                ""
            };
            match prompt(&format!(
                "1 {toggle}，2 刷新，3 清理缓存，4 卸载并清空{upgrade}，回车返回: "
            ))?
            .as_str()
            {
                "1" if report.status == Status::Active => Action::Pause,
                "1" => Action::Resume,
                "2" => Action::Report,
                "5" if report.script_outdated => Action::Upgrade,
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
                if matches!(action, Action::Enable | Action::Upgrade | Action::Uninstall) {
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
