export interface Project {
  id: string;
  name: string;
  path: string;
  branch: string | null;
  isGitRepo: boolean;
}

export const STORAGE_KEY = "reynr.projects.v1";
const ACTIVE_PROJECT_KEY = "reynr.activeProject.v1";

/** Extract a display folder name from either POSIX (`/a/b`) or Windows (`C:\a\b`) paths. */
export function folderNameFromPath(dirPath: string): string {
  const trimmed = dirPath.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || dirPath;
}

export function normalizePathKey(dirPath: string): string {
  return dirPath.replace(/[\\/]+$/, "").toLowerCase();
}

export function loadSavedProjects(): Project[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is { id: string; name: string; path: string } =>
          typeof item?.id === "string" &&
          typeof item?.name === "string" &&
          typeof item?.path === "string"
      )
      .map((item) => ({
        id: item.id,
        name: item.name,
        path: item.path,
        branch: null,
        isGitRepo: false,
      }));
  } catch {
    return [];
  }
}

export function saveProjects(projects: Project[]): void {
  try {
    const minimal = projects.map(({ id, name, path }) => ({ id, name, path }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(minimal));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function saveActiveProjectId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_PROJECT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}
