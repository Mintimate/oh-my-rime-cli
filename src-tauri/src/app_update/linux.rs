use std::{
    env::consts::ARCH,
    fs::{self, Permissions},
    io::Write,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::Path,
    process::{Command, Output},
};
use tauri::utils::config::BundleType;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Package {
    Rpm,
    Pacman,
}

impl Package {
    pub(super) fn current_target() -> Result<Option<&'static str>, String> {
        if !cfg!(target_os = "linux") {
            return Ok(None);
        }
        Self::select_target(
            tauri::utils::platform::bundle_type(),
            cfg!(feature = "pacman"),
            Path::new("/usr/bin/dnf").is_file(),
            ARCH,
        )
    }

    // Only Ok(None) may use Tauri's default bundle selection. An unsupported
    // native package must never fall through to the generic AppImage.
    fn select_target(
        bundle: Option<BundleType>,
        pacman_build: bool,
        has_dnf: bool,
        arch: &str,
    ) -> Result<Option<&'static str>, String> {
        let package = match bundle {
            Some(BundleType::Rpm) if has_dnf => Self::Rpm,
            None if pacman_build => Self::Pacman,
            _ => return Ok(None),
        };
        package.target(arch).map(Some).ok_or_else(|| {
            let format = match package {
                Self::Rpm => "RPM",
                Self::Pacman => "Pacman",
            };
            format!("当前架构（{arch}）没有可用的 {format} 更新包，请通过原安装渠道更新。")
        })
    }

    // Explicit targets prevent Tauri from falling back to the generic AppImage.
    fn target(self, arch: &str) -> Option<&'static str> {
        match (self, arch) {
            (Self::Rpm, "x86_64") => Some("linux-x86_64-rpm"),
            (Self::Rpm, "aarch64") => Some("linux-aarch64-rpm"),
            (Self::Pacman, "x86_64") => Some("linux-x86_64-pacman"),
            _ => None,
        }
    }

    pub(super) fn for_target(target: &str) -> Option<Self> {
        [Self::Rpm, Self::Pacman]
            .into_iter()
            .find(|package| package.target(ARCH) == Some(target))
    }

    pub(super) fn install(self, bytes: &[u8]) -> Result<(), String> {
        self.install_with(bytes, |command| command.output())
    }

    fn install_with(
        self,
        bytes: &[u8],
        run: impl FnOnce(&mut Command) -> std::io::Result<Output>,
    ) -> Result<(), String> {
        let (name, magic, args): (_, [u8; 4], &[_]) = match self {
            // Use DNF's local-package policy. Never retry with weaker signature
            // options, a second authentication prompt, or a different manager.
            Self::Rpm => (
                "oh-my-rime.rpm",
                [0xed, 0xab, 0xee, 0xdb],
                &[
                    "/usr/bin/dnf",
                    "--assumeyes",
                    "--disablerepo=*",
                    "--best",
                    "install",
                ],
            ),
            Self::Pacman => (
                "oh-my-rime.pkg.tar.zst",
                [0x28, 0xb5, 0x2f, 0xfd],
                &["/usr/bin/pacman", "--upgrade", "--noconfirm"],
            ),
        };
        if !bytes.starts_with(&magic) {
            return Err(format!(
                "更新包格式与 {} 不匹配",
                self.target(ARCH).unwrap_or(name)
            ));
        }

        // Only the current user and the authorized package manager need access.
        let directory = tempfile::Builder::new()
            .permissions(Permissions::from_mode(0o700))
            .prefix("oh-my-rime-")
            .tempdir_in("/tmp")
            .map_err(|error| format!("无法创建更新目录：{error}"))?;
        let package = directory.path().join(name);
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&package)
            .and_then(|mut file| file.write_all(bytes))
            .map_err(|error| format!("无法写入更新包：{error}"))?;
        let output = run(Command::new("/usr/bin/pkexec").args(args).arg(&package))
            .map_err(|error| format!("无法启动 pkexec，请检查 polkit 或手动安装更新包：{error}"))?;
        if output.status.success() {
            return Ok(());
        }
        match output.status.code() {
            Some(126) => return Err("已取消安装授权".into()),
            Some(127) => {
                return Err("无法获得安装授权，请检查 polkit 授权服务或手动安装更新包".into())
            }
            _ => {}
        }
        let detail = if output.stderr.is_empty() {
            output.stdout
        } else {
            output.stderr
        };
        let message = String::from_utf8_lossy(&detail);
        Err(format!(
            "{} 安装失败（{}）：{}",
            args[0],
            output.status,
            message.trim().chars().take(600).collect::<String>()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::process::ExitStatusExt;

    fn output(code: i32, stderr: &str) -> Output {
        Output {
            status: std::process::ExitStatus::from_raw(code << 8),
            stderr: stderr.as_bytes().to_vec(),
            stdout: vec![],
        }
    }

    #[test]
    fn routes_only_supported_bundles_to_native_managers() {
        for arch in ["x86_64", "aarch64"] {
            assert_eq!(
                Package::select_target(Some(BundleType::Rpm), false, true, arch),
                Ok(Package::Rpm.target(arch))
            );
            assert_eq!(
                Package::select_target(Some(BundleType::Rpm), false, false, arch),
                Ok(None)
            );
            assert_eq!(Package::select_target(None, false, true, arch), Ok(None));
            for bundle in [BundleType::Deb, BundleType::AppImage] {
                assert_eq!(
                    Package::select_target(Some(bundle), true, true, arch),
                    Ok(None)
                );
            }
        }
        assert_eq!(
            Package::select_target(None, true, false, "x86_64"),
            Ok(Some("linux-x86_64-pacman"))
        );
    }

    #[test]
    fn unsupported_native_packages_never_use_the_generic_appimage() {
        let reason = Package::select_target(None, true, false, "aarch64").unwrap_err();
        assert!(reason.contains("Pacman") && reason.contains("aarch64"));
        assert!(Package::select_target(Some(BundleType::Rpm), false, true, "arm").is_err());
    }

    #[test]
    fn native_targets_require_matching_architecture_and_package() {
        for (package, arch, key) in [
            (Package::Rpm, "x86_64", "linux-x86_64-rpm"),
            (Package::Rpm, "aarch64", "linux-aarch64-rpm"),
            (Package::Pacman, "x86_64", "linux-x86_64-pacman"),
        ] {
            assert_eq!(package.target(arch), Some(key));
            assert_eq!(Package::for_target(key), (ARCH == arch).then_some(package));
        }
        assert_eq!(Package::Rpm.target("arm"), None);
        assert_eq!(Package::Pacman.target("aarch64"), None);
        assert_eq!(Package::for_target("linux-aarch64-pacman"), None);
        assert_eq!(Package::for_target("linux"), None);
        assert_eq!(Package::for_target("linux-x86_64-appimage"), None);
    }

    #[test]
    fn dnf_gets_only_the_verified_local_file_and_reports_policy_errors() {
        let rpm = [0xed, 0xab, 0xee, 0xdb, 1];
        let mut path = std::path::PathBuf::new();
        let result = Package::Rpm.install_with(&rpm, |cmd| {
            assert_eq!(cmd.get_program(), "/usr/bin/pkexec");
            let mut args = cmd.get_args().collect::<Vec<_>>();
            path = args.pop().unwrap().into();
            assert_eq!(
                args,
                [
                    "/usr/bin/dnf",
                    "--assumeyes",
                    "--disablerepo=*",
                    "--best",
                    "install"
                ]
            );
            assert_eq!(fs::read(&path).unwrap(), rpm);
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                fs::metadata(path.parent().unwrap())
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
            Ok(output(1, "signature required"))
        });
        assert!(result.unwrap_err().contains("signature required"));
        assert!(!path.exists());
    }

    #[test]
    fn pacman_uses_local_upgrade_and_honors_authorization_cancellation() {
        let archive = [0x28, 0xb5, 0x2f, 0xfd];
        let result = Package::Pacman.install_with(&archive, |cmd| {
            let mut args = cmd.get_args().collect::<Vec<_>>();
            assert!(Path::new(args.pop().unwrap()).ends_with("oh-my-rime.pkg.tar.zst"));
            assert_eq!(args, ["/usr/bin/pacman", "--upgrade", "--noconfirm"]);
            Ok(output(126, ""))
        });
        assert_eq!(result.unwrap_err(), "已取消安装授权");
        assert!(Package::Pacman
            .install_with(&archive, |_| Ok(output(0, "")))
            .is_ok());
    }

    #[test]
    fn refuses_wrong_format_before_prompting() {
        for package in [Package::Rpm, Package::Pacman] {
            assert!(package
                .install_with(b"\x7fELF", |_| panic!("unexpected authorization"))
                .is_err());
        }
    }
}
