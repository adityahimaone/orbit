//! The exit node of this computer, through Tailscale's own command. Nothing of it goes to Orbit.
use crate::os;
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct Exits {
    /// `none` without Tailscale, `off` when it does not run, `on`.
    state: &'static str,
    nodes: Vec<Node>,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
struct Node {
    /// Its address in the tailnet.
    id: String,
    name: String,
    online: bool,
    used: bool,
}

fn run(args: &[&str]) -> Option<Vec<u8>> {
    let out = os::command(os::tailscale()?).args(args).env("TAILSCALE_BE_CLI", "1").output().ok()?;
    out.status.success().then_some(out.stdout)
}

pub fn read() -> Exits {
    if os::tailscale().is_none() {
        return Exits { state: "none", nodes: vec![] };
    }
    run(&["status", "--json"]).and_then(|b| serde_json::from_slice(&b).ok()).map_or(Exits { state: "off", nodes: vec![] }, |v| parse(&v))
}

fn parse(v: &Value) -> Exits {
    if v["BackendState"] != "Running" {
        return Exits { state: "off", nodes: vec![] };
    }
    let peers = v["Peer"].as_object().into_iter().flat_map(|p| p.values()).filter(|p| p["ExitNodeOption"] == true || p["ExitNode"] == true);
    let mut nodes: Vec<_> = peers
        .filter_map(|p| {
            let id = p["TailscaleIPs"].as_array()?.first()?.as_str()?;
            // The name in the tailnet is unique, the one of the computer need not be.
            let name = p["DNSName"].as_str().and_then(|n| n.split('.').next()).filter(|n| !n.is_empty()).or(p["HostName"].as_str())?;
            Some(Node { id: id.into(), name: name.into(), online: p["Online"] == true, used: p["ExitNode"] == true })
        })
        .collect();
    nodes.sort_by(|a, b| a.name.cmp(&b.name));
    Exits { state: "on", nodes }
}

/// Uses one of the nodes from the list, or none with an empty id.
pub fn set(id: &str) -> Result<(), String> {
    if !id.is_empty() && !read().nodes.iter().any(|n| n.id == id) {
        return Err("not_found".into());
    }
    run(&["set", &format!("--exit-node={id}")]).map(drop).ok_or_else(|| "exit_refused".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn lists_what_may_be_one() {
        let v = json!({ "BackendState": "Running", "Peer": {
            "a": { "HostName": "box", "DNSName": "tokyo.tail.ts.net.", "TailscaleIPs": ["100.64.0.2", "fd7a::2"], "Online": true, "ExitNodeOption": true, "ExitNode": true },
            "b": { "HostName": "home", "DNSName": "", "TailscaleIPs": ["100.64.0.3"], "Online": false, "ExitNodeOption": true },
            "c": { "HostName": "phone", "DNSName": "phone.tail.ts.net.", "TailscaleIPs": ["100.64.0.4"], "Online": true, "ExitNodeOption": false },
            "d": { "HostName": "odd", "ExitNodeOption": true } } });
        let e = parse(&v);
        let node = |id: &str, name: &str, online, used| Node { id: id.into(), name: name.into(), online, used };
        assert_eq!(e, Exits { state: "on", nodes: vec![node("100.64.0.3", "home", false, false), node("100.64.0.2", "tokyo", true, true)] });
        assert_eq!(parse(&json!({ "BackendState": "Stopped" })).state, "off");
    }
}
