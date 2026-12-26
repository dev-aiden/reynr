//! Reads the conversation a CLI already saved on this computer, so its answers can be shown as
//! a formatted page. Read-only, and only when the user opens that page. Nothing is stored.
//!
//! The file formats are not documented by the CLIs, so anything unexpected is skipped.

use serde::Serialize;
use serde_json::Value;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Only the end of a long conversation is read.
const MAX_TAIL_BYTES: u64 = 6 * 1024 * 1024;
const MAX_TURNS: usize = 20;
/// Looking for earlier turns stops here once there is something to show.
const MAX_EARLIER_BYTES: u64 = 48 * 1024 * 1024;
const MAX_CANDIDATES: usize = 12;
/// Codex keeps every folder's conversations together, so more files have to be looked at.
const MAX_CODEX_FILES: usize = 300;
const MATCH_WORDS: usize = 40;
/// Of the steps of a turn only the latest are kept; `tools` still counts all of them.
const MAX_STEPS: usize = 80;
const MAX_HELPERS: usize = 12;
const MAX_LABEL: usize = 240;
/// Share of those words that has to be on screen. Links and tables are drawn differently.
const ON_SCREEN: f32 = 0.6;

/// One thing the agent did or said on the way to its answer.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Step {
    /// read, search, run, edit, web, agent, think, say or other.
    pub kind: &'static str,
    pub label: String,
    /// The command, when the label only describes it.
    pub detail: Option<String>,
    pub at: Option<String>,
    pub ended: Option<String>,
    pub failed: bool,
    #[serde(skip)]
    id: String,
}

/// An agent started by the main one.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Helper {
    pub id: String,
    pub name: String,
    pub role: Option<String>,
    pub model: Option<String>,
    pub at: Option<String>,
    /// When it last wrote something.
    pub ended: Option<String>,
    pub done: bool,
    pub failed: bool,
    pub tools: usize,
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ReplyTurn {
    pub prompt: String,
    /// What the agent wrote after its last tool call: the answer without the running commentary.
    pub reply: String,
    pub at: Option<String>,
    /// When something was last written in this turn.
    pub ended: Option<String>,
    pub tools: usize,
    pub steps: Vec<Step>,
    /// Only looked up for the latest turn.
    pub helpers: Vec<Helper>,
    /// Where it begins in the file. Without a prompt it began before that.
    pub from: u64,
    /// The next message came before the agent had finished its answer.
    pub cut: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Replies {
    /// Which conversation this is, to be passed back on the next read.
    pub id: String,
    pub turns: Vec<ReplyTurn>,
    /// There may be earlier turns than these.
    pub more: bool,
    /// How far the file was read.
    pub end: u64,
}

enum Entry {
    Prompt(String),
    Text(String),
    Think(String),
    Tool(Step),
    ToolEnd { id: String, failed: bool },
    /// Tools were asked for but have not started, as while the user is asked to allow them.
    Asked,
    /// The agent finished what it was asked.
    Done,
}

fn str_at<'a>(v: &'a Value, pointer: &str) -> &'a str {
    v.pointer(pointer).and_then(Value::as_str).unwrap_or("")
}

/// Text the CLI adds to a message on its own starts with a tag such as `<system-reminder>`.
fn typed_text(text: &str) -> Option<&str> {
    let text = text.trim();
    (!text.is_empty() && !text.starts_with('<')).then_some(text)
}

/// The first line of a text, short enough for one row.
fn short(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or("").trim_end();
    match line.char_indices().nth(MAX_LABEL) {
        Some((cut, _)) => format!("{}…", &line[..cut]),
        None => line.to_string(),
    }
}

/// Last two parts of a path: enough to recognise the file.
fn short_path(path: &str) -> String {
    let parts: Vec<&str> = path.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    short(&parts[parts.len().saturating_sub(2)..].join("/"))
}

/// What a shell command is for, judged by the program it starts.
fn command_kind(command: &str) -> &'static str {
    let mut words = command.split_whitespace().skip_while(|w| w.contains('='));
    match (words.next().unwrap_or(""), words.next().unwrap_or("")) {
        ("cat" | "head" | "tail" | "less" | "bat" | "Get-Content", _) => "read",
        ("rg" | "grep" | "find" | "fd" | "ls" | "tree", _) | ("git", "grep") => "search",
        ("curl" | "wget", _) => "web",
        _ => "run",
    }
}

fn files_in_patch(patch: &str) -> String {
    let files: Vec<String> = patch
        .lines()
        .filter_map(|l| l.strip_prefix("*** ")?.split_once(" File: "))
        .map(|(_, path)| short_path(path))
        .collect();
    files.join(", ")
}

/// A tool call in words. The tools of the CLIs differ in name but not in what they do.
fn step(id: &str, name: &str, input: &Value) -> Step {
    let arg = |keys: &[&str]| keys.iter().find_map(|k| input[k].as_str()).filter(|v| !v.is_empty());
    let command = match &input["command"] {
        Value::Array(words) => words.last().and_then(Value::as_str),
        value => value.as_str(),
    }
    .or(input["cmd"].as_str());
    let path = arg(&["file_path", "path", "notebook_path"]).map(short_path);
    let mut detail = None;
    let (kind, label) = match name.to_ascii_lowercase().as_str() {
        "bash" | "powershell" | "exec_command" | "shell" | "shell_command" | "local_shell" => {
            let command = command.unwrap_or("");
            let label = match arg(&["description"]) {
                Some(text) => {
                    detail = Some(short(command));
                    short(text)
                }
                None => short(command),
            };
            (command_kind(command), label)
        }
        "read" | "view" | "view_image" => ("read", path.unwrap_or_default()),
        "grep" | "glob" | "toolsearch" => {
            ("search", short(arg(&["pattern", "query"]).unwrap_or_default()))
        }
        "edit" | "write" | "create" | "multiedit" | "notebookedit" | "str_replace_editor" => {
            ("edit", path.unwrap_or_default())
        }
        "apply_patch" => ("edit", files_in_patch(input.as_str().or(arg(&["input", "patch"])).unwrap_or(""))),
        "webfetch" | "web_fetch" | "websearch" | "web_search" => {
            ("web", short(arg(&["query", "url"]).unwrap_or_default()))
        }
        "agent" | "task" | "spawn_agent" => {
            ("agent", short(arg(&["description", "message", "prompt"]).unwrap_or_default()))
        }
        _ => ("other", String::new()),
    };
    let label = if label.is_empty() { short(name) } else { label };
    Step { kind, label, detail, id: id.to_string(), ..Step::default() }
}

/// What the user wrote. Claude Code puts tags around pasted text and around its own commands.
fn claude_prompt(text: &str) -> Option<String> {
    let text = text.trim();
    let between = |tag: &str| {
        let rest = text.split_once(&format!("<{tag}>"))?.1;
        Some(rest.split_once(&format!("</{tag}>"))?.0.trim())
    };
    // A skill or a command of the user's own, which gets an answer. Built-in ones like /clear
    // begin with their name instead.
    if text.starts_with("<command-message>") {
        let name = between("command-name")?.trim_start_matches('/');
        let args = between("command-args").unwrap_or_default();
        return Some(format!("/{name} {args}").trim_end().to_string());
    }
    if !text.contains("<pasted_content") {
        return typed_text(text).map(str::to_string);
    }
    // What was pasted becomes a paragraph of its own.
    let mut parts: Vec<&str> = Vec::new();
    let mut rest = text;
    while let Some(at) = ["<pasted_content", "</pasted_content"].iter().filter_map(|tag| rest.find(tag)).min() {
        parts.push(rest[..at].trim());
        rest = rest[at..].split_once('>').map_or("", |(_, after)| after);
    }
    parts.push(rest.trim());
    parts.retain(|p| !p.is_empty());
    (!parts.is_empty()).then(|| parts.join("\n\n"))
}

fn claude_entries(line: &Value) -> Vec<Entry> {
    // Subagents have files of their own; older versions wrote them into this one.
    if line["isSidechain"] == true { Vec::new() } else { claude_agent_entries(line) }
}

fn claude_agent_entries(line: &Value) -> Vec<Entry> {
    let flag = |key: &str| line.get(key).and_then(Value::as_bool).unwrap_or(false);
    if flag("isMeta") || flag("isCompactSummary") {
        return Vec::new();
    }
    let content = &line["message"]["content"];
    match str_at(line, "/type") {
        // What the user sent while it was working. Messages of other kinds are queued the same way.
        "attachment" if str_at(line, "/attachment/type") == "queued_command" => {
            let queued = &line["attachment"];
            let by_user = queued["origin"].is_null() || str_at(queued, "/origin/kind") == "human";
            let text = match &queued["prompt"] {
                Value::String(s) => s.clone(),
                blocks => blocks.as_array().into_iter().flatten().map(|b| str_at(b, "/text")).collect::<Vec<_>>().join("\n\n"),
            };
            match claude_prompt(&text) {
                Some(text) if by_user && str_at(queued, "/commandMode") == "prompt" => vec![Entry::Prompt(text)],
                _ => Vec::new(),
            }
        }
        "user" => {
            let blocks = content.as_array().map(Vec::as_slice).unwrap_or_default();
            let mut entries: Vec<Entry> = blocks
                .iter()
                .filter(|b| b["type"] == "tool_result")
                .map(|b| Entry::ToolEnd {
                    id: str_at(b, "/tool_use_id").to_string(),
                    failed: b["is_error"] == true,
                })
                .collect();
            let texts: Vec<String> = match content {
                Value::String(s) => claude_prompt(s).into_iter().collect(),
                _ => blocks
                    .iter()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| claude_prompt(str_at(b, "/text")))
                    .collect(),
            };
            if !texts.is_empty() && !texts[0].starts_with("[Request interrupted") {
                entries.push(Entry::Prompt(texts.join("\n\n")));
            }
            entries
        }
        "assistant" => {
            let mut entries: Vec<Entry> = content
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|b| match str_at(b, "/type") {
                    "text" => Some(Entry::Text(str_at(b, "/text").to_string())),
                    "thinking" => Some(Entry::Think(str_at(b, "/thinking").to_string())),
                    "tool_use" => {
                        Some(Entry::Tool(step(str_at(b, "/id"), str_at(b, "/name"), &b["input"])))
                    }
                    _ => None,
                })
                .collect();
            if str_at(line, "/message/stop_reason") == "end_turn" {
                entries.push(Entry::Done);
            }
            entries
        }
        _ => Vec::new(),
    }
}

fn codex_entries(line: &Value) -> Vec<Entry> {
    let payload = &line["payload"];
    if str_at(line, "/type") == "event_msg" {
        return match str_at(payload, "/type") {
            "task_complete" | "turn_aborted" => vec![Entry::Done],
            _ => Vec::new(),
        };
    }
    if str_at(line, "/type") != "response_item" {
        return Vec::new();
    }
    let texts = |list: &str, kind: &str| -> Vec<&str> {
        payload[list]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|b| b["type"] == kind)
            .map(|b| str_at(b, "/text"))
            .collect()
    };
    let id = str_at(payload, "/call_id");
    match (str_at(payload, "/type"), str_at(payload, "/role")) {
        ("message", "user") => {
            let typed: Vec<&str> = texts("content", "input_text")
                .into_iter()
                .filter_map(typed_text)
                .filter(|t| !t.starts_with("# AGENTS.md instructions"))
                .collect();
            if typed.is_empty() { Vec::new() } else { vec![Entry::Prompt(typed.join("\n\n"))] }
        }
        ("message", "assistant") => {
            texts("content", "output_text").into_iter().map(|t| Entry::Text(t.to_string())).collect()
        }
        ("reasoning", _) => {
            texts("summary", "summary_text").into_iter().map(|t| Entry::Think(t.to_string())).collect()
        }
        ("web_search_call", _) => vec![Entry::Tool(step(id, "web_search", &payload["action"]))],
        (kind, _) if kind.ends_with("_call") => {
            let input = match (&payload["arguments"], &payload["input"], &payload["action"]) {
                (Value::String(json), ..) => serde_json::from_str(json).unwrap_or(Value::Null),
                (_, input, action) if input.is_null() => action.clone(),
                (_, input, _) => input.clone(),
            };
            let name = payload["name"].as_str().unwrap_or(kind.trim_end_matches("_call"));
            vec![Entry::Tool(step(id, name, &input))]
        }
        (kind, _) if kind.ends_with("_call_output") => {
            let output = str_at(payload, "/output");
            let code = output.split_once("Process exited with code ").map(|(_, rest)| rest);
            let failed = code.is_some_and(|c| !c.starts_with("0\n") && c != "0");
            vec![Entry::ToolEnd { id: id.to_string(), failed }]
        }
        _ => Vec::new(),
    }
}

fn copilot_entries(line: &Value) -> Vec<Entry> {
    // Subagents write to the same file.
    if line["data"]["parentToolCallId"].is_string() || line["agentId"].is_string() {
        return Vec::new();
    }
    copilot_agent_entries(line)
}

fn copilot_agent_entries(line: &Value) -> Vec<Entry> {
    let data = &line["data"];
    let id = str_at(data, "/toolCallId");
    match str_at(line, "/type") {
        "user.message" => typed_text(str_at(data, "/content"))
            .map(|t| Entry::Prompt(t.to_string()))
            .into_iter()
            .collect(),
        "assistant.message" => {
            let mut entries = Vec::new();
            let thought = str_at(data, "/reasoningText");
            if !thought.trim().is_empty() {
                entries.push(Entry::Think(thought.to_string()));
            }
            let text = str_at(data, "/content");
            if !text.trim().is_empty() {
                entries.push(Entry::Text(text.to_string()));
            }
            let asked = data["toolRequests"].as_array().is_some_and(|t| !t.is_empty());
            entries.push(if asked { Entry::Asked } else { Entry::Done });
            entries
        }
        "tool.execution_start" => {
            vec![Entry::Tool(step(id, str_at(data, "/toolName"), &data["arguments"]))]
        }
        "tool.execution_complete" => {
            vec![Entry::ToolEnd { id: id.to_string(), failed: data["success"] == false }]
        }
        "subagent.completed" | "subagent.failed" => vec![Entry::Done],
        _ => Vec::new(),
    }
}

fn omp_entries(line: &Value) -> Vec<Entry> {
    let message = &line["message"];
    if str_at(line, "/type") != "message" {
        return Vec::new();
    }
    let blocks = message["content"].as_array().map(Vec::as_slice).unwrap_or_default();
    match str_at(message, "/role") {
        // Messages omp adds on its own say so.
        "user" if matches!(str_at(message, "/attribution"), "" | "user") => {
            let texts: Vec<&str> = match &message["content"] {
                Value::String(s) => typed_text(s).into_iter().collect(),
                _ => blocks
                    .iter()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| typed_text(str_at(b, "/text")))
                    .collect(),
            };
            if texts.is_empty() { Vec::new() } else { vec![Entry::Prompt(texts.join("\n\n"))] }
        }
        "assistant" => {
            let mut entries: Vec<Entry> = blocks
                .iter()
                .filter_map(|b| match str_at(b, "/type") {
                    "text" => Some(Entry::Text(str_at(b, "/text").to_string())),
                    "thinking" => Some(Entry::Think(str_at(b, "/thinking").to_string())),
                    "toolCall" => {
                        Some(Entry::Tool(step(str_at(b, "/id"), str_at(b, "/name"), &b["arguments"])))
                    }
                    _ => None,
                })
                .collect();
            if str_at(message, "/stopReason") != "toolUse" {
                entries.push(Entry::Done);
            }
            entries
        }
        "toolResult" => vec![Entry::ToolEnd {
            id: str_at(message, "/toolCallId").to_string(),
            failed: message["isError"] == true,
        }],
        _ => Vec::new(),
    }
}

/// Part of a file, with the place of each line in it.
#[derive(Default)]
struct Part {
    lines: Vec<(u64, Value)>,
    start: u64,
    end: u64,
}

/// The last `size` bytes before `before`, or before the end of the file.
fn read_part(path: &Path, before: Option<u64>, size: u64) -> Part {
    let Ok(mut file) = File::open(path) else { return Part::default() };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let stop = before.unwrap_or(len).min(len);
    let start = stop.saturating_sub(size);
    let mut bytes = Vec::new();
    if file.seek(SeekFrom::Start(start)).is_err() || file.take(stop - start).read_to_end(&mut bytes).is_err() {
        return Part { start, end: start, ..Part::default() };
    }
    // The first line is incomplete after a cut, and the last one while it is being written.
    let mut lines = Vec::new();
    let mut at = start;
    for (i, line) in bytes.split(|&b| b == b'\n').enumerate() {
        if i > 0 || start == 0 {
            if let Ok(value) = serde_json::from_slice(line) {
                lines.push((at, value));
            }
        }
        at += line.len() as u64 + 1;
    }
    let whole = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |i| i as u64 + 1);
    Part { lines, start, end: start + whole }
}

/// The lines at the end of a file.
fn read_lines(path: &Path) -> Vec<Value> {
    read_part(path, None, MAX_TAIL_BYTES).lines.into_iter().map(|(_, line)| line).collect()
}

#[derive(Default)]
struct Reader {
    turns: Vec<ReplyTurn>,
    tool_since_text: bool,
    done: bool,
}

impl Reader {
    fn add(&mut self, line: &Value, parse: fn(&Value) -> Vec<Entry>) {
        let at = line["timestamp"].as_str().map(str::to_string);
        for entry in parse(line) {
            let finished = std::mem::replace(&mut self.done, matches!(entry, Entry::Done));
            if let Entry::Prompt(prompt) = entry {
                self.tool_since_text = false;
                if let Some(turn) = self.turns.last_mut() {
                    turn.cut = !finished;
                }
                self.turns.push(ReplyTurn {
                    prompt,
                    at: at.clone(),
                    ended: at.clone(),
                    ..ReplyTurn::default()
                });
                continue;
            }
            let Some(turn) = self.turns.last_mut() else { continue };
            turn.ended = at.clone().or(turn.ended.take());
            match entry {
                Entry::Asked => self.tool_since_text = true,
                Entry::Tool(step) => {
                    self.tool_since_text = true;
                    turn.tools += 1;
                    turn.steps.push(Step { at: at.clone(), ..step });
                }
                Entry::ToolEnd { id, failed } => {
                    if let Some(step) = turn.steps.iter_mut().rev().find(|s| s.id == id && !id.is_empty()) {
                        step.ended = at.clone();
                        step.failed = failed;
                    }
                }
                Entry::Think(text) if !text.trim().is_empty() => turn.steps.push(Step {
                    kind: "think",
                    label: short(text.trim().trim_matches('*')),
                    at: at.clone(),
                    ended: at.clone(),
                    ..Step::default()
                }),
                Entry::Text(text) => {
                    if std::mem::take(&mut self.tool_since_text) {
                        turn.reply.clear();
                    }
                    if !turn.reply.is_empty() {
                        turn.reply.push_str("\n\n");
                    }
                    turn.reply.push_str(text.trim());
                    turn.steps.push(Step {
                        kind: "say",
                        label: short(&text),
                        at: at.clone(),
                        ended: at.clone(),
                        ..Step::default()
                    });
                }
                _ => {}
            }
        }
    }

    fn finish(mut self) -> Vec<ReplyTurn> {
        self.turns.drain(..self.turns.len().saturating_sub(MAX_TURNS));
        for turn in &mut self.turns {
            // What it said after its last tool is the answer itself, not a step towards it.
            let last_tool = turn.steps.iter().rposition(|s| s.kind != "say" && s.kind != "think");
            let mut i = 0;
            turn.steps.retain(|s| {
                i += 1;
                s.kind != "say" || last_tool.is_some_and(|last| i <= last)
            });
            turn.steps.drain(..turn.steps.len().saturating_sub(MAX_STEPS));
        }
        self.turns
    }

    /// Everything a subagent did, whatever it was asked on the way.
    fn into_helper(self, helper: Helper) -> Helper {
        let done = self.done;
        let turns = self.finish();
        let mut steps: Vec<Step> = Vec::new();
        for turn in &turns {
            steps.extend(turn.steps.iter().cloned());
        }
        steps.drain(..steps.len().saturating_sub(MAX_STEPS));
        Helper {
            at: helper.at.or(turns.first().and_then(|t| t.at.clone())),
            ended: turns.last().and_then(|t| t.ended.clone()),
            done: helper.done || done,
            tools: turns.iter().map(|t| t.tools).sum(),
            steps,
            ..helper
        }
    }
}

/// The turns in a part of the file, and whether there may be earlier ones.
fn turns_in(part: &Part, mut reader: Reader, parse: fn(&Value) -> Vec<Entry>) -> (Vec<ReplyTurn>, bool) {
    for (from, line) in &part.lines {
        let known = reader.turns.len();
        reader.add(line, parse);
        reader.turns[known..].iter_mut().for_each(|turn| turn.from = *from);
    }
    let more = part.start > 0 || reader.turns.len() > MAX_TURNS;
    (reader.finish(), more)
}

fn read_replies_in(id: String, path: &Path, parse: fn(&Value) -> Vec<Entry>) -> Replies {
    let part = read_part(path, None, MAX_TAIL_BYTES);
    let mut reader = Reader::default();
    if part.start > 0 {
        // A long turn may have started before the part that is read.
        reader.turns.push(ReplyTurn { from: part.start, ..ReplyTurn::default() });
    }
    let (mut turns, more) = turns_in(&part, reader, parse);
    if part.start > 0 && turns.len() > 1 && turns[0].prompt.is_empty() {
        turns.remove(0);
    }
    Replies { id, turns, more, end: part.end }
}

/// The turns just before a place in the file. Pictures make some of them very large, so it looks
/// further back until there are enough.
fn read_earlier(id: String, path: &Path, parse: fn(&Value) -> Vec<Entry>, before: u64) -> Replies {
    let mut size = MAX_TAIL_BYTES;
    loop {
        let part = read_part(path, Some(before), size);
        let (turns, more) = turns_in(&part, Reader::default(), parse);
        if part.start == 0 || turns.len() >= MAX_TURNS || (!turns.is_empty() && size >= MAX_EARLIER_BYTES) {
            return Replies { id, turns, more, end: part.end };
        }
        size *= 2;
    }
}

fn text_at(v: &Value, key: &str) -> Option<String> {
    v[key].as_str().filter(|t| !t.is_empty()).map(str::to_string)
}

fn read_helper(path: &Path, parse: fn(&Value) -> Vec<Entry>, helper: Helper) -> Helper {
    let lines = read_lines(path);
    let mut reader = Reader { turns: vec![ReplyTurn::default()], ..Reader::default() };
    let mut model = None;
    for line in &lines {
        model = model
            .or_else(|| text_at(&line["message"], "model"))
            .or_else(|| (line["type"] == "turn_context").then(|| text_at(&line["payload"], "model"))?);
        reader.add(line, parse);
    }
    // Claude Code first copies notes of the main conversation, with their old times.
    let begins = lines.iter().position(|l| l["type"] == "user").unwrap_or(0);
    let at = lines[begins.min(lines.len())..].iter().find_map(|l| text_at(l, "timestamp"));
    // Stopped by the user, it ends without an answer.
    let stopped = lines
        .iter()
        .rfind(|l| l["type"] == "user" || l["type"] == "assistant")
        .is_some_and(|l| l["message"]["content"][0]["text"].as_str().is_some_and(|t| t.starts_with("[Request interrupted")));
    reader.into_helper(Helper { model: model.or(helper.model.clone()), at, done: helper.done || stopped, ..helper })
}

/// Claude Code: `<conversation>/subagents/agent-*.jsonl`, each with a `.meta.json` beside it.
fn claude_helpers(conversation: &Path, since: &str) -> Vec<Helper> {
    let files = newest_first(jsonl_in(&conversation.with_extension("").join("subagents")));
    files
        .into_iter()
        .take(MAX_HELPERS)
        .filter_map(|path| {
            let meta: Value = fs::read(path.with_extension("meta.json"))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or(Value::Null);
            // Forks and other internal helpers have no description to show.
            let name = text_at(&meta, "description")?;
            let helper = Helper {
                id: path.file_stem()?.to_string_lossy().into_owned(),
                name,
                role: text_at(&meta, "agentType"),
                model: text_at(&meta, "model"),
                done: meta["finished"] == true,
                ..Helper::default()
            };
            Some(read_helper(&path, claude_agent_entries, helper))
        })
        .filter(|h| h.ended.as_deref().is_some_and(|t| t >= since))
        .collect()
}

/// Codex: a conversation of its own that names the one it came from.
fn codex_helpers(root: &Path, parent: &str, since: &str) -> Vec<Helper> {
    newest_first(codex_sessions(root))
        .into_iter()
        .take(MAX_CODEX_FILES)
        .filter_map(|path| {
            let meta = first_line(&path)?["payload"].take();
            if meta["parent_thread_id"] != parent {
                return None;
            }
            let helper = Helper {
                id: text_at(&meta, "id")?,
                name: text_at(&meta, "agent_nickname").unwrap_or_else(|| "Agent".into()),
                role: str_at(&meta, "/source/subagent/thread_spawn/agent_role")
                    .split_whitespace()
                    .next()
                    .map(str::to_string),
                ..Helper::default()
            };
            Some(read_helper(&path, codex_entries, helper))
        })
        .filter(|h| h.ended.as_deref().is_some_and(|t| t >= since))
        .take(MAX_HELPERS)
        .collect()
}

/// Copilot: lines of the same file that carry the subagent's id.
fn copilot_helpers(conversation: &Path, since: &str) -> Vec<Helper> {
    let mut found: Vec<(Helper, Reader)> = Vec::new();
    for line in &read_lines(conversation) {
        let Some(id) = line["agentId"].as_str() else { continue };
        let data = &line["data"];
        if line["type"] == "subagent.started" {
            let helper = Helper {
                id: id.to_string(),
                name: text_at(data, "agentDescription")
                    .or(text_at(data, "agentDisplayName"))
                    .unwrap_or_default(),
                role: text_at(data, "agentName"),
                model: text_at(data, "model"),
                at: text_at(line, "timestamp"),
                ..Helper::default()
            };
            let reader = Reader { turns: vec![ReplyTurn::default()], ..Reader::default() };
            found.push((helper, reader));
        } else if let Some((helper, reader)) = found.iter_mut().find(|(h, _)| h.id == id) {
            helper.failed |= line["type"] == "subagent.failed";
            reader.add(line, copilot_agent_entries);
        }
    }
    let mut helpers: Vec<Helper> = found
        .into_iter()
        .map(|(helper, reader)| reader.into_helper(helper))
        .filter(|h| h.ended.as_deref().or(h.at.as_deref()).is_some_and(|t| t >= since))
        .collect();
    helpers.drain(..helpers.len().saturating_sub(MAX_HELPERS));
    helpers
}

fn letters(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric()).collect()
}

/// How much of the end of a conversation is visible in the terminal, from 0 to 1. Only letters
/// are compared: the CLI wraps lines and draws Markdown in its own way.
fn on_screen(turns: &[ReplyTurn], screen: &str) -> f32 {
    // Short messages such as "yes" are the same in many conversations, so earlier turns count too.
    let mut tail: Vec<String> = Vec::new();
    for turn in turns.iter().rev() {
        let words: Vec<String> = turn
            .prompt
            .split_whitespace()
            .chain(turn.reply.split_whitespace())
            .map(letters)
            .filter(|w| !w.is_empty())
            .collect();
        let room = MATCH_WORDS - tail.len();
        tail.extend(words.into_iter().rev().take(room));
        if tail.len() >= MATCH_WORDS / 2 {
            break;
        }
    }
    if tail.is_empty() {
        return 0.0;
    }
    tail.iter().filter(|w| screen.contains(w.as_str())).count() as f32 / tail.len() as f32
}

fn newest_first(mut files: Vec<PathBuf>) -> Vec<PathBuf> {
    files.sort_by_cached_key(|p| {
        std::cmp::Reverse(p.metadata().and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH))
    });
    files
}

fn jsonl_in(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        .collect()
}

/// Claude Code keeps one folder per project, named after its path.
fn claude_files(root: &Path, cwd: &Path) -> Vec<PathBuf> {
    let name: String = cwd
        .to_string_lossy()
        .encode_utf16()
        .map(|u| match u8::try_from(u) {
            Ok(b) if b.is_ascii_alphanumeric() => b as char,
            _ => '-',
        })
        .collect();
    let mut files = jsonl_in(&root.join("projects").join(&name));
    files = newest_first(files);
    files.truncate(MAX_CANDIDATES);
    files
}

fn codex_sessions(root: &Path) -> Vec<PathBuf> {
    // sessions/2026/12/22/rollout-….jsonl
    let mut dirs = vec![root.join("sessions")];
    let mut files = Vec::new();
    while let Some(dir) = dirs.pop() {
        files.extend(jsonl_in(&dir));
        dirs.extend(
            fs::read_dir(&dir)
                .into_iter()
                .flatten()
                .flatten()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                .map(|e| e.path()),
        );
    }
    files
}

/// Windows writes the same folder with either slash, any letter case, and sometimes `\\\\?\\` in front.
fn same_folder(recorded: &str, cwd: &Path) -> bool {
    if !cfg!(windows) {
        return Path::new(recorded) == cwd;
    }
    let plain = |p: &str| {
        let p = p.replace('/', "\\").to_lowercase();
        p.strip_prefix(r"\\?\").unwrap_or(&p).trim_end_matches('\\').to_string()
    };
    plain(recorded) == plain(&cwd.to_string_lossy())
}

/// Conversation files of Codex in any folder, newest first.
pub fn newest_codex_sessions(count: usize) -> Vec<PathBuf> {
    let Some(root) = cli_home("CODEX_HOME", ".codex") else { return Vec::new() };
    newest_first(codex_sessions(&root)).into_iter().take(count).collect()
}

fn codex_files(root: &Path, cwd: &Path) -> Vec<PathBuf> {
    newest_first(codex_sessions(root))
        .into_iter()
        .take(MAX_CODEX_FILES)
        .filter(|path| {
            first_line(path).is_some_and(|v| {
                same_folder(str_at(&v, "/payload/cwd"), cwd)
                    && !v["payload"]["parent_thread_id"].is_string()
            })
        })
        .take(MAX_CANDIDATES)
        .collect()
}

/// Copilot CLI keeps one folder per conversation, with the working folder in the first line.
fn copilot_files(root: &Path, cwd: &Path) -> Vec<PathBuf> {
    let files = fs::read_dir(root.join("session-state"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path().join("events.jsonl"))
        .filter(|p| p.is_file())
        .collect();
    newest_first(files)
        .into_iter()
        .take(MAX_CODEX_FILES)
        .filter(|path| {
            first_line(path).is_some_and(|v| same_folder(str_at(&v, "/data/context/cwd"), cwd))
        })
        .take(MAX_CANDIDATES)
        .collect()
}

/// omp writes the working folder after a line with the title, and shortens links such as /private/tmp.
/// Started in the home folder, it goes to a temporary folder by itself and records that one.
fn omp_files(root: &Path, cwd: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let at_home = home.is_some_and(|home| same_folder(&home.to_string_lossy(), cwd));
    let temporary = |folder: &str| {
        let name = folder.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or_default();
        name.eq_ignore_ascii_case("tmp") || name.eq_ignore_ascii_case("temp") || Path::new(folder) == std::env::temp_dir()
    };
    let folders = fs::read_dir(root.join("sessions")).into_iter().flatten().flatten();
    let files = folders.flat_map(|folder| jsonl_in(&folder.path())).collect();
    newest_first(files)
        .into_iter()
        .take(MAX_CODEX_FILES)
        .filter(|path| {
            let Ok(file) = File::open(path) else { return false };
            BufReader::new(file.take(64 * 1024))
                .lines()
                .take(2)
                .filter_map(|line| serde_json::from_str::<Value>(&line.ok()?).ok())
                .find(|v| v["type"] == "session")
                .is_some_and(|v| {
                    let recorded = str_at(&v, "/cwd");
                    same_folder(recorded, cwd)
                        || (at_home && temporary(recorded))
                        || fs::canonicalize(recorded).is_ok_and(|real| real == cwd)
                })
        })
        .take(MAX_CANDIDATES)
        .collect()
}

fn omp_home() -> Option<PathBuf> {
    match std::env::var_os("PI_CODING_AGENT_DIR").filter(|v| !v.is_empty()) {
        Some(dir) => Some(PathBuf::from(dir)),
        None => Some(cli_home("", ".omp")?.join("agent")),
    }
}

fn first_line(path: &Path) -> Option<Value> {
    let mut first = String::new();
    let file = File::open(path).ok()?;
    BufReader::new(file.take(1024 * 1024)).read_line(&mut first).ok()?;
    serde_json::from_str(&first).ok()
}

/// The CLI's own name for a conversation file.
fn conversation_id(path: &Path) -> Option<String> {
    let named = if path.file_name()? == "events.jsonl" { path.parent()? } else { path };
    Some(named.file_stem()?.to_string_lossy().into_owned())
}

/// The conversation shown in this terminal. Several can share a folder, so the one whose end is
/// on screen is used; `known` is what was found before, for when that text has scrolled away.
/// `quick` only reads that one again.
fn pick(
    files: Vec<PathBuf>,
    parse: fn(&Value) -> Vec<Entry>,
    screen: &str,
    known: Option<&str>,
    quick: bool,
) -> Option<Replies> {
    let screen = letters(screen);
    let load = |path: &Path| {
        let id = conversation_id(path)?;
        Some(read_replies_in(id, path, parse))
    };
    let known = files
        .iter()
        .find(|p| known.is_some() && conversation_id(p).as_deref() == known)
        .cloned();
    let fallback = known.as_deref().and_then(load);
    if fallback.as_ref().is_some_and(|r| quick || on_screen(&r.turns, &screen) >= ON_SCREEN) {
        return fallback;
    }
    let mut best: Option<(f32, Replies)> = None;
    for path in files.into_iter().filter(|p| Some(p) != known.as_ref()) {
        let Some(replies) = load(&path) else { continue };
        let score = on_screen(&replies.turns, &screen);
        if score >= ON_SCREEN && best.as_ref().is_none_or(|(s, _)| score > *s) {
            best = Some((score, replies));
        }
    }
    best.map(|(_, r)| r).or(fallback)
}

fn cli_home(var: &str, default: &str) -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os(var).filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    Some(PathBuf::from(home).join(default))
}

/// Where a CLI keeps its files, the conversations of a folder, and how to read them.
type Conversations = (PathBuf, Vec<PathBuf>, fn(&Value) -> Vec<Entry>);

fn conversations(command: &str, cwd: &str, known: Option<&str>) -> Option<Conversations> {
    // macOS folders such as /tmp are links, and the CLIs record the real path.
    let given = PathBuf::from(cwd);
    #[cfg(not(windows))]
    let given = fs::canonicalize(&given).unwrap_or(given);
    let (root, files, parse): (_, _, fn(&Value) -> Vec<Entry>) = match command {
        "claude" => {
            let root = cli_home("CLAUDE_CONFIG_DIR", ".claude")?;
            let files = claude_files(&root, &given);
            (root, files, claude_entries)
        }
        "codex" => {
            let root = cli_home("CODEX_HOME", ".codex")?;
            let files = codex_files(&root, &given);
            (root, files, codex_entries)
        }
        "copilot" => {
            let root = cli_home("COPILOT_HOME", ".copilot")?;
            let files = copilot_files(&root, &given);
            (root, files, copilot_entries)
        }
        "omp" => {
            let root = omp_home()?;
            let home = cli_home("", "").map(|h| fs::canonicalize(&h).unwrap_or(h));
            let files = omp_files(&root, &given, home.as_deref());
            (root, files, omp_entries)
        }
        _ => return None,
    };
    let mut files = files;
    if let Some(id) = known.filter(|id| !files.iter().any(|p| conversation_id(p).as_deref() == Some(id))) {
        files.extend(began_elsewhere(command, &root, id));
    }
    Some((root, files, parse))
}

/// Answers of the conversation in a terminal, or None when it can't be told which one it is.
fn find_replies(
    command: &str,
    cwd: &str,
    screen: &str,
    known: Option<&str>,
    quick: bool,
) -> Option<Replies> {
    let (root, files, parse) = conversations(command, cwd, known)?;
    let mut replies = pick(files.clone(), parse, screen, known, quick)?;
    let path = files.iter().find(|p| conversation_id(p).as_deref() == Some(&replies.id))?;
    add_helpers(command, &root, path, &mut replies);
    Some(replies)
}

/// A conversation that went on in this folder but began in another one, where its file says it is.
fn began_elsewhere(command: &str, root: &Path, id: &str) -> Option<PathBuf> {
    let files = match command {
        "codex" => codex_sessions(root),
        "copilot" => vec![root.join("session-state").join(id).join("events.jsonl")],
        "claude" => fs::read_dir(root.join("projects"))
            .into_iter()
            .flatten()
            .flatten()
            .map(|folder| folder.path().join(format!("{id}.jsonl")))
            .collect(),
        _ => return None,
    };
    files.into_iter().find(|p| conversation_id(p).as_deref() == Some(id) && p.is_file())
}

fn add_helpers(command: &str, root: &Path, path: &Path, replies: &mut Replies) {
    let Some(turn) = replies.turns.last_mut() else { return };
    let since = turn.at.clone().unwrap_or_default();
    turn.helpers = match command {
        "claude" => claude_helpers(path, &since),
        "codex" => first_line(path)
            .and_then(|v| text_at(&v["payload"], "id"))
            .map(|id| codex_helpers(root, &id, &since))
            .unwrap_or_default(),
        "copilot" => copilot_helpers(path, &since),
        _ => Vec::new(),
    };
    turn.helpers.sort_by(|a, b| (&a.at, &a.id).cmp(&(&b.at, &b.id)));
}

/// `moved` is the conversation the task came here with.
fn replies_of_known(command: &str, cwd: &str, screen: &str, id: String, moved: Option<&str>) -> Option<Replies> {
    // A conversation without a question has no file yet. That is not the same as one that is not found.
    let (_, files, _) = conversations(command, cwd, Some(&id))?;
    if !files.iter().any(|p| conversation_id(p).as_deref() == Some(&id)) {
        if let Some(earlier) = moved.and_then(|m| moved_here(command, cwd, screen, m)) {
            return Some(earlier);
        }
        return Some(Replies { id, turns: Vec::new(), more: false, end: 0 });
    }
    find_replies(command, cwd, screen, Some(&id), true).filter(|r| r.id == id)
}

/// The conversation that a task brought from another folder. Claude Code gives it a new id at once and
/// writes it under that with the next message. Until then it is only in the folder it came from.
fn moved_here(command: &str, cwd: &str, screen: &str, id: &str) -> Option<Replies> {
    let (_, here, _) = conversations(command, cwd, None)?;
    if here.iter().any(|p| conversation_id(p).as_deref() == Some(id)) {
        return None;
    }
    find_replies(command, cwd, screen, Some(id), true)
        .filter(|r| r.id == id && on_screen(&r.turns, &letters(screen)) >= ON_SCREEN)
}

/// What the CLI says itself is surer than what can be recognised on the screen.
pub fn replies_of_task(
    task: &str,
    command: &str,
    cwd: &str,
    screen: &str,
    known: Option<&str>,
    quick: bool,
) -> Option<Replies> {
    if command == "claude" {
        if let Some(id) = crate::usage::shown_conversation(task) {
            return replies_of_known(command, cwd, screen, id, known);
        }
    }
    find_replies(command, cwd, screen, known, quick)
}

#[tauri::command]
pub async fn read_replies(
    task: String,
    command: String,
    cwd: String,
    screen: String,
    known: Option<String>,
    quick: bool,
) -> Result<Option<Replies>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        replies_of_task(&task, &command, &cwd, &screen, known.as_deref(), quick)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))
}

/// The turns of a conversation before the ones already shown.
#[tauri::command]
pub async fn read_earlier_replies(
    command: String,
    cwd: String,
    id: String,
    before: u64,
) -> Result<Option<Replies>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, files, parse) = conversations(&command, &cwd, Some(&id))?;
        let path = files.iter().find(|p| conversation_id(p).as_deref() == Some(&id))?;
        Some(read_earlier(id, path, parse, before))
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn write(path: &Path, lines: &[Value]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let text: Vec<String> = lines.iter().map(Value::to_string).collect();
        fs::write(path, text.join("\n") + "\n{\"type\":\"assis").unwrap();
    }

    fn claude_user(content: Value) -> Value {
        json!({"type":"user","timestamp":"2026-12-22T00:00:00Z","message":{"role":"user","content":content}})
    }

    fn claude_says(blocks: Value) -> Value {
        json!({"type":"assistant","message":{"role":"assistant","content":blocks}})
    }

    #[test]
    fn reads_what_claude_puts_tags_around() {
        let prompt = |text: &str| claude_prompt(text);
        let skill = "<command-message>run is running</command-message>\n<command-name>/run</command-name>";
        assert_eq!(prompt(skill).as_deref(), Some("/run"));
        assert_eq!(prompt(&format!("{skill}\n<command-args>the app</command-args>")).as_deref(), Some("/run the app"));
        assert_eq!(prompt("<command-name>/clear</command-name>\n<command-message>clear</command-message>"), None);
        assert_eq!(prompt("<local-command-stdout>ok</local-command-stdout>"), None);
        let pasted = "Look: <pasted_content id=\"a1\">\na < b\n</pasted_content id=\"a1\"> why?";
        assert_eq!(prompt(pasted).as_deref(), Some("Look:\n\na < b\n\nwhy?"));
        assert_eq!(prompt("<pasted_content id=\"a1\">\nonly this\n</pasted_content id=\"a1\">").as_deref(), Some("only this"));
        assert_eq!(prompt("fix it").as_deref(), Some("fix it"));
    }

    #[test]
    fn shows_what_the_user_sent_to_claude_while_it_worked() {
        let queued = |mode: &str, kind: &str| {
            let line = json!({ "type": "attachment", "attachment": {
                "type": "queued_command", "prompt": "also the tests", "commandMode": mode, "origin": { "kind": kind },
            }});
            claude_entries(&line).into_iter().filter_map(|e| if let Entry::Prompt(p) = e { Some(p) } else { None }).collect::<Vec<_>>()
        };
        assert_eq!(queued("prompt", "human"), ["also the tests"]);
        assert!(queued("task-notification", "human").is_empty());
        assert!(queued("prompt", "task-notification").is_empty());
    }

    #[test]
    fn finds_the_claude_conversation_on_screen() {
        let root = std::env::temp_dir().join(format!("reynr-replies-{}", uuid::Uuid::new_v4()));
        let cwd = Path::new("/work/앱_a.b");
        // Same folder name as Claude Code 2.1.355 made for a path like this.
        let dir = root.join("projects/-work---a-b");
        write(
            &dir.join("one.jsonl"),
            &[
                claude_user(json!("쿠폰 순서를 고쳐줘")),
                claude_says(json!([{"type":"text","text":"먼저 확인하겠습니다."}])),
                claude_says(json!([{"type":"tool_use","name":"Bash"}])),
                claude_user(json!([{"type":"tool_result","content":"ok"}])),
                claude_user(json!([{"type":"text","text":"<system-reminder>x</system-reminder>"}])),
                json!({"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"sub"}]}}),
                claude_says(json!([{"type":"text","text":"**결론:** `coupon.ts` 순서를 바꿨습니다."}])),
            ],
        );
        write(
            &dir.join("two.jsonl"),
            &[
                claude_user(json!("explain the build")),
                claude_says(json!([{"type":"text","text":"It runs vite."}])),
            ],
        );

        let find = |screen: &str, known| {
            pick(claude_files(&root, cwd), claude_entries, screen, known, false)
        };
        let found = find("> 쿠폰 순서를\n  고쳐줘\n● 결론: coupon.ts 순서를 바\n  꿨습니다.", None).unwrap();
        assert_eq!(found.id, "one");
        assert_eq!(found.turns.len(), 1);
        assert_eq!(found.turns[0].prompt, "쿠폰 순서를 고쳐줘");
        assert_eq!(found.turns[0].reply, "**결론:** `coupon.ts` 순서를 바꿨습니다.");
        assert_eq!(find("explain the build It runs vite", Some("one")).unwrap().id, "two");
        // Never guesses: another conversation of the same folder would be wrong.
        assert!(find("$ npm run dev", None).is_none());
        assert_eq!(find("$ npm run dev", Some("one")).unwrap().id, "one");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn finds_a_conversation_that_was_moved_here() {
        let root = std::env::temp_dir().join(format!("reynr-moved-{}", std::process::id()));
        let id = "rollout-2026-12-24T10-00-00-0199a1b2-1111-7222-8333-444455556666";
        let codex = root.join("sessions/2026/12/24").join(format!("{id}.jsonl"));
        write(&codex, &[json!({"type": "session_meta", "payload": {"cwd": "/old"}})]);
        let copilot = root.join("session-state/one/events.jsonl");
        write(&copilot, &[json!({"type": "session.start"})]);
        assert_eq!(began_elsewhere("codex", &root, id), Some(codex));
        assert_eq!(began_elsewhere("copilot", &root, "one"), Some(copilot));
        assert_eq!(began_elsewhere("copilot", &root, "two"), None);
        assert_eq!(began_elsewhere("claude", &root, "one"), None);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn reads_codex_conversations_of_the_folder_only() {
        let root = std::env::temp_dir().join(format!("reynr-replies-{}", uuid::Uuid::new_v4()));
        let message = |role: &str, kind: &str, text: &str| {
            json!({"type":"response_item","payload":{"type":"message","role":role,"content":[{"type":kind,"text":text}]}})
        };
        for (name, cwd) in [("a", "/work/app"), ("b", "/work/other")] {
            write(
                &root.join(format!("sessions/2026/12/22/rollout-{name}.jsonl")),
                &[
                    json!({"type":"session_meta","payload":{"cwd":cwd}}),
                    message("developer", "input_text", "rules"),
                    message("user", "input_text", "<environment_context>x</environment_context>"),
                    message("user", "input_text", "테스트 추가해줘"),
                    message("assistant", "output_text", "파일을 봅니다."),
                    json!({"type":"response_item","payload":{"type":"function_call","name":"shell"}}),
                    message("assistant", "output_text", "테스트를 추가했습니다."),
                ],
            );
        }
        let files = codex_files(&root, Path::new("/work/app"));
        assert_eq!(files.len(), 1);
        let found = pick(files, codex_entries, "테스트 추가해줘 테스트를 추가했습니다.", None, false).unwrap();
        assert_eq!(found.id, "rollout-a");
        assert_eq!(found.turns.len(), 1);
        assert_eq!(found.turns[0].reply, "테스트를 추가했습니다.");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_copilot_conversations_of_the_folder_only() {
        let root = std::env::temp_dir().join(format!("reynr-replies-{}", uuid::Uuid::new_v4()));
        for (name, cwd) in [("a1", "/work/app"), ("b2", "/work/other")] {
            write(
                &root.join(format!("session-state/{name}/events.jsonl")),
                &[
                    json!({"type":"session.start","data":{"context":{"cwd":cwd}}}),
                    json!({"type":"user.message","timestamp":"t","data":{"content":"파일을 만들어줘"}}),
                    json!({"type":"assistant.message","data":{"content":"만들겠습니다.","toolRequests":[{"name":"bash"}]}}),
                    json!({"type":"assistant.message","data":{"content":"파일을 만들었습니다.","toolRequests":[]}}),
                ],
            );
        }
        let files = copilot_files(&root, Path::new("/work/app"));
        assert_eq!(files.len(), 1);
        let screen = "파일을 만들어줘 파일을 만들었습니다.";
        let found = pick(files, copilot_entries, screen, None, false).unwrap();
        assert_eq!(found.id, "a1");
        assert_eq!(found.turns.len(), 1);
        assert_eq!(found.turns[0].reply, "파일을 만들었습니다.");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn describes_steps_of_every_cli() {
        let run = step("1", "Bash", &json!({"command":"npm test","description":"Run the tests"}));
        assert_eq!((run.kind, run.label.as_str()), ("run", "Run the tests"));
        assert_eq!(run.detail.as_deref(), Some("npm test"));
        let read = step("1", "Read", &json!({"file_path":"/work/shop/src/cart.ts"}));
        assert_eq!((read.kind, read.label.as_str()), ("read", "src/cart.ts"));
        let codex = step("1", "exec_command", &json!({"cmd":"rg coupon src"}));
        assert_eq!((codex.kind, codex.label.as_str()), ("search", "rg coupon src"));
        let patch = step("1", "apply_patch", &json!("*** Begin Patch\n*** Update File: src/a.ts\n+x\n*** Add File: b.ts\n"));
        assert_eq!((patch.kind, patch.label.as_str()), ("edit", "src/a.ts, b.ts"));
        assert_eq!(step("1", "mcp__x__y", &json!({})).label, "mcp__x__y");
        assert!(short(&"가".repeat(500)).chars().count() <= MAX_LABEL + 1);
    }

    #[test]
    fn follows_claude_helpers() {
        let root = std::env::temp_dir().join(format!("reynr-helpers-{}", uuid::Uuid::new_v4()));
        let main = root.join("projects/-w/c1.jsonl");
        let at = |sec: u32, mut v: Value| {
            v["timestamp"] = json!(format!("2026-12-22T00:00:{sec:02}.000Z"));
            v
        };
        write(
            &main,
            &[
                at(1, claude_user(json!("둘로 나눠 봐줘"))),
                at(2, claude_says(json!([{"type":"text","text":"나눠 보겠습니다."}]))),
                at(3, claude_says(json!([{"type":"tool_use","id":"t1","name":"Agent","input":{"description":"Look at the cart"}}]))),
                at(4, claude_says(json!([{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"false"}}]))),
                at(6, claude_user(json!([{"type":"tool_result","tool_use_id":"t2","is_error":true,"content":""}]))),
            ],
        );
        let helper = root.join("projects/-w/c1/subagents/agent-a1.jsonl");
        let mut call = claude_says(json!([{"type":"tool_use","id":"h1","name":"Read","input":{"file_path":"cart.ts"}}]));
        call["isSidechain"] = json!(true);
        write(&helper, &[at(3, claude_user(json!("look"))), at(5, call.clone())]);
        fs::write(helper.with_extension("meta.json"), r#"{"agentType":"Explore","description":"Look at the cart","model":"m"}"#).unwrap();

        let read = || {
            let mut replies = read_replies_in("c1".into(), &main, claude_entries);
            add_helpers("claude", &root, &main, &mut replies);
            replies.turns.pop().unwrap()
        };
        let turn = read();
        let kinds: Vec<_> = turn.steps.iter().map(|s| s.kind).collect();
        assert_eq!(kinds, ["say", "agent", "run"]);
        assert_eq!((turn.tools, turn.steps[2].failed), (2, true));
        assert_eq!(turn.steps[2].ended.as_deref(), Some("2026-12-22T00:00:06.000Z"));
        assert!(turn.steps[1].ended.is_none());
        let h = &turn.helpers[0];
        assert_eq!((h.name.as_str(), h.role.as_deref(), h.done, h.tools), ("Look at the cart", Some("Explore"), false, 1));
        assert_eq!((h.steps[0].kind, h.steps[0].label.as_str()), ("read", "cart.ts"));

        let mut end = claude_says(json!([{"type":"text","text":"끝"}]));
        end["message"]["stop_reason"] = json!("end_turn");
        write(&helper, &[at(3, claude_user(json!("look"))), at(5, call.clone()), at(7, end)]);
        assert!(read().helpers[0].done);

        let stop = claude_user(json!([{"type":"text","text":"[Request interrupted by user for tool use]"}]));
        write(&helper, &[at(3, claude_user(json!("look"))), at(5, call.clone()), at(6, stop.clone())]);
        assert!(read().helpers[0].done);
        let note = at(1, json!({"type":"attachment"}));
        write(&helper, &[note, at(3, claude_user(json!("look"))), at(6, stop), at(7, call)]);
        assert!(!read().helpers[0].done);
        assert_eq!(read().helpers[0].at.as_deref(), Some("2026-12-22T00:00:03.000Z"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn follows_codex_and_copilot_helpers() {
        let root = std::env::temp_dir().join(format!("reynr-helpers-{}", uuid::Uuid::new_v4()));
        let day = root.join("sessions/2026/12/22");
        let main = day.join("rollout-main.jsonl");
        let t = "2026-12-22T00:00:01.000Z";
        write(
            &main,
            &[
                json!({"type":"session_meta","timestamp":t,"payload":{"id":"main","cwd":"/w"}}),
                json!({"type":"response_item","timestamp":t,"payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"go"}]}}),
                json!({"type":"response_item","timestamp":t,"payload":{"type":"function_call","call_id":"c1","name":"exec_command","arguments":"{\"cmd\":\"cat a\"}"}}),
                json!({"type":"response_item","timestamp":t,"payload":{"type":"function_call_output","call_id":"c1","output":"Process exited with code 1\n"}}),
            ],
        );
        write(
            &day.join("rollout-sub.jsonl"),
            &[
                json!({"type":"session_meta","timestamp":t,"payload":{"id":"sub","cwd":"/w","parent_thread_id":"main","agent_nickname":"Hubble"}}),
                json!({"type":"response_item","timestamp":t,"payload":{"type":"function_call","call_id":"c2","name":"exec_command","arguments":"{\"cmd\":\"ls\"}"}}),
                json!({"type":"event_msg","timestamp":t,"payload":{"type":"task_complete"}}),
            ],
        );
        // A helper's conversation is never taken for the one in the terminal.
        assert_eq!(codex_files(&root, Path::new("/w")), [main.clone()]);
        let mut replies = read_replies_in("x".into(), &main, codex_entries);
        add_helpers("codex", &root, &main, &mut replies);
        let turn = &replies.turns[0];
        assert_eq!((turn.steps[0].kind, turn.steps[0].failed), ("read", true));
        assert_eq!((turn.helpers[0].name.as_str(), turn.helpers[0].done, turn.helpers[0].tools), ("Hubble", true, 1));

        let events = root.join("session-state/c/events.jsonl");
        write(
            &events,
            &[
                json!({"type":"user.message","timestamp":t,"data":{"content":"go"}}),
                json!({"type":"subagent.started","agentId":"a1","timestamp":t,"data":{"agentName":"explore","agentDescription":"Look at part 1"}}),
                json!({"type":"tool.execution_start","agentId":"a1","timestamp":t,"data":{"toolCallId":"t1","toolName":"view","arguments":{"path":"/w/a.ts"}}}),
            ],
        );
        let mut replies = read_replies_in("c".into(), &events, copilot_entries);
        add_helpers("copilot", &root, &events, &mut replies);
        let helper = &replies.turns[0].helpers[0];
        assert!(replies.turns[0].steps.is_empty());
        assert_eq!((helper.name.as_str(), helper.done, helper.steps[0].label.as_str()), ("Look at part 1", false, "w/a.ts"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_a_long_conversation_page_by_page() {
        let root = std::env::temp_dir().join(format!("reynr-replies-{}", uuid::Uuid::new_v4()));
        let path = root.join("long.jsonl");
        // 50 questions with a large picture each: more than is read at once.
        let picture = "x".repeat(400 * 1024);
        let lines: Vec<Value> = (0..50)
            .flat_map(|i| {
                [
                    claude_user(json!([{"type":"text","text":format!("q{i}")},{"type":"image","data":picture}])),
                    claude_says(json!([{"type":"text","text":format!("a{i}")}])),
                ]
            })
            .collect();
        write(&path, &lines);
        let last = read_replies_in("long".into(), &path, claude_entries);
        assert!(last.more && last.turns.len() < 20);
        let mut seen: Vec<ReplyTurn> = last.turns;
        let mut more = last.more;
        while more {
            let page = read_earlier("long".into(), &path, claude_entries, seen[0].from);
            assert!(!page.turns.is_empty() && page.turns.len() <= MAX_TURNS);
            more = page.more;
            seen.splice(0..0, page.turns);
        }
        let text: Vec<String> = seen.iter().map(|t| format!("{} {}", t.prompt, t.reply)).collect();
        assert_eq!(text, (0..50).map(|i| format!("q{i} a{i}")).collect::<Vec<_>>());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finds_a_claude_conversation_of_another_folder_by_its_id() {
        let root = std::env::temp_dir().join(format!("reynr-replies-{}", uuid::Uuid::new_v4()));
        write(&root.join("projects/-work-other/abc-1.jsonl"), &[claude_user(json!("어디서 왔어?"))]);
        fs::create_dir_all(root.join("projects/-work-app")).unwrap();
        let found = began_elsewhere("claude", &root, "abc-1").unwrap();
        assert!(found.ends_with("-work-other/abc-1.jsonl"));
        assert!(began_elsewhere("claude", &root, "abc-2").is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reads_omp_conversations_of_the_folder_only() {
        let root = std::env::temp_dir().join(format!("reynr-omp-{}", uuid::Uuid::new_v4()));
        let t = "2026-12-24T08:03:15.231Z";
        let says = |message: Value| json!({"type":"message","id":"m","timestamp":t,"message":message});
        let file = |name: &str, cwd: &str, lines: Vec<Value>| {
            let mut all = vec![json!({"type":"title","v":1,"title":"x"}), json!({"type":"session","version":3,"cwd":cwd})];
            all.extend(lines);
            write(&root.join("sessions").join(name), &all);
        };
        // Lines as omp 19.8.14 wrote them.
        file("-w-app/2026-12-24T08-03-15-231Z_a.jsonl", "/w/app", vec![
            says(json!({"role":"user","attribution":"user","content":[{"type":"text","text":"쿠폰 할인을 먼저 빼 줘"}]})),
            says(json!({"role":"assistant","stopReason":"toolUse","content":[{"type":"text","text":"확인합니다."},
                {"type":"toolCall","id":"t1","name":"bash","arguments":{"command":"npm test"}}]})),
            says(json!({"role":"toolResult","toolCallId":"t1","toolName":"bash","isError":true,"content":[]})),
            says(json!({"role":"user","attribution":"agent","content":[{"type":"text","text":"added by omp"}]})),
            says(json!({"role":"assistant","stopReason":"stop","content":[{"type":"text","text":"할인을 먼저 빼도록 고쳤습니다."}]})),
        ]);
        file("-w-other/2026-12-24T08-03-15-231Z_b.jsonl", "/w/other", vec![]);
        let files = omp_files(&root, Path::new("/w/app"), Some(Path::new("/Users/me")));
        assert_eq!(files.len(), 1);
        let screen = "> 쿠폰 할인을 먼저 빼 줘 할인을 먼저 빼도록 고쳤습니다.";
        let found = pick(files, omp_entries, screen, None, false).unwrap();
        assert_eq!(found.id, "2026-12-24T08-03-15-231Z_a");
        assert_eq!(found.turns.len(), 1);
        let turn = &found.turns[0];
        assert_eq!((turn.reply.as_str(), turn.tools), ("할인을 먼저 빼도록 고쳤습니다.", 1));
        let ran = turn.steps.iter().find(|s| s.kind == "run").unwrap();
        assert_eq!((ran.label.as_str(), ran.failed), ("npm test", true));
        // Started in the home folder, omp works in a temporary one.
        file("-tmp/2026-12-24T13-55-51-407Z_c.jsonl", "/tmp", vec![]);
        let home = Path::new("/Users/me");
        assert_eq!(omp_files(&root, home, Some(home)).len(), 1);
        assert!(omp_files(&root, Path::new("/w/app/sub"), Some(home)).is_empty());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn short_messages_do_not_pick_another_conversation() {
        let turn = |p: &str, r: &str| ReplyTurn { prompt: p.into(), reply: r.into(), ..ReplyTurn::default() };
        let earlier = "장바구니 합계를 고쳤습니다. 테스트도 모두 통과했습니다.";
        let screen = letters("로그인 화면을 바꿨습니다. 색도 맞췄습니다. 해줘");
        assert!(on_screen(&[turn("합계 확인", earlier), turn("해줘", "")], &screen) < ON_SCREEN);
        assert!(on_screen(&[turn("", "로그인 화면을 바꿨습니다. 색도 맞췄습니다."), turn("해줘", "")], &screen) >= ON_SCREEN);
    }

    #[test]
    fn a_conversation_without_a_question_is_known_and_empty() {
        let folder = std::env::temp_dir();
        let id = "00000000-0000-4000-8000-00000000abcd".to_string();
        let found = replies_of_known("claude", &folder.to_string_lossy(), "", id.clone(), None).unwrap();
        assert_eq!((found.id, found.turns.len(), found.more), (id, 0, false));
    }

    #[test]
    fn a_moved_conversation_is_shown_before_its_next_message() {
        let root = std::env::temp_dir().join(format!("reynr-moved-{}", std::process::id()));
        let (from, here) = (root.join("from"), root.join("here"));
        fs::create_dir_all(&here).unwrap();
        fs::create_dir_all(&from).unwrap();
        let old = "00000000-0000-4000-8000-00000000aaaa";
        let new = "00000000-0000-4000-8000-00000000bbbb".to_string();
        // Its own folder of conversations, not the one of whoever runs the tests.
        let config = root.join("config");
        let folder = config.join("projects").join("from");
        fs::create_dir_all(&folder).unwrap();
        let line = |kind: &str, text: &str, at: &str| {
            serde_json::json!({ "type": kind, "uuid": at, "timestamp": at, "cwd": from, "sessionId": old,
                "message": { "role": kind, "content": [{ "type": "text", "text": text }] } }).to_string()
        };
        fs::write(
            folder.join(format!("{old}.jsonl")),
            [line("user", "quick words about pears", "2026-01-01T00:00:00Z"), line("assistant", "Pears are fine", "2026-01-01T00:00:01Z")].join("\n") + "\n",
        )
        .unwrap();
        let before = std::env::var_os("CLAUDE_CONFIG_DIR");
        std::env::set_var("CLAUDE_CONFIG_DIR", &config);
        let read = |screen: &str| replies_of_known("claude", &here.to_string_lossy(), screen, new.clone(), Some(old)).unwrap();
        let shown = read("> quick words about pears\nPears are fine");
        // After /clear the old one is gone from the screen.
        let cleared = read(">");
        match before {
            Some(dir) => std::env::set_var("CLAUDE_CONFIG_DIR", dir),
            None => std::env::remove_var("CLAUDE_CONFIG_DIR"),
        }
        let _ = fs::remove_dir_all(&root);
        assert_eq!((shown.id.as_str(), shown.turns.len()), (old, 1));
        assert_eq!((cleared.id, cleared.turns.len()), (new, 0));
    }

    #[test]
    fn an_answer_the_next_message_cut_short_is_known() {
        let lines = [
            r#"{"type":"user","timestamp":"1","message":{"content":"one"}}"#,
            r#"{"type":"assistant","timestamp":"2","message":{"stop_reason":"end_turn","content":[{"type":"text","text":"whole"}]}}"#,
            r#"{"type":"user","timestamp":"3","message":{"content":"two"}}"#,
            r#"{"type":"assistant","timestamp":"4","message":{"stop_reason":null,"content":[{"type":"text","text":"only the sta"}]}}"#,
            r#"{"type":"user","timestamp":"5","message":{"content":"three"}}"#,
        ];
        let mut reader = Reader::default();
        for line in lines {
            reader.add(&serde_json::from_str(line).unwrap(), claude_entries);
        }
        assert_eq!(reader.finish().iter().map(|t| t.cut).collect::<Vec<_>>(), [false, true, false]);
    }
}
