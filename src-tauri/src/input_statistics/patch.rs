//! Splice a single managed entry instead of serializing the user's YAML.
//! Verify the parsed result as well as the exact byte-for-byte inverse.
use serde_json::{json, Value};

pub(super) const PROCESSOR: &str = "lua_processor@*omr_input_statistics";
const KEY: &str = "engine/processors/@next";
const TAG: &str = "# OMR input statistics v1";
const CREATED: &str = "patch: # OMR input statistics v1 (new)\n";
const ADDED: &str = "patch: # OMR input statistics v1 (added)";
const UNSUPPORTED: &str = "无法安全合并自定义配置，请检查 YAML 的顶层 patch 映射";
const MODIFIED: &str = "统计补丁被手动修改，请检查 omr_input_statistics 条目";

fn parse(text: &str) -> Result<Value, &'static str> {
    let value: Value =
        serde_saphyr::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| UNSUPPORTED)?;
    match value {
        Value::Null => Ok(json!({})),
        Value::Object(_) => Ok(value),
        _ => Err(UNSUPPORTED),
    }
}

fn entry(flow: bool) -> String {
    format!(
        "\"{KEY}\": \"{PROCESSOR}\"{} {TAG}",
        if flow { "," } else { "" }
    )
}

fn created() -> String {
    format!("{CREATED}  {}\n", entry(false))
}

fn mentions_processor(text: &str) -> bool {
    text.lines()
        .any(|line| !line.trim_start().starts_with('#') && line.contains(PROCESSOR))
}

pub(super) fn installed(text: &str) -> bool {
    // A comment, a value elsewhere or an unmarked user entry isn't our patch.
    let block = entry(false);
    let flow = entry(true);
    text.lines().any(|line| {
        let line = line.trim_start_matches(' ');
        line == block || line == flow
    }) && parse(text).is_ok_and(|doc| doc["patch"][KEY].as_str() == Some(PROCESSOR))
}

// Find the last line of a top-level patch mapping. Appending after existing
// processor replacements matters: Rime applies patch operations in order.
fn location(text: &str) -> Result<(usize, usize, bool), &'static str> {
    let mut offset = 0;
    let mut slot = None;
    let mut indent = None;
    for raw in text.split_inclusive('\n') {
        let line = raw.trim_end_matches(['\n', '\r']);
        let end = offset + line.len();
        offset += raw.len();
        let key = line.trim_start_matches('\u{feff}');
        if key.trim().is_empty() || key.trim_start().starts_with('#') {
            continue;
        }
        if slot.is_some() {
            if !line.starts_with(' ') {
                break;
            }
            indent.get_or_insert(line.len() - line.trim_start().len());
            slot = Some(end);
            continue;
        }
        if let Some((name, tail)) = key.split_once(':') {
            if matches!(name.trim_end(), "patch" | "\"patch\"" | "'patch'") {
                let value = tail.trim_start();
                if value.starts_with('{') {
                    return Ok((end - value.len() + 1, 2, true));
                }
                if !value.is_empty() && !value.starts_with('#') {
                    return Err(UNSUPPORTED);
                }
                slot = Some(end);
            }
        }
    }
    Ok((slot.ok_or(UNSUPPORTED)?, indent.unwrap_or(2), false))
}

pub(super) fn install(original: Option<&str>) -> Result<String, &'static str> {
    insert(original, false)
}

pub(super) fn repair(original: Option<&str>) -> Result<String, &'static str> {
    if let Some(text) = original.filter(|s| installed(s)) {
        return Ok(text.to_owned());
    }
    insert(original, true)
}

fn insert(original: Option<&str>, repair: bool) -> Result<String, &'static str> {
    let Some(text) = original else {
        return Ok(created());
    };
    // Removing just the processor line leaves our generated patch header.
    // Only restore that exact header on an already enrolled schema.
    let orphan = repair
        && text.matches(TAG).count() == 1
        && text
            .lines()
            .any(|line| line == CREATED.trim_end() || line == ADDED);
    if mentions_processor(text) || (text.contains(TAG) && !orphan) {
        return Err("已存在同名统计处理器或标记");
    }
    let mut expected = parse(text)?;
    let nl = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut patched = text.to_owned();
    if let Some(patch) = expected.get("patch") {
        if !patch.is_null() && !patch.is_object() {
            return Err(UNSUPPORTED);
        }
        if patch.get(KEY).is_some() {
            return Err("已有 engine/processors/@next 补丁，无法自动追加");
        }
        let (at, indent, flow) = location(text)?;
        if flow && patch.get("engine/processors").is_some() {
            return Err(UNSUPPORTED);
        }
        let suffix = if flow { nl } else { "" };
        patched.insert_str(
            at,
            &format!("{nl}{}{}{suffix}", " ".repeat(indent), entry(flow)),
        );
    } else {
        let at = text.trim_end_matches(['\r', '\n']).len();
        patched.insert_str(at, &format!("{nl}{ADDED}{nl}  {}", entry(false)));
    }
    expected["patch"][KEY] = json!(PROCESSOR);
    // A header already present before repair must survive the inverse check.
    if parse(&patched)? != expected || strip_entry(&patched, orphan)?.as_deref() != Some(text) {
        return Err(UNSUPPORTED);
    }
    Ok(patched)
}

pub(super) fn remove(text: &str) -> Result<Option<String>, &'static str> {
    if mentions_processor(text) {
        return uninstall(text);
    }
    if text.contains(TAG) {
        // Reconstruct a missing entry in memory so normal inverse checks apply.
        return uninstall(&repair(Some(text))?);
    }
    Ok(Some(text.to_owned()))
}

pub(super) fn uninstall(text: &str) -> Result<Option<String>, &'static str> {
    strip_entry(text, false)
}

fn strip_entry(text: &str, keep_header: bool) -> Result<Option<String>, &'static str> {
    if !keep_header && text == created() {
        return Ok(None);
    }
    let mut expected = parse(text)?;
    let map = expected
        .get_mut("patch")
        .and_then(Value::as_object_mut)
        .ok_or(MODIFIED)?;
    if map.remove(KEY) != Some(json!(PROCESSOR)) {
        return Err(MODIFIED);
    }
    let flow = text.contains(&entry(true));
    let marker = entry(flow);
    let (left, right) = text.split_once(&marker).ok_or(MODIFIED)?;
    let (prefix, indent) = left.rsplit_once('\n').ok_or(MODIFIED)?;
    if !indent.chars().all(|c| c == ' ') || (!right.is_empty() && !right.starts_with(['\n', '\r']))
    {
        return Err(MODIFIED);
    }
    let prefix = prefix.strip_suffix('\r').unwrap_or(prefix);
    let right = if flow {
        right
            .strip_prefix("\r\n")
            .or_else(|| right.strip_prefix('\n'))
            .ok_or(MODIFIED)?
    } else {
        right
    };
    let mut output = format!("{prefix}{right}");
    if !keep_header && map.is_empty() && prefix.ends_with(ADDED) {
        let old = prefix.strip_suffix(ADDED).unwrap();
        let old = old
            .strip_suffix("\r\n")
            .or_else(|| old.strip_suffix('\n'))
            .ok_or(MODIFIED)?;
        output = format!("{old}{right}");
        expected.as_object_mut().unwrap().remove("patch");
    } else {
        if map.is_empty() && !flow {
            expected["patch"] = Value::Null;
        }
        if !keep_header {
            for header in [CREATED.trim_end(), ADDED] {
                output = output.replacen(header, "patch:", 1);
            }
        }
    }
    if parse(&output)? != expected
        || mentions_processor(&output)
        || (!keep_header && output.contains(TAG))
    {
        return Err(MODIFIED);
    }
    Ok(Some(output))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip() {
        for original in ["", "# custom\n", "patch:", "patch: {}\n", "patch: { 'menu/page_size': 7 } # custom\n", "other: yes\n",
             "\u{feff}---\r\n# keep\r\npatch: # comment\r\n    \"menu/page_size\": 9 # x\r\nother: [x, y]\r\n...\r\n",
             "patch:\n  engine/processors/+:\n    - existing\n  \"style/color_scheme\": 'mint'\n"] {
            let new = install(Some(original)).unwrap_or_else(|err|panic!("{original:?}: {err}"));
            assert_eq!(uninstall(&new).unwrap().as_deref(), Some(original));
        }
        assert_eq!(uninstall(&install(None).unwrap()).unwrap(), None);
    }

    #[test]
    fn keep_edits_and_refuse_conflicts() {
        let mut installed = install(None).unwrap();
        installed.push_str("  menu/page_size: 8 # new\n");
        assert_eq!(
            uninstall(&installed).unwrap().unwrap(),
            "patch:\n  menu/page_size: 8 # new\n"
        );
        assert!(uninstall(&installed.replace(PROCESSOR, "different")).is_err());
        for bad in [
            "patch: [bad",
            "patch: invalid",
            "patch:\n  engine/processors/@next: custom",
            &installed,
        ] {
            assert!(install(Some(bad)).is_err());
        }
    }
}
