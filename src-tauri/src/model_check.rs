use crate::rime_core::expand_home;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::Read,
    path::Path,
};

#[derive(Debug, Serialize)]
pub struct Report {
    pub models: Vec<ModelFile>,
    pub schemas: Vec<SchemaCheck>,
    pub notices: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ModelFile {
    pub filename: String,
    pub size: Option<u64>,
    pub issue: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaCheck {
    pub id: String,
    pub name: String,
    pub model: Option<String>,
    pub mx_entry: bool,
    pub status: Status,
    pub detail: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Configured,
    Unconfigured,
    Pending,
    Missing,
    Invalid,
    Unknown,
}

#[derive(Deserialize)]
struct DefaultConfig {
    schema_list: Vec<SchemaEntry>,
}

#[derive(Deserialize)]
struct SchemaEntry {
    schema: String,
}

#[derive(Deserialize, Default)]
struct SchemaInfo {
    name: Option<String>,
    schema_id: Option<String>,
}

#[derive(Deserialize)]
struct SchemaConfig {
    #[serde(default)]
    schema: SchemaInfo,
    grammar: Option<Grammar>,
    engine: Option<Engine>,
}

#[derive(Deserialize)]
struct Engine {
    #[serde(default)]
    translators: Vec<String>,
}

#[derive(Deserialize)]
struct Grammar {
    language: Option<String>,
}

#[derive(Deserialize)]
struct CustomConfig {
    patch: Option<Patch>,
}

#[derive(Deserialize)]
struct Patch {
    #[serde(rename = "grammar/language")]
    language: Option<String>,
    grammar: Option<Grammar>,
}

// Only read configuration, never load Lua or map a user dictionary or model.
fn read_yaml<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let meta = path.metadata().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "未找到文件，请先重新部署 Rime".to_string()
        } else {
            format!("无法访问文件（{e}）")
        }
    })?;
    if !meta.is_file() || meta.len() > LIMIT {
        return Err("需要不超过 8 MiB 的普通 YAML 文件".into());
    }
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| file.take(LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("读取失败（{e}）"))?;
    if bytes.len() as u64 > LIMIT {
        return Err("YAML 文件过大".into());
    }
    // Avoid including arbitrary snippets of the user's configuration in reports.
    serde_saphyr::from_slice(&bytes).map_err(|_| "无法解析 YAML，请检查格式和字段类型".into())
}

fn valid_name(value: &str) -> bool {
    !value.trim().is_empty()
        && value.trim() == value
        && !matches!(value, "." | "..")
        && !value.contains(['/', '\\', ':'])
        && !value.chars().any(char::is_control)
}

fn inspect_model(path: &Path, filename: String) -> ModelFile {
    const MAGIC: &[u8] = b"Rime::Grammar/";
    let meta = path.metadata().ok().filter(|m| m.is_file());
    let size = meta.map(|m| m.len());
    let mut header = [0u8; MAGIC.len()];
    let issue = if size.is_none() {
        Some("无法访问模型文件")
    } else if size.is_some_and(|n| n <= MAGIC.len() as u64) {
        Some("文件为空或文件头不完整")
    } else {
        match File::open(path).and_then(|mut f| f.read_exact(&mut header)) {
            Ok(()) if header == MAGIC => None,
            Ok(()) => Some("文件头异常，请检查下载内容"),
            Err(_) => Some("无法读取模型文件"),
        }
    };
    ModelFile {
        filename,
        size,
        issue: issue.map(str::to_owned),
    }
}

fn newer(source: &Path, built: &Path) -> bool {
    let modified = |p: &Path| p.metadata().and_then(|m| m.modified()).ok();
    matches!((modified(source), modified(built)), (Some(a), Some(b)) if a > b)
}

// Rime applies patches at deployment. Only compare simple, explicit overrides.
// Never treat a source patch as proof of the deployed value.
fn patch_notice(root: &Path, id: &str, built: &Path, language: Option<&str>) -> Option<String> {
    let filename = format!("{id}.custom.yaml");
    let path = root.join(&filename);
    if path.is_file() {
        match read_yaml::<Option<CustomConfig>>(&path) {
            Ok(config) => {
                let requested = config
                    .and_then(|c| c.patch)
                    .and_then(|p| p.language.or_else(|| p.grammar?.language));
                if let Some(value) = requested {
                    if Some(value.as_str()) != language {
                        return Some(format!(
                            "{filename} 中的 grammar/language（{value}）与部署结果不同，请检查补丁并重新部署。"
                        ));
                    }
                }
            }
            Err(message) => return Some(format!("{filename} {message}。")),
        }
    }
    if newer(&path, built) || newer(&root.join(format!("{id}.schema.yaml")), built) {
        return Some("源配置比部署文件新，请重新部署后复查。".into());
    }
    None
}

fn check_schema(root: &Path, id: String, models: &[ModelFile]) -> SchemaCheck {
    let mut result = SchemaCheck {
        name: id.clone(),
        id,
        model: None,
        mx_entry: false,
        status: Status::Unknown,
        detail: String::new(),
    };
    let id = &result.id;
    if !valid_name(id) {
        result.detail = "方案标识无效，已跳过读取。".into();
        return result;
    }
    let file = format!("build/{id}.schema.yaml");
    let path = root.join(&file);
    let config = match read_yaml::<SchemaConfig>(&path) {
        Ok(config) => config,
        Err(message) => {
            result.detail = format!("{file} {message}。");
            return result;
        }
    };
    if config
        .schema
        .schema_id
        .as_ref()
        .is_some_and(|declared| declared != id)
    {
        result.detail = format!("{file} 中的 schema_id 不匹配，请重新部署。");
        return result;
    }
    if let Some(name) = config.schema.name.filter(|s| !s.is_empty()) {
        result.name = name;
    }
    // This is a reference in the compiled schema, not a runtime Lua check.
    result.mx_entry = config.engine.is_some_and(|engine| {
        engine.translators.iter().any(|translator| {
            translator
                .split('@')
                .take(2)
                .eq(["lua_translator", "*model_status"])
        })
    });
    let language = config
        .grammar
        .and_then(|g| g.language)
        .filter(|s| !s.is_empty());
    let notice = patch_notice(root, id, &path, language.as_deref());
    let (status, detail) = match language {
        None => (
            Status::Unconfigured,
            format!("部署结果没有指定 grammar/language。可在 {id}.custom.yaml 中配置后重新部署。"),
        ),
        Some(name) if !valid_name(&name) || name.ends_with(".gram") => (
            Status::Invalid,
            format!("{file} 的 grammar/language 应填写模型名称，不含路径或 .gram 后缀。"),
        ),
        Some(name) => {
            let filename = format!("{name}.gram");
            let model = models.iter().find(|m| m.filename == filename);
            result.model = Some(filename);
            match model {
                None => (
                    Status::Missing,
                    "所选用户目录中未找到对应文件。若放在共享目录，请在输入法中确认。".into(),
                ),
                Some(ModelFile {
                    issue: Some(issue), ..
                }) => (Status::Invalid, format!("{issue}。")),
                Some(_) => (
                    Status::Configured,
                    format!("{file} 已指定 grammar/language，用户目录中的模型文件头正常。"),
                ),
            }
        }
    };
    if let Some(message) = notice {
        result.status = Status::Pending;
        result.detail = format!("{message} {detail}");
    } else {
        result.status = status;
        result.detail = detail;
    }
    result
}

pub fn inspect(target_dir: &str) -> Result<Report, String> {
    if target_dir.trim().is_empty() {
        return Err("请选择 Rime 用户目录".into());
    }
    let root = expand_home(target_dir.trim());
    let entries = fs::read_dir(&root).map_err(|e| format!("无法读取 Rime 用户目录（{e}）"))?;
    let mut report = Report {
        models: Vec::new(),
        schemas: Vec::new(),
        notices: Vec::new(),
    };
    for entry in entries {
        let entry = entry.map_err(|e| format!("无法读取目录条目（{e}）"))?;
        let filename = entry.file_name().to_string_lossy().into_owned();
        if filename.ends_with(".gram") {
            report.models.push(inspect_model(&entry.path(), filename));
        }
    }
    report.models.sort_by(|a, b| a.filename.cmp(&b.filename));

    let index = root.join("build/default.yaml");
    let list = match read_yaml::<DefaultConfig>(&index) {
        Ok(config) => config.schema_list,
        Err(message) => {
            report
                .notices
                .push(format!("build/default.yaml {message}。"));
            return Ok(report);
        }
    };
    if list.is_empty() {
        report
            .notices
            .push("部署列表为空，请启用输入方案后重新部署。".into());
    }
    if ["default.yaml", "default.custom.yaml"]
        .iter()
        .any(|name| newer(&root.join(name), &index))
    {
        report
            .notices
            .push("方案列表的源配置已更新，当前显示上次部署的结果。请重新部署后复查。".into());
    }
    let mut seen = HashSet::new();
    for entry in list {
        if seen.insert(entry.schema.clone()) {
            report
                .schemas
                .push(check_schema(&root, entry.schema, &report.models));
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::{tempdir, TempDir};

    fn fixture(list: &str) -> TempDir {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("build")).unwrap();
        fs::write(dir.path().join("build/default.yaml"), list).unwrap();
        dir
    }

    fn scan(dir: &TempDir) -> Report {
        inspect(dir.path().to_str().unwrap()).unwrap()
    }

    #[test]
    fn reads_only_deployed_schemas_and_links_exact_models() {
        let dir = fixture("schema_list: [{schema: a}, {schema: b}, {schema: a}]");
        let root = dir.path();
        fs::write(root.join("demo.gram"), b"Rime::Grammar/1.0\0").unwrap();
        fs::write(root.join("build/a.schema.yaml"),
            "schema: {name: 薄荷, schema_id: a}\ngrammar: {language: 'demo'}\nengine:\n  translators:\n    - lua_translator@*model_status").unwrap();
        fs::write(
            root.join("build/b.schema.yaml"),
            "schema: {name: 二}\n# grammar: {language: demo}",
        )
        .unwrap();
        fs::write(
            root.join("build/stale.schema.yaml"),
            "grammar: {language: absent}",
        )
        .unwrap();
        let report = scan(&dir);
        assert_eq!(report.schemas.len(), 2);
        let a = &report.schemas[0];
        assert_eq!(a.name, "薄荷");
        assert_eq!(a.model.as_deref(), Some("demo.gram"));
        assert_eq!(a.status, Status::Configured);
        assert!(a.mx_entry);
        assert_eq!(report.schemas[1].status, Status::Unconfigured);
        assert!(!report.schemas[1].mx_entry);
        assert_eq!(report.models[0].size, Some(18));
        assert!(report.models[0].issue.is_none());
        assert!(report.notices.is_empty());
    }

    #[test]
    fn does_not_create_deployment_files_or_assume_a_download_is_in_use() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("download.gram"), b"Rime::Grammar/1.0").unwrap();
        let report = scan(&dir);
        assert_eq!(report.models.len(), 1);
        assert!(report.schemas.is_empty());
        assert!(report.notices[0].contains("build/default.yaml"));
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
        assert!(inspect("").is_err());
        assert!(inspect(dir.path().join("nonexistent").to_str().unwrap()).is_err());
    }

    #[test]
    fn distinguishes_missing_wrong_and_truncated_models() {
        let dir = fixture("schema_list:\n  - schema: a");
        let path = dir.path().join("demo.gram");
        fs::write(
            dir.path().join("build/a.schema.yaml"),
            "grammar:\n  language: demo",
        )
        .unwrap();
        assert_eq!(scan(&dir).schemas[0].status, Status::Missing);
        for invalid in ["", "Rime::Grammar/", "<html>access denied</html>"] {
            fs::write(&path, invalid).unwrap();
            let report = scan(&dir);
            assert!(report.models[0].issue.is_some());
            assert_eq!(report.schemas[0].status, Status::Invalid);
        }
    }

    #[test]
    fn compares_flat_and_nested_patches_without_applying_them() {
        for patch in [
            "patch:\n  \"grammar/language\": new",
            "patch: {grammar: {language: new}}",
        ] {
            let dir = fixture("schema_list: [{schema: a}]");
            fs::write(dir.path().join("a.custom.yaml"), patch).unwrap();
            let deployed = dir.path().join("build/a.schema.yaml");
            fs::write(&deployed, "grammar: {language: old}").unwrap();
            let report = scan(&dir);
            assert_eq!(report.schemas[0].status, Status::Pending);
            assert_eq!(report.schemas[0].model.as_deref(), Some("old.gram"));
            assert!(report.schemas[0].detail.contains("new"));
            assert_eq!(
                fs::read_to_string(&deployed).unwrap(),
                "grammar: {language: old}"
            );
        }
    }

    #[test]
    fn warns_when_source_is_newer_than_deployment() {
        let dir = fixture("schema_list: [{schema: a}]");
        let file = dir.path().join("build/a.schema.yaml");
        fs::write(&file, "schema: {name: a}").unwrap();
        File::options()
            .write(true)
            .open(file)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000))
            .unwrap();
        fs::write(dir.path().join("a.custom.yaml"), "patch: {}").unwrap();
        assert_eq!(scan(&dir).schemas[0].status, Status::Pending);
    }

    #[test]
    fn isolates_bad_schemas_and_rejects_paths_in_config() {
        let dir = fixture("schema_list: [{schema: '../bad'}, {schema: bad}, {schema: path}, {schema: missing}, {schema: ok}]");
        fs::write(dir.path().join("build/bad.schema.yaml"), "grammar: [").unwrap();
        fs::write(
            dir.path().join("build/path.schema.yaml"),
            "grammar: {language: '../escape'}",
        )
        .unwrap();
        fs::write(
            dir.path().join("build/ok.schema.yaml"),
            "schema: {name: 测试}",
        )
        .unwrap();
        let report = scan(&dir);
        assert_eq!(report.schemas[0].status, Status::Unknown);
        assert_eq!(report.schemas[1].status, Status::Unknown);
        assert_eq!(report.schemas[2].status, Status::Invalid);
        assert_eq!(report.schemas[3].status, Status::Unknown);
        assert_eq!(report.schemas[4].status, Status::Unconfigured);
    }
}
