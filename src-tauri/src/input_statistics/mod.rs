mod patch;
mod storage;

use crate::rime_core::{read_yaml, DefaultConfig};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use storage::{Store, ROW_SIZE};

#[derive(Debug, Copy, Clone, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Off,
    Active,
    Paused,
}

#[derive(Debug, Copy, Clone, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Report,
    Enable,
    Pause,
    Resume,
    Clear,
    Uninstall,
}

#[derive(Debug, Default, Copy, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub chars: u64,
    pub han: u64,
    pub letters: u64,
    pub digits: u64,
    pub lengths: [u64; 4],
    pub choices: u64,
    pub first: u64,
    pub commits: u64,
}

impl Counts {
    fn add(&mut self, other: &Self) {
        self.chars += other.chars;
        self.han += other.han;
        self.letters += other.letters;
        self.digits += other.digits;
        for (value, n) in self.lengths.iter_mut().zip(other.lengths) {
            *value += n;
        }
        self.choices += other.choices;
        self.first += other.first;
        self.commits += other.commits;
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Schema {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub deployed: bool,
    pub total: Counts,
    pub hours: Vec<Counts>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub status: Status,
    pub start_time: i64,
    pub generated_at: i64,
    pub cache_dir: String,
    pub cache_bytes: u64,
    pub schemas: Vec<Schema>,
    pub total: Counts,
    pub hours: Vec<Counts>,
    pub notices: Vec<String>,
}

#[derive(Deserialize)]
struct Built {
    schema: Info,
    engine: Engine,
}

#[derive(Deserialize)]
struct Info {
    schema_id: String,
    name: Option<String>,
}
#[derive(Deserialize)]
struct Engine {
    processors: Vec<serde_json::Value>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn schemas(store: &Store, notices: &mut Vec<String>) -> Vec<Schema> {
    let build = store.root.join("build");
    let mut schemas: Vec<Schema> = vec![];
    let index = match read_yaml::<DefaultConfig>(&build.join("default.yaml")) {
        Ok(data) => data,
        Err(err) => {
            notices.push(format!("build/default.yaml：{err}"));
            return schemas;
        }
    };
    for entry in index.schema_list {
        let id = entry.schema;
        if !valid_id(&id) || schemas.iter().any(|s| s.id.eq_ignore_ascii_case(&id)) {
            continue;
        }
        let built = read_yaml::<Built>(&build.join(format!("{id}.schema.yaml")));
        let Ok(built) = built else {
            notices.push(format!("无法读取已部署方案 {id}，请重新部署。"));
            continue;
        };
        if built.schema.schema_id != id {
            continue;
        }
        schemas.push(Schema {
            name: built.schema.name.unwrap_or_else(|| id.clone()),
            id,
            deployed: built
                .engine
                .processors
                .iter()
                .any(|p| p.as_str() == Some(patch::PROCESSOR)),
            enabled: false,
            total: Counts::default(),
            hours: vec![],
        });
    }
    schemas
}

// See resources/input_statistics.lua. Reject damaged, misplaced or impossible rows.
fn decode(row: &[u8], slot: usize) -> Option<(i64, Counts)> {
    if row.len() != ROW_SIZE || row.last() != Some(&b'\n') {
        return None;
    }
    let mut fields = std::str::from_utf8(row).ok()?.split_ascii_whitespace();
    let minute = fields.next()?.parse::<i64>().ok()?;
    if minute <= 0 || minute % 1440 != slot as i64 {
        return None;
    }
    let mut next = || fields.next()?.parse::<u32>().ok().map(u64::from);
    let (chars, han, letters, digits) = (next()?, next()?, next()?, next()?);
    let lengths = [next()?, next()?, next()?, next()?];
    let commits = lengths.iter().sum();
    let (choices, first) = (next()?, next()?);
    if fields.next().is_some()
        || han + letters + digits > chars
        || first > choices
        || choices > commits
        || commits == 0
        || lengths[0] + 2 * lengths[1] + 3 * lengths[2] + 5 * lengths[3] > chars
    {
        return None;
    }
    Some((
        minute,
        Counts {
            chars,
            han,
            letters,
            digits,
            lengths,
            commits,
            choices,
            first,
        },
    ))
}

fn aggregate(data: &[u8], start: i64, hours: &mut [Counts]) -> bool {
    let mut valid = true;
    for (slot, row) in data.chunks(ROW_SIZE).enumerate() {
        if row.iter().all(|b| *b == 0) {
            continue;
        }
        let Some((minute, counts)) = decode(row, slot) else {
            valid = false;
            continue;
        };
        if (start..start + hours.len() as i64 * 60).contains(&minute) {
            hours[((minute - start) / 60) as usize].add(&counts);
        }
    }
    valid
}

fn inspect(store: &Store, hours: usize, now: i64) -> Result<Report, String> {
    let control = store.control()?;
    // UTC minutes, including the current minute. Localize only for display.
    let start = now / 60 + 1 - hours as i64 * 60;
    let mut notices = vec![];
    let schemas = schemas(store, &mut notices);
    let cache_bytes = store.cache_bytes(&control.ids);
    let mut report = Report {
        status: control.status,
        schemas,
        notices,
        start_time: start * 60,
        generated_at: now,
        cache_dir: store.data_dir().display().to_string(),
        cache_bytes,
        total: Counts::default(),
        hours: vec![Counts::default(); hours],
    };
    if control.status != Status::Off && !store.script_matches() {
        report
            .notices
            .push("统计脚本缺失或与当前版本不一致，请检查 lua/omr_input_statistics.lua。".into());
    }
    for id in control.ids {
        let index = report
            .schemas
            .iter()
            .position(|s| s.id == id)
            .unwrap_or_else(|| {
                report.schemas.push(Schema {
                    id: id.clone(),
                    name: id.clone(),
                    deployed: false,
                    enabled: true,
                    hours: vec![],
                    total: Counts::default(),
                });
                report.schemas.len() - 1
            });
        let schema = &mut report.schemas[index];
        schema.enabled = true;
        schema.hours.resize(hours, Counts::default());
        match store.read_rows(&id, |rows| aggregate(rows, start, &mut schema.hours)) {
            Ok(false) => {
                report
                    .notices
                    .push(format!("{id} 有不完整的统计数据，已跳过。"));
            }
            Ok(true) => {}
            Err(err) => report.notices.push(err),
        }
        for (sum, row) in report.hours.iter_mut().zip(&schema.hours) {
            sum.add(row);
            schema.total.add(row);
        }
        report.total.add(&schema.total);
    }
    if report.schemas.iter().any(|s| s.deployed != s.enabled) {
        report.notices.push(
            if report.status == Status::Off {
                "已关闭统计。请重新部署 Rime 以移除统计处理器，然后刷新。"
            } else {
                "请重新部署 Rime 后刷新，让所选方案加载统计扩展。"
            }
            .into(),
        );
    }
    Ok(report)
}

pub fn run(target: &str, action: Action, ids: Vec<String>, hours: usize) -> Result<Report, String> {
    if !(1..=24).contains(&hours) {
        return Err("统计范围应为 1 至 24 小时".into());
    }
    let store = Store::open(target)?;
    if action != Action::Report {
        let mut state = store.control()?;
        if action == Action::Enable {
            if ids.is_empty() || ids.len() > 128 {
                return Err("请明确选择需要统计的已部署方案".into());
            }
            if state.status != Status::Off {
                return Err("已安装统计扩展，请使用恢复统计或卸载后重新选择方案".into());
            }
            let available = schemas(&store, &mut Vec::new());
            for (i, id) in ids.iter().enumerate() {
                if ids[..i].contains(id) || !available.iter().any(|s| s.id == *id && !s.deployed) {
                    return Err("所选方案重复、未部署或已有统计处理器，请重新部署后再试".into());
                }
            }
            store.install(ids)?;
        } else {
            if state.status == Status::Off {
                return Err("此目录尚未安装输入统计".into());
            }
            match action {
                Action::Pause => store.switch(&mut state, Status::Paused)?,
                Action::Resume => {
                    if !store.script_matches() {
                        return Err("统计脚本缺失或已改动，无法恢复".into());
                    }
                    store.switch(&mut state, Status::Active)?;
                }
                Action::Clear | Action::Uninstall => {
                    store.reset(state, action == Action::Uninstall)?
                }
                _ => unreachable!(),
            }
        }
    }
    inspect(&store, hours, Utc::now().timestamp())
}

#[cfg(test)]
mod tests;
