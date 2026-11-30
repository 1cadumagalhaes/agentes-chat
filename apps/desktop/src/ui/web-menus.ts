/**
 * The app's own screens (the popover, the app layer, the notch and the cover) are an app, not pages: a right click
 * opens none of the web view's own menus (Reload, Back, Inspect Element), except where the system's menu belongs: in a
 * field (spelling, cut, copy, paste) and over selected text (copy, look up, share). The site in the main window draws
 * its own (apps/web DesktopMenus.tsx).
 */
export function quietWebMenus(doc: Document = document): () => void {
  const onMenu = (e: MouseEvent) => {
    if (e.defaultPrevented || keepsSystemMenu(e.target, doc)) return;
    e.preventDefault();
  };
  doc.addEventListener("contextmenu", onMenu);
  return () => doc.removeEventListener("contextmenu", onMenu);
}

/** A right click in a field, or over text selected where it landed: the system's own menu stays. */
export function keepsSystemMenu(target: EventTarget | null, doc: Document = document): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const element = target as Element;
  if (element.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return true;
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed) return false;
  for (let i = 0; i < selection.rangeCount; i++) if (selection.getRangeAt(i).intersectsNode(element)) return true;
  return false;
}
