import { describe, expect, test } from "bun:test";
import { readPackage } from "../src/bundle";
import { issueLine } from "../src/issues";
import type { RButton, RComposer, RNode, RPage } from "../src/nodes";
import { type AgentRunRequest, AtoController } from "../src/runtime";
import { files, MANIFEST, memoryHost, SCHEMA, settle, view } from "./helpers";

/**
 * A Composer bound to a state key (`bind`, ADR 0275): it shows the state's text and types into it, so an action
 * (an agent's answer applied) can put a draft there. Sent, the words go; refused, they stay.
 */

function find<T extends RNode["type"]>(node: RNode | null, type: T): Extract<RNode, { type: T }> | null {
  if (!node) return null;
  if (node.type === type) return node as Extract<RNode, { type: T }>;
  for (const v of Object.values(node)) {
    for (const k of Array.isArray(v) ? v : [v]) {
      if (k && typeof k === "object" && "type" in k && "key" in k) {
        const hit = find(k as RNode, type);
        if (hit) return hit;
      }
    }
  }
  return null;
}

const SEND = { "data.insert": "notes", values: { title: "=value" } };

async function screen(submit: unknown, opts: { bind?: string | null; press?: unknown } = {}) {
  const composer = {
    type: "Composer",
    ...(opts.bind === null ? {} : { bind: opts.bind ?? "reply" }),
    on: { submit },
  };
  const read = readPackage(
    files({
      "extension.json": MANIFEST,
      "data/schema.json": SCHEMA,
      "views/home.json": view(
        {
          type: "Page",
          title: "x",
          actions: [{ type: "Button", label: "Draft", on: { press: opts.press ?? { set: { reply: "A draft" } } } }],
          children: [composer],
        },
        { state: { reply: "" } },
      ),
    }),
  );
  if (!read.ok) throw new Error(read.issues.map(issueLine).join("\n"));
  const m = memoryHost();
  const c = new AtoController(read.bundle, m.host, { view: "home" });
  await settle();
  const root = () => c.getSnapshot().at(-1)?.root ?? null;
  const box = () => find(root(), "Composer") as RComposer;
  const button = () => (root() as RPage).actions[0] as RButton;
  return { c, m, box, button };
}

describe("a bound Composer", () => {
  test("shows its state's text and types into it", async () => {
    const s = await screen(SEND);
    expect(s.box().value).toBe("");
    s.box().change?.("Hi Mar");
    await settle();
    expect(s.box().value).toBe("Hi Mar");
    // A set from elsewhere lands in it.
    s.button().press();
    await settle();
    expect(s.box().value).toBe("A draft");
    s.c.dispose();
  });

  test("an unbound one keeps its own text", async () => {
    const s = await screen(SEND, { bind: null });
    expect(s.box().value).toBeNull();
    expect(s.box().change).toBeNull();
    s.c.dispose();
  });

  test("sent, the words go; refused, they stay", async () => {
    const s = await screen(SEND);
    s.box().change?.("Thanks, it works now.");
    expect(await s.box().submit("Thanks, it works now.")).toBe(true);
    await settle();
    expect(s.box().value).toBe("");
    expect(s.m.writes.map((w) => w.values)).toEqual([{ title: "Thanks, it works now." }]);
    s.box().change?.("Still broken");
    s.m.failNext(new Error("refused"));
    expect(await s.box().submit("Still broken")).toBe(false);
    await settle();
    expect(s.box().value).toBe("Still broken");
    s.c.dispose();
  });

  test("words its actions changed while it sent stay: they aren't what was sent", async () => {
    const s = await screen([SEND, { set: { reply: "Next question?" } }]);
    s.box().change?.("First answer");
    expect(await s.box().submit("First answer")).toBe(true);
    await settle();
    expect(s.box().value).toBe("Next question?");
    s.c.dispose();
  });

  test("an agent's answer applied lands in it as a draft, sent only by the person", async () => {
    const press = { "agent.run": "Draft a reply", returns: "notes.title", apply: { set: { reply: "=answer" } } };
    const s = await screen(SEND, { press });
    const requests: AgentRunRequest[] = [];
    s.m.host.agentRun = async (request) => {
      requests.push(request);
      return (await request.apply?.("Hi Marta, it's fixed."))?.ok === true;
    };
    s.button().press();
    await settle();
    expect(requests).toHaveLength(1);
    expect(s.box().value).toBe("Hi Marta, it's fixed.");
    expect(s.m.writes).toEqual([]);
    s.c.dispose();
  });

  test("it binds only a key of the view's state", () => {
    const read = readPackage(
      files({
        "extension.json": MANIFEST,
        "data/schema.json": SCHEMA,
        "views/home.json": view({ type: "Composer", bind: "draft", on: { submit: SEND } }, { state: { reply: "" } }),
      }),
    );
    expect(read.ok ? [] : read.issues.map((i) => `${i.path} ${i.code}`)).toEqual(["root.bind ato.unknown_state"]);
  });
});
