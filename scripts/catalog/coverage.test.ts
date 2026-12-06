import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { coverage, newlyUncovered, unknownCovers } from "./coverage";

const roots: string[] = [];
function tree(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "catalog-coverage-"));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const KIT_INDEX = `export {
  Button,
  type ButtonProps,
  ButtonGroup as Group,
} from "./components/Button";
export { Dialog, DialogBody, DialogFooter, useUnsavedInDialog } from "./components/Dialog";
export { formatBytes, DEFAULT_ACCENT, Tone } from "./format";
export { type Accent, accentSky } from "@agenteschat/tokens/accent";
export { Menu } from "./components/Menu";
`;

const ROUTES = `export interface FileRoutesByFullPath {
  '/': typeof IndexRoute
  '/settings': typeof SettingsRoute
  '/$org/c/$channel': typeof ChannelRoute
}
export interface FileRoutesByTo {
  '/elsewhere': typeof X
}`;

const base = {
  "packages/ui/src/index.ts": KIT_INDEX,
  "packages/ui/src/components/Button.tsx": "",
  "packages/ui/src/components/Dialog.tsx": "",
  "packages/ui/src/components/Menu/index.tsx": "",
  "packages/ui/src/format.ts": "",
  "apps/web/src/routeTree.gen.ts": ROUTES,
  "apps/web/src/components/Rename.tsx": `import { Button, Dialog } from "@agenteschat/ui";\nexport const R = () => <Dialog open />;`,
  "apps/web/src/components/Rename.test.tsx": `import { Dialog } from "@agenteschat/ui";\n<Dialog />`,
  "apps/web/src/components/Row.tsx": `import { Menu } from "@agenteschat/ui";\nexport const R = () => <Menu>\n</Menu>;`,
  "apps/web/src/components/Local.tsx": `const Menu = () => null;\nexport const L = () => <Menu />;`,
  "apps/web/src/components/Members.tsx": `export const M = () => <MembersSheet open={true} />;`,
  "apps/web/src/components/Plain.tsx": `import { Button } from "@agenteschat/ui";\n<Button />`,
};

describe("coverage", () => {
  test("with no stories everything is uncovered", () => {
    expect(coverage(tree(base))).toEqual({
      kit: { covered: [], uncovered: ["Button", "Dialog", "DialogBody", "DialogFooter", "Group", "Menu"] },
      routes: { covered: [], uncovered: ["/", "/$org/c/$channel", "/settings"] },
      overlays: {
        covered: [],
        uncovered: [
          "apps/web/src/components/Members.tsx",
          "apps/web/src/components/Rename.tsx",
          "apps/web/src/components/Row.tsx",
        ],
      },
      desktop: { covered: [], uncovered: [] },
    });
  });

  test("component, subcomponents and covers in the stories' metas", () => {
    const root = tree({
      ...base,
      "packages/ui/stories/Dialog.stories.tsx": `const meta = {
  title: "Kit/Overlays/Dialog",
  component: Dialog,
  subcomponents: { DialogBody, DialogFooter: DialogFooter },
} satisfies Meta<typeof Dialog>;`,
      "apps/web/stories/settings/Settings.stories.tsx": `const meta = {
  title: "Web/Settings/Settings",
  parameters: { layout: "fullscreen", covers: { route: "/settings", files: ["components/Rename.tsx", "apps/web/src/components/Members.tsx"] } },
};`,
    });
    const c = coverage(root);
    expect(c.kit.covered).toEqual(["Dialog", "DialogBody", "DialogFooter"]);
    expect(c.routes).toEqual({ covered: ["/settings"], uncovered: ["/", "/$org/c/$channel"] });
    expect(c.overlays.uncovered).toEqual(["apps/web/src/components/Row.tsx"]);

    const before = coverage(tree(base));
    expect(newlyUncovered(c, before)).toEqual([]);
    const grown = { ...c, routes: { ...c.routes, uncovered: [...c.routes.uncovered, "/new"] } };
    expect(newlyUncovered(grown, c)).toEqual(["routes: /new"]);
  });
});

test("a story's covers naming a route or a file that does not exist", () => {
  const root = tree({
    ...base,
    "apps/web/stories/Rename.stories.tsx": `const meta = {
  parameters: { covers: { route: "/settings/", files: ["components/Rename.tsx", "components/Gone.tsx"] } },
};`,
  });
  expect(unknownCovers(root)).toEqual(["route: /settings/", "file: apps/web/src/components/Gone.tsx"]);
  expect(unknownCovers(tree(base))).toEqual([]);
});

const DESKTOP = {
  "apps/desktop/src/host/types.ts": `export type WindowName = "popover" | "app";
export const WINDOW_NAMES: readonly WindowName[] = ["popover", "app"];
export const LAYER_SECTIONS: readonly LayerSection[] = ["overview", "server"];
export type LayerRoute =
  | { screen: "firstRun"; mode?: "add" | "owner" }
  /** A link: read it with \`takeLink()\`. */
  | { screen: "link" };

export type LayerMode = "hidden" | "full";`,
  "apps/desktop/src/dev/first-run-start.ts": `const STARTS: readonly FirstStart[] = [\n  "welcome",\n  "done",\n];`,
  "apps/desktop/src/windows/popover/state.ts": `export type HeadLine =
  | { kind: "needs"; count: number }
  | { kind: "allSet" };

export function headLine() {
  return { kind: "elsewhere" };
}`,
  "apps/desktop/src/control/local-server.ts": `export function coverHere(
  status: LocalServerStatus,
): "starting" | "failing" | null {
  return "starting";
}`,
};

test("the desktop app's windows and states, and what its stories name", () => {
  const root = tree({
    ...base,
    ...DESKTOP,
    "apps/desktop/stories/Popover.stories.tsx": `const meta = { parameters: { covers: ["window/popover"] } };
export const AllSet = desktopWindow("window=popover", { covers: ["popover/allSet", "popover/gone"] });`,
  });
  const c = coverage(root);
  expect(c.desktop.covered).toEqual(["popover/allSet", "window/popover"]);
  expect(c.desktop.uncovered).toEqual([
    "cover/failing",
    "cover/starting",
    "first-run/done",
    "first-run/welcome",
    "layer/firstRun",
    "layer/link",
    "popover/needs",
    "settings/overview",
    "settings/server",
    "window/app",
    "window/cover",
    "window/report",
  ]);
  expect(unknownCovers(root)).toEqual(["desktop: popover/gone"]);
  // A base from before the desktop was counted: nothing to compare with.
  const { desktop: _, ...older } = c;
  expect(newlyUncovered(c, older as typeof c)).toEqual([]);
});
