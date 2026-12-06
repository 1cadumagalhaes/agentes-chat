/**
 * The phone pictures' shots (.github/workflows/phone.yml, scripts/catalog/phone.ts), in the order they are taken. Add a
 * row to picture one more state of a screen. `path` is what the app opens: a real route with ids from the made-up
 * workspace; `world` is the workspace it opens in (`worlds.ts`); `route` is the route file under apps/mobile/app.
 * `sheet`: the route presents a sheet, and the walk starts the app again after it. A state that needs a tap or typing
 * cannot be pictured yet: never change a screen to reach one.
 */
export type Shot = {
  area: "Chat" | "Shell" | "Settings" | "Onboarding" | "Work" | "Agents" | "AI accounts" | "Files";
  screen: string;
  state: string;
  world: string;
  route: string;
  path: string;
  sheet?: true;
};

export const SHOTS: Shot[] = [
  {
    area: "Chat",
    screen: "Conversas",
    state: "Team workspace",
    world: "team",
    route: "(app)/(main,sheet)/(tabs)/(chats)/index.tsx",
    path: "/",
  },
];
