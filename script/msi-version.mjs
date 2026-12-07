// Windows Installer compares ProductVersion as three integers (8, 8 and 16 bits).
export function validateMsiVersion(appVersion, msiVersion) {
  const [major, minor, patch] = appVersion.split("-")[0].split(".");
  const match =
    typeof msiVersion === "string" &&
    msiVersion.match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  if (
    !match ||
    match[1] !== major ||
    match[2] !== minor ||
    Number(major) > 255 ||
    Number(minor) > 255 ||
    Number(match[3]) < Number(patch) ||
    Number(match[3]) > 65535
  ) {
    throw new Error(
      `应用 ${appVersion} 的 MSI ProductVersion 无效：${msiVersion}。请检查 bundle.windows.wix.version。`,
    );
  }
  return Number(match[3]);
}
