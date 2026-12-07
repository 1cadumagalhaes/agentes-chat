/** Empties the page's local and session storage, as a fresh browser's, keeping Storybook's own keys (same origin). */
export function forgetBrowserStorage(): void {
  for (const area of [localStorage, sessionStorage])
    for (const key of Object.keys(area)) if (!/storybook/i.test(key)) area.removeItem(key);
}
