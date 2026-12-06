import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SHOTS } from "../../apps/mobile/pictures/screens";
import { linkOf, modeOf, parseLine, shotId, shotsOf } from "./phone";
import { suiteOf } from "./suites";

const root = join(import.meta.dir, "../..");

test("a shot's id, mode and link", () => {
  expect(shotId({ area: "AI accounts", screen: "Agent profile", state: "Not found (bad id)" })).toBe(
    "phone-ai-accounts-agent-profile--not-found-bad-id",
  );
  expect(modeOf(780, 320, "dark")).toBe("dark-390");
  expect(modeOf(1080, 420, "light")).toBe("light-411");
  expect(linkOf({ path: "/", world: "team" }, "phone-x--y")).toBe("agenteschat:///?pictures=team/phone-x--y");
  expect(linkOf({ path: "/channel-members?channelId=c1", world: "team" }, "i")).toBe(
    "agenteschat:///channel-members?channelId=c1&pictures=team/i",
  );
});

test("the app's lines", () => {
  expect(parseLine("12-06 10:00 I ReactNativeJS: '[pictures] settled team/phone-a--b errors=0'")).toEqual({
    kind: "settled",
    key: "team/phone-a--b",
    errors: 0,
  });
  expect(parseLine("[pictures] stuck team/x path /sign-in")).toEqual({
    kind: "stuck",
    key: "team/x",
    text: "path /sign-in",
  });
  expect(parseLine("[pictures] api-missing machines.list")).toEqual({
    kind: "other",
    text: "api-missing machines.list",
  });
  expect(parseLine("anything else")).toBeNull();
});

describe("the list of shots", () => {
  const shots = shotsOf(SHOTS);

  test("ids are unique and every route file exists", () => {
    expect(new Set(shots.map((s) => s.id)).size).toBe(shots.length);
    for (const s of shots) expect(existsSync(join(root, "apps/mobile/app", s.route))).toBe(true);
  });

  test("a glob narrows it by id or by title", () => {
    expect(shotsOf(SHOTS, "Phone/Chat/**").length).toBeGreaterThan(0);
    expect(shotsOf(SHOTS, "phone-nothing-*")).toEqual([]);
  });
});

test("the phone suite", () => {
  expect(suiteOf("phone").context).toBe("Phone pictures");
  expect(suiteOf().name).toBe("web");
  expect(() => suiteOf("desktop")).toThrow("--suite desktop");
});

test("no store build names the made-up workspace's flag", () => {
  const workflows = join(root, ".github/workflows");
  const naming = readdirSync(workflows).filter((f) =>
    readFileSync(join(workflows, f), "utf8").includes("EXPO_PUBLIC_PICTURES"),
  );
  expect(naming.filter((f) => f !== "phone.yml")).toEqual([]);
  expect(readFileSync(join(root, "apps/mobile/eas.json"), "utf8")).not.toContain("EXPO_PUBLIC_PICTURES");
});
