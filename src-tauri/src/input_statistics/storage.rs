//! Files managed by the optional statistics extension. No filesystem changes on inspection.
use super::{patch, valid_id, Status};
use crate::rime_core::{expand_home, STATS_SCRIPT_PATH as SCRIPT_PATH};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

const SCRIPT: &[u8] = include_bytes!("../../resources/input_statistics.lua");
const HEADER: &[u8] = b"OMR1\n000000000000000\n";
pub(super) const ROW_SIZE: usize = 128;
pub(super) const DAILY_ROW_SIZE: usize = 192;
const CAPACITY: usize = ROW_SIZE * 1440 + HEADER.len();
const DAILY_CAPACITY: usize = DAILY_ROW_SIZE * 365 + HEADER.len();
const TEXT_LIMIT: usize = 1024 * 1024;

fn managed_script(script: &[u8]) -> bool {
    // Also accept previous official script versions (LF or CRLF). Upgrading OMR
    // must not prevent resuming, upgrading, or uninstalling an existing installation.
    script == SCRIPT
        || matches!(
            format!("{:x}", Sha256::digest(script)).as_str(),
            "bdae66cbca12eb238f91ca29e06fb039923100fa33219b730957b33d12e98956"
                | "6a70cc200f945981951dcfb1488f6c3d1e7e85981600ab1438140c05fc4902e8"
                | "1b2dd81c140e1362e40b0c8af6962c36e3fb12690413f3db83e431aa8a21d116"
                | "d36021d5d8fe329e6769f6feb3c471d1c5660a89e3c39c82d931fd4f48407e7c"
                // First v2 preview.
                | "e7e90ec16b06568e7f923b531803fff33ccab2aa567c6d1f08483e11bf1589a3"
                | "af04ed5749ada5ffb8528e272cd3a1949082c305b4ddcfdb22baddab0d8cb804"
        )
}

pub(super) struct Store {
    pub root: PathBuf,
    data: PathBuf,
}

#[derive(Debug)]
pub(super) struct Control {
    pub status: Status,
    pub ids: Vec<String>,
}

impl Control {
    fn bytes(&self) -> Vec<u8> {
        let status = if self.status == Status::Active {
            "active"
        } else {
            "paused"
        };
        format!("OMR1:{status}\n{}\n", self.ids.join("\n")).into_bytes()
    }
}

fn check_dir(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => Ok(true),
        Ok(_) => Err(format!("{} 不是普通目录，已停止操作", path.display())),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("无法访问 {}（{e}）", path.display())),
    }
}

fn read(path: &Path, limit: usize) -> Result<Option<Vec<u8>>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && meta.len() <= limit as u64 => (),
        Ok(_) => return Err(format!("{} 不是普通文件或体积过大", path.display())),
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("无法访问 {}（{e}）", path.display())),
    }
    let mut data = Vec::new();
    File::open(path)
        .and_then(|f| f.take(limit as u64 + 1).read_to_end(&mut data))
        .map_err(|e| format!("无法读取 {}（{e}）", path.display()))?;
    if data.len() > limit {
        return Err("文件过大".into());
    }
    Ok(Some(data))
}

fn replace(path: &Path, before: Option<&[u8]>, after: Option<&[u8]>) -> Result<(), String> {
    if read(path, TEXT_LIMIT)?.as_deref() != before {
        return Err(format!("{} 已被其他程序修改，请刷新后重试", path.display()));
    }
    let write = || -> io::Result<()> {
        if let Some(bytes) = after {
            let mut temp = NamedTempFile::new_in(path.parent().unwrap())?;
            temp.write_all(bytes)?;
            if before.is_some() {
                let old = fs::metadata(path)?;
                // Rime caches patch timestamps in whole seconds. A quick install/deploy/
                // uninstall must invalidate that cache even on the same clock tick.
                if path.extension().is_some_and(|ext| ext == "yaml") {
                    let seconds = |meta: &fs::Metadata| {
                        meta.modified()
                            .ok()?
                            .duration_since(UNIX_EPOCH)
                            .ok()
                            .map(|t| t.as_secs())
                    };
                    if let Some(modified) =
                        seconds(&temp.as_file().metadata()?).filter(|t| Some(*t) == seconds(&old))
                    {
                        temp.as_file()
                            .set_modified(UNIX_EPOCH + Duration::from_secs(modified + 1))?;
                    }
                }
                temp.as_file().set_permissions(old.permissions())?;
            }
            temp.as_file().sync_all()?;
            if before.is_none() {
                temp.persist_noclobber(path)?;
            } else {
                temp.persist(path)?;
            }
        } else if before.is_some() {
            fs::remove_file(path)?;
        }
        Ok(())
    };
    write().map_err(|e| format!("写入 {} 失败（{e}）", path.display()))
}

enum PatchAction {
    Install,
    Repair,
    Remove,
}

#[derive(Clone, Copy)]
enum CounterAction {
    Add,
    Keep,
    Clear,
    Remove,
}

struct Change {
    path: PathBuf,
    before: Option<Vec<u8>>,
    after: Option<Vec<u8>>,
}

fn apply(changes: &[Change]) -> Result<(), String> {
    for (i, change) in changes.iter().enumerate() {
        if let Err(mut error) = replace(
            &change.path,
            change.before.as_deref(),
            change.after.as_deref(),
        ) {
            for done in changes[..i].iter().rev() {
                if let Err(failure) =
                    replace(&done.path, done.after.as_deref(), done.before.as_deref())
                {
                    error.push_str(&format!("。回滚失败：{failure}"));
                }
            }
            return Err(error);
        }
    }
    Ok(())
}

#[cfg(test)]
#[test]
fn rollback_preserves_concurrent_edits() {
    let dir = tempfile::tempdir().unwrap();
    let first = dir.path().join("first");
    let second = dir.path().join("second");
    fs::write(&first, b"before").unwrap();
    fs::write(&second, b"edited").unwrap();
    let changes = [&first, &second].map(|path| Change {
        path: path.clone(),
        before: Some(b"before".to_vec()),
        after: Some(b"new".to_vec()),
    });
    assert!(apply(&changes).is_err());
    assert_eq!(fs::read(first).unwrap(), b"before");
    assert_eq!(fs::read(second).unwrap(), b"edited");
}

impl Store {
    pub fn open(target: &str) -> Result<Self, String> {
        if target.trim().is_empty() {
            return Err("请选择 Rime 用户目录".into());
        }
        let root = std::path::absolute(expand_home(target.trim())).map_err(|e| e.to_string())?;
        if !root.is_dir() {
            return Err("Rime 用户目录不存在，请选择正确的目录".into());
        }
        let mut name = root
            .file_name()
            .ok_or("请选择具体的 Rime 用户目录")?
            .to_owned();
        name.push(".omr-stats");
        let data = root.with_file_name(name);
        check_dir(&data)?;
        Ok(Self { root, data })
    }

    pub fn control(&self) -> Result<Control, String> {
        let Some(bytes) = read(&self.data.join("control"), 16 * 1024)? else {
            return Ok(Control {
                status: Status::Off,
                ids: vec![],
            });
        };
        let invalid = "统计控制文件异常，请检查 .omr-stats 目录";
        let mut lines = std::str::from_utf8(&bytes).map_err(|_| invalid)?.lines();
        let status = match lines.next() {
            Some("OMR1:active") => Status::Active,
            Some("OMR1:paused") => Status::Paused,
            _ => return Err(invalid.into()),
        };
        let mut ids = Vec::new();
        for id in lines {
            if !valid_id(id)
                || ids.iter().any(|s: &String| s.eq_ignore_ascii_case(id))
                || ids.len() >= 128
            {
                return Err(invalid.into());
            }
            ids.push(id.to_owned());
        }
        let state = Control { status, ids };
        if state.ids.is_empty() || state.bytes() != bytes {
            return Err(invalid.into());
        }
        Ok(state)
    }

    // None means missing or locally edited. Classify a single snapshot.
    pub fn script_outdated(&self) -> Option<bool> {
        if !check_dir(&self.root.join("lua")).ok()? {
            return None;
        }
        let script = read(&self.root.join(SCRIPT_PATH), TEXT_LIMIT).ok()??;
        managed_script(&script).then_some(script != SCRIPT)
    }

    fn path(&self, id: &str) -> PathBuf {
        self.data.join(format!("stats-{id}.bin"))
    }

    fn daily_path(&self, id: &str) -> PathBuf {
        self.data.join(format!("daily-{id}.bin"))
    }

    fn counter(&self, id: &str) -> Result<Vec<u8>, String> {
        self.minute_counter(id)?
            .ok_or_else(|| format!("{id} 缺少统计文件"))
    }

    fn minute_counter(&self, id: &str) -> Result<Option<Vec<u8>>, String> {
        let Some(bytes) = read(&self.path(id), CAPACITY)? else {
            return Ok(None);
        };
        if bytes.len() < HEADER.len()
            || !bytes.starts_with(b"OMR1\n")
            || bytes[HEADER.len() - 1] != b'\n'
            || !bytes[5..HEADER.len() - 1].iter().all(u8::is_ascii_digit)
        {
            return Err(format!("{id} 的统计文件格式无效"));
        }
        Ok(Some(bytes))
    }

    fn daily_counter(&self, id: &str) -> Result<Option<Vec<u8>>, String> {
        let Some(bytes) = read(&self.daily_path(id), DAILY_CAPACITY)? else {
            return Ok(None);
        };
        if bytes.len() < HEADER.len()
            || !bytes.starts_with(b"OMR1\n")
            || bytes[HEADER.len() - 1] != b'\n'
            || !bytes[5..HEADER.len() - 1].iter().all(u8::is_ascii_digit)
        {
            return Err(format!("{id} 的每日统计文件格式无效"));
        }
        Ok(Some(bytes))
    }

    pub fn read_rows(&self, id: &str, read: impl FnOnce(&[u8]) -> bool) -> Result<bool, String> {
        let bytes = self.counter(id)?;
        Ok(read(&bytes[HEADER.len()..]))
    }

    pub fn read_daily_rows(
        &self,
        id: &str,
        read: impl FnOnce(&[u8]) -> bool,
    ) -> Result<Option<bool>, String> {
        Ok(self
            .daily_counter(id)?
            .map(|bytes| read(&bytes[HEADER.len()..])))
    }

    pub fn is_patched(&self, id: &str) -> bool {
        read(&self.root.join(format!("{id}.custom.yaml")), TEXT_LIMIT)
            .ok()
            .flatten()
            .is_some_and(|bytes| std::str::from_utf8(&bytes).is_ok_and(patch::installed))
    }

    fn patch(&self, id: &str, action: PatchAction) -> Result<Change, String> {
        let path = self.root.join(format!("{id}.custom.yaml"));
        let before = read(&path, TEXT_LIMIT)?;
        let text = before
            .as_deref()
            .map(std::str::from_utf8)
            .transpose()
            .map_err(|_| format!("{id}.custom.yaml 需要 UTF-8 编码"))?;
        let edited = match action {
            PatchAction::Install => patch::install(text).map(Some),
            PatchAction::Repair => patch::repair(text).map(Some),
            PatchAction::Remove => text.map_or(Ok(None), patch::remove),
        }
        .map_err(|e| format!("{id}.custom.yaml：{e}"))?;
        if edited.as_ref().is_some_and(|s| s.len() > TEXT_LIMIT) {
            return Err(format!("{id}.custom.yaml 过大"));
        }
        Ok(Change {
            path,
            before,
            after: edited.map(String::into_bytes),
        })
    }

    pub fn data_dir(&self) -> &Path {
        &self.data
    }

    pub fn cache_bytes(&self, ids: &[String]) -> u64 {
        let mut total = fs::symlink_metadata(self.data.join("control"))
            .ok()
            .filter(|m| m.is_file())
            .map_or(0, |m| m.len());
        for id in ids {
            for path in [self.path(id), self.daily_path(id)] {
                if let Ok(meta) = fs::symlink_metadata(path) {
                    if meta.is_file() {
                        total = total.saturating_add(meta.len());
                    }
                }
            }
        }
        total
    }

    fn has_managed_files(&self) -> Result<bool, String> {
        let entries = fs::read_dir(&self.data)
            .map_err(|e| format!("无法读取统计目录 {}（{e}）", self.data.display()))?;
        for entry in entries {
            let entry = entry.map_err(|e| format!("读取统计目录失败（{e}）"))?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name == "control"
                || ((name.starts_with("stats-") || name.starts_with("daily-"))
                    && name.ends_with(".bin"))
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub fn install(&self, ids: Vec<String>) -> Result<(), String> {
        let lua = self.root.join("lua");
        let has_lua = check_dir(&lua)?;
        let script = self.root.join(SCRIPT_PATH);
        if read(&script, TEXT_LIMIT)?.is_some() {
            return Err("已存在 lua/omr_input_statistics.lua，无法覆盖".into());
        }
        let has_data = check_dir(&self.data)?;
        if has_data && self.has_managed_files()? {
            return Err(format!(
                "统计目录 {} 已存在统计文件，无法覆盖",
                self.data.display()
            ));
        }
        let mut changes = vec![Change {
            path: script,
            before: None,
            after: Some(SCRIPT.to_vec()),
        }];
        for id in &ids {
            changes.push(self.patch(id, PatchAction::Install)?);
            changes.push(Change {
                path: self.path(id),
                before: None,
                after: Some(HEADER.to_vec()),
            });
            changes.push(Change {
                path: self.daily_path(id),
                before: None,
                after: Some(HEADER.to_vec()),
            });
        }
        let control = Control {
            status: Status::Active,
            ids,
        };
        // Publish consent last, only once every patch and empty counter is ready.
        changes.push(Change {
            path: self.data.join("control"),
            before: None,
            after: Some(control.bytes()),
        });
        if !has_data {
            let mut builder = fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder
                .create(&self.data)
                .map_err(|e| format!("无法创建统计目录（{e}）"))?;
        }
        let result = (|| {
            if !has_lua {
                fs::create_dir(&lua).map_err(|e| format!("无法创建 Lua 目录（{e}）"))?;
            }
            apply(&changes)
        })();
        if result.is_err() {
            if !has_data {
                let _ = fs::remove_dir(&self.data);
            }
            if !has_lua {
                let _ = fs::remove_dir(lua);
            }
        }
        result
    }

    pub fn upgrade_script(&self, ids: &[String]) -> Result<(), String> {
        check_dir(&self.root.join("lua"))?;
        let path = self.root.join(SCRIPT_PATH);
        let Some(existing) = read(&path, TEXT_LIMIT)? else {
            return Err("统计脚本缺失，请卸载后重新安装".into());
        };
        if !managed_script(&existing) {
            return Err(
                "统计脚本已被手动修改，无法自动升级，请检查 lua/omr_input_statistics.lua".into(),
            );
        }
        let mut changes = Vec::new();
        for id in ids {
            self.counter(id)?;
            if self.daily_counter(id)?.is_none() {
                changes.push(Change {
                    path: self.daily_path(id),
                    before: None,
                    after: Some(HEADER.to_vec()),
                });
            }
        }
        // Publish the new writer only after all of its counters exist.
        if existing != SCRIPT {
            changes.push(Change {
                path,
                before: Some(existing),
                after: Some(SCRIPT.to_vec()),
            });
        }
        apply(&changes)
    }

    fn plan_counters(
        &self,
        id: &str,
        action: CounterAction,
        changes: &mut Vec<Change>,
    ) -> Result<(), String> {
        for (path, before) in [
            (self.path(id), self.minute_counter(id)?),
            (self.daily_path(id), self.daily_counter(id)?),
        ] {
            match (action, before.is_some()) {
                (CounterAction::Add, true) => {
                    return Err(format!(
                        "{} 已存在，无法接管未启用方案的统计文件",
                        path.display()
                    ));
                }
                (CounterAction::Keep, true) | (CounterAction::Remove, false) => continue,
                _ => {}
            }
            changes.push(Change {
                path,
                before,
                after: (!matches!(action, CounterAction::Remove)).then(|| HEADER.to_vec()),
            });
        }
        Ok(())
    }

    pub fn configure(&self, state: Control, ids: Vec<String>) -> Result<(), String> {
        if self.script_outdated().is_none() {
            return Err("统计脚本缺失或已改动，请检查 lua/omr_input_statistics.lua".into());
        }

        // Preflight every path before pausing. A rejected edit must leave the
        // previous selection, recording state and both sets of counters intact.
        let mut changes = Vec::new();
        for id in &ids {
            let retained = state.ids.contains(id);
            let patch = self.patch(
                id,
                if retained {
                    PatchAction::Repair
                } else {
                    PatchAction::Install
                },
            )?;
            if patch.before != patch.after {
                changes.push(patch);
            }
            let action = if retained {
                CounterAction::Keep
            } else {
                CounterAction::Add
            };
            self.plan_counters(id, action, &mut changes)?;
        }
        for old_id in state.ids.iter().filter(|id| !ids.contains(id)) {
            let patch = self.patch(old_id, PatchAction::Remove)?;
            if patch.before != patch.after {
                changes.push(patch);
            }
            self.plan_counters(old_id, CounterAction::Remove, &mut changes)?;
        }
        if changes.is_empty()
            && ids.len() == state.ids.len()
            && ids.iter().all(|id| state.ids.contains(id))
        {
            return Ok(());
        }

        // Include the pause in the same rollback sequence as file changes.
        // The final compare-and-replace publishes the new consent list last.
        let control = self.data.join("control");
        let original = state.bytes();
        let paused = Control {
            status: Status::Paused,
            ids: state.ids,
        }
        .bytes();
        if state.status == Status::Active {
            changes.insert(
                0,
                Change {
                    path: control.clone(),
                    before: Some(original),
                    after: Some(paused.clone()),
                },
            );
        }
        let next = Control {
            status: state.status,
            ids,
        }
        .bytes();
        if paused != next {
            changes.push(Change {
                path: control,
                before: Some(paused),
                after: Some(next),
            });
        }
        apply(&changes)
    }

    pub fn switch(&self, state: &mut Control, status: Status) -> Result<(), String> {
        let before = state.bytes();
        state.status = status;
        replace(
            &self.data.join("control"),
            Some(&before),
            Some(&state.bytes()),
        )
    }

    pub fn reset(&self, mut state: Control, uninstall: bool) -> Result<(), String> {
        // Close the gate first. Failed operations leave the extension paused.
        let resume = state.status == Status::Active;
        if resume {
            self.switch(&mut state, Status::Paused)?;
        }
        let mut changes = vec![];
        if uninstall {
            check_dir(&self.root.join("lua"))?;
            let path = self.root.join(SCRIPT_PATH);
            if let Some(script) = read(&path, TEXT_LIMIT)? {
                if !managed_script(&script) {
                    return Err(
                        "统计脚本已改动，已暂停。请检查 lua/omr_input_statistics.lua".into(),
                    );
                }
                changes.push(Change {
                    path,
                    before: Some(script),
                    after: None,
                });
            }
        }
        for id in &state.ids {
            if uninstall {
                let change = self.patch(id, PatchAction::Remove)?;
                if change.before != change.after {
                    changes.push(change);
                }
            }
            let action = if uninstall {
                CounterAction::Remove
            } else {
                CounterAction::Clear
            };
            self.plan_counters(id, action, &mut changes)?;
        }
        if uninstall {
            changes.push(Change {
                path: self.data.join("control"),
                before: Some(state.bytes()),
                after: None,
            });
        }
        apply(&changes)?;
        if uninstall {
            // Never remove unrelated files.
            let _ = fs::remove_dir(&self.data);
        } else if resume {
            self.switch(&mut state, Status::Active)?;
        }
        Ok(())
    }
}
