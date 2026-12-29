use super::{select_release, Release, UPDATE_CHECK_TIMEOUT};
use reqwest::{Client, StatusCode, Url};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{future::Future, time::Duration};

const GITHUB_RELEASES: &str =
    "https://api.github.com/repos/Mintimate/oh-my-rime-cli/releases?per_page=100";
const GITHUB_DOWNLOAD: &str = "https://github.com/Mintimate/oh-my-rime-cli/releases/download";
const CNB_DOWNLOAD: &str = "https://cnb.cool/Mintimate/rime/oh-my-rime-cli/-/releases/download";
const CNB_STABLE: &str =
    "https://cnb.cool/Mintimate/rime/oh-my-rime-cli/-/releases/latest/download/latest.json";
const CNB_REFS: &str =
    "https://cnb.cool/Mintimate/rime/oh-my-rime-cli.git/info/refs?service=git-upload-pack";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum UpdateSource {
    Github,
    Cnb,
}

impl UpdateSource {
    fn download_root(self) -> &'static str {
        match self {
            Self::Github => GITHUB_DOWNLOAD,
            Self::Cnb => CNB_DOWNLOAD,
        }
    }

    pub(super) fn manifest(self, version: &Version) -> Url {
        format!("{}/v{version}/latest.json", self.download_root())
            .parse()
            .expect("fixed HTTPS origin and SemVer")
    }

    // Bind the selected package to the release we checked. The frontend
    // cannot supply an arbitrary server or a package URL.
    fn package_name<'a>(self, url: &'a Url, version: &Version) -> Option<&'a str> {
        let prefix = format!("{}/v{version}/", self.download_root());
        let name = url.as_str().strip_prefix(&prefix)?;
        (name.starts_with(&format!("Oh-My-Rime_{version}_"))
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b)))
        .then_some(name)
    }

    pub(super) async fn lookup(
        self,
        current: &Version,
        include_prerelease: bool,
        automatic: bool,
    ) -> Result<Option<Version>, String> {
        let timeout = if self == Self::Github && automatic {
            Duration::from_secs(8)
        } else {
            UPDATE_CHECK_TIMEOUT
        };
        let client = Client::builder()
            .user_agent(concat!("oh-my-rime/", env!("CARGO_PKG_VERSION")))
            .timeout(timeout)
            .build()
            .map_err(|_| "无法初始化更新连接".to_string())?;
        match self {
            Self::Github => github_version(&client, include_prerelease).await,
            Self::Cnb => cnb_version(&client, current, include_prerelease)
                .await
                .map(Some),
        }
    }
}

pub(super) fn manifest_sources(
    preference: Option<UpdateSource>,
    provider: UpdateSource,
) -> &'static [UpdateSource] {
    use UpdateSource::*;
    match (preference, provider) {
        (Some(Cnb), _) | (None, Cnb) => &[Cnb],
        (Some(Github), _) => &[Github],
        (None, Github) => &[Github, Cnb],
    }
}

pub(super) fn package_urls(
    providers: &[UpdateSource],
    version: &Version,
    url: &Url,
) -> Result<(UpdateSource, Option<Url>), String> {
    for &source in providers {
        if let Some(name) = source.package_name(url, version) {
            let mirror = if source == UpdateSource::Github && providers.contains(&UpdateSource::Cnb)
            {
                Some(
                    UpdateSource::Cnb
                        .manifest(version)
                        .join(name)
                        .map_err(|_| "镜像地址无效")?,
                )
            } else {
                None
            };
            return Ok((source, mirror));
        }
    }
    Err("更新包地址与所选来源或版本不匹配".into())
}

pub(super) fn can_retry_download(error: &tauri_plugin_updater::Error) -> bool {
    use tauri_plugin_updater::Error;
    matches!(error, Error::Network(_) | Error::Reqwest(_))
}

// An explicit source is exclusive, even for prereleases. Automatic checks
// retain GitHub as the primary and work without its API when rate limited.
pub(super) async fn discover<F, Fut>(
    preference: Option<UpdateSource>,
    lookup: F,
) -> Result<(UpdateSource, Option<Version>), String>
where
    F: Fn(UpdateSource) -> Fut,
    Fut: Future<Output = Result<Option<Version>, String>>,
{
    let primary = preference.unwrap_or(UpdateSource::Github);
    match lookup(primary).await {
        Ok(version) => Ok((primary, version)),
        Err(first) if preference.is_none() => lookup(UpdateSource::Cnb)
            .await
            .map(|version| (UpdateSource::Cnb, version))
            .map_err(|second| format!("{first}。{second}。")),
        Err(error) => Err(error),
    }
}

async fn github_version(
    client: &Client,
    include_prerelease: bool,
) -> Result<Option<Version>, String> {
    let response = client
        .get(GITHUB_RELEASES)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "无法连接 GitHub".to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "GitHub 更新检查失败（HTTP {}）",
            response.status().as_u16()
        ));
    }
    let releases = response
        .json::<Vec<Release>>()
        .await
        .map_err(|_| "无法读取 GitHub 版本列表".to_string())?;
    Ok(select_release(&releases, include_prerelease).map(|(_, version)| version))
}

#[derive(Deserialize)]
struct ManifestVersion {
    version: String,
}

async fn cnb_manifest_version(client: &Client, url: Url) -> Result<Option<Version>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|_| "无法连接 CNB 镜像")?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let data = response
        .error_for_status()
        .map_err(|_| "无法获取 CNB 更新清单")?
        .json::<ManifestVersion>()
        .await
        .map_err(|_| "无法读取 CNB 更新清单")?;
    Version::parse(&data.version)
        .map(Some)
        .map_err(|_| "CNB 清单中的版本号无效".into())
}

// CNB's release listing requires authentication. The public stable alias
// needs no token. Opted-in clients additionally read the Git smart HTTP
// advertisement, without cloning the repository or invoking a Git binary.
async fn cnb_version(
    client: &Client,
    current: &Version,
    include_prerelease: bool,
) -> Result<Version, String> {
    let stable = cnb_manifest_version(client, CNB_STABLE.parse().expect("fixed CNB URL"))
        .await?
        .ok_or("CNB 镜像尚未发布正式版清单")?;
    if !stable.pre.is_empty() {
        return Err("CNB 正式版清单指向了测试版".into());
    }
    if !include_prerelease {
        return Ok(stable);
    }
    let mut response = client
        .get(CNB_REFS)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "无法获取 CNB 测试版列表")?;
    let mut refs = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "无法读取 CNB 测试版列表")?
    {
        if refs.len() + chunk.len() > 2 * 1024 * 1024 {
            return Err("CNB 测试版列表过大".into());
        }
        refs.extend_from_slice(&chunk);
    }
    // A tag can arrive before the mirror finishes publishing its assets.
    for version in preview_versions(&refs, current.max(&stable))?
        .into_iter()
        .take(5)
    {
        let url = UpdateSource::Cnb.manifest(&version);
        match cnb_manifest_version(client, url).await? {
            Some(found) if found == version => return Ok(found),
            Some(_) => return Err("CNB 更新清单与测试版标签不一致".into()),
            None => continue,
        }
    }
    Ok(stable)
}

fn preview_versions(mut input: &[u8], floor: &Version) -> Result<Vec<Version>, &'static str> {
    const INVALID: &str = "CNB 测试版列表格式异常";
    if !input.ends_with(b"0000") {
        return Err(INVALID);
    }
    let mut versions = Vec::new();
    let mut saw_head = false;
    while !input.is_empty() {
        // pkt-line lengths include their four hexadecimal length bytes.
        let hex = std::str::from_utf8(input.get(..4).ok_or(INVALID)?).map_err(|_| INVALID)?;
        let len = usize::from_str_radix(hex, 16).map_err(|_| INVALID)?;
        if len == 0 {
            input = &input[4..];
            continue;
        }
        let payload = input.get(4..len).ok_or(INVALID)?;
        input = &input[len..];
        let Some((_, name)) = std::str::from_utf8(payload)
            .ok()
            .and_then(|line| line.split_once(' '))
        else {
            continue;
        };
        let name = name.split('\0').next().unwrap_or_default().trim_end();
        saw_head |= name == "HEAD";
        if let Some(version) = name
            .strip_prefix("refs/tags/v")
            .and_then(|s| Version::parse(s).ok())
        {
            if !version.pre.is_empty() && version > *floor {
                versions.push(version);
            }
        }
    }
    if !saw_head {
        return Err(INVALID);
    }
    versions.sort_unstable_by(|a, b| b.cmp(a));
    versions.dedup();
    Ok(versions)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, future::ready};
    use UpdateSource::*;

    #[test]
    fn github_limit_falls_back_only_in_auto_mode() {
        for (preference, expected) in [
            (None, vec![Github, Cnb]),
            (Some(Cnb), vec![Cnb]),
            (Some(Github), vec![Github]),
        ] {
            let calls = RefCell::new(Vec::new());
            let result = tauri::async_runtime::block_on(discover(preference, |source| {
                calls.borrow_mut().push(source);
                ready(match source {
                    Github => Err("HTTP 403".into()),
                    Cnb => Ok(Some(Version::new(4, 0, 5))),
                })
            }));
            assert_eq!(calls.into_inner(), expected);
            if preference == Some(Github) {
                assert_eq!(result.unwrap_err(), "HTTP 403");
            } else {
                assert_eq!(result.unwrap(), (Cnb, Some(Version::new(4, 0, 5))));
            }
        }
    }

    #[test]
    fn auto_keeps_github_success_and_reports_both_failures() {
        let found = tauri::async_runtime::block_on(discover(None, |source| {
            assert_eq!(source, Github);
            ready(Ok(Some(Version::new(4, 0, 6))))
        }));
        assert_eq!(found.unwrap().0, Github);
        let error = tauri::async_runtime::block_on(discover(None, |source| {
            ready(Err(format!("{source:?} offline")))
        }))
        .unwrap_err();
        assert!(error.contains("Github") && error.contains("Cnb"));
    }

    #[test]
    fn mirror_keeps_the_exact_tag_package_and_native_target() {
        let version = Version::parse("4.1.0-rc.2").unwrap();
        let sources = manifest_sources(None, Github);
        assert_eq!(sources, &[Github, Cnb]);
        assert_eq!(manifest_sources(None, Cnb), &[Cnb]);
        assert_eq!(manifest_sources(Some(Cnb), Cnb), &[Cnb]);
        assert_eq!(manifest_sources(Some(Github), Github), &[Github]);
        for suffix in [
            "macOS_arm64.app.tar.gz",
            "Windows_x64-setup.exe",
            "Linux_arm64.rpm",
            "Linux_x64.pkg.tar.zst",
            "Linux_arm64.deb",
            "Linux_x64.AppImage",
        ] {
            let name = format!("Oh-My-Rime_{version}_{suffix}");
            let github = Github.manifest(&version).join(&name).unwrap();
            let cnb = Cnb.manifest(&version).join(&name).unwrap();
            assert_eq!(
                package_urls(sources, &version, &github).unwrap(),
                (Github, Some(cnb.clone()))
            );
            assert_eq!(package_urls(sources, &version, &cnb).unwrap(), (Cnb, None));
            assert_eq!(
                package_urls(&[Github], &version, &github).unwrap(),
                (Github, None)
            );
            assert!(package_urls(&[Github], &version, &cnb).is_err());
            assert!(package_urls(&[Cnb], &version, &github).is_err());
        }
    }

    #[test]
    fn rejects_wrong_origin_version_and_path() {
        let version = Version::new(4, 0, 5);
        for url in [
            "https://example.org/Oh-My-Rime_4.0.5_Linux_x64.deb".to_string(),
            format!("{CNB_DOWNLOAD}/v4.0.4/Oh-My-Rime_4.0.5_Linux_x64.deb"),
            format!("{CNB_DOWNLOAD}/v4.0.5/Oh-My-Rime_4.0.4_Linux_x64.deb"),
            format!("{CNB_DOWNLOAD}/v4.0.5/Oh-My-Rime_4.0.5_bad/path"),
            format!("{GITHUB_DOWNLOAD}/v4.0.5/Oh-My-Rime_4.0.5_Linux_x64.deb?other"),
        ] {
            assert!(package_urls(&[Github, Cnb], &version, &url.parse().unwrap()).is_err());
        }
        assert!(serde_json::from_str::<UpdateSource>(r#""https://example.org""#).is_err());
    }

    #[test]
    fn never_retries_verification_or_installation_errors() {
        use tauri_plugin_updater::Error;
        assert!(can_retry_download(&Error::Network("HTTP 403".into())));
        assert!(!can_retry_download(&Error::SignatureUtf8(
            "invalid signature".into()
        )));
        assert!(!can_retry_download(&Error::InvalidUpdaterFormat));
        assert!(!can_retry_download(&Error::AuthenticationFailed));
    }

    #[test]
    fn previews_use_only_semver_tags_above_the_stable_or_installed_version() {
        let mut data = "001e# service=git-upload-pack\n0000".to_string();
        for name in [
            "HEAD\0caps",
            "refs/tags/v4.0.3-rc.1",
            "refs/tags/v4.1.0-rc.2",
            "refs/tags/v4.1.0-rc.10",
            "refs/tags/v4.1.0-rc.10^{}",
            "refs/heads/v5.0.0-beta",
            "refs/tags/v5.0.0",
            "refs/tags/v4.1.0-rc.2",
            "refs/tags/vinvalid",
        ] {
            let packet = format!("{} {name}\n", "0".repeat(40));
            data.push_str(&format!("{:04x}{packet}", packet.len() + 4));
        }
        data.push_str("0000");
        let versions = preview_versions(data.as_bytes(), &Version::new(4, 0, 5)).unwrap();
        assert_eq!(
            versions.iter().map(Version::to_string).collect::<Vec<_>>(),
            ["4.1.0-rc.10", "4.1.0-rc.2"]
        );
        assert!(preview_versions(data.as_bytes(), &Version::new(4, 1, 0))
            .unwrap()
            .is_empty());
        for body in [
            "",
            "<html>",
            "0000",
            "00010000",
            "ffffx0000",
            &data[..data.len() - 1],
        ] {
            assert!(preview_versions(body.as_bytes(), &Version::new(4, 0, 5)).is_err());
        }
    }

    // Opt in explicitly. No installation, access token or signing key required.
    #[test]
    #[ignore = "downloads and verifies a real package from the public CNB mirror"]
    fn public_cnb_download_and_verify() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        use tauri_plugin_updater::UpdaterExt;

        let mut context = mock_context(noop_assets());
        let installed = Version::new(4, 0, 4);
        context.package_info_mut().version = installed.clone();
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        context.config_mut().plugins = serde_json::from_value(config["plugins"].clone()).unwrap();
        let app = mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();

        tauri::async_runtime::block_on(async {
            let version = Cnb.lookup(&installed, false, false).await.unwrap().unwrap();
            assert!(version > installed && version.pre.is_empty());
            let preview = Cnb.lookup(&installed, true, false).await.unwrap().unwrap();
            assert!(preview >= version);
            let update = app
                .updater_builder()
                .endpoints(vec![Cnb.manifest(&version)])
                .unwrap()
                .timeout(UPDATE_CHECK_TIMEOUT)
                .build()
                .unwrap()
                .check()
                .await
                .unwrap()
                .unwrap();
            assert_eq!(update.version, version.to_string());
            let name = Cnb.package_name(&update.download_url, &version).unwrap();
            let bytes = update.download(|_, _| {}, || {}).await.unwrap();
            assert!(!bytes.is_empty());
            println!(
                "CNB stable {version}, latest incl. previews {preview}, verified {name} ({} bytes)",
                bytes.len()
            );
        });
    }
}
