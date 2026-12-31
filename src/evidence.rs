// Visible inputs only. Never replay developer text, reasoning, images, hidden metadata or raw history.
use crate::{Event, state::hash};
use serde::Serialize;
use serde_json::Value;
use std::{
    fs::File,
    io::{self, BufRead, BufReader, Read},
    path::Path,
};

#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Block {
    pub id: String,
    pub text: String,
}

#[derive(Default, Clone)]
pub struct Packet {
    pub blocks: Vec<Block>,
    pub model: String,
    pub provider: String,
    pub latest: String,
    pub has_goal: bool,
}

pub fn cut(text: &str, n: usize) -> String {
    if text.len() <= n {
        return text.to_string();
    }
    let a = text.floor_char_boundary(n / 2);
    let b = text.ceil_char_boundary(text.len() - n / 2);
    format!("{}\n[…]\n{}", &text[..a], &text[b..])
}

pub fn sensitive(text: &str) -> bool {
    // Cover both assignments and quoted keys, including JSON encoded in a tool argument.
    rx!(r#"(?i)(?:-----BEGIN [^\n]{0,30}PRIVATE KEY|[A-Z0-9_-]*(?:PASSWORD|API[_-]?KEY|(?:ACCESS|REFRESH|AUTH)[_-]?TOKEN|PRIVATE_KEY|SECRET|SESSION_COOKIE)(?:[A-Z0-9_-]*|\\*["'])\s*[:=]\s*\S{4,}|(?:authorization|cookie)(?:\\*["'])?\s*:\s*\S+|(?:gh[pousr]_|github_pat_|sk-|AKIA)[A-Za-z0-9_-]{12,}|bearer\s+[\w./+=-]{7,}|eyJ[\w-]{8,}\.[\w-]{8,}\.|://\S+:\S+@)"#).is_match(text)
}

pub fn clean(raw: &str) -> Option<String> {
    let txt = rx!(r"\x1b\[[0-?]*[ -/]*[@-~]").replace_all(raw.trim(), "");
    if txt.is_empty()
        || sensitive(&txt)
        || txt.starts_with("<environment_context>")
        || txt.starts_with("# AGENTS.md instructions")
        || txt.starts_with("<permissions instructions>")
        || txt.starts_with("<skills_instructions>")
        || txt.starts_with("<turn_aborted>")
        || txt.starts_with("<collaboration_mode>")
        || txt.starts_with("<user_instructions>")
    {
        return None;
    }
    Some(
        txt.chars()
            .filter(|c| !c.is_control() || matches!(c, '\t' | '\n' | '\r'))
            .collect(),
    )
}

fn visible(value: &Value) -> Option<String> {
    if let Some(s) = value.as_str() {
        return clean(s);
    }
    let items = value.as_array()?;
    let mut texts = vec![];
    for item in items {
        if matches!(
            item.get("type").and_then(Value::as_str),
            Some("input_text" | "output_text" | "text")
        ) && let Some(s) = item["text"].as_str().and_then(clean)
        {
            texts.push(s);
            if texts.len() >= 12 {
                break;
            }
        }
    }
    if texts.is_empty() {
        None
    } else {
        Some(texts.join("\n"))
    }
}

struct Source {
    rows: Vec<(char, String)>,
    recorded: bool,
    model: String,
    provider: String,
}
fn raw_blocks(path: &Path, home: &Path, e: &Event) -> io::Result<Source> {
    let allowed = home.join("sessions").canonicalize()?;
    let file = path.canonicalize()?;
    if !path.is_absolute() || !file.starts_with(&allowed) || !file.is_file() || path.is_symlink() {
        return Err(io::Error::other("transcript location"));
    }
    // The ordinary tool hook never scans a rollout. At a review checkpoint stream
    // the prefix for goals and turn boundaries, and keep full detail near the end.
    let f = File::open(file)?;
    let len = f.metadata()?.len();
    let mut lines = BufReader::new(f.take(len));
    let mut offset = 0;
    let mut rows = Vec::new();
    let mut turn = None;
    let mut verified = false;
    let mut recorded = false;
    // A Bash call nested inside exec can have a child ID but no parent ID.
    // Use only the completion metadata to bind it to one open exec call.
    // The event's output is never a source of evidence.
    let nested_shell = e.hook_event_name == "PostToolUse"
        && e.tool_name == "Bash"
        && e.tool_use_id.starts_with("exec-")
        && e.parent_tool_use_id.is_none();
    let mut open_exec = std::collections::HashMap::<String, bool>::new();
    let mut model = String::new();
    let mut provider = String::new();
    let mut line = Vec::new();
    loop {
        line.clear();
        const MAX_LINE: u64 = 2 * 1024 * 1024;
        let read = lines.by_ref().take(MAX_LINE).read_until(b'\n', &mut line)?;
        if read == 0 {
            break;
        }
        offset += read as u64;
        if !line.ends_with(b"\n") {
            offset += lines.skip_until(b'\n')? as u64;
            continue;
        }
        let earlier = len.saturating_sub(offset) > 8 * 1024 * 1024;
        if earlier {
            let prefix = &line[..line.len().min(512)];
            let header = String::from_utf8_lossy(prefix);
            if !header.contains("turn_context")
                && !header.contains("session_meta")
                && !(header.contains("message") && header.contains("user"))
            {
                continue;
            }
        }
        let Ok(row) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        let p = &row["payload"];
        if earlier && row["type"] == "response_item" && p["role"] != "user" {
            continue;
        }
        match row["type"].as_str() {
            Some("session_meta") => {
                provider = p["model_provider"].as_str().unwrap_or("").to_string();
                if let Some(id) = p["id"].as_str() {
                    verified = id == e.session_id;
                    if !verified {
                        return Err(io::Error::other("session mismatch"));
                    }
                }
            }
            Some("turn_context") => {
                turn = p["turn_id"].as_str().map(str::to_owned);
                model = p["model"].as_str().unwrap_or_default().to_owned();
                open_exec.clear();
            }
            Some("event_msg")
                if open_exec.len() == 1
                    && p["type"] == "item_completed"
                    && p["thread_id"] == e.session_id
                    && p["turn_id"] == e.turn_id
                    && p["item"]["type"] == "CommandExecution"
                    && p["item"]["id"] == e.tool_use_id =>
            {
                if let Some(matched) = open_exec.values_mut().next() {
                    *matched = true;
                }
            }
            Some("response_item") if p["channel"] != "analysis" && p["phase"] != "analysis" => {
                let call_id = p["call_id"].as_str().filter(|s| !s.is_empty());
                let (role, body) = match (p["type"].as_str(), p["role"].as_str()) {
                    (Some("message"), Some("user")) => ('U', visible(&p["content"])),
                    (Some("message"), Some("assistant")) => ('A', visible(&p["content"])),
                    (Some("function_call_output" | "custom_tool_call_output"), _) => {
                        // Nested tools such as a patch inside a shell call can be
                        // represented by the parent result in the model transcript.
                        let text = visible(&p["output"]);
                        if let Some(id) = call_id {
                            let nested = p["type"] == "custom_tool_call_output"
                                && open_exec.remove(id) == Some(true);
                            recorded |= text.is_some()
                                && turn.as_ref() == Some(&e.turn_id)
                                && (id == e.tool_use_id
                                    || Some(id) == e.parent_tool_use_id.as_deref()
                                    || nested);
                        }
                        ('R', text)
                    }
                    (Some("function_call" | "custom_tool_call"), _) => {
                        let name = p["name"].as_str().unwrap_or("");
                        if nested_shell
                            && turn.as_ref() == Some(&e.turn_id)
                            && name == "exec"
                            && p["type"] == "custom_tool_call"
                            && let Some(id) = call_id
                        {
                            open_exec.insert(id.to_owned(), false);
                        }
                        let arg = if matches!(name, "exec_command" | "shell_command") {
                            // Unwrap the recorded shell input so that a nested
                            // patch can be cited verbatim, including quotes.
                            p["arguments"]
                                .as_str()
                                .and_then(|s| serde_json::from_str::<Value>(s).ok())
                                .and_then(|v| {
                                    v.get("cmd").or_else(|| v.get("command")).and_then(visible)
                                })
                        } else {
                            p.get("input")
                                .or_else(|| p.get("arguments"))
                                .and_then(visible)
                        };
                        ('C', arg.map(|x| format!("{name} {x}")))
                    }
                    _ => continue,
                };
                if let Some(text) = body {
                    if earlier && rows.len() >= 48 {
                        rows.remove(1);
                    }
                    rows.push((role, cut(&text, if role == 'U' { 10000 } else { 6000 })))
                }
            }
            _ => {}
        }
    }
    if !verified || turn.as_deref() != Some(&e.turn_id) {
        return Err(io::Error::other("turn mismatch"));
    }
    Ok(Source {
        rows,
        recorded,
        model,
        provider,
    })
}

impl Packet {
    pub fn read(e: &Event, home: &Path) -> io::Result<Self> {
        let path = e
            .transcript_path
            .as_ref()
            .ok_or(io::Error::other("unavailable"))?;
        let mut source = raw_blocks(path, home, e)?;
        if e.hook_event_name == "PostToolUse" && !source.recorded {
            // Hooks can start before Codex records the model-visible tool result.
            // Never substitute raw hook payloads, which can include private metadata.
            for ms in [45, 135, 320] {
                std::thread::sleep(std::time::Duration::from_millis(ms));
                source = raw_blocks(path, home, e)?;
                if source.recorded {
                    break;
                }
            }
            if !source.recorded {
                return Err(io::Error::other("no recorded tool result"));
            }
        }
        let Source {
            mut rows,
            model,
            provider,
            ..
        } = source;
        if e.hook_event_name == "Stop"
            && let Some(answer) = e.last_assistant_message.as_deref().and_then(clean)
            && rows.last() != Some(&('A', answer.clone()))
        {
            rows.push(('A', cut(&answer, 8000)))
        }
        let mut p = Self {
            provider,
            model: e.model.clone().filter(|s| !s.is_empty()).unwrap_or(model),
            ..Self::default()
        };
        // Retain the initial goal, recent directions and latest assistant commitments across repos.
        let mut chosen = vec![false; rows.len()];
        let mut remaining = 100_000usize;
        let first = rows.iter().position(|v| v.0 == 'U');
        let mut users = 0;
        let mut answers = 0;
        for (i, (role, text)) in rows.iter().enumerate().rev() {
            let important = match role {
                'U' => {
                    users += 1;
                    users <= 4 || Some(i) == first
                }
                'A' => {
                    answers += 1;
                    answers <= 3
                }
                _ => false,
            };
            if important {
                remaining = remaining.saturating_sub(text.len());
                chosen[i] = true;
            }
        }
        // Keep explicit earlier constraints even if several later messages were short steers.
        let mut goals_budget = 16000;
        for (i, (role, text)) in rows.iter().enumerate().rev() {
            if *role=='U' && !chosen[i] && text.len()<=goals_budget && text.len()+12000 <= remaining &&
                rx!(r"(?i)\b(only|must|don't|never|keep|without|require|instead|accept|changed|no longer|correction|do not|preserve)\b").is_match(text){
                remaining-=text.len();goals_budget-=text.len();chosen[i]=true;
            }
        }
        for i in (0..rows.len()).rev() {
            if !chosen[i] && rows[i].1.len() <= remaining {
                remaining -= rows[i].1.len();
                chosen[i] = true;
            }
        }
        for (index, ((role, text), selected)) in rows.into_iter().zip(chosen).enumerate() {
            if !selected {
                continue;
            }
            if role == 'U' {
                p.has_goal = true
            }
            if role == 'A' {
                p.latest = hash(&text)
            }
            let id = format!("{role}{}", index + 1);
            // Identical text can be a new observation after an intervening reversal.
            p.blocks.push(Block { id, text });
        }
        if p.blocks.len() > 180 {
            let boundary = p.blocks.len() - 150;
            let mut early: Vec<_> = p
                .blocks
                .drain(..boundary)
                .filter(|b| b.id.starts_with(['U', 'A']))
                .collect();
            if early.len() > 30 {
                early.drain(1..early.len() - 29);
            }
            early.append(&mut p.blocks);
            p.blocks = early;
        }
        if !p.has_goal || p.blocks.is_empty() {
            return Err(io::Error::other("no goal"));
        }
        Ok(p)
    }
}
