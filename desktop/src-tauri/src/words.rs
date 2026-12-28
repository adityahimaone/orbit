//! The words outside the pages: status bar, menu, Touch Bar and system prompts.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Lang {
    #[default]
    En,
    Id,
}

/// Picks one of two texts, so that both stand next to each other in the code.
#[macro_export]
macro_rules! say {
    ($lang:expr, $en:literal, $id:literal $(, $k:ident = $v:expr)* $(,)?) => {
        match $lang {
            $crate::words::Lang::En => format!($en $(, $k = $v)*),
            $crate::words::Lang::Id => format!($id $(, $k = $v)*),
        }
    };
}

pub fn reason(lang: Lang, code: &str) -> String {
    let (en, id) = match code {
        "pinned" => ("You put it first", "Kamu taruh paling atas"),
        "broken" => ("Something is broken", "Ada yang rusak"),
        "warning" => ("Needs a look", "Perlu dicek"),
        "overdue" => ("Overdue", "Lewat tenggat"),
        "due_today" => ("Due today", "Tenggat hari ini"),
        "due_soon" => ("Due soon", "Tenggat dekat"),
        "agent_waiting" => ("An agent waits", "Agent menunggu"),
        "review" => ("Waits for your review", "Menunggu review-mu"),
        "in_progress" => ("In progress", "Sedang dikerjakan"),
        "priority" => ("Has priority", "Prioritas"),
        "urgent_mail" => ("Urgent mail", "Email mendesak"),
        "important_mail" => ("Important mail", "Email penting"),
        "pull_request" => ("Pull request", "Pull request"),
        "waiting_long" => ("Waits for a while", "Sudah lama menunggu"),
        _ => return String::new(),
    };
    if lang == Lang::Id { id } else { en }.into()
}

/// At most `max` letters, cut with an ellipsis.
pub fn short(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.into();
    }
    let cut: String = s.chars().take(max - 1).collect();
    format!("{}…", cut.trim_end())
}
