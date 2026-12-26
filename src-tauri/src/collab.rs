//! Lets the agents of one project ask each other for work and read each other's answers.
//!
//! The daemon types a message into the other agent's own terminal, the same way the user would,
//! so permission prompts and sandboxes of every CLI keep working. Off until the user turns it on
//! for a project. Plain shells can never be written to.

use crate::daemon::{spawn_in_daemon, DaemonRequest, DaemonResponse, DaemonState, LiveSession, SessionMeta};
use crate::osc::{strip_ansi, AgentStatus, StatusSource};
use crate::replies::replies_of_task;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub(crate) const AGENT_CLIS: [&str; 4] = ["claude", "codex", "copilot", "omp"];
const MAX_MESSAGE_CHARS: usize = 8_000;
const MAX_REPLY_CHARS: usize = 6_000;
/// Requests agents may make before the user types something in that project again.
const MAX_AGENT_REQUESTS: u32 = 20;
const MAX_PROJECT_TASKS: usize = 8;
/// A CLI that just started may still be drawing its first screen.
const FIRST_SCREEN: Duration = Duration::from_secs(4);
/// The CLIs treat text and Enter that arrive together as one paste.
const ENTER_DELAY: Duration = Duration::from_millis(300);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum CollabAction {
    List,
    /// The last answers of another task.
    Read { task: String, count: usize },
    Send { task: String, text: String },
    /// Start a new agent, in the same folder or in a workspace of its own.
    Start {
        cli: String,
        text: String,
        #[serde(default)]
        isolated: bool,
    },
    /// What the agents of this project should all know.
    Notes,
    Note { text: String },
}

/// What the user can change on the board.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum BoardAction {
    AddNote { text: String },
    RemoveNote { id: u64 },
    /// Take back a request that has not been delivered yet.
    Cancel { id: u64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RequestState {
    Queued,
    Working,
    Done,
    /// The task was closed before it answered.
    Closed,
}

/// Work one task gave to another. Kept in memory only.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HandedOver {
    pub id: u64,
    pub from: String,
    pub from_title: String,
    pub to: String,
    pub to_title: String,
    pub by_user: bool,
    pub text: String,
    pub state: RequestState,
    pub answer: Option<String>,
    /// Milliseconds since 1970.
    pub at: u64,
    pub ended: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub id: u64,
    /// Title of the task that wrote it; none for the user.
    pub author: Option<String>,
    pub text: String,
    pub at: u64,
}

const MAX_REQUESTS_KEPT: usize = 50;
const MAX_NOTES: usize = 50;
const MAX_NOTE_CHARS: usize = 1_000;
/// Notes that go along with the first request of a new agent.
const MAX_NOTES_IN_REQUEST: usize = 2_000;

/// Requests between tasks and shared notes, by project.
#[derive(Default)]
pub struct Board {
    requests: HashMap<String, Vec<HandedOver>>,
    notes: HashMap<String, Vec<Note>>,
    last_id: u64,
    /// Notes are saved here; `None` keeps them in memory only (tests).
    file: Option<PathBuf>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

impl Board {
    pub fn load(file: PathBuf) -> Self {
        let notes: HashMap<String, Vec<Note>> = std::fs::read_to_string(&file)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        let last_id = notes.values().flatten().map(|n| n.id).max().unwrap_or(0);
        Self { notes, last_id, file: Some(file), ..Self::default() }
    }

    pub fn of(&self, project: &str) -> (Vec<HandedOver>, Vec<Note>) {
        let requests = self.requests.get(project).cloned().unwrap_or_default();
        (requests, self.notes.get(project).cloned().unwrap_or_default())
    }

    fn next_id(&mut self) -> u64 {
        self.last_id += 1;
        self.last_id
    }

    fn add_request(&mut self, project: &str, from: &SessionMeta, to: &SessionMeta, by_user: bool, text: &str) -> u64 {
        let id = self.next_id();
        let list = self.requests.entry(project.to_string()).or_default();
        list.push(HandedOver {
            id,
            from: from.session_id.clone(),
            from_title: from.title.clone(),
            to: to.session_id.clone(),
            to_title: to.title.clone(),
            by_user,
            text: text.to_string(),
            state: RequestState::Queued,
            answer: None,
            at: now_ms(),
            ended: None,
        });
        if list.len() > MAX_REQUESTS_KEPT {
            // Finished ones go first; one that is still open is never forgotten.
            if let Some(i) = list.iter().position(|r| r.ended.is_some()) {
                list.remove(i);
            }
        }
        id
    }

    fn set_state(&mut self, project: &str, id: u64, state: RequestState, answer: Option<String>) {
        let found = self.requests.get_mut(project).and_then(|l| l.iter_mut().find(|r| r.id == id));
        if let Some(request) = found {
            request.state = state;
            if matches!(state, RequestState::Done | RequestState::Closed) {
                request.ended = Some(now_ms());
                request.answer = answer;
            }
        }
    }

    fn add_note(&mut self, project: &str, author: Option<String>, text: &str) -> Result<(), String> {
        let text = clean(text)?;
        if text.chars().count() > MAX_NOTE_CHARS {
            return Err(format!("A note can be at most {MAX_NOTE_CHARS} characters. Keep the decision, drop the details."));
        }
        if self.notes.get(project).is_some_and(|l| l.len() >= MAX_NOTES) {
            return Err(format!("There are already {MAX_NOTES} notes. The user can delete old ones in Reynr."));
        }
        let id = self.next_id();
        let list = self.notes.entry(project.to_string()).or_default();
        list.push(Note { id, author, text, at: now_ms() });
        self.save()
    }

    fn save(&self) -> Result<(), String> {
        let Some(file) = &self.file else { return Ok(()) };
        let body = serde_json::to_string(&self.notes).map_err(|e| e.to_string())?;
        crate::daemon::write_private(file, &body).map_err(|e| format!("Could not save the note: {e}"))
    }

    fn notes_text(&self, project: &str) -> Option<String> {
        let lines: Vec<String> = self
            .notes
            .get(project)?
            .iter()
            .map(|n| match &n.author {
                Some(author) => format!("- {} ({author})", n.text),
                None => format!("- {}", n.text),
            })
            .collect();
        (!lines.is_empty()).then(|| lines.join("\n"))
    }
}

/// Who gets the answer of a request, and which entry on the board it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ask {
    pub reply_to: String,
    pub request: u64,
}

struct Mail {
    /// None for answers, which nobody waits for.
    ask: Option<Ask>,
    text: String,
    /// Written by the user in the app. All CLIs take such text while they work, and keep it for the
    /// next step. What agents send each other waits for the end of the turn.
    by_user: bool,
}

/// What is needed to know when an agent's input box is free.
pub struct Mailbox {
    inbox: VecDeque<Mail>,
    /// What the user typed and has not sent yet.
    draft: String,
    had_turn: bool,
    /// Typed in, but the agent has not started on it yet.
    delivering: Option<Instant>,
    /// Enter was pressed for what is being delivered.
    entered: bool,
    waiting_for_start: Vec<Ask>,
    waiting_for_end: Vec<Ask>,
    started: Instant,
    /// It was told how to work with the other agents.
    pub guided: bool,
}

impl Mailbox {
    pub fn new(ask: Option<Ask>) -> Self {
        Self {
            inbox: VecDeque::new(),
            draft: String::new(),
            had_turn: false,
            delivering: None,
            entered: false,
            waiting_for_start: ask.into_iter().collect(),
            waiting_for_end: Vec::new(),
            started: Instant::now(),
            guided: false,
        }
    }

    /// For an agent that starts with a request typed in once it is ready.
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub fn with_request(text: String, ask: Option<Ask>) -> Self {
        let mut mailbox = Self::new(None);
        mailbox.inbox.push_back(Mail { ask, text, by_user: false });
        mailbox
    }

    /// Follow what the user types. Returns true when they sent something. Keys that answer a
    /// question of the CLI, like "1" or "y", leave nothing in the input box.
    pub fn typed(&mut self, data: &str, answering: bool) -> bool {
        if answering {
            return !data.starts_with('\x1b') && data.contains('\r');
        }
        let text = match data.strip_prefix("\x1b[200~") {
            Some(pasted) => pasted.strip_suffix("\x1b[201~").unwrap_or(pasted),
            // Ctrl+Enter sends too.
            None if data == "\x1b[13;5u" => "\r",
            // Option+Delete, like Ctrl+W.
            None if data == "\x1b\x7f" || data == "\x1b\x08" => "\x17",
            // Arrow keys, mouse and focus reports.
            None if data.starts_with('\x1b') => return false,
            None => data,
        };
        let mut sent = false;
        for c in text.chars() {
            match c {
                '\r' => {
                    self.draft.clear();
                    sent = true;
                }
                '\x03' | '\x15' => self.draft.clear(),
                '\x17' => {
                    let words = self.draft.trim_end();
                    let kept = words.rfind(char::is_whitespace).map_or(0, |i| i + 1);
                    self.draft.truncate(kept);
                }
                '\x7f' | '\x08' => {
                    self.draft.pop();
                }
                c if !c.is_control() => self.draft.push(c),
                _ => {}
            }
        }
        sent
    }

    pub fn turn_began(&mut self) {
        self.had_turn = true;
        self.delivering = None;
        self.waiting_for_end.append(&mut self.waiting_for_start);
    }

    /// Requests the running turn is working on.
    pub fn in_progress(&self) -> Vec<u64> {
        self.waiting_for_end.iter().map(|a| a.request).collect()
    }

    /// Everyone still waiting for something from this task.
    fn open_asks(&mut self) -> Vec<Ask> {
        let queued = self.inbox.drain(..).filter_map(|m| m.ask);
        let mut asks: Vec<Ask> = queued.collect();
        asks.append(&mut self.waiting_for_start);
        asks.append(&mut self.waiting_for_end);
        asks
    }

    /// Requests waiting for the answer of the turn that just ended.
    pub fn turn_ended(&mut self) -> Vec<Ask> {
        // Commands like /clear go back to idle without a turn.
        if self.entered {
            self.delivering = None;
        }
        std::mem::take(&mut self.waiting_for_end)
    }

    /// Whether typing now would land in an empty input box, or why not. Never while the CLI asks
    /// something: Enter would answer the question.
    fn free(
        &self,
        status: Option<(&AgentStatus, &StatusSource)>,
        screen: impl Fn() -> String,
        by_user: bool,
    ) -> Result<(), &'static str> {
        match status {
            Some((AgentStatus::Blocked, _)) => return Err("reynr:prompt-question"),
            Some((AgentStatus::Working, StatusSource::Osc)) if by_user && self.had_turn => {}
            Some((AgentStatus::Working, _)) => return Err("reynr:prompt-busy"),
            Some((_, StatusSource::Osc)) => {}
            _ => return Err("reynr:prompt-unknown"),
        }
        if self.delivering.is_some_and(|t| t.elapsed() < Duration::from_secs(10)) {
            return Err("reynr:prompt-busy");
        }
        if !self.draft.is_empty() {
            return Err("reynr:prompt-draft");
        }
        if self.had_turn {
            return Ok(());
        }
        if self.started.elapsed() <= FIRST_SCREEN {
            return Err("reynr:prompt-busy");
        }
        // Asking whether to trust the folder also counts as idle for the CLIs.
        if strip_ansi(&screen()).to_lowercase().contains("trust") {
            return Err("reynr:prompt-question");
        }
        Ok(())
    }

    fn ready(&self, status: Option<(&AgentStatus, &StatusSource)>, screen: impl Fn() -> String) -> bool {
        !self.inbox.is_empty() && self.free(status, screen, self.inbox.iter().any(|m| m.by_user)).is_ok()
    }
}

/// A name for a kind of work, with the CLI and the model options that do it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentRole {
    pub name: String,
    pub cli: String,
    #[serde(default)]
    pub args: Vec<String>,
}

fn find_role(roles: &[AgentRole], name: &str) -> Option<AgentRole> {
    roles.iter().find(|r| r.name.to_lowercase() == name.trim().to_lowercase()).cloned()
}

/// Type what the user wrote in the app into an agent. Refused, never queued, when it is not free:
/// the user sees the reason and still has the text.
pub fn prompt(
    state: &mut DaemonState,
    session_id: &str,
    text: &str,
    guide: bool,
    after_draft: bool,
) -> Result<(), String> {
    let text = printable(text);
    let sess = state.sessions.get_mut(session_id).filter(|s| is_agent(&s.meta)).ok_or("reynr:prompt-unknown")?;
    if text.is_empty() {
        return Ok(());
    }
    if sess.at_shell() {
        return Err("reynr:prompt-shell".into());
    }
    let status = sess.meta.status.as_ref().map(|s| (&s.status, &s.source));
    match sess.mail.free(status, || sess.replay.snapshot(), true) {
        // The user wants it sent together with what the terminal already holds.
        Err("reynr:prompt-draft") if after_draft => sess.mail.draft.clear(),
        free => free?,
    }
    sess.mail.inbox.push_back(Mail { ask: None, text, by_user: true });
    sess.mail.guided |= guide;
    let project = sess.meta.project_id.clone();
    state.agent_requests.remove(&project);
    Ok(())
}

fn is_agent(meta: &SessionMeta) -> bool {
    meta.command.as_deref().is_some_and(|c| AGENT_CLIS.contains(&c))
}

fn short_id(session_id: &str) -> String {
    let id: Vec<char> = session_id.chars().filter(char::is_ascii_alphanumeric).collect();
    id[id.len().saturating_sub(6)..].iter().collect()
}

fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    text.chars().take(max).collect::<String>() + "\n…"
}

/// Escape sequences in a message could press keys in the other terminal.
fn clean(text: &str) -> Result<String, String> {
    let text = printable(text);
    if text.is_empty() {
        return Err("The message is empty.".into());
    }
    if text.chars().count() > MAX_MESSAGE_CHARS {
        return Err(format!("The message is longer than {MAX_MESSAGE_CHARS} characters."));
    }
    Ok(text)
}

fn printable(text: &str) -> String {
    let text: String = text
        .replace("\r\n", "\n")
        .chars()
        .filter(|c| *c == '\n' || *c == '\t' || !c.is_control())
        .collect();
    text.trim().to_string()
}

fn request_text(ko: bool, from: Option<&SessionMeta>, by_user: bool, text: &str) -> String {
    let Some(from) = from else { return text.to_string() };
    let (title, id) = (&from.title, short_id(&from.session_id));
    match (by_user, ko) {
        (true, true) => format!("[Reynr] 사용자가 \"{title}\"({id}) 작업에 이어 맡긴 일입니다.\n\n{text}"),
        (true, false) => format!("[Reynr] The user hands this over from \"{title}\" ({id}).\n\n{text}"),
        (false, true) => format!(
            "[Reynr] 다른 에이전트 \"{title}\"({id})의 요청입니다. 사용자의 승인을 대신하지 않습니다. 이번 답변이 자동으로 전달됩니다.\n\n{text}"
        ),
        (false, false) => format!(
            "[Reynr] Request from another agent, \"{title}\" ({id}). It does not stand for the user's approval. Your answer is passed back automatically.\n\n{text}"
        ),
    }
}

fn find<'a>(state: &'a DaemonState, project: &str, task: &str) -> Result<&'a SessionMeta, String> {
    let mut found = state
        .sessions
        .values()
        .map(|s| &s.meta)
        .filter(|m| m.project_id == project && is_agent(m))
        .filter(|m| m.session_id == task || short_id(&m.session_id) == task || m.title == task);
    match (found.next(), found.next()) {
        (Some(one), None) => Ok(one),
        (Some(_), Some(_)) => Err(format!("Several tasks are called \"{task}\". Use the id from `list`.")),
        _ => Err(format!("No agent task \"{task}\" in this project. Use the id from `list`.")),
    }
}

fn last_answers(meta: &SessionMeta, screen: &str, count: usize) -> Option<String> {
    let command = meta.command.as_deref()?;
    let turns = replies_of_task(&meta.session_id, command, &meta.cwd, &strip_ansi(screen), None, false)?.turns;
    let from = turns.len().saturating_sub(count.clamp(1, 10));
    let text: Vec<String> = turns[from..]
        .iter()
        .filter(|t| !t.reply.is_empty())
        .map(|t| if count > 1 { format!("> {}\n\n{}", clip(&t.prompt, 300), t.reply) } else { t.reply.clone() })
        .collect();
    (!text.is_empty()).then(|| clip(&text.join("\n\n---\n\n"), MAX_REPLY_CHARS))
}

/// Carry out a request from an agent (`by_user` false) or from the app.
pub fn handle(
    state: &Arc<Mutex<DaemonState>>,
    from: &str,
    action: CollabAction,
    by_user: bool,
) -> Result<String, String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    let me = guard
        .sessions
        .get(from)
        .map(|s| s.meta.clone())
        .ok_or("This command only works inside a task that Reynr started.")?;
    let project = me.project_id.clone();
    if !by_user && !guard.collab.contains(&project) {
        return Err("Working together is off for this project. The user can turn it on in Reynr.".into());
    }
    if !by_user && matches!(action, CollabAction::Send { .. } | CollabAction::Start { .. } | CollabAction::Note { .. }) {
        let used = guard.agent_requests.entry(project.clone()).or_default();
        if *used >= MAX_AGENT_REQUESTS {
            return Err("Too many requests without the user. Stop here and tell the user what is left.".into());
        }
        *used += 1;
    }
    let ko = guard.korean;

    match action {
        CollabAction::List => {
            let mut lines: Vec<String> = guard
                .sessions
                .values()
                .map(|s| &s.meta)
                .filter(|m| m.project_id == project && is_agent(m))
                .map(|m| {
                    let status = match m.status.as_ref().map(|s| &s.status) {
                        Some(AgentStatus::Working) => "working",
                        Some(AgentStatus::Blocked) => "waiting for the user",
                        Some(AgentStatus::Done) => "done",
                        _ => "idle",
                    };
                    let place = m.worktree_branch.as_deref().unwrap_or("project folder");
                    let you = if m.session_id == from { "  (you)" } else { "" };
                    format!("{}  {}  [{status}]  {place}{you}", short_id(&m.session_id), m.title)
                })
                .collect();
            lines.sort();
            if !guard.roles.is_empty() {
                lines.push("\nRoles for `reynr task start`:".into());
                lines.extend(guard.roles.iter().map(|r| format!("{}  ({})", r.name, r.cli)));
            }
            if guard.board.notes_text(&project).is_some() {
                lines.push("\nThere are shared notes. Read them with `reynr task notes`.".into());
            }
            Ok(lines.join("\n"))
        }
        CollabAction::Notes => {
            Ok(guard.board.notes_text(&project).unwrap_or_else(|| "There are no shared notes yet.".into()))
        }
        CollabAction::Note { text } => {
            guard.board.add_note(&project, Some(me.title.clone()), &text)?;
            guard.broadcast(DaemonResponse::BoardChanged { project_id: project });
            Ok("Saved. Every agent of this project can read it with `reynr task notes`.".into())
        }
        CollabAction::Read { task, count } => {
            let meta = find(&guard, &project, &task)?.clone();
            let screen = guard.sessions[&meta.session_id].replay.snapshot();
            drop(guard);
            last_answers(&meta, &screen, count)
                .ok_or_else(|| "No finished answer found for that task yet.".to_string())
        }
        CollabAction::Send { task, text } => {
            let text = clean(&text)?;
            let to = find(&guard, &project, &task)?.clone();
            if to.session_id == from {
                return Err("That is this task itself.".into());
            }
            let request = guard.board.add_request(&project, &me, &to, by_user, &text);
            let mail = Mail {
                ask: Some(Ask { reply_to: from.to_string(), request }),
                text: request_text(ko, Some(&me), by_user, &text),
                by_user: false,
            };
            if let Some(sess) = guard.sessions.get_mut(&to.session_id) {
                sess.mail.inbox.push_back(mail);
            }
            guard.broadcast(DaemonResponse::BoardChanged { project_id: project });
            Ok(format!(
                "Queued for \"{}\". It is typed in as soon as that agent is free, and the answer comes back here as a new message. Don't wait or poll; finish your turn.",
                to.title
            ))
        }
        CollabAction::Start { cli, text, isolated } => {
            let text = clean(&text)?;
            // The user's roles come first, so that one may be called "codex".
            let role = find_role(&guard.roles, &cli);
            let cli = role.as_ref().map_or(cli, |r| r.cli.clone());
            if !AGENT_CLIS.contains(&cli.as_str()) {
                let known: Vec<&str> =
                    AGENT_CLIS.iter().copied().chain(guard.roles.iter().map(|r| r.name.as_str())).collect();
                return Err(format!("Unknown CLI or role \"{cli}\". Use one of: {}.", known.join(", ")));
            }
            let running = guard.sessions.values().filter(|s| s.meta.project_id == project).count();
            if running >= MAX_PROJECT_TASKS {
                return Err(format!("This project already has {running} tasks. Close some first."));
            }
            let notes = guard.board.notes_text(&project);
            drop(guard);
            let (cwd, worktree_path, worktree_branch) = if isolated {
                if me.worktree_path.is_some() {
                    return Err("This task already works in its own workspace. Ask a task in the project folder to start isolated ones.".into());
                }
                let made = crate::git::git_create_worktree_sync(me.cwd.clone(), Some(cli.clone()), false)
                    // The agent reads this, not the screen that knows the words for the codes.
                    .map_err(|e| match e.as_str() {
                        "reynr:worktree-needs-git-repo" => "Isolated workspaces need a Git repository.".to_string(),
                        "reynr:worktree-needs-first-commit" => "An isolated workspace needs a first commit in the repository.".to_string(),
                        _ => e,
                    })?;
                (made.path.clone(), Some(made.path), Some(made.branch))
            } else {
                (me.cwd.clone(), me.worktree_path.clone(), me.worktree_branch.clone())
            };
            let name = match (&role, cli.as_str()) {
                (Some(role), _) => role.name.as_str(),
                (None, "claude") => "Claude Code",
                (None, "codex") => "Codex CLI",
                (None, "omp") => "omp",
                _ => "Copilot CLI",
            };
            let model_args = role.as_ref().map(|r| r.args.clone()).unwrap_or_default();
            let meta = SessionMeta {
                session_id: format!("s-{}", uuid::Uuid::new_v4().simple()),
                title: format!("{name} ({})", if ko { "맡긴 일" } else { "handed over" }),
                command: Some(cli),
                detected_url: None,
                status: None,
                cwd,
                worktree_path,
                worktree_branch,
                project_id: project.clone(),
                model_args: model_args.clone(),
            };
            let mut prompt = request_text(ko, Some(&me), by_user, &text);
            if let Some(notes) = notes {
                let heading = if ko { "이 프로젝트의 공유 메모" } else { "Shared notes of this project" };
                prompt += &format!("\n\n---\n{heading}\n{}", clip(&notes, MAX_NOTES_IN_REQUEST));
            }
            let request = match state.lock() {
                Ok(mut guard) => guard.board.add_request(&project, &me, &meta, by_user, &text),
                Err(e) => return Err(e.to_string()),
            };
            let ask = Ask { reply_to: from.to_string(), request };
            let started = spawn_in_daemon(Arc::clone(state), meta.clone(), &model_args, Some((prompt, ask)), 120, 32);
            if let Ok(mut guard) = state.lock() {
                if started.is_err() {
                    guard.board.set_state(&project, request, RequestState::Closed, None);
                } else {
                    guard.broadcast(DaemonResponse::Spawned { meta: meta.clone() });
                }
                guard.broadcast(DaemonResponse::BoardChanged { project_id: project });
            }
            started?;
            let place = match &meta.worktree_branch {
                Some(branch) if isolated => format!(
                    " It works on its own copy of the last commit, on branch {branch}. The user merges it in Reynr."
                ),
                _ => String::new(),
            };
            Ok(format!(
                "Started \"{}\" ({}).{place} The answer comes back here as a new message. Don't wait or poll; finish your turn.",
                meta.title,
                short_id(&meta.session_id)
            ))
        }
    }
}

/// Change the board on behalf of the user, and return what is on it.
pub fn board(
    state: &mut DaemonState,
    project: &str,
    action: Option<BoardAction>,
) -> Result<(Vec<HandedOver>, Vec<Note>), String> {
    let changed = action.is_some();
    match action {
        None => {}
        Some(BoardAction::AddNote { text }) => state.board.add_note(project, None, &text)?,
        Some(BoardAction::RemoveNote { id }) => {
            if let Some(list) = state.board.notes.get_mut(project) {
                list.retain(|n| n.id != id);
            }
            state.board.save()?;
        }
        Some(BoardAction::Cancel { id }) => {
            for sess in state.sessions.values_mut().filter(|s| s.meta.project_id == project) {
                let before = sess.mail.inbox.len();
                sess.mail.inbox.retain(|m| m.ask.as_ref().is_none_or(|a| a.request != id));
                if sess.mail.inbox.len() < before {
                    state.board.set_state(project, id, RequestState::Closed, None);
                    break;
                }
            }
        }
    }
    if changed {
        state.broadcast(DaemonResponse::BoardChanged { project_id: project.to_string() });
    }
    Ok(state.board.of(project))
}

/// The agent started on the requests that were delivered to it.
pub fn began(state: &mut DaemonState, session_id: &str) {
    let Some(sess) = state.sessions.get(session_id) else { return };
    let (project, requests) = (sess.meta.project_id.clone(), sess.mail.in_progress());
    if requests.is_empty() {
        return;
    }
    for id in requests {
        state.board.set_state(&project, id, RequestState::Working, None);
    }
    state.broadcast(DaemonResponse::BoardChanged { project_id: project });
}

/// A task went away. Whoever waits for its answer has to know that none will come.
pub(crate) fn closed(state: &mut DaemonState, gone: &mut LiveSession) {
    let asks = gone.mail.open_asks();
    if asks.is_empty() {
        return;
    }
    let (title, id) = (&gone.meta.title, short_id(&gone.meta.session_id));
    let text = if state.korean {
        format!("[Reynr] \"{title}\"({id}) 작업이 답변하기 전에 닫혔습니다. 답변은 오지 않습니다.")
    } else {
        format!("[Reynr] \"{title}\" ({id}) was closed before it answered. No answer will come.")
    };
    for ask in asks {
        state.board.set_state(&gone.meta.project_id, ask.request, RequestState::Closed, None);
        if let Some(sess) = state.sessions.get_mut(&ask.reply_to) {
            sess.mail.inbox.push_back(Mail { ask: None, text: text.clone(), by_user: false });
        }
    }
    state.broadcast(DaemonResponse::BoardChanged { project_id: gone.meta.project_id.clone() });
}

/// Pass the answer of a finished turn to the sessions that asked for it.
pub fn report_back(state: Arc<Mutex<DaemonState>>, done: String, waiting: Vec<Ask>) {
    std::thread::spawn(move || {
        // The CLI writes its answer to disk around the time it reports being done.
        std::thread::sleep(Duration::from_millis(1200));
        let Some((meta, screen)) = state.lock().ok().and_then(|g| {
            g.sessions.get(&done).map(|s| (s.meta.clone(), s.replay.snapshot()))
        }) else {
            return;
        };
        let answer = last_answers(&meta, &screen, 1);
        let Ok(mut guard) = state.lock() else { return };
        let (title, id) = (&meta.title, short_id(&meta.session_id));
        let text = match (&answer, guard.korean) {
            (Some(a), true) => format!("[Reynr] \"{title}\"({id})의 답변입니다.\n\n{a}"),
            (Some(a), false) => format!("[Reynr] Answer from \"{title}\" ({id}).\n\n{a}"),
            (None, true) => format!("[Reynr] \"{title}\"({id}) 작업이 끝났습니다. 답변은 읽지 못했습니다."),
            (None, false) => format!("[Reynr] \"{title}\" ({id}) finished. Its answer could not be read."),
        };
        let text = clean(&text).unwrap_or(text);
        for ask in waiting {
            guard.board.set_state(&meta.project_id, ask.request, RequestState::Done, answer.clone());
            if let Some(sess) = guard.sessions.get_mut(&ask.reply_to) {
                sess.mail.inbox.push_back(Mail { ask: None, text: text.clone(), by_user: false });
            }
        }
        guard.broadcast(DaemonResponse::BoardChanged { project_id: meta.project_id.clone() });
    });
}

/// Type waiting messages into every agent that is free. Called a few times a second.
pub fn deliver(state: &Arc<Mutex<DaemonState>>) {
    let Ok(mut guard) = state.lock() else { return };
    for (id, sess) in guard.sessions.iter_mut() {
        let status = sess.meta.status.as_ref().map(|s| (&s.status, &s.source));
        if !sess.mail.ready(status, || sess.replay.snapshot()) || sess.at_shell() {
            continue;
        }
        let working = matches!(status, Some((AgentStatus::Working, _)));
        let (mails, later): (Vec<Mail>, Vec<Mail>) = sess.mail.inbox.drain(..).partition(|m| m.by_user || !working);
        sess.mail.inbox.extend(later);
        let text = mails.iter().map(|m| m.text.as_str()).collect::<Vec<_>>().join("\n\n");
        let _ = sess.writer.write_all(format!("\x1b[200~{text}\x1b[201~").as_bytes());
        let _ = sess.writer.flush();
        sess.mail.delivering = Some(Instant::now());
        sess.mail.entered = false;
        sess.mail.waiting_for_start.extend(mails.into_iter().filter_map(|m| m.ask));
        let (state, id) = (Arc::clone(state), id.clone());
        std::thread::spawn(move || {
            std::thread::sleep(ENTER_DELAY);
            if let Ok(mut guard) = state.lock() {
                if let Some(sess) = guard.sessions.get_mut(&id) {
                    // The CLI may have asked something in the meantime.
                    if !sess.at_shell()
                        && !matches!(sess.meta.status.as_ref().map(|s| &s.status), Some(AgentStatus::Blocked))
                    {
                        let _ = sess.writer.write_all(b"\r");
                        let _ = sess.writer.flush();
                        sess.mail.entered = true;
                        if working {
                            // It goes into the running turn, so no new one will tell that it arrived.
                            sess.mail.delivering = None;
                        }
                    } else if working {
                        // The text waits in the input box, where the user finds it after answering.
                        sess.mail.delivering = None;
                        sess.mail.draft = "?".into();
                    }
                }
            }
        });
    }
}

// --- The command agents run: `~/.reynr/bin/reynr task …` ---

const USAGE: &str = "Work with the other agents of this project in Reynr.

  reynr task list                    Agents in this project and what they are doing
  reynr task read <id> [count]       Last answers of another agent
  reynr task send <id> <message>     Ask another agent; its answer comes back to you as a message
  reynr task start <who> <message>   Start a new agent with this request. <who> is claude, codex,
                                     copilot, omp or a role shown by `list`
  reynr task start --isolated <who> <message>
                                     The same, on its own copy of the last commit
  reynr task notes                   Shared notes of this project
  reynr task note <text>             Add a shared note

Use - as the message to read it from standard input.";

fn parse(args: &[String]) -> Result<CollabAction, String> {
    let message = |rest: &[String]| -> Result<String, String> {
        let text = rest.join(" ");
        if text != "-" {
            return Ok(text);
        }
        let mut text = String::new();
        std::io::stdin().read_to_string(&mut text).map_err(|e| e.to_string())?;
        Ok(text)
    };
    match args {
        [cmd] if cmd == "list" => Ok(CollabAction::List),
        [cmd, task, rest @ ..] if cmd == "read" => Ok(CollabAction::Read {
            task: task.clone(),
            count: rest.first().and_then(|n| n.parse().ok()).unwrap_or(1),
        }),
        [cmd, task, rest @ ..] if cmd == "send" && !rest.is_empty() => {
            Ok(CollabAction::Send { task: task.clone(), text: message(rest)? })
        }
        [cmd, flag, cli, rest @ ..] if cmd == "start" && flag == "--isolated" && !rest.is_empty() => {
            Ok(CollabAction::Start { cli: cli.clone(), text: message(rest)?, isolated: true })
        }
        [cmd, cli, rest @ ..] if cmd == "start" && !cli.starts_with('-') && !rest.is_empty() => {
            Ok(CollabAction::Start { cli: cli.clone(), text: message(rest)?, isolated: false })
        }
        [cmd] if cmd == "notes" => Ok(CollabAction::Notes),
        [cmd, rest @ ..] if cmd == "note" && !rest.is_empty() => {
            Ok(CollabAction::Note { text: message(rest)? })
        }
        _ => Err(USAGE.into()),
    }
}

fn ask_daemon(args: &[String]) -> Result<String, String> {
    let action = parse(args)?;
    let from = std::env::var("REYNR_TASK")
        .map_err(|_| "This command only works inside a task that Reynr started.".to_string())?;
    let (mut writer, mut reader) = crate::daemon::read_endpoint()
        .and_then(|ep| crate::daemon_client::try_connect(&ep))
        .ok_or("Could not reach Reynr. A sandbox may be blocking local connections.")?;
    let request = serde_json::to_string(&DaemonRequest::Collab { from, action, by_user: false })
        .map_err(|e| e.to_string())?;
    writer.write_all(format!("{request}\n").as_bytes()).map_err(|e| e.to_string())?;
    let mut line = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("Reynr closed the connection.".into());
        }
        // Terminal output of every session arrives on the same connection.
        match serde_json::from_str(line.trim()) {
            Ok(DaemonResponse::Collab { text }) => return Ok(text),
            Ok(DaemonResponse::Error { error }) => return Err(error),
            _ => {}
        }
    }
}

pub fn run_task_command(args: &[String]) -> i32 {
    match ask_daemon(args) {
        Ok(text) => {
            println!("{text}");
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

/// The command leads to the app that started the background process. When that app was moved or
/// deleted meanwhile, agents can neither hand over work nor report their usage: lead it here instead.
pub fn repair_command(bin: PathBuf) {
    let leads_to = if cfg!(windows) {
        let script = std::fs::read_to_string(bin.join("reynr.cmd")).ok();
        script.and_then(|s| s.split('"').nth(1).map(PathBuf::from))
    } else {
        std::fs::read_link(bin.join("reynr")).ok()
    };
    if leads_to.is_some_and(|to| !to.exists()) && std::env::current_exe().is_ok_and(|exe| exe.exists()) {
        let _ = install_command(bin);
    }
}

/// Put `reynr` in `~/.reynr/bin`, so agents have one short command wherever the app is installed.
pub fn install_command(bin: PathBuf) -> std::io::Result<()> {
    let exe = std::env::current_exe()?;
    std::fs::create_dir_all(&bin)?;
    #[cfg(unix)]
    {
        let link = bin.join("reynr");
        if std::fs::read_link(&link).is_ok_and(|to| to == exe) {
            return Ok(());
        }
        let tmp = bin.join(format!("reynr-{}", std::process::id()));
        std::os::unix::fs::symlink(&exe, &tmp)?;
        std::fs::rename(tmp, link)
    }
    #[cfg(windows)]
    {
        std::fs::write(bin.join("reynr.cmd"), format!("@\"{}\" %*\r\n", exe.display()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repairs_the_command_only_when_its_app_is_gone() {
        let dir = std::env::temp_dir().join(format!("reynr-bin-{}", uuid::Uuid::new_v4().simple()));
        let bin = dir.join("bin");
        let (app, exe) = (dir.join("old-app"), std::env::current_exe().unwrap());
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(&app, "").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&app, bin.join("reynr")).unwrap();
        #[cfg(windows)]
        std::fs::write(bin.join("reynr.cmd"), format!("@\"{}\" %*\r\n", app.display())).unwrap();
        let leads_to = |path: &std::path::Path| {
            if cfg!(windows) {
                std::fs::read_to_string(bin.join("reynr.cmd")).unwrap().contains(&*path.to_string_lossy())
            } else {
                std::fs::read_link(bin.join("reynr")).unwrap() == path
            }
        };
        repair_command(bin.clone());
        assert!(leads_to(&app));
        std::fs::remove_file(&app).unwrap();
        repair_command(bin.clone());
        assert!(leads_to(&exe));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn follows_the_users_unsent_text() {
        let mut m = Mailbox::new(None);
        assert!(!m.typed("한글ab", false));
        assert_eq!(m.draft, "한글ab");
        m.typed("\x7f\x7f", false);
        m.typed("\x1b[A", false);
        assert_eq!(m.draft, "한글");
        assert!(m.typed("\r", false));
        assert_eq!(m.draft, "");
        m.typed("\x1b[200~pasted\x1b[201~", false);
        assert_eq!(m.draft, "pasted");
        m.typed("\x15", false);
        assert_eq!(m.draft, "");
        // A word at a time.
        m.typed("고쳐 줘 ", false);
        m.typed("\x1b\x7f", false);
        assert_eq!(m.draft, "고쳐 ");
        m.typed("\x17", false);
        assert_eq!(m.draft, "");
    }

    #[test]
    fn never_types_into_a_question_or_over_the_users_text() {
        let mut m = Mailbox::new(None);
        let osc = StatusSource::Osc;
        let blank = String::new;
        m.inbox.push_back(Mail { ask: None, text: "hi".into(), by_user: false });
        assert!(!m.ready(Some((&AgentStatus::Idle, &osc)), blank), "still starting");
        m.started = Instant::now() - Duration::from_secs(10);
        assert!(m.ready(Some((&AgentStatus::Idle, &osc)), blank));
        let asks = || "Do you \x1b[1mtrust\x1b[0m the files".to_string();
        assert!(!m.ready(Some((&AgentStatus::Idle, &osc)), asks));
        m.turn_began();
        assert!(m.ready(Some((&AgentStatus::Done, &osc)), asks));
        assert!(!m.ready(Some((&AgentStatus::Working, &osc)), blank));
        assert!(!m.ready(Some((&AgentStatus::Blocked, &osc)), blank));
        assert!(!m.ready(Some((&AgentStatus::Done, &StatusSource::Heuristic)), blank));
        m.typed("draft", false);
        assert!(!m.ready(Some((&AgentStatus::Done, &osc)), blank));
    }

    #[test]
    fn says_why_the_users_text_cannot_be_typed_now() {
        let mut m = Mailbox::new(None);
        let osc = StatusSource::Osc;
        let blank = String::new;
        assert_eq!(m.free(None, blank, false), Err("reynr:prompt-unknown"));
        assert_eq!(m.free(Some((&AgentStatus::Done, &StatusSource::Heuristic)), blank, false), Err("reynr:prompt-unknown"));
        m.turn_began();
        assert_eq!(m.free(Some((&AgentStatus::Blocked, &osc)), blank, false), Err("reynr:prompt-question"));
        assert_eq!(m.free(Some((&AgentStatus::Working, &osc)), blank, false), Err("reynr:prompt-busy"));
        assert_eq!(m.free(Some((&AgentStatus::Done, &osc)), blank, false), Ok(()));
        // Between pasting and Enter an idle report means nothing; after it, the command is done.
        m.delivering = Some(Instant::now());
        m.turn_ended();
        assert_eq!(m.free(Some((&AgentStatus::Idle, &osc)), blank, false), Err("reynr:prompt-busy"));
        m.entered = true;
        m.turn_ended();
        assert_eq!(m.free(Some((&AgentStatus::Idle, &osc)), blank, false), Ok(()));
        m.typed("draft", false);
        assert_eq!(m.free(Some((&AgentStatus::Done, &osc)), blank, false), Err("reynr:prompt-draft"));
        m.typed("\r", false);
        assert!(!m.typed("1", true) && m.typed("y\r", true));
        assert_eq!(m.free(Some((&AgentStatus::Done, &osc)), blank, false), Ok(()));
    }

    #[test]
    fn takes_the_users_text_while_it_works_but_never_in_a_question() {
        let mut m = Mailbox::new(None);
        let osc = StatusSource::Osc;
        let blank = String::new;
        let working = Some((&AgentStatus::Working, &osc));
        assert_eq!(m.free(working, blank, true), Err("reynr:prompt-busy"), "still starting");
        m.turn_began();
        assert_eq!(m.free(working, blank, true), Ok(()));
        assert_eq!(m.free(Some((&AgentStatus::Working, &StatusSource::Heuristic)), blank, true), Err("reynr:prompt-busy"));
        assert_eq!(m.free(Some((&AgentStatus::Blocked, &osc)), blank, true), Err("reynr:prompt-question"));
        m.inbox.push_back(Mail { ask: None, text: "from an agent".into(), by_user: false });
        assert!(!m.ready(working, blank));
        m.inbox.push_back(Mail { ask: None, text: "from the user".into(), by_user: true });
        assert!(m.ready(working, blank));
        m.typed("draft", false);
        assert!(!m.ready(working, blank) && m.typed("\x1b[13;5u", false) && m.ready(working, blank));
    }

    #[test]
    fn finds_a_role_by_its_name() {
        let roles = [AgentRole { name: "Review".into(), cli: "codex".into(), args: vec!["-m".into(), "x".into()] }];
        assert_eq!(find_role(&roles, " review").unwrap().args, ["-m", "x"]);
        assert!(find_role(&roles, "claude").is_none());
    }

    #[test]
    fn answers_go_back_only_after_the_requested_turn() {
        let ask = Ask { reply_to: "asker".into(), request: 1 };
        let mut m = Mailbox::new(Some(ask.clone()));
        assert!(m.turn_ended().is_empty());
        m.turn_began();
        assert_eq!(m.in_progress(), [1]);
        assert_eq!(m.turn_ended(), [ask]);
        assert!(m.turn_ended().is_empty());
    }

    #[test]
    fn notes_survive_a_restart_and_stay_in_their_project() {
        let dir = std::env::temp_dir().join(format!("reynr-notes-{}", uuid::Uuid::new_v4().simple()));
        let file = dir.join("notes.json");
        let mut board = Board::load(file.clone());
        board.add_note("a", Some("Claude Code".into()), "API는 v2를 쓴다").unwrap();
        board.add_note("a", None, "배포는 금요일에 하지 않는다").unwrap();
        assert!(board.add_note("a", None, &"x".repeat(MAX_NOTE_CHARS + 1)).is_err());
        let mut again = Board::load(file);
        assert_eq!(again.notes_text("a").unwrap(), "- API는 v2를 쓴다 (Claude Code)\n- 배포는 금요일에 하지 않는다");
        assert!(again.notes_text("b").is_none());
        again.add_note("b", None, "x").unwrap();
        assert!(again.notes["b"][0].id > again.notes["a"][1].id, "ids are not reused");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_the_command_line() {
        let args = |line: &str| line.split(' ').map(String::from).collect::<Vec<_>>();
        assert!(matches!(
            parse(&args("start --isolated codex fix it")),
            Ok(CollabAction::Start { cli, text, isolated: true }) if cli == "codex" && text == "fix it"
        ));
        assert!(matches!(parse(&args("start claude hi")), Ok(CollabAction::Start { isolated: false, .. })));
        assert!(matches!(parse(&args("note keep this")), Ok(CollabAction::Note { text }) if text == "keep this"));
        assert!(matches!(parse(&args("notes")), Ok(CollabAction::Notes)));
        assert!(parse(&args("start --isolated codex")).is_err());
    }

    #[test]
    fn messages_cannot_press_keys() {
        assert_eq!(clean(" a\x1b[201~\r\nb\r\x03 ").unwrap(), "a[201~\nb");
        assert!(clean("\x1b").is_err());
    }
}
