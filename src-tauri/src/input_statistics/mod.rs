mod patch;
mod storage;

use crate::rime_core::{read_yaml, DefaultConfig};
use chrono::{Local, NaiveDate, TimeZone, Timelike, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use storage::{Store, DAILY_ROW_SIZE, ROW_SIZE};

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
    Configure,
    Pause,
    Resume,
    Clear,
    Uninstall,
    Upgrade,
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
    #[serde(default)]
    pub rank_2_3: u64,
    #[serde(default)]
    pub rank_4_5: u64,
    #[serde(default)]
    pub rank_page: u64,
    #[serde(default)]
    pub src_phrase: u64,
    #[serde(default)]
    pub src_user: u64,
    #[serde(default)]
    pub src_sentence: u64,
    #[serde(default)]
    pub cjk_punct: u64,
    #[serde(default)]
    pub ascii_punct: u64,
    #[serde(default)]
    pub emoji: u64,
    #[serde(default)]
    pub max_len: u64,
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
        self.rank_2_3 += other.rank_2_3;
        self.rank_4_5 += other.rank_4_5;
        self.rank_page += other.rank_page;
        self.src_phrase += other.src_phrase;
        self.src_user += other.src_user;
        self.src_sentence += other.src_sentence;
        self.cjk_punct += other.cjk_punct;
        self.ascii_punct += other.ascii_punct;
        self.emoji += other.emoji;
        if other.max_len > self.max_len {
            self.max_len = other.max_len;
        }
    }
}

#[derive(Debug, Default, Copy, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub active_minutes: u64,
    pub peak_minute_chars: u64,
    pub peak_minute_time: Option<i64>,
    pub longest_streak_minutes: u64,
    #[serde(default)]
    pub periods: [u64; 4],
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DailyRecord {
    pub day_index: i64,
    pub date: String,
    pub total: Counts,
    #[serde(default)]
    pub activity_by_schema: bool,
    pub active_minutes: u64,
    pub peak_minute_chars: u64,
    pub periods: [u64; 4],
}

impl DailyRecord {
    fn merge(&mut self, other: &Self) {
        self.total.add(&other.total);
        self.activity_by_schema = true;
        self.active_minutes += other.active_minutes;
        if other.peak_minute_chars > self.peak_minute_chars {
            self.peak_minute_chars = other.peak_minute_chars;
        }
        for (a, b) in self.periods.iter_mut().zip(other.periods) {
            *a += b;
        }
    }
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistorySummary {
    pub days: Vec<DailyRecord>,
    pub streak_days: u64,
    pub total_days_active: u64,
    pub best_day_chars: u64,
    pub best_day_date: Option<String>,
    pub all_time_chars: u64,
    pub all_time_commits: u64,
    pub periods: [u64; 4],
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Schema {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub deployed: bool,
    #[serde(default)]
    pub patched: bool,
    pub total: Counts,
    pub hours: Vec<Counts>,
    #[serde(default)]
    pub buckets: Vec<Counts>,
    #[serde(default)]
    pub activity: Activity,
    #[serde(default)]
    pub history: HistorySummary,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub status: Status,
    #[serde(default)]
    pub script_outdated: bool,
    pub start_time: i64,
    pub generated_at: i64,
    #[serde(default)]
    pub today_index: i64,
    pub cache_dir: String,
    pub cache_bytes: u64,
    #[serde(default = "default_bucket_minutes")]
    pub bucket_minutes: usize,
    pub schemas: Vec<Schema>,
    pub total: Counts,
    pub hours: Vec<Counts>,
    #[serde(default)]
    pub buckets: Vec<Counts>,
    #[serde(default)]
    pub activity: Activity,
    #[serde(default)]
    pub history: HistorySummary,
    pub notices: Vec<String>,
}

fn default_bucket_minutes() -> usize {
    60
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

fn local_day_and_period(timestamp: i64) -> (i64, usize) {
    if let Some(dt) = Local.timestamp_opt(timestamp, 0).single() {
        (
            i64::from(dt.date_naive().to_epoch_days()),
            dt.hour() as usize / 6,
        )
    } else {
        (
            timestamp.div_euclid(86400),
            (timestamp.rem_euclid(86400) / 21600) as usize,
        )
    }
}

fn day_index_to_date(day_index: i64) -> Option<String> {
    Some(NaiveDate::from_epoch_days(day_index.try_into().ok()?)?.to_string())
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
            patched: false,
            id,
            deployed: built
                .engine
                .processors
                .iter()
                .any(|p| p.as_str() == Some(patch::PROCESSOR)),
            enabled: false,
            total: Counts::default(),
            hours: vec![],
            buckets: vec![],
            activity: Activity::default(),
            history: HistorySummary::default(),
        });
    }
    schemas
}

fn parse_counts(vals: &[u64]) -> Option<Counts> {
    if vals.len() != 10 && vals.len() != 20 {
        return None;
    }
    let (chars, han, letters, digits) = (vals[0], vals[1], vals[2], vals[3]);
    let lengths = [vals[4], vals[5], vals[6], vals[7]];
    let commits: u64 = lengths.iter().sum();
    let (choices, first) = (vals[8], vals[9]);
    let (
        rank_2_3,
        rank_4_5,
        rank_page,
        src_phrase,
        src_user,
        src_sentence,
        cjk_punct,
        ascii_punct,
        emoji,
        max_len,
    ) = if vals.len() == 20 {
        (
            vals[10], vals[11], vals[12], vals[13], vals[14], vals[15], vals[16], vals[17],
            vals[18], vals[19],
        )
    } else {
        (0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    };
    if han + letters + digits + cjk_punct + ascii_punct + emoji > chars
        || first > choices
        || choices > commits
        || commits == 0
        || lengths[0] + 2 * lengths[1] + 3 * lengths[2] + 5 * lengths[3] > chars
    {
        return None;
    }
    // A v1 minute merged by v2 retains its old choices and firsts, but only
    // the v2 samples have known sources and non-first ranks.
    let ranked_later = rank_2_3 + rank_4_5 + rank_page;
    let sourced = src_phrase + src_user + src_sentence;
    if first + ranked_later > choices
        || ranked_later > sourced
        || sourced - ranked_later > first
        || max_len > chars
    {
        return None;
    }
    Some(Counts {
        chars,
        han,
        letters,
        digits,
        lengths,
        commits,
        choices,
        first,
        rank_2_3,
        rank_4_5,
        rank_page,
        src_phrase,
        src_user,
        src_sentence,
        cjk_punct,
        ascii_punct,
        emoji,
        max_len,
    })
}

// Bound every counter before arithmetic. Even 365 days across 128 schemas
// of u32 counters fit in u64 and are exact when exported as JS numbers.
fn read_values<'a>(fields: impl Iterator<Item = &'a str>, values: &mut [u64]) -> Option<usize> {
    let mut len = 0;
    for token in fields {
        *values.get_mut(len)? = u64::from(token.parse::<u32>().ok()?);
        len += 1;
    }
    Some(len)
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
    let mut vals = [0; 20];
    let len = read_values(fields, &mut vals)?;
    let counts = parse_counts(&vals[..len])?;
    Some((minute, counts))
}

fn decode_daily(row: &[u8], slot: usize) -> Option<DailyRecord> {
    if row.len() != DAILY_ROW_SIZE || row.last() != Some(&b'\n') {
        return None;
    }
    let mut fields = std::str::from_utf8(row).ok()?.split_ascii_whitespace();
    let day_index = fields.next()?.parse::<i64>().ok()?;
    if day_index <= 0 || day_index % 365 != slot as i64 {
        return None;
    }
    let mut vals = [0; 26];
    if read_values(fields, &mut vals)? != vals.len() {
        return None;
    }
    let total = parse_counts(&vals[..20])?;
    let active_minutes = vals[20];
    let peak_minute_chars = vals[21];
    let periods = [vals[22], vals[23], vals[24], vals[25]];
    if !(1..=total.commits).contains(&active_minutes)
        || !(1..=total.chars).contains(&peak_minute_chars)
        || periods.iter().sum::<u64>() != total.chars
    {
        return None;
    }
    Some(DailyRecord {
        day_index,
        date: day_index_to_date(day_index)?,
        activity_by_schema: false,
        total,
        active_minutes,
        peak_minute_chars,
        periods,
    })
}

fn bucket_minutes_for_hours(hours: usize) -> usize {
    if hours <= 6 {
        15
    } else if hours <= 12 {
        30
    } else {
        60
    }
}

fn compute_activity(minutes: &[u64], start: i64, periods: [u64; 4]) -> Activity {
    let mut activity = Activity {
        periods,
        ..Activity::default()
    };
    let mut streak = 0;
    for (offset, &chars) in minutes.iter().enumerate() {
        if chars == 0 {
            streak = 0;
            continue;
        }
        streak += 1;
        activity.active_minutes += 1;
        activity.longest_streak_minutes = activity.longest_streak_minutes.max(streak);
        if chars >= activity.peak_minute_chars {
            activity.peak_minute_chars = chars;
            activity.peak_minute_time = Some((start + offset as i64) * 60);
        }
    }
    activity
}

fn build_history(daily_map: &BTreeMap<i64, DailyRecord>, today: i64) -> HistorySummary {
    let earliest = today - 364;
    let days: Vec<DailyRecord> = daily_map
        .range(earliest..=today)
        .map(|(_, r)| r.clone())
        .collect();

    let mut best_day_chars = 0u64;
    let mut best_day_date = None;
    let mut all_time_chars = 0u64;
    let mut all_time_commits = 0u64;
    let mut periods = [0u64; 4];

    for day in &days {
        all_time_chars += day.total.chars;
        all_time_commits += day.total.commits;
        if day.total.chars >= best_day_chars && day.total.chars > 0 {
            best_day_chars = day.total.chars;
            best_day_date = Some(day.date.clone());
        }
        for (a, b) in periods.iter_mut().zip(day.periods) {
            *a += b;
        }
    }

    // Streak: count consecutive active days ending at today (or yesterday if today has no commits yet).
    let mut cursor = if daily_map.contains_key(&today) {
        today
    } else {
        today - 1
    };
    let mut streak_days = 0;
    while cursor >= earliest && daily_map.contains_key(&cursor) {
        streak_days += 1;
        cursor -= 1;
    }

    HistorySummary {
        total_days_active: days.len() as u64,
        days,
        streak_days,
        best_day_chars,
        best_day_date,
        all_time_chars,
        all_time_commits,
        periods,
    }
}

// Reuse each local-time conversion across schemas. Slots cover exactly the
// last 24 hours even when the selected hourly window is shorter.
#[derive(Default, Clone, Copy)]
struct MinuteSlot {
    local: Option<(i64, usize)>,
    chars: u64,
}

fn merge_daily_activity(slots: &[MinuteSlot], days: &mut BTreeMap<i64, DailyRecord>) {
    let mut coverage = BTreeMap::new();
    for slot in slots {
        if let Some((day, _)) = slot.local {
            let (chars, minutes, peak) = coverage.entry(day).or_insert((0, 0, 0u64));
            *chars += slot.chars;
            *minutes += 1;
            *peak = (*peak).max(slot.chars);
        }
    }
    for (day, (chars, minutes, peak)) in coverage {
        if let Some(record) = days.get_mut(&day) {
            // Older daily totals cannot tell us which minutes overlapped.
            if record.activity_by_schema && record.total.chars == chars {
                record.active_minutes = minutes;
                record.peak_minute_chars = peak;
                record.activity_by_schema = false;
            }
        }
    }
}

fn aggregate(
    data: &[u8],
    start: i64,
    schema: &mut Schema,
    bucket_minutes: usize,
    slots: &mut [MinuteSlot],
    fallback_days: &mut BTreeMap<i64, DailyRecord>,
) -> bool {
    let mut valid = true;
    let mut minutes = vec![0; schema.hours.len() * 60];
    let end = start + minutes.len() as i64;
    let mut periods = [0; 4];
    for (slot, row) in data.chunks(ROW_SIZE).enumerate() {
        if row.iter().all(|b| *b == 0) {
            continue;
        }
        let Some((minute, counts)) = decode(row, slot) else {
            valid = false;
            continue;
        };
        // Legacy fallback always covers the entire ring, even for --hours 1.
        if !(end - 1440..end).contains(&minute) {
            continue;
        }
        let shared = &mut slots[slot];
        let (day_index, period) = *shared
            .local
            .get_or_insert_with(|| local_day_and_period(minute * 60));
        shared.chars += counts.chars;
        if minute >= start {
            let offset = (minute - start) as usize;
            schema.hours[offset / 60].add(&counts);
            schema.buckets[offset / bucket_minutes].add(&counts);
            minutes[offset] = counts.chars;
            periods[period] += counts.chars;
        }
        let entry = fallback_days
            .entry(day_index)
            .or_insert_with(|| DailyRecord {
                day_index,
                date: day_index_to_date(day_index).unwrap_or_default(),
                ..DailyRecord::default()
            });
        entry.total.add(&counts);
        entry.active_minutes += 1;
        entry.peak_minute_chars = entry.peak_minute_chars.max(counts.chars);
        entry.periods[period] += counts.chars;
    }
    schema.activity = compute_activity(&minutes, start, periods);
    valid
}

fn aggregate_daily(data: &[u8], today: i64, daily_map: &mut BTreeMap<i64, DailyRecord>) -> bool {
    let mut valid = true;
    let earliest = today - 364;
    for (slot, row) in data.chunks(DAILY_ROW_SIZE).enumerate() {
        if row.iter().all(|b| *b == 0) {
            continue;
        }
        let Some(record) = decode_daily(row, slot) else {
            valid = false;
            continue;
        };
        if (earliest..=today).contains(&record.day_index) {
            daily_map.insert(record.day_index, record);
        }
    }
    valid
}

fn inspect(store: &Store, hours: usize, now: i64) -> Result<Report, String> {
    let control = store.control()?;
    // UTC minutes, including the current minute. Localize only for display.
    let start = now / 60 + 1 - hours as i64 * 60;
    let bucket_minutes = bucket_minutes_for_hours(hours);
    let bucket_count = (hours * 60).div_ceil(bucket_minutes);
    let (today, _) = local_day_and_period(now);
    let mut notices = vec![];
    let schemas = schemas(store, &mut notices);
    let cache_bytes = store.cache_bytes(&control.ids);
    let script_outdated = if control.status == Status::Off {
        false
    } else if let Some(outdated) = store.script_outdated() {
        outdated
    } else {
        notices
            .push("统计脚本缺失或与当前版本不一致，请检查 lua/omr_input_statistics.lua。".into());
        false
    };

    let mut report = Report {
        status: control.status,
        script_outdated,
        schemas,
        notices,
        start_time: start * 60,
        generated_at: now,
        today_index: today,
        cache_dir: store.data_dir().display().to_string(),
        cache_bytes,
        bucket_minutes,
        total: Counts::default(),
        hours: vec![Counts::default(); hours],
        buckets: vec![Counts::default(); bucket_count],
        activity: Activity::default(),
        history: HistorySummary::default(),
    };

    let mut slots = vec![MinuteSlot::default(); 1440];
    let mut global_periods = [0; 4];
    let mut global_daily: BTreeMap<i64, DailyRecord> = BTreeMap::new();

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
                    patched: false,
                    enabled: true,
                    hours: vec![],
                    buckets: vec![],
                    total: Counts::default(),
                    activity: Activity::default(),
                    history: HistorySummary::default(),
                });
                report.schemas.len() - 1
            });
        let schema = &mut report.schemas[index];
        schema.enabled = true;
        schema.patched = store.is_patched(&id);
        schema.hours.resize(hours, Counts::default());
        schema.buckets.resize(bucket_count, Counts::default());

        let mut fallback_days: BTreeMap<i64, DailyRecord> = BTreeMap::new();
        match store.read_rows(&id, |rows| {
            aggregate(
                rows,
                start,
                schema,
                bucket_minutes,
                &mut slots,
                &mut fallback_days,
            )
        }) {
            Ok(false) => {
                report
                    .notices
                    .push(format!("{id} 有不完整的统计数据，已跳过。"));
            }
            Ok(true) => {}
            Err(err) => report.notices.push(err),
        }

        let mut schema_daily: BTreeMap<i64, DailyRecord> = BTreeMap::new();
        match store.read_daily_rows(&id, |rows| aggregate_daily(rows, today, &mut schema_daily)) {
            Ok(Some(false)) => {
                report
                    .notices
                    .push(format!("{id} 有不完整的每日历史数据，已跳过。"));
            }
            Ok(None) if !script_outdated => report.notices.push(format!(
                "{id} 缺少每日统计文件，暂用最近 24 小时的计数。可运行 oh-my-rime-cli --stats <目录> --upgrade 补建文件。"
            )),
            Ok(_) => {}
            Err(err) => report.notices.push(err),
        }
        // During upgrade a partial v2 day may omit earlier v1 minutes.
        // The two snapshots overlap, so never sum them.
        for (day_index, rec) in fallback_days {
            if schema_daily
                .get(&day_index)
                .is_none_or(|day| day.total.chars < rec.total.chars)
            {
                schema_daily.insert(day_index, rec);
            }
        }

        schema.history = build_history(&schema_daily, today);

        for (sum, chars) in global_periods.iter_mut().zip(schema.activity.periods) {
            *sum += chars;
        }
        for (day_index, rec) in schema_daily {
            global_daily
                .entry(day_index)
                .and_modify(|existing| existing.merge(&rec))
                .or_insert(rec);
        }

        for (sum, row) in report.hours.iter_mut().zip(&schema.hours) {
            sum.add(row);
            schema.total.add(row);
        }
        for (sum, row) in report.buckets.iter_mut().zip(&schema.buckets) {
            sum.add(row);
        }
        report.total.add(&schema.total);
    }

    let global_active: Vec<u64> = (start..=now / 60)
        .map(|minute| slots[minute.rem_euclid(1440) as usize].chars)
        .collect();
    report.activity = compute_activity(&global_active, start, global_periods);
    merge_daily_activity(&slots, &mut global_daily);
    report.history = build_history(&global_daily, today);

    let missing_patch = report.schemas.iter().any(|s| s.enabled && !s.patched);
    if missing_patch {
        report.notices.push(
            "部分已开启方案的 .custom.yaml 缺少统计补丁或补丁已改动。请使用「修复补丁」或通过 --configure 指定完整方案列表。"
                .into(),
        );
    }
    let needs_redeploy = report
        .schemas
        .iter()
        .any(|s| (s.enabled && s.patched && !s.deployed) || (!s.enabled && s.deployed));
    if needs_redeploy {
        report.notices.push(
            if report.status == Status::Off {
                "已关闭统计。请重新部署 Rime 以移除统计处理器，然后刷新。"
            } else {
                "请重新部署 Rime 后刷新，让所选方案加载或移除统计扩展。"
            }
            .into(),
        );
    }
    Ok(report)
}

pub fn run(target: &str, action: Action, ids: Vec<String>, hours: usize) -> Result<Report, String> {
    run_checked(target, action, ids, hours, None)
}

pub fn run_checked(
    target: &str,
    action: Action,
    ids: Vec<String>,
    hours: usize,
    expected_ids: Option<&[String]>,
) -> Result<Report, String> {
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
                return Err("已安装统计扩展，请使用「管理方案」或 --configure 更改统计方案".into());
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
                    if store.script_outdated().is_none() {
                        return Err("统计脚本缺失或已改动，无法恢复".into());
                    }
                    store.switch(&mut state, Status::Active)?;
                }
                Action::Clear | Action::Uninstall => {
                    store.reset(state, action == Action::Uninstall)?
                }
                Action::Configure => {
                    // The desktop may be showing an older snapshot than the CLI.
                    // Never treat schemas absent from that snapshot as removals.
                    if expected_ids.is_some_and(|expected| {
                        expected.len() != state.ids.len()
                            || state.ids.iter().any(|id| !expected.contains(id))
                    }) {
                        return Err("统计方案已被其他操作更改，请刷新后重新选择。".into());
                    }
                    if ids.is_empty() || ids.len() > 128 {
                        return Err("请选择 1 至 128 个统计方案，如需全部关闭请使用卸载。".into());
                    }
                    let mut available = None;
                    for (i, id) in ids.iter().enumerate() {
                        // Control and case-insensitive filesystems must agree on identity.
                        if !valid_id(id)
                            || ids[..i].iter().any(|prev| prev.eq_ignore_ascii_case(id))
                            || state
                                .ids
                                .iter()
                                .any(|old| old != id && old.eq_ignore_ascii_case(id))
                        {
                            return Err("所选方案 ID 无效、重复或与已有方案仅大小写不同".into());
                        }
                        if state.ids.contains(id) {
                            continue;
                        }
                        let available =
                            available.get_or_insert_with(|| schemas(&store, &mut Vec::new()));
                        if !available.iter().any(|s| s.id == *id && !s.deployed) {
                            return Err(format!("{id} 未部署或已有统计处理器，请重新部署后再试"));
                        }
                    }
                    store.configure(state, ids)?;
                }
                Action::Upgrade => store.upgrade_script(&state.ids)?,
                _ => unreachable!(),
            }
        }
    }
    inspect(&store, hours, Utc::now().timestamp())
}

#[cfg(test)]
mod tests;
