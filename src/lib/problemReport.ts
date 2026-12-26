/** What went wrong lately, kept in memory only. The user sees all of it before copying anything. */
const MAX = 15;
const errors: { at: Date; text: string; times: number }[] = [];

/** Names of people and folders are not needed to find a mistake in the app. */
export function hidePrivate(text: string): string {
  return text
    .replace(/(\/Users\/|\/home\/)[^\r\n"'`<>|:;,)]+/g, "$1…")
    .replace(/([A-Za-z]:\\{1,2}Users\\{1,2})[^\r\n"'`<>|:;,)]+/gi, "$1…")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s"'`<>)]+/gi, "$1…")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "…@…")
    .replace(/\b(?:sk|ghp|gho|ghs|ghu|github_pat|xox[a-z])[-_][\w-]{8,}/g, "…");
}

export function noteError(text: string): void {
  const line = hidePrivate(text).replace(/\s+/g, " ").trim().slice(0, 300);
  const last = errors[errors.length - 1];
  if (last?.text === line) {
    last.at = new Date();
    last.times += 1;
    return;
  }
  errors.push({ at: new Date(), text: line, times: 1 });
  if (errors.length > MAX) errors.shift();
}

/** Errors that nothing on the screen reported. */
export function watchErrors(): () => void {
  const onError = (e: ErrorEvent) => noteError(`window: ${e.message}`);
  const onRejection = (e: PromiseRejectionEvent) => noteError(`promise: ${String(e.reason)}`);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

export interface ReportInfo {
  os: string;
  git: string;
  clis: [name: string, version: string][];
}

export function reportText(version: string, info: ReportInfo | null): string {
  const time = (d: Date) => d.toTimeString().slice(0, 8);
  return [
    `Reynr v${version}`,
    info?.os,
    info?.git,
    ...(info?.clis.map(([name, v]) => (v.toLowerCase().includes(name) ? v : `${name} ${v}`)) ?? []),
    "",
    errors.length > 0 ? "Recent errors" : "No recent errors",
    ...errors.map((e) => `${time(e.at)} ${e.text}${e.times > 1 ? ` (x${e.times})` : ""}`),
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

/** Opens the form with only the version filled in. The rest is pasted by the user. */
export const reportUrl = (version: string): string =>
  `https://github.com/reynrhq/reynr/issues/new?template=bug.yml&version=${encodeURIComponent(`v${version}`)}`;
