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
    let size = ["control", "stats-a.bin", "stats-b.bin"]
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
            commits: 7
        }
    );
    assert!(r.notices.iter().any(|s| s.contains("不完整")));
    assert_eq!(f.report(1, now).total, r.hours[23]);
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
    local ctx={
        commit_notifier={connect=function(_,f) callback=f; return {disconnect=function() callback=nil end} end},
        composition={toSegmentation=function() return {size=0} end},
        get_commit_text=function() return "測𠀀a1🙂" end
    }
    rime_api={get_user_data_dir=function() return root.."/" end}
    local env={engine={context=ctx,schema={schema_id="a"}}}
    local minute=2879
    os.time=function()return minute*60 end
    m.init(env)
    assert(m.func()==2)
    callback(ctx)
    minute=2880
    callback(ctx)
    callback(ctx)
    -- Minor backward clock adjustment (1 minute) must not wipe existing counters.
    minute=2879
    callback(ctx)
    minute=2875
    callback(ctx)
    -- Counting resumes when the clock catches up.
    minute=2880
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
    let counts = f.report(24, 2880).total;
    assert_eq!(
        counts,
        Counts {
            chars: 20,
            han: 8,
            letters: 4,
            digits: 4,
            lengths: [0, 0, 0, 4],
            commits: 4,
            ..Counts::default()
        }
    );
    let data = fs::read(f.data.join("stats-a.bin")).unwrap();
    assert!(data.iter().all(u8::is_ascii));
    f.op(Action::Pause, &[]).unwrap();
    execute();
    assert_eq!(fs::read(f.data.join("stats-a.bin")).unwrap(), data);
}

#[test]
fn names_are_safe() {
    assert!(valid_id("double_pinyin_flypy"));
    assert!(!valid_id("../escape"));
}
