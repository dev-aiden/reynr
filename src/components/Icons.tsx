import { statusLabel } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import type { AgentStatus } from "../lib/tauri";
import type { ReactNode } from "react";

interface IconProps {
  className?: string;
}

/** Crisp 14px inline SVG icons for projects, AI sessions, folders, and file types. */
/** 펼치기/접기 화살표. 회전으로 열림 상태를 보여 준다. */
export function ChevronIcon({ open = false, className = "w-3 h-3" }: IconProps & { open?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={`${className} shrink-0 transition-transform duration-100 ${open ? "rotate-90" : ""}`}
      aria-hidden="true"
    >
      <path
        d="M6 3.5 10.5 8 6 12.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FolderIcon({ open = false, isGit = false, className = "w-3.5 h-3.5" }: IconProps & { open?: boolean; isGit?: boolean }) {
  const color = isGit ? "text-blue-400" : "text-zinc-400";
  if (open) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={`${className} ${color} shrink-0`} aria-hidden="true">
        <path
          d="M1.5 4.25C1.5 3.56 2.06 3 2.75 3H6.1l1.2 1.25h5.95c.69 0 1.25.56 1.25 1.25v.5H3.35c-.62 0-1.15.44-1.28 1.05L1.5 9.75V4.25Z"
          fill="currentColor"
          fillOpacity="0.35"
        />
        <path
          d="M2.25 7.25A1 1 0 0 1 3.22 6.5h10.8a.75.75 0 0 1 .73.92l-1.08 4.6a1.25 1.25 0 0 1-1.22.98H2.75A1.25 1.25 0 0 1 1.5 11.75V4.25C1.5 3.56 2.06 3 2.75 3H6.1l1.2 1.25h5.95c.69 0 1.25.56 1.25 1.25v1"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" className={`${className} ${color} shrink-0`} aria-hidden="true">
      <path
        d="M2.75 3h3.35l1.2 1.25h5.95c.69 0 1.25.56 1.25 1.25v6.25c0 .69-.56 1.25-1.25 1.25H2.75c-.69 0-1.25-.56-1.25-1.25V4.25C1.5 3.56 2.06 3 2.75 3Z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SessionKindIcon({
  command,
  title,
  hasWorktree = false,
  className = "w-3.5 h-3.5",
}: IconProps & { command?: string; title?: string; hasWorktree?: boolean }) {
  const cmd = (command ?? "").toLowerCase();
  // Only says what a terminal without an agent is for. An agent that ended must not keep its icon.
  const label = (title ?? "").toLowerCase();

  // Claude Code — warm terracotta/orange spark
  if (cmd.includes("claude")) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-300 shrink-0`} aria-hidden="true">
        <path
          d="M8 1.75v12.5M1.75 8h12.5M3.58 3.58l8.84 8.84M12.42 3.58l-8.84 8.84"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="8" cy="8" r="2.1" fill="currentColor" />
      </svg>
    );
  }

  // Codex CLI — emerald hexagon / AI node
  if (cmd.includes("codex")) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-300 shrink-0`} aria-hidden="true">
        <path
          d="M8 1.75 13.4 4.9v6.2L8 14.25 2.6 11.1V4.9L8 1.75Z"
          fill="currentColor"
          fillOpacity="0.2"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="8" r="1.75" fill="currentColor" />
      </svg>
    );
  }

  // Copilot CLI: goggles
  if (cmd.includes("copilot")) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-300 shrink-0`} aria-hidden="true">
        <path
          d="M2 8.750c0-3.300 2.300-5.500 6-5.500s6 2.200 6 5.500v1.500c0 1.300-1 2.250-2.250 2.250h-7.500C3 12.500 2 11.550 2 10.250v-1.500Z"
          fill="currentColor"
          fillOpacity="0.18"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path d="M5.900 7.750v1.750M10.100 7.750v1.750" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" />
      </svg>
    );
  }

  // omp: the pi it shows in its own prompt
  if (/(^|[\\/])omp(\.exe)?$/.test(cmd)) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-300 shrink-0`} aria-hidden="true">
        <path
          d="M2.750 5.500c.6-1.100 1.300-1.500 2.500-1.500h8M6 4v8M10.250 4v6c0 1.300.6 2 1.900 2"
          stroke="currentColor"
          strokeWidth="1.500"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Dev server / preview session
  if (label.includes("서버") || label.includes("server") || label.includes("dev")) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-300 shrink-0`} aria-hidden="true">
        <circle cx="8" cy="8" r="6" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.25" />
        <path d="M6.6 5.5 10.6 8l-4 2.5v-5Z" fill="currentColor" />
      </svg>
    );
  }

  // Isolated Git Worktree session
  if (hasWorktree) {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-300 shrink-0`} aria-hidden="true">
        <circle cx="4.5" cy="3.75" r="1.5" stroke="currentColor" strokeWidth="1.25" />
        <circle cx="11.5" cy="5.25" r="1.5" stroke="currentColor" strokeWidth="1.25" />
        <circle cx="4.5" cy="12.25" r="1.5" stroke="currentColor" strokeWidth="1.25" />
        <path d="M4.5 5.25v5.5M11.5 6.75c0 2.5-7 1.5-7 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      </svg>
    );
  }

  // Plain terminal / shell
  return (
    <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-400 shrink-0`} aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.2" />
      <path d="M4.5 6.25 6.75 8 4.5 9.75M8.25 9.75h3" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

interface FileVisual {
  glyph: ReactNode;
}

function resolveFileVisual(filename: string): FileVisual {
  const lower = filename.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";

  if (lower.startsWith(".env")) {
    return {
      glyph: (
        <>
          <rect x="4" y="7" width="8" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
          <path d="M5.75 7V5.5a2.25 2.25 0 0 1 4.5 0V7" stroke="currentColor" strokeWidth="1.2" />
        </>
      ),
    };
  }

  if (lower === "dockerfile" || lower.startsWith("docker-compose")) {
    return {
      glyph: (
        <path
          d="M2.5 8.5h11c-.2 2.4-2 4-4.7 4H6c-2.2 0-3.5-1.5-3.5-4Zm2-2h2v2h-2v-2Zm2.5 0h2v2H7v-2Zm2.5 0h2v2h-2v-2ZM7 4.2h2v2H7v-2Z"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
      ),
    };
  }

  if (lower === ".gitignore" || lower === ".gitattributes") {
    return {
      glyph: (
        <>
          <circle cx="5" cy="4.2" r="1.3" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="11" cy="5.5" r="1.3" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="5" cy="11.8" r="1.3" stroke="currentColor" strokeWidth="1.2" />
          <path d="M5 5.5v5M11 6.8c0 2-6 1.5-6 3.7" stroke="currentColor" strokeWidth="1.2" />
        </>
      ),
    };
  }

  // Code
  if (
    ["ts", "tsx", "js", "jsx", "mjs", "cjs", "rs", "py", "go", "java", "kt", "swift", "rb", "c", "cpp", "h", "sh", "zsh", "bash"].includes(ext)
  ) {
    return {
      glyph: (
        <path
          d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3M9 3.75 7 12.25"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    };
  }

  // Structured data / config
  if (["json", "yaml", "yml", "toml", "xml", "ini", "lock"].includes(ext)) {
    return {
      glyph: (
        <path
          d="M5.75 3.25c-1 0-1.5.5-1.5 1.5v1.75c0 .75-.5 1.25-1.25 1.5.75.25 1.25.75 1.25 1.5v1.75c0 1 .5 1.5 1.5 1.5M10.25 3.25c1 0 1.5.5 1.5 1.5v1.75c0 .75.5 1.25 1.25 1.5-.75.25-1.25.75-1.25 1.5v1.75c0 1-.5 1.5-1.5 1.5"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    };
  }

  // Styles & markup
  if (["css", "scss", "sass", "less", "html", "htm"].includes(ext)) {
    return {
      glyph: (
        <path
          d="M3.5 4.25h9l-.9 7.5L8 13l-3.6-1.25-.9-7.5Zm2.25 2.75h4.5m-4.2 2.25h3.9"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    };
  }

  // Images
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "icns"].includes(ext)) {
    return {
      glyph: (
        <>
          <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="5.75" cy="6.25" r="1" fill="currentColor" />
          <path d="m3.25 11.25 3-3 2.25 2 2-1.75 2.25 2.75" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ),
    };
  }

  // Markdown & docs
  if (["md", "mdx", "txt", "rst"].includes(ext)) {
    return {
      glyph: (
        <>
          <path d="M3.5 2.5h6l3 3v8a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          <path d="M5.25 7.5h5.5M5.25 10h4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </>
      ),
    };
  }

  // Default file icon
  return {
    glyph: (
      <path
        d="M3.75 2.5h5.5l3 3v8a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    ),
  };
}

export function FileTypeIcon({ filename, className = "w-3.5 h-3.5" }: IconProps & { filename: string }) {
  const { glyph } = resolveFileVisual(filename);
  return (
    <svg viewBox="0 0 16 16" fill="none" className={`${className} text-zinc-400 shrink-0`} aria-hidden="true">
      {glyph}
    </svg>
  );
}

const LINE_ICONS = {
  eye: "M1.800 8S4 3.800 8 3.800 14.200 8 14.200 8 12 12.200 8 12.200 1.800 8 1.800 8ZM8 9.800a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600Z",
  pick: "m6.500 6.500 7 2.600-3 1.300-1.300 3-2.700-6.900ZM5.500 2v1.800M2 5.500h1.800M3 3l1.300 1.300M8 3 6.700 4.300M3 8l1.300-1.300",
  arrowDown: "M8 3v10M4 9l4 4 4-4",
  arrowRight: "M3 8h10M9 4l4 4-4 4",
  arrowLeft: "M13 8H3M7 4L3 8l4 4",
  arrowUp: "M8 13V3M4 7l4-4 4 4",
  bell: "M8 2a4 4 0 0 0-4 4c0 3.6-1.5 4.7-1.5 5.5h11C13.5 10.700 12 9.600 12 6a4 4 0 0 0-4-4ZM6.600 13.800c.3.500.8.700 1.400.700s1.100-.200 1.400-.700",
  bellOff: "M5.200 3.200A4 4 0 0 1 12 6c0 1.500.300 2.600.600 3.400M4 6.200c0 3.500-1.500 4.500-1.500 5.300H11M6.600 13.800c.3.500.8.700 1.400.700s1.100-.200 1.400-.700M2 2l12 12",
  branch: "M4.500 5.500v5M4.500 5.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM4.500 13.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM11.500 6.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM11.500 6.500c0 2.500-3 2.500-5 3",
  chat: "M3.500 3h9A1.500 1.500 0 0 1 14 4.500v5a1.500 1.500 0 0 1-1.500 1.500H8l-3.500 2.700V11h-1A1.500 1.500 0 0 1 2 9.500v-5A1.500 1.500 0 0 1 3.500 3Z",
  play: "M5 3.200v9.600L12.500 8 5 3.200Z",
  stop: "M4.500 4.500h7v7h-7v-7Z",
  check: "m3 8.500 3.200 3.200L13 4.800",
  close: "m4 4 8 8M12 4l-8 8",
  copy: "M7 5.500h5A1.500 1.500 0 0 1 13.500 7v5a1.500 1.500 0 0 1-1.500 1.500H7A1.500 1.500 0 0 1 5.500 12V7A1.500 1.500 0 0 1 7 5.500ZM3.500 10.500A1 1 0 0 1 2.500 9.500V4A1.500 1.500 0 0 1 4 2.500h5.500a1 1 0 0 1 1 1",
  diff: "M8 3v6M5 6h6M5 12.500h6",
  expand: "M9.500 3H13v3.500M13 3 9 7M6.500 13H3V9.500M3 13l4-4",
  external: "M6 4h6v6M12 4 4.500 11.500",
  file: "M4 2.500h5l3 3v8H4v-11ZM6.200 8h3.600M6.200 10.500h2.600",
  flag: "M4 14V2.500M4 3h8l-2 2.700L12 8.500H4",
  folderPlus: "M14 8V6c0-.8-.7-1.500-1.500-1.500h-5L6.200 3H3.500C2.700 3 2 3.700 2 4.500v7c0 .8.7 1.500 1.500 1.500H8M12 10v4.500M9.750 12.250h4.500",
  folder: "M2 4.500C2 3.700 2.700 3 3.500 3h2.700l1.300 1.500h5c.8 0 1.500.700 1.500 1.500v5.500c0 .8-.7 1.500-1.500 1.500h-9c-.8 0-1.500-.7-1.500-1.500v-7Z",
  globe: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM2 8h12M8 2c2 1.700 2.700 3.700 2.700 6S10 12.300 8 14C6 12.300 5.300 10.300 5.300 8S6 3.700 8 2Z",
  monitor: "M3 3h10c.6 0 1 .4 1 1v6c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1V4c0-.6.4-1 1-1ZM5.500 13.500h5",
  panel: "M3.500 3h9A1.500 1.500 0 0 1 14 4.500v7a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 2 11.500v-7A1.500 1.500 0 0 1 3.500 3ZM10 3v10",
  handoff: "M2.500 4.500h5A2.500 2.500 0 0 1 10 7v5M7.200 9.500 10 12.300l2.800-2.800",
  pencil: "M10.500 3 13 5.500 6 12.500l-3 .5.5-3L10.500 3Z",
  terminal: "M3.500 3h9A1.500 1.500 0 0 1 14 4.500v7a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 2 11.500v-7A1.500 1.500 0 0 1 3.500 3ZM5 6.300 7 8 5 9.700M8.500 10h2.500",
  think: "M6.200 12.300h3.600M6.800 14h2.400M8 2.200a4 4 0 0 0-2.500 7.100c.5.4.7.9.7 1.500h3.600c0-.6.2-1.100.7-1.500A4 4 0 0 0 8 2.200Z",
  users: "M6 7.500a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400ZM2 13c0-2.200 1.800-3.700 4-3.700s4 1.500 4 3.700M10.500 3.300a2.200 2.200 0 0 1 0 4M11.800 9.600c1.300.5 2.200 1.700 2.200 3.400",
  phone: "M5.500 2h5c.6 0 1 .4 1 1v10c0 .6-.4 1-1 1h-5c-.6 0-1-.4-1-1V3c0-.6.4-1 1-1ZM7.300 12h1.400",
  trash: "M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500l.6 8.500h5.800l.6-8.500M6.800 7v3.500M9.200 7v3.500",
  pin: "M6 2.500h4M7 2.500v4L4.500 9.500h7L9 6.500v-4M8 9.500v4",
  plus: "M8 3.500v9M3.500 8h9",
  warning: "M8 2.500 14 13H2L8 2.500ZM8 6.500v3M8 11.200v.100",
  refresh: "M13 8a5 5 0 1 1-1.500-3.600M13 2.500v2.800h-2.800",
  restore: "M3 8a5 5 0 1 0 1.500-3.600M3 2.500v2.800h2.800",
  search: "M7 11.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9ZM10.500 10.500 13.500 13.500",
  sliders: "M2.500 5h6M11.500 5h2M2.500 11h2M7.500 11h6M10 6.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM6 12.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3Z",
  spark: "M9 2 3.500 9H8l-1 5 5.500-7H8l1-5Z",
  split: "M4 3h8a1.500 1.500 0 0 1 1.500 1.500v7A1.500 1.500 0 0 1 12 13H4a1.500 1.500 0 0 1-1.500-1.500v-7A1.500 1.500 0 0 1 4 3ZM8 3v10",
  splitDown: "M4 3h8a1.500 1.500 0 0 1 1.500 1.500v7A1.500 1.500 0 0 1 12 13H4a1.500 1.500 0 0 1-1.500-1.500v-7A1.500 1.500 0 0 1 4 3ZM2.500 8h11",
  swap: "M3 5.500h9.500M10 3l2.500 2.500L10 8M13 10.500H3.500M6 8l-2.500 2.500L6 13",
  window: "M6 3h6c.6 0 1 .4 1 1v6c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1V4c0-.6.4-1 1-1ZM10.500 13H4c-.6 0-1-.4-1-1V5.500",
} as const;

export type LineIconName = keyof typeof LINE_ICONS;

/** Line icons of one weight, used instead of emoji so every OS draws the same shapes. */
export function LineIcon({ name, className = "w-3.5 h-3.5" }: IconProps & { name: LineIconName }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`${className} shrink-0`}
      aria-hidden="true"
    >
      <path d={LINE_ICONS[name]} />
      {name === "panel" && <path d="M10 3h2.500A1.500 1.500 0 0 1 14 4.500v7a1.500 1.500 0 0 1-1.500 1.500H10Z" fill="currentColor" stroke="none" />}
    </svg>
  );
}

/** Each state has its own shape, so colour is never the only difference. Idle shows nothing. */
export function StatusMark({
  status,
  lang,
  unknown = false,
}: {
  status: AgentStatus;
  lang: UiLanguage;
  /** The CLI does not report what it is doing. */
  unknown?: boolean;
}) {
  if (unknown) {
    return (
      <span className="shrink-0 text-[11px] text-zinc-500">{lang === "ko" ? "상태 모름" : "No status"}</span>
    );
  }
  const label = statusLabel(lang, status);
  if (status === "idle") return null;
  if (status === "blocked") {
    return (
      <span className="shrink-0 text-[11px] font-medium text-amber-300">
        {label}
      </span>
    );
  }
  return (
    <span role="img" aria-label={label} title={label} className="shrink-0 inline-flex">
      {status === "done" ? (
        <LineIcon name="check" className="w-3.5 h-3.5 text-emerald-400" />
      ) : (
        <svg viewBox="0 0 16 16" fill="none" className="w-3.5 h-3.5 text-sky-400 animate-spin" aria-hidden="true">
          <circle cx="8" cy="8" r="5.500" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.500" />
          <path d="M8 2.500A5.500 5.500 0 0 1 13.500 8" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}
