import { useCallback, useEffect, useRef, useState } from "react";
import { getGitStatus, type ChangedFile, type LargeFile } from "./tauri";

const POLL_MS = 5000;

export interface GitStatusState {
  /** Folder the list is about; null until it has been read. */
  path: string | null;
  isRepo: boolean;
  files: ChangedFile[];
  large: LargeFile[];
  error: string | null;
}

const EMPTY: GitStatusState = { path: null, isRepo: true, files: [], large: [], error: null };

/** Changed files of a folder, kept current whichever panel is open. */
export function useGitStatus(
  path: string | null,
  trigger: number,
  onRepo: (path: string, isRepo: boolean, branch: string | null) => void
) {
  const [state, setState] = useState<GitStatusState>(EMPTY);
  const onRepoRef = useRef(onRepo);
  onRepoRef.current = onRepo;
  const pathRef = useRef(path);
  pathRef.current = path;
  const runningRef = useRef<Promise<void> | null>(null);
  const againRef = useRef(false);

  const refresh = useCallback((): Promise<void> => {
    if (runningRef.current) {
      // The running check may have started before the change that asked for this one.
      againRef.current = true;
      return runningRef.current;
    }
    const run = async () => {
      do {
        againRef.current = false;
        const target = pathRef.current;
        if (!target) break;
        let next: GitStatusState;
        try {
          const summary = await getGitStatus(target);
          next = { path: target, isRepo: summary.is_repo, files: summary.files, large: summary.large ?? [], error: null };
          if (pathRef.current === target) onRepoRef.current(target, summary.is_repo, summary.branch);
        } catch (err) {
          next = { ...EMPTY, error: String(err) };
        }
        if (pathRef.current !== target) againRef.current = true;
        else setState((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      } while (againRef.current);
    };
    runningRef.current = run().finally(() => (runningRef.current = null));
    return runningRef.current;
  }, []);

  useEffect(() => setState(EMPTY), [path]);

  useEffect(() => {
    if (!path) return;
    void refresh();
    const onFocus = () => void refresh();
    const timer = setInterval(() => {
      if (document.hasFocus()) void refresh();
    }, POLL_MS);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [path, trigger, refresh]);

  return { ...state, refresh };
}

export type GitStatusApi = ReturnType<typeof useGitStatus>;
