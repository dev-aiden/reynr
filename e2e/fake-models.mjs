// Stands in for the models of Claude Code, Codex, Copilot and omp, so that the real CLIs can be run in
// tests without an account. It repeats the end of the question; "RUN:<command>;;" in a question
// makes it ask for that shell command first.
import { appendFileSync } from "node:fs";
import http from "node:http";

const text = (c) =>
  typeof c === "string"
    ? c
    : (c ?? []).filter((x) => ["text", "input_text"].includes(x?.type)).map((x) => x.text).join(" ");
const strip = (t) => t.replace(/<(system-reminder|current_datetime|environment_context)>[\s\S]*?<\/\1>/g, "").trim();
// Claude Code also asks for the user's next message, to show it faintly in its box.
export const SUGGESTED = "run the tests and commit";
const reply = (t) => (/SUGGESTION MODE/.test(t) ? SUGGESTED : `ANSWER<${strip(t).split(/\s+/).join(" ").slice(-70)}>`);
const wanted = (t) => [...t.matchAll(/RUN:(.*?);;/g)].pop()?.[1];

function responses(r) {
  const input = r.input ?? [];
  const names = (r.tools ?? []).map((t) => t.name);
  const asked = input
    .filter((i) => i.role === "user")
    .map((i) => strip(text(i.content)))
    .filter((t) => t && !/^[#<]/.test(t));
  const last = asked.pop() ?? "";
  const run = wanted(last);
  const answered = String(input.at(-1)?.type ?? "").includes("output");
  const tool = ["exec_command", "shell_command"].find((n) => names.includes(n));
  const item =
    run && tool && !answered
      ? {
          type: "function_call",
          id: "f1",
          call_id: `c${Date.now()}`,
          name: tool,
          arguments: JSON.stringify(tool === "exec_command" ? { cmd: run } : { command: run }),
        }
      : { type: "message", role: "assistant", id: "m1", content: [{ type: "output_text", text: reply(last) }] };
  return [
    { type: "response.created", response: { id: "r1" } },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: { id: "r1", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } },
    },
  ];
}

function messages(r) {
  const names = (r.tools ?? []).map((t) => t.name);
  const users = r.messages.filter((m) => m.role === "user");
  const asked = users.map((m) => strip(text(m.content))).filter(Boolean);
  const last = asked.at(-1) ?? "";
  const results = users.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((x) => x.type === "tool_result");
  const run = wanted(last);
  const tool = ["Bash", "bash", "_bash", "PowerShell", "powershell"].find((n) => names.includes(n));
  const call = run && tool && results.length < asked.reduce((n, t) => n + t.split("RUN:").length - 1, 0);
  const block = call ? { type: "tool_use", id: `t${Date.now()}`, name: tool, input: {} } : { type: "text", text: "" };
  const delta = call
    ? { type: "input_json_delta", partial_json: JSON.stringify({ command: run, description: "x" }) }
    : { type: "text_delta", text: reply(last) };
  return [
    {
      type: "message_start",
      message: {
        id: "m1",
        type: "message",
        role: "assistant",
        model: r.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 2 },
    },
    { type: "message_stop" },
  ];
}

export function startFakeModels(port, log) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const json = (o) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
      let r;
      try {
        r = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return json({ data: [], models: [] });
      }
      const path = req.url.split("?")[0];
      const tools = (r.tools ?? []).map((t) => t.name).join();
      appendFileSync(log, `${path} [${tools.slice(0, 160)}] ${JSON.stringify(r.messages ?? r.input ?? "").slice(-1500)}\n`);
      const events = path.endsWith("responses")
        ? responses(r)
        : path.endsWith("messages")
          ? messages(r)
          : null;
      if (!events) return json({ input_tokens: 1 });
      // A model never answers with a command at once. Reynr notes the state of the files meanwhile.
      if (/tool_use|function_call/.test(JSON.stringify(events))) await new Promise((r) => setTimeout(r, 1500));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
    });
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}
