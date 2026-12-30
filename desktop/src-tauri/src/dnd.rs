//! Whether a Focus of macOS is on. Apple gives that to few apps, so it is read from two files that
//! are not documented and need Full Disk Access. Everything that looks different than expected is
//! an "I do not know", and then the notifications go through macOS, which knows.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]
use serde_json::Value;

/// None: it cannot be told.
pub fn on(minute: i64) -> Option<bool> {
    #[cfg(target_os = "macos")]
    {
        let dir = std::env::home_dir()?.join("Library/DoNotDisturb/DB");
        let read = |name: &str| serde_json::from_slice::<Value>(&std::fs::read(dir.join(name)).ok()?).ok();
        says(&read("Assertions.json")?, &read("ModeConfigurations.json")?, minute)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = minute;
        None
    }
}

/// `minute` is the minute of the day here.
fn says(assertions: &Value, modes: &Value, minute: i64) -> Option<bool> {
    let stores = assertions["data"].as_array().filter(|d| !d.is_empty())?;
    let modes = modes["data"][0]["modeConfigurations"].as_object()?;
    for s in stores {
        // The list is left out while nothing is on.
        match s.as_object()?.get("storeAssertionRecords") {
            None => {}
            Some(r) if r.as_array()?.is_empty() => {}
            Some(_) => return Some(true),
        }
    }
    // One that a schedule turned on is not in the first file. The days of the week are left out:
    // a card too few is better than one in the middle of a Focus.
    for m in modes.values() {
        for t in m["triggers"]["triggers"].as_array().into_iter().flatten().filter(|t| t["enabledSetting"] == 2) {
            let at = |part: &str| Some(t[format!("timePeriod{part}TimeHour")].as_i64()? * 60 + t[format!("timePeriod{part}TimeMinute")].as_i64()?);
            let (Some(from), Some(to)) = (at("Start"), at("End")) else { continue };
            if if from <= to { (from..to).contains(&minute) } else { minute >= from || minute < to } {
                return Some(true);
            }
        }
    }
    Some(false)
}

#[cfg(test)]
mod tests {
    use super::says;
    use serde_json::json;

    #[test]
    fn says_nothing_that_it_does_not_know() {
        let none = json!({ "data": [{ "storeAssertionRecords": [] }] });
        let one = json!({ "data": [{ "storeAssertionRecords": [{ "assertionDetails": { "assertionDetailsModeIdentifier": "com.apple.focus.work" } }] }] });
        let sleep = json!({ "enabledSetting": 2, "timePeriodStartTimeHour": 23, "timePeriodStartTimeMinute": 0, "timePeriodEndTimeHour": 7, "timePeriodEndTimeMinute": 30 });
        let modes = json!({ "data": [{ "modeConfigurations": { "a": { "mode": { "name": "Work" }, "triggers": { "triggers": [] } }, "b": { "triggers": { "triggers": [sleep] } } } }] });
        assert_eq!([says(&none, &modes, 600), says(&one, &modes, 600)], [Some(false), Some(true)]);
        assert_eq!([says(&none, &modes, 23 * 60), says(&none, &modes, 449), says(&none, &modes, 450)], [Some(true), Some(true), Some(false)]);
        assert_eq!(says(&json!({ "data": [{}] }), &modes, 600), Some(false));
        // A new macOS that writes something else.
        for bad in [json!({}), json!({ "data": [] }), json!({ "data": [{ "storeAssertionRecords": 1 }] })] {
            assert_eq!(says(&bad, &modes, 600), None, "{bad}");
        }
        assert_eq!(says(&none, &json!({ "data": [] }), 600), None);
    }
}
