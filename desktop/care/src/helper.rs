//! What the root helper takes, and how it gets onto the computer. It takes a fixed set of
//! requests: no paths, no commands, no SMC keys.
use crate::{fans, sample::Fan};
use serde::{Deserialize, Serialize};

pub const LABEL: &str = "space.adityahimaone.orbit-helper";
pub const SOCKET: &str = "/var/run/space.adityahimaone.orbit-helper.sock";
pub const PROGRAM: &str = "/Library/PrivilegedHelperTools/space.adityahimaone.orbit-helper";
pub const PLIST: &str = "/Library/LaunchDaemons/space.adityahimaone.orbit-helper.plist";
/// Raised when the helper changes. The app then asks to replace it.
pub const VERSION: u32 = 2;
/// Left while the helper keeps the Mac awake with the lid closed, so that it is undone after a crash.
pub const LID_MARK: &str = "/var/db/space.adityahimaone.orbit-helper.lid";
pub const MAX_LINE: u64 = 4096;

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Status,
    Fan { want: fans::Want, seconds: Option<u64> },
    Purge,
    FlushDns,
    Reindex,
    /// Stay awake with the lid closed for this many seconds, unless asked again. 0 ends it.
    Lid { seconds: u64 },
}

#[derive(Serialize, Deserialize, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Reply {
    pub ok: bool,
    pub code: String,
    pub version: u32,
    pub fans: Vec<Fan>,
    pub want: fans::Want,
    pub gave: Option<fans::Gave>,
    /// Seconds that full burst has left.
    pub left: Option<u64>,
    pub temp: Option<f32>,
    /// Whether the lid may be closed without sleep right now.
    pub lid: bool,
}

impl Reply {
    pub fn fail(code: &str) -> Reply {
        Reply { code: code.into(), version: VERSION, ..Default::default() }
    }
}

/// Inside single quotes for the shell.
pub fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

pub fn plist(uid: u32) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>{LABEL}</string>
<key>ProgramArguments</key><array><string>{}</string><string>serve</string><string>--uid</string><string>{uid}</string></array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
</dict></plist>
"#,
        xml(PROGRAM)
    )
}

/// The one script that runs as root, after macOS asked for the password. It copies the program
/// and refuses it when it is not the one that was shown.
pub fn install_script(from: &str, sha256: &str, uid: u32) -> String {
    let (from, program, list) = (quote(from), quote(PROGRAM), quote(PLIST));
    format!(
        "set -e\n\
         /bin/launchctl bootout system/{LABEL} 2>/dev/null || true\n\
         /bin/mkdir -p /Library/PrivilegedHelperTools\n\
         /usr/bin/install -o root -g wheel -m 755 {from} {program}\n\
         test \"$(/usr/bin/shasum -a 256 {program} | /usr/bin/cut -c1-64)\" = {hash} || {{ /bin/rm -f {program}; exit 1; }}\n\
         /usr/bin/printf '%s' {content} > {list}\n\
         /usr/sbin/chown root:wheel {list}\n\
         /bin/chmod 644 {list}\n\
         /bin/sleep 1\n\
         /bin/launchctl bootstrap system {list}\n",
        hash = quote(sha256),
        content = quote(&plist(uid)),
    )
}

pub fn remove_script() -> String {
    format!(
        "/bin/launchctl bootout system/{LABEL} 2>/dev/null || true\n\
         test ! -e {mark} || /usr/bin/pmset -a disablesleep 0\n\
         /bin/rm -f {mark} {} {} {}\n",
        quote(PLIST),
        quote(PROGRAM),
        quote(SOCKET),
        mark = quote(LID_MARK),
    )
}

/// The AppleScript that runs a script as an administrator.
pub fn as_admin(script: &str, why: &str) -> String {
    let text = |s: &str| format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""));
    format!("do shell script {} with prompt {} with administrator privileges", text(script), text(why))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_listed_requests_are_taken() {
        let ok = |s: &str| serde_json::from_str::<Request>(s).is_ok();
        assert!(ok(r#"{"op":"status"}"#) && ok(r#"{"op":"fan","want":{"mode":"manual","rpm":3000},"seconds":null}"#));
        for bad in [r#"{"op":"run","cmd":"id"}"#, r#"{"op":"write","key":"F0Md"}"#, r#"{"op":"fan","want":{"mode":"off"}}"#, "{}"] {
            assert!(!ok(bad), "{bad}");
        }
    }

    #[test]
    fn a_path_cannot_break_out_of_the_script() {
        assert_eq!(quote("a'; rm -rf / #"), r"'a'\''; rm -rf / #'");
        let s = install_script("/Applications/O'rbit.app/helper", "ab", 501);
        assert!(s.contains(r"'/Applications/O'\''rbit.app/helper'") && s.contains("<string>501</string>"));
        assert_eq!(as_admin("a \"b\" \\", "why"), r#"do shell script "a \"b\" \\" with prompt "why" with administrator privileges"#);
    }

    /// The quoting must survive a real shell.
    #[cfg(unix)]
    #[test]
    fn the_shell_reads_the_quoted_text_back() {
        for s in ["a b", "it's", "$(id) `id` ; & | \n x", &plist(501)] {
            let out = std::process::Command::new("/bin/sh").arg("-c").arg(format!("printf '%s' {}", quote(s))).output().unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout), s);
        }
    }
}
