/**
 * Where Conectores' screens stand. Pushed over the app's screens (from Você, an agent's page, a card in a
 * conversation), they are routes under `/connectors`. From the bar at the tabs' foot they open as a sheet with its own
 * stack inside (`app/(app)/connectors-sheet`): the same screens, pushed inside the sheet with the system's back, under
 * `/connectors-sheet`. While that sheet is up it covers everything else, so every way from one of these screens to
 * another starts inside it: they read the base here rather than each being told where it stands.
 */
let sheets = 0;

export const CONNECTORS = "/connectors";
export const CONNECTORS_SHEET = "/connectors-sheet";

/** The sheet's stack, while it is up (its layout's effect: the returned function lets go). */
export function holdConnectorsSheet(): () => void {
  sheets += 1;
  return () => {
    sheets = Math.max(0, sheets - 1);
  };
}

export const connectorsBase = (): string => (sheets > 0 ? CONNECTORS_SHEET : CONNECTORS);

/** A screen of Conectores (`""`, `"/category"`, `"/<id>"`) with its params, under the base in use. */
export function connectorsHref(path: string, params: Record<string, string | undefined> = {}, base = connectorsBase()) {
  const query = Object.entries(params)
    .filter((pair): pair is [string, string] => pair[1] !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${base}${path}${query ? `?${query}` : ""}`;
}
