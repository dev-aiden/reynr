import { saveJson } from "./storage";

/**
 * Conversations that moved to another folder with their task. Codex and Copilot keep the file where
 * the conversation began, and Claude Code writes it in the new folder with the next message only, so
 * looking in the task's folder would not find it.
 */
const KEY = "reynr.movedConversations.v1";
/** The conversation last shown for each task, so that it need not be recognised again after a restart. */
const SHOWN_KEY = "reynr.shownConversations.v1";
const MAX = 200;

function load(key: string): [string, string][] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((e): e is [string, string] => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string")
      : [];
  } catch {
    return [];
  }
}

const find = (key: string, sessionId: string) => load(key).find(([id]) => id === sessionId)?.[1] ?? null;
const save = (key: string, sessionId: string, conversation: string) =>
  saveJson(key, [...load(key).filter(([id]) => id !== sessionId), [sessionId, conversation]].slice(-MAX));

export const movedConversation = (sessionId: string): string | null => find(KEY, sessionId);
export const saveMovedConversation = (sessionId: string, conversation: string): void => save(KEY, sessionId, conversation);
export const lastConversation = (sessionId: string): string | null => find(SHOWN_KEY, sessionId);
export const saveLastConversation = (sessionId: string, conversation: string): void => save(SHOWN_KEY, sessionId, conversation);
