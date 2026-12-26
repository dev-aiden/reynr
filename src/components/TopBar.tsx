import logoUrl from "../assets/reynr-logo.png";
import { LineIcon } from "./Icons";
import { t, tr } from "../lib/i18n";
import type { Project } from "../lib/projects";
import type { UiLanguage } from "../lib/settings";
import { shortcutLabel, shortcutText, withShortcut } from "../lib/shortcuts";
import { openExternalUrl } from "../lib/tauri";
import type { UpdateInfo } from "../lib/update";

export interface TopBarProps {
  lang: UiLanguage;
  mac: boolean;
  project: Project | null;
  updateInfo: UpdateInfo | null;
  /** A local server that a task of the project started. */
  previewUrl: string | null;
  rightOpen: boolean;
  changedCount: number;
  onUpdate: () => void;
  onPreview: () => void;
  onPalette: () => void;
  onCheckpoint: () => void;
  onTogglePanel: () => void;
}

export function TopBar({
  lang,
  mac,
  project,
  updateInfo,
  previewUrl,
  rightOpen,
  changedCount,
  onUpdate,
  onPreview,
  onPalette,
  onCheckpoint,
  onTogglePanel,
}: TopBarProps) {
  return (
    <header
      data-tauri-drag-region
      className={`h-11 shrink-0 pr-2.5 flex items-center justify-between gap-2 text-zinc-100 ${mac ? "pl-[calc(84px/var(--scale,1))]" : "pl-3"}`}
    >
      <div data-tauri-drag-region className="flex-1 flex items-center gap-2 min-w-0">
        <img src={logoUrl} alt="Reynr" className="w-6 h-6 shrink-0 pointer-events-none" />
        {!project && (
          <span data-tauri-drag-region className="text-[13px] font-semibold shrink-0">Reynr</span>
        )}
        {updateInfo && (
          <button
            type="button"
            onClick={onUpdate}
            className="px-2 py-0.5 rounded-full border border-blue-500/60 bg-blue-950/40 text-blue-300 text-[11px] hover:border-blue-400 shrink-0 transition"
            title={tr(lang, "새 버전 보기", "See the new version")}
          >
            {tr(lang, `업데이트 v${updateInfo.version}`, `Update v${updateInfo.version}`)}
          </button>
        )}
        {project && (
          <>
            <span data-tauri-drag-region className="text-[13px] font-medium text-zinc-100 truncate">
              {project.name}
            </span>
            {project.branch && (
              <span className="flex items-center gap-1 text-xs text-zinc-500 shrink-0">
                <LineIcon name="branch" className="w-3 h-3" />
                {project.branch}
              </span>
            )}
          </>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {previewUrl && (
          <div className="flex items-center h-7 rounded-lg overflow-hidden text-xs text-zinc-400">
            <button
              type="button"
              onClick={onPreview}
              className="h-full flex items-center gap-1.5 px-2.5 hover:bg-raised hover:text-zinc-100 transition"
              title={tr(lang, `앱 내 미니 프리뷰로 열기: ${previewUrl}`, `Open in the in-app preview: ${previewUrl}`)}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              <span className="font-mono">
                {previewUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void openExternalUrl(previewUrl)}
              className="h-full px-1.5 hover:bg-raised hover:text-zinc-100 transition"
              title={tr(lang, `외부 브라우저에서 열기: ${previewUrl}`, `Open in browser: ${previewUrl}`)}
            >
              <LineIcon name="external" />
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={onPalette}
          className="reynr-icon-btn"
          aria-label="Command Palette"
          title={withShortcut(shortcutLabel("palette", lang), "palette")}
        >
          <LineIcon name="search" />
          <span className="text-[11px] text-zinc-500">{shortcutText("palette")}</span>
        </button>
        {project && project.isGitRepo && (
          <button
            type="button"
            onClick={onCheckpoint}
            className="reynr-icon-btn"
            title={withShortcut(tr(lang, "지금 상태를 저장하고 기록에서 보기", "Save the current state and show it in History"), "checkpoint")}
          >
            <LineIcon name="flag" />
            <span>{t(lang, "checkpoint")}</span>
          </button>
        )}
        {/* 탐색·변경·미리보기 탭은 오른쪽 패널 위에만 둔다. 헤더에는 패널 열고 닫기 하나만. */}
        <button
          type="button"
          onClick={onTogglePanel}
          className="reynr-icon-btn"
          data-on={rightOpen}
          aria-pressed={rightOpen}
          title={withShortcut(
            rightOpen
              ? tr(lang, "오른쪽 패널 닫기", "Hide the right panel")
              : tr(lang, "오른쪽 패널 열기", "Show the right panel"),
            "panel"
          )}
        >
          <LineIcon name="panel" />
          {!rightOpen && changedCount > 0 && (
            <span className="px-1.5 rounded-full bg-zinc-800 text-zinc-200 text-[11px] font-semibold">
              {changedCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}
