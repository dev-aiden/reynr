/**
 * While something is dragged, the pointer must not select the text it passes. A class, because the web
 * view of macOS only knows -webkit-user-select and ignores `style.userSelect` without a word.
 */
export function selectNoText(on: boolean): void {
  document.body.classList.toggle("reynr-dragging", on);
}
