use super::*;
use std::{
    fs,
    io::{Seek, SeekFrom, Write},
    path::PathBuf,
    process::Command,
};
use tempfile::TempDir;

struct Fixture {
    _dir: TempDir,
    root: PathBuf,
    data: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("rime");
        let data = dir.path().join("rime.omr-stats");
        fs::create_dir_all(root.join("build")).unwrap();
        fs::write(
            root.join("build/default.yaml"),
            "schema_list: [{schema: a}, {schema: b}, {schema: a}, {schema: '../escape'}]",
        )
        .unwrap();
        for id in ["a", "b"] {
            fs::write(
                root.join(format!("build/{id}.schema.yaml")),
                format!(
                    "schema: {{schema_id: {id}, name: test}}\nengine: {{processors: [selector]}}"
                ),
            )
            .unwrap();
        }
        Self {
            _dir: dir,
            root,
            data,
        }
    }
    fn op(&self, action: Action, ids: &[&str]) -> Result<Report, String> {
        run(
            self.root.to_str().unwrap(),
            action,
            ids.iter().map(|s| s.to_string()).collect(),
            24,
        )
    }
    fn row(&self, id: &str, minute: i64, counts: &str) {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .open(self.data.join(format!("stats-{id}.bin")))
            .unwrap();
        file.seek(SeekFrom::Start(
            21 + (minute % 1440) as u64 * ROW_SIZE as u64,
        ))
        .unwrap();
        let row = format!("{minute} {counts}");
        writeln!(file, "{row:<127}").unwrap();
    }
    fn daily(&self, id: &str, day: i64, counts: &str) {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .open(self.data.join(format!("daily-{id}.bin")))
            .unwrap();
        file.seek(SeekFrom::Start(
            21 + (day % 365) as u64 * DAILY_ROW_SIZE as u64,
        ))
        .unwrap();
        let row = format!("{day} {counts}");
        writeln!(file, "{row:<191}").unwrap();
    }
    fn report(&self, hours: usize, minute: i64) -> Report {
        inspect(
            &Store::open(self.root.to_str().unwrap()).unwrap(),
            hours,
            minute * 60 + 11,
        )
        .unwrap()
    }
}

#[test]
fn opt_in_and_uninstall_do_not_touch_other_configuration() {
    let f = Fixture::new();
    let before = "# user custom\r\npatch:\r\n  menu/page_size: 8 # keep\r\n";
    let yaml = f.root.join("a.custom.yaml");
    fs::write(&yaml, before).unwrap();
    let report = f.op(Action::Report, &[]).unwrap();
    assert_eq!(report.status, Status::Off);
    assert_eq!(report.schemas.len(), 2);
    for ids in [
        vec![],
        vec!["a", "a"],
        vec!["../escape"],
        vec!["not-deployed"],
    ] {
        assert!(f.op(Action::Enable, &ids).is_err());
    }
    assert!(!f.data.exists() && !f.root.join("lua").exists());
    let active = f.op(Action::Enable, &["a"]).unwrap();
    assert!(active.schemas[0].enabled && !active.schemas[0].deployed && !active.schemas[1].enabled);
    assert!(!f.root.join("b.custom.yaml").exists());
    assert!(f.op(Action::Enable, &["a"]).is_err());
    assert_eq!(f.op(Action::Pause, &[]).unwrap().status, Status::Paused);
    assert_eq!(f.op(Action::Clear, &[]).unwrap().status, Status::Paused);
    assert_eq!(f.op(Action::Resume, &[]).unwrap().status, Status::Active);
    fs::write(f.data.join("other"), "keep").unwrap();
    assert_eq!(f.op(Action::Uninstall, &[]).unwrap().status, Status::Off);
    assert_eq!(fs::read_to_string(yaml).unwrap(), before);
    assert!(f.data.join("other").exists());
    assert!(
        !f.data.join("control").exists() && !f.root.join("lua/omr_input_statistics.lua").exists()
    );
    // Unrelated files (e.g. macOS .DS_Store) left in .omr-stats must not block re-enabling.
    let reenabled = f.op(Action::Enable, &["a"]).unwrap();
    assert_eq!(reenabled.status, Status::Active);
    assert!(f.data.join("other").exists());
    assert_eq!(f.op(Action::Uninstall, &[]).unwrap().status, Status::Off);
}

#[test]
fn cache_size_only_includes_control_and_enabled_counters() {
    let f = Fixture::new();
    let off = f.op(Action::Report, &[]).unwrap();
    assert_eq!(PathBuf::from(off.cache_dir), f.data);
    assert_eq!(off.cache_bytes, 0);
    assert!(!f.data.exists());

    let active = f.op(Action::Enable, &["a", "b"]).unwrap();
    fs::write(f.data.join("other"), "keep").unwrap();
    f.row("a", 1440, "1 1 0 0 1 0 0 0 1 1");
    let report = f.report(6, 1440);
    let size = [
        "control",
        "stats-a.bin",
        "daily-a.bin",
        "stats-b.bin",
        "daily-b.bin",
    ]
    .iter()
    .map(|name| fs::metadata(f.data.join(name)).unwrap().len())
    .sum::<u64>();
    assert_eq!(report.cache_bytes, size);
    assert!(size > active.cache_bytes);
    let cleared = f.op(Action::Clear, &[]).unwrap();
    assert_eq!(cleared.status, Status::Active);
    assert_eq!(cleared.cache_bytes, active.cache_bytes);
    assert_eq!(fs::read(f.data.join("other")).unwrap(), b"keep");
}

#[test]
fn orphaned_counters_block_reinstallation_without_partial_edits() {
    let f = Fixture::new();
    fs::create_dir(&f.data).unwrap();
    let orphan = f.data.join("stats-b.bin");
    fs::write(&orphan, "old data").unwrap();
    assert!(f.op(Action::Enable, &["a"]).is_err());
    assert_eq!(fs::read(orphan).unwrap(), b"old data");
    assert!(!f.root.join("lua").exists() && !f.data.join("control").exists());
}

#[test]
fn rolling_hours_exclude_old_future_and_broken_slots() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a", "b"]).unwrap();
    let one = "2 2 0 0 0 1 0 0 1 1";
    let now = 4329;
    for minute in [now - 1439, now - 1380, now - 1379, now - 60, now - 59, now] {
        f.row("a", minute, one);
    }
    f.row("b", now - 1440, one);
    f.row("b", now + 1, one);
    f.row("b", now - 12, "4 1 2 1 0 0 1 0 1 0");
    f.row("b", now - 10, "1 2 3 4 5 6 7 8 9 10");
    let r = f.report(24, now);
    assert_eq!(r.hours.len(), 24);
    assert_eq!(r.hours[0].commits, 2);
    assert_eq!(r.hours[1].commits, 1);
    assert_eq!(r.hours[23].commits, 3);
    assert_eq!(
        r.total,
        Counts {
            chars: 16,
            han: 13,
            letters: 2,
            digits: 1,
            lengths: [0, 6, 1, 0],
            choices: 7,
            first: 6,
            commits: 7,
            ..Counts::default()
        }
    );
    assert_eq!(r.activity.active_minutes, 7);
    assert_eq!(r.activity.peak_minute_chars, 4);
    assert!(r.notices.iter().any(|s| s.contains("不完整")));
    assert_eq!(f.report(1, now).total, r.hours[23]);
    assert_eq!(f.report(6, now).bucket_minutes, 15);
    assert_eq!(f.report(6, now).buckets.len(), 24);
    f.op(Action::Clear, &[]).unwrap();
    assert_eq!(f.report(24, now).total, Counts::default());
}

#[test]
fn preflight_rejects_multiple_file_conflicts_without_partial_edits() {
    let f = Fixture::new();
    fs::write(f.root.join("b.custom.yaml"), "patch: [invalid").unwrap();
    assert!(f.op(Action::Enable, &["a", "b"]).is_err());
    assert!(!f.root.join("a.custom.yaml").exists() && !f.data.exists());
    fs::create_dir(f.root.join("lua")).unwrap();
    let script = f.root.join("lua/omr_input_statistics.lua");
    fs::write(&script, "user").unwrap();
    assert!(f.op(Action::Enable, &["a"]).is_err());
    assert_eq!(fs::read_to_string(script).unwrap(), "user");
}

#[test]
fn user_edits_to_the_script_block_resume_and_uninstall() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    let script = f.root.join("lua/omr_input_statistics.lua");
    let mut edited = fs::read(&script).unwrap();
    edited.extend_from_slice(b"-- local edit\n");
    fs::write(&script, &edited).unwrap();
    assert!(f.op(Action::Upgrade, &[]).is_err());
    assert!(f.op(Action::Uninstall, &[]).is_err());
    assert!(f.op(Action::Resume, &[]).is_err());
    assert_eq!(f.op(Action::Report, &[]).unwrap().status, Status::Paused);
    assert_eq!(fs::read(script).unwrap(), edited);
}

#[test]
fn uninstall_pauses_on_modified_patch() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a", "b"]).unwrap();
    let path = f.root.join("b.custom.yaml");
    let edited = fs::read_to_string(&path)
        .unwrap()
        .replace(patch::PROCESSOR, "not_managed");
    fs::write(&path, &edited).unwrap();
    assert!(f.op(Action::Uninstall, &[]).is_err());
    assert_eq!(f.op(Action::Report, &[]).unwrap().status, Status::Paused);
    assert_eq!(fs::read_to_string(path).unwrap(), edited);
    assert!(f.root.join("a.custom.yaml").exists());
}

#[cfg(unix)]
#[test]
fn linked_patch_is_not_replaced() {
    let f = Fixture::new();
    std::os::unix::fs::symlink(
        f.root.join("build/default.yaml"),
        f.root.join("a.custom.yaml"),
    )
    .unwrap();
    assert!(f.op(Action::Enable, &["a"]).is_err());
    assert!(f.root.join("a.custom.yaml").is_symlink());
}

#[test]
fn lua_counters_match_rust_reader_when_lua_available() {
    let Some(lua) = ["lua5.4", "lua5.3", "lua"].into_iter().find(|cmd| {
        Command::new(cmd)
            .args(["-e", "assert(utf8 and utf8.codes)"])
            .output()
            .is_ok_and(|o| o.status.success())
    }) else {
        return;
    };
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    let script = r#"
    local root = os.getenv("OMR_TEST_ROOT")
    local m=dofile(root.."/lua/omr_input_statistics.lua")
    local callback
    local sel_idx = 0
    local cand_type = "user_phrase"
    local ctx={
        commit_notifier={connect=function(_,f) callback=f; return {disconnect=function() callback=nil end} end},
        composition={
            toSegmentation=function() return {size=1} end,
            back=function() return {
                selected_index = sel_idx,
                get_selected_candidate=function() return {
                    get_genuine=function() return { type = cand_type } end
                } end
            } end
        },
        get_commit_text=function() return "測𠀀a1🙂，!" end
    }
    rime_api={get_user_data_dir=function() return root.."/" end}
    local env={engine={context=ctx,schema={schema_id="a"}}}
    local minute=2879
    os.time=function()return minute*60 end
    m.init(env)
    assert(m.func()==2)
    callback(ctx)
    minute=2880
    sel_idx=6
    cand_type="sentence"
    callback(ctx)
    sel_idx=1
    cand_type="phrase"
    callback(ctx)
    -- Minor backward clock adjustment (1 minute) must not wipe existing counters.
    minute=2879
    callback(ctx)
    minute=2875
    callback(ctx)
    -- Counting resumes when the clock catches up.
    minute=2880
    sel_idx=0
    cand_type="phrase"
    callback(ctx)
    m.fini(env)
    assert(callback==nil)
 "#;
    let execute = || {
        assert!(Command::new(lua)
            .env("OMR_TEST_ROOT", &f.root)
            .args(["-e", script])
            .status()
            .unwrap()
            .success())
    };
    execute();
    let report = f.report(24, 2880);
    assert_eq!(
        report.total,
        Counts {
            chars: 28,
            han: 8,
            letters: 4,
            digits: 4,
            lengths: [0, 0, 0, 4],
            commits: 4,
            choices: 4,
            first: 2,
            rank_2_3: 1,
            rank_4_5: 0,
            rank_page: 1,
            src_phrase: 2,
            src_user: 1,
            src_sentence: 1,
            cjk_punct: 4,
            ascii_punct: 4,
            emoji: 4,
            max_len: 7,
        }
    );
    assert_eq!(report.activity.active_minutes, 2);
    assert_eq!(report.activity.peak_minute_chars, 21);
    assert_eq!(report.history.all_time_chars, 28);
    assert!(report.history.total_days_active >= 1);
    let data = fs::read(f.data.join("stats-a.bin")).unwrap();
    assert!(data.iter().all(u8::is_ascii));
    let daily = fs::read(f.data.join("daily-a.bin")).unwrap();
    f.op(Action::Pause, &[]).unwrap();
    execute();
    assert_eq!(fs::read(f.data.join("stats-a.bin")).unwrap(), data);
    assert_eq!(fs::read(f.data.join("daily-a.bin")).unwrap(), daily);

    // A running v1 instance may have written choices in the minute of redeployment.
    f.op(Action::Clear, &[]).unwrap();
    fs::write(f.data.join("stats-a.bin"), b"OMR1\n000000000002879\n").unwrap();
    f.row("a", 2879, "2 2 0 0 1 0 0 0 1 0");
    f.op(Action::Resume, &[]).unwrap();
    execute();
    let mixed = f.report(24, 2880);
    assert_eq!(mixed.total.chars, 30);
    assert_eq!(mixed.total.choices, 5);
    assert_eq!(mixed.total.first, 2);
    assert_eq!(mixed.total.src_user, 1);
    assert_eq!(mixed.history.all_time_chars, 30);
    assert!(!mixed.notices.iter().any(|n| n.contains("不完整")));

    // An in-flight notifier must not recreate counters after removal.
    fs::remove_file(f.data.join("daily-a.bin")).unwrap();
    execute();
    assert!(!f.data.join("daily-a.bin").exists());
    assert!(f
        .report(24, 2880)
        .notices
        .iter()
        .any(|n| n.contains("--upgrade")));
    f.op(Action::Upgrade, &[]).unwrap();
    fs::write(f.data.join("stats-a.bin"), b"invalid").unwrap();
    execute();
    assert_eq!(fs::metadata(f.data.join("daily-a.bin")).unwrap().len(), 21);
}

const DAILY_SAMPLE: &str = "12 10 1 1 0 2 1 1 4 3 1 0 0 2 1 1 0 0 0 5 3 6 0 4 8 0";

#[test]
fn damaged_daily_counters_do_not_break_the_report() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    let now = 20_000 * 1440;
    let (today, _) = local_day_and_period(now * 60);
    f.daily("a", today, DAILY_SAMPLE);
    f.daily("a", i64::MAX, DAILY_SAMPLE);
    f.daily(
        "a",
        today - 1,
        &DAILY_SAMPLE.replace("0 4 8 0", "0 18446744073709551615 8 0"),
    );
    f.daily("a", today - 2, &DAILY_SAMPLE.replace("3 6 0", "9 6 0"));
    let report = f.report(24, now);
    assert_eq!(report.history.all_time_chars, 12);
    assert!(report.notices.iter().any(|n| n.contains("每日历史")));
}

#[test]
fn hourly_filter_does_not_shorten_legacy_history_or_bridge_inactive_minutes() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a", "b"]).unwrap();
    let now = 20_000 * 1440 + 720;
    for m in [now - 1440 + 1, now - 2, now] {
        f.row("a", m, "1 1 0 0 1 0 0 0 1 1");
    }
    f.row("b", now, "1 1 0 0 1 0 0 0 1 1");
    let r = f.report(1, now);
    assert_eq!(r.total.chars, 3);
    assert_eq!(r.activity.active_minutes, 2);
    assert_eq!(r.activity.peak_minute_chars, 2);
    assert_eq!(r.activity.longest_streak_minutes, 1);
    assert_eq!(r.activity.periods.iter().sum::<u64>(), 3);
    assert_eq!(r.history.all_time_chars, 4);
    assert_eq!(
        r.history.days.iter().map(|d| d.active_minutes).sum::<u64>(),
        3
    );
    assert_eq!(r.history.days.last().unwrap().peak_minute_chars, 2);
    assert!(!r.history.days.last().unwrap().activity_by_schema);
    assert_eq!(r.history, f.report(24, now).history);
}

#[test]
fn upgrade_validates_existing_daily_files_before_writing() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a", "b"]).unwrap();
    f.op(Action::Pause, &[]).unwrap();
    fs::remove_file(f.data.join("daily-a.bin")).unwrap();
    fs::write(f.data.join("daily-b.bin"), "other data").unwrap();
    assert!(f.op(Action::Upgrade, &[]).is_err());
    assert!(!f.data.join("daily-a.bin").exists());
    assert_eq!(fs::read(f.data.join("daily-b.bin")).unwrap(), b"other data");
    fs::remove_file(f.data.join("daily-b.bin")).unwrap();
    assert_eq!(f.op(Action::Upgrade, &[]).unwrap().status, Status::Paused);
    assert!(f.data.join("daily-a.bin").exists());
    assert!(f.data.join("daily-b.bin").exists());
}

#[test]
fn v2_daily_rows_and_streaks_aggregate_across_schemas() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a", "b"]).unwrap();
    let now = 20_000 * 86_400 + 43_200; // day ~20000
    let (today, _) = local_day_and_period(now);

    f.daily("a", today - 2, DAILY_SAMPLE);
    f.daily("a", today - 1, DAILY_SAMPLE);
    f.daily("b", today, DAILY_SAMPLE);

    let report = inspect(&Store::open(f.root.to_str().unwrap()).unwrap(), 24, now).unwrap();
    assert_eq!(report.history.total_days_active, 3);
    assert_eq!(report.history.streak_days, 3);
    assert_eq!(report.history.all_time_chars, 36);
    assert_eq!(report.history.best_day_chars, 12);
    assert_eq!(report.history.periods, [0, 12, 24, 0]);
    f.daily("b", today - 2, DAILY_SAMPLE);
    let report = f.report(6, now / 60);
    assert!(report.history.days[0].activity_by_schema);
    assert_eq!(report.history.days[0].active_minutes, 6);
    assert_eq!(report.history.days[0].peak_minute_chars, 6);
}

#[test]
fn configure_repairs_missing_patch_and_adds_or_removes_schemas_preserving_data() {
    let f = Fixture::new();
    let original = "patch:\n  \"menu/page_size\": 5\n";
    let a_yaml = f.root.join("a.custom.yaml");
    fs::write(&a_yaml, original).unwrap();

    // 1. Enable schema `a` and write a counter row.
    let enabled = f.op(Action::Enable, &["a"]).unwrap();
    assert!(enabled.schemas[0].enabled && enabled.schemas[0].patched);
    f.row("a", 1440, "2 2 0 0 0 1 0 0 1 1");

    // 2. Simulate user manually removing the statistics patch line from a.custom.yaml.
    fs::write(&a_yaml, original).unwrap();
    let broken = f.report(24, 1440);
    assert!(broken.schemas[0].enabled && !broken.schemas[0].patched);
    assert!(broken.notices.iter().any(|n| n.contains("缺少统计补丁")));

    // 3. Configure with ["a", "b"]: repairs `a`'s patch, preserves `a`'s data, and adds `b`.
    let updated = f.op(Action::Configure, &["a", "b"]).unwrap();
    assert!(updated.schemas[0].enabled && updated.schemas[0].patched);
    assert!(updated.schemas[1].enabled && updated.schemas[1].patched);
    assert!(fs::read_to_string(&a_yaml)
        .unwrap()
        .contains(patch::PROCESSOR));
    assert!(fs::read_to_string(f.root.join("b.custom.yaml"))
        .unwrap()
        .contains(patch::PROCESSOR));
    assert_eq!(f.report(24, 1440).total.chars, 2);

    // 4. Remove `a`, keep `b`: removes `a`'s patch & counters without touching `b`.
    f.row("b", 1440, "3 3 0 0 0 0 1 0 1 1");
    let pruned = f.op(Action::Configure, &["b"]).unwrap();
    assert!(!pruned.schemas[0].enabled && !pruned.schemas[0].patched);
    assert!(pruned.schemas[1].enabled && pruned.schemas[1].patched);
    assert_eq!(fs::read_to_string(&a_yaml).unwrap(), original);
    assert!(!f.data.join("stats-a.bin").exists());
    assert_eq!(f.report(24, 1440).total.chars, 3);
}

#[test]
fn configure_conflict_keeps_the_active_selection_and_history() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    f.row("a", 1440, "2 2 0 0 0 1 0 0 1 1");
    f.daily("a", 20000, DAILY_SAMPLE);
    let previous = fs::read(f.data.join("daily-a.bin")).unwrap();
    let patch = fs::read(f.root.join("a.custom.yaml")).unwrap();
    fs::write(f.root.join("b.custom.yaml"), "patch: [invalid").unwrap();
    assert!(f.op(Action::Configure, &["b"]).is_err());
    let r = f.report(24, 1440);
    assert_eq!(r.status, Status::Active);
    assert!(r.schemas[0].enabled && !r.schemas[1].enabled);
    assert_eq!(r.total.chars, 2);
    assert_eq!(fs::read(f.data.join("daily-a.bin")).unwrap(), previous);
    assert_eq!(fs::read(f.root.join("a.custom.yaml")).unwrap(), patch);
    assert!(!f.data.join("stats-b.bin").exists());
}

#[test]
fn configure_rejects_unowned_counters_and_existing_processors() {
    for file in ["stats-b.bin", "daily-b.bin"] {
        let f = Fixture::new();
        f.op(Action::Enable, &["a"]).unwrap();
        let orphan = f.data.join(file);
        fs::copy(f.data.join("stats-a.bin"), &orphan).unwrap();
        assert!(f.op(Action::Configure, &["a", "b"]).is_err());
        assert!(orphan.exists());
        assert!(!f.root.join("b.custom.yaml").exists());
        assert_eq!(f.report(24, 1440).status, Status::Active);
    }
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    fs::write(
        f.root.join("build/b.schema.yaml"),
        format!(
            "schema: {{schema_id: b}}\nengine: {{processors: [\"{}\"]}}",
            patch::PROCESSOR
        ),
    )
    .unwrap();
    assert!(f.op(Action::Configure, &["a", "b"]).is_err());
    assert!(!f.root.join("b.custom.yaml").exists());
}

#[test]
fn configure_ignores_commented_processors_and_refuses_foreign_entries() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    let yaml = f.root.join("a.custom.yaml");
    let comment = format!("# {}\npatch:\n  menu/page_size: 8\n", patch::PROCESSOR);
    fs::write(&yaml, &comment).unwrap();
    assert!(!f.report(24, 1440).schemas[0].patched);
    assert!(f.op(Action::Configure, &["a"]).unwrap().schemas[0].patched);
    let unmarked = format!(
        "patch:\n  \"engine/processors/@next\": \"{}\"\n",
        patch::PROCESSOR
    );
    fs::write(&yaml, &unmarked).unwrap();
    assert!(!f.report(24, 1440).schemas[0].patched);
    assert!(f.op(Action::Configure, &["a"]).is_err());
    assert_eq!(fs::read_to_string(yaml).unwrap(), unmarked);
    assert_eq!(f.report(24, 1440).status, Status::Active);
}

#[test]
fn configure_repairs_only_the_missing_entry_and_keeps_pause_state() {
    for original in [
        None,
        Some("other: yes\r\n"),
        Some("patch:\n  menu/page_size: 4\n"),
    ] {
        let f = Fixture::new();
        let yaml = f.root.join("a.custom.yaml");
        if let Some(text) = original {
            fs::write(&yaml, text).unwrap();
        }
        f.op(Action::Enable, &["a"]).unwrap();
        f.op(Action::Pause, &[]).unwrap();
        let installed = fs::read_to_string(&yaml).unwrap();
        let broken: String = installed
            .split_inclusive('\n')
            .filter(|line| !line.contains(patch::PROCESSOR))
            .collect();
        fs::write(&yaml, broken).unwrap();
        let result = f.op(Action::Configure, &["a", "b"]).unwrap();
        assert_eq!(result.status, Status::Paused);
        assert_eq!(fs::read_to_string(&yaml).unwrap(), installed);
        f.op(Action::Configure, &["b"]).unwrap();
        assert_eq!(fs::read_to_string(yaml).ok().as_deref(), original);
        assert!(!f.data.join("daily-a.bin").exists());
    }
}

#[test]
fn configure_does_not_accept_case_aliases_after_a_schema_rename() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    fs::write(
        f.root.join("build/default.yaml"),
        "schema_list: [{schema: A}]",
    )
    .unwrap();
    fs::write(
        f.root.join("build/A.schema.yaml"),
        "schema: {schema_id: A}\nengine: {processors: [selector]}",
    )
    .unwrap();
    for ids in [vec!["a", "A"], vec!["A"]] {
        assert!(f.op(Action::Configure, &ids).is_err());
        assert_eq!(f.op(Action::Report, &[]).unwrap().status, Status::Active);
    }
}

#[cfg(unix)]
#[test]
fn configure_refuses_linked_counters() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    std::os::unix::fs::symlink(f.data.join("stats-a.bin"), f.data.join("stats-b.bin")).unwrap();
    assert!(f.op(Action::Configure, &["a", "b"]).is_err());
    assert!(!f.root.join("b.custom.yaml").exists());
    assert!(f.data.join("stats-b.bin").is_symlink());
}

#[test]
fn stale_desktop_selection_cannot_remove_a_newly_enabled_schema() {
    let f = Fixture::new();
    f.op(Action::Enable, &["a"]).unwrap();
    f.op(Action::Configure, &["a", "b"]).unwrap();
    f.row("b", 1440, "2 2 0 0 0 1 0 0 1 1");
    let configure = |expected: &[String]| {
        run_checked(
            f.root.to_str().unwrap(),
            Action::Configure,
            vec!["a".into()],
            24,
            Some(expected),
        )
    };
    assert!(configure(&["a".into()]).unwrap_err().contains("刷新"));
    let report = f.report(24, 1440);
    assert_eq!(report.total.chars, 2);
    assert!(report.schemas[1].enabled && report.schemas[1].patched);
    assert_eq!(report.status, Status::Active);
    // Report order can differ from the order recorded by the CLI.
    configure(&["b".into(), "a".into()]).unwrap();
    assert!(!f.data.join("stats-b.bin").exists());
}

#[test]
fn names_are_safe() {
    assert!(valid_id("double_pinyin_flypy"));
    assert!(!valid_id("../escape"));
}
