//! What is never touched, whatever a rule or a click says. Checked on the real path, after
//! links are followed, both when something is found and again right before it is moved.
use std::path::{Component, Path, PathBuf};

/// Folders under the home folder. Nothing in them, and not they themselves.
const KEPT: [&str; 26] = [
    ".ssh",
    ".gnupg",
    ".aws",
    ".kube",
    ".config/orbit",
    ".config/op",
    "Library/Keychains",
    "Library/Mail",
    "Library/Mobile Documents",
    "Library/CloudStorage",
    "Library/Application Support/orbit",
    "Library/Application Support/orbit-link",
    "Library/Application Support/space.adityahimaone.orbit-desktop",
    "Library/Messages",
    // Windows.
    "AppData/Roaming/orbit",
    "AppData/Roaming/orbit-link",
    "AppData/Roaming/space.adityahimaone.orbit-desktop",
    "AppData/Local/orbit-link",
    "AppData/Local/space.adityahimaone.orbit-desktop",
    "AppData/Roaming/gnupg",
    "AppData/Roaming/Microsoft/Credentials",
    "AppData/Roaming/Microsoft/Protect",
    "AppData/Roaming/Microsoft/Crypto",
    "AppData/Roaming/Microsoft/Vault",
    "AppData/Local/Microsoft/Credentials",
    "AppData/Local/Microsoft/Outlook",
];
/// Never themselves, though things inside them may go.
const ROOTS: [&str; 20] = [
    "",
    "Library",
    "Library/Caches",
    "Library/Logs",
    "Library/Application Support",
    "Library/Preferences",
    "Library/Containers",
    "Documents",
    "Desktop",
    "Downloads",
    "Pictures",
    "Movies",
    "Music",
    "Applications",
    "AppData",
    "AppData/Local",
    "AppData/LocalLow",
    "AppData/Roaming",
    "AppData/Local/Temp",
    "Videos",
];
/// Any part of a path that says it is precious.
const NAMES: [&str; 5] = ["glazeclip", "keychain", ".photoslibrary", ".musiclibrary", ".tvlibrary"];

/// Whether `path` may be moved or removed. `home` must be real already.
pub fn free(home: &Path, path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
        return false;
    }
    // A link itself may go; what it points to is not followed. Its folder has to be real.
    let (Some(parent), Some(file)) = (path.parent(), path.file_name()) else { return false };
    let Ok(parent) = parent.canonicalize() else { return false };
    let real = plain(parent).join(file);
    let lower = real.to_string_lossy().to_lowercase();
    if NAMES.iter().any(|n| lower.contains(n)) || file.to_string_lossy().starts_with(".env") {
        return false;
    }
    if let Ok(rest) = real.strip_prefix(home) {
        let is = |p: &str| same(rest, p);
        // Cloud folders, however Windows named them ("OneDrive - Work").
        let cloud = parts(rest).first().is_some_and(|p| p.starts_with("onedrive") || matches!(p.as_str(), "dropbox" | "google drive" | "iclouddrive"));
        !cloud && !ROOTS.iter().any(|r| is(r)) && !KEPT.iter().any(|k| within(rest, k) || holds(rest, k))
    } else {
        // Outside the home folder only apps in /Applications may go.
        real.parent() == Some(Path::new("/Applications")) && real.extension().is_some_and(|e| e == "app")
    }
}

/// A Mac does not tell upper from lower case in names, so neither does this.
fn parts(p: &Path) -> Vec<String> {
    p.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect()
}
fn same(a: &Path, b: &str) -> bool {
    parts(a) == parts(Path::new(b))
}
fn within(a: &Path, b: &str) -> bool {
    parts(a).starts_with(&parts(Path::new(b)))
}
/// Whether `a` is a folder above the kept one, and would take it along.
fn holds(a: &Path, b: &str) -> bool {
    parts(Path::new(b)).starts_with(&parts(a))
}

pub fn home() -> Option<PathBuf> {
    std::env::home_dir()?.canonicalize().ok().map(plain)
}

/// Windows gives a canonical path as `\\?\C:\...`, which the Recycle Bin and Explorer do not take.
pub fn plain(p: PathBuf) -> PathBuf {
    if cfg!(windows)
        && let Some(rest) = p.to_str().and_then(|s| s.strip_prefix(r"\\?\"))
        && rest.get(1..3) == Some(":\\")
    {
        return rest.into();
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn precious_things_stay() {
        let dir = crate::clean::tests::temp("guard");
        for d in [".ssh", "Library/Caches/com.x", "Library/Caches/GlazeClip", "Library/Keychains", "Documents/a", "Pictures/P.photoslibrary/db", ".config/gh"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        let ok = |p: &str| free(&dir, &dir.join(p));
        assert!(ok("Library/Caches/com.x") && ok("Documents/a") && ok(".config/gh"));
        for p in [
            "",
            "Library",
            "Library/Caches",
            "Documents",
            ".ssh",
            ".ssh/id",
            ".SSH",
            ".config",
            "Library/Keychains/login.db",
            "Library/Caches/GlazeClip",
            "Pictures/P.photoslibrary/db",
            "Documents/a/.env",
            "Documents/a/.env.local",
            "Library/Caches/com.x/../../..",
        ] {
            assert!(!ok(p), "{p}");
        }
        assert!(!free(&dir, Path::new("/etc/hosts")) && !free(&dir, Path::new("relative")) && !free(&dir, Path::new("/Applications")));
        assert!(free(Path::new("/nowhere"), Path::new("/Applications/Some.app")) || !Path::new("/Applications").exists());
        #[cfg(unix)]
        {
            // A link into a kept folder does not open it.
            std::os::unix::fs::symlink(dir.join(".ssh"), dir.join("Library/Caches/sneaky")).unwrap();
            assert!(ok("Library/Caches/sneaky"), "the link itself may go");
            assert!(!ok("Library/Caches/sneaky/id"));
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn what_windows_keeps_stays() {
        let dir = crate::clean::tests::temp("guard-win");
        for d in ["AppData/Local/Temp/x", "AppData/Roaming/Microsoft/Protect", "OneDrive - Work/Documents"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        let ok = |p: &str| free(&dir, &dir.join(p));
        assert!(ok("AppData/Local/Temp/x"));
        for p in ["AppData", "AppData/Local/Temp", "AppData/Roaming/Microsoft", "AppData/Roaming/Microsoft/Protect", "OneDrive - Work", "OneDrive - Work/Documents"] {
            assert!(!ok(p), "{p}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
