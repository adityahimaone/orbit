//! What Orbit says, as far as this side has to understand it. The pages get the whole of it.
use serde::Deserialize;

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Snapshot {
    pub now: i64,
    pub rev: i64,
    pub origin: String,
    pub access: String,
    pub today: Option<Today>,
    pub hub: Hub,
    pub agents: Option<Agents>,
    pub approvals: Vec<Approval>,
    /// Marks what was dealt with elsewhere, and the messages.
    pub mark: i64,
    pub acks: Vec<String>,
    /// Sent by Orbit itself, for this computer.
    pub messages: Vec<Message>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Message {
    pub id: i64,
    pub title: String,
    pub body: String,
}

/// A call of an agent that waits for a yes, without its arguments.
#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Approval {
    pub id: String,
    pub agent: String,
    pub tool: String,
    pub until: i64,
    pub href: String,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Today {
    pub total: usize,
    pub items: Vec<Item>,
    pub events: Vec<Meeting>,
    pub boards: Vec<Board>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Board {
    pub id: String,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Item {
    pub key: String,
    pub kind: String,
    pub title: String,
    pub context: String,
    pub href: String,
    pub reasons: Vec<String>,
    pub can_done: bool,
    pub minutes: i64,
}

impl Item {
    /// The card behind it, if it is one.
    pub fn card(&self) -> Option<&str> {
        self.key.strip_prefix("card:")
    }
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Meeting {
    pub from: i64,
    pub to: i64,
    pub title: String,
    /// A room or a service, such as Google Meet.
    #[serde(rename = "where")]
    pub place: String,
    pub join: String,
}

impl Meeting {
    pub fn id(&self) -> String {
        format!("{}:{}", self.from, self.title)
    }
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Hub {
    pub problems: usize,
    pub urgent: usize,
    pub needs: Vec<Need>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Need {
    pub key: String,
    pub module: String,
    pub severity: String,
    pub title: String,
    pub href: String,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Agents {
    pub asks: Vec<Ask>,
    pub active: Vec<Run>,
    /// Those that came to an end a short while ago.
    pub ended: Vec<Run>,
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Ask {
    pub run: String,
    pub card: String,
    pub board: String,
    pub harness: String,
    pub question: String,
    pub options: Vec<String>,
    pub multiple: bool,
    pub more: usize,
    pub at: i64,
}

impl Ask {
    /// One question with a few offered answers. Everything else is answered in the browser.
    pub fn quick(&self) -> bool {
        self.more == 0 && !self.multiple && !self.options.is_empty()
    }
    pub fn href(&self) -> String {
        card_href(&self.board, &self.card)
    }
}

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Run {
    pub run: String,
    pub state: String,
    pub card: String,
    pub board: String,
    pub title: String,
    pub harness: String,
    pub at: i64,
}

pub fn card_href(board: &str, card: &str) -> String {
    format!("/kanban?b={board}&c={card}")
}

pub fn harness_name(id: &str) -> &str {
    match id {
        "claude" => "Claude",
        "codex" => "Codex",
        "agy" => "Antigravity",
        "dsh" => "DSH",
        "cmd" => "Command Code",
        other => other,
    }
}
