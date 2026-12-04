import { afterEach, expect, test } from "bun:test";
import type { ModelRequest } from "@agenteschat/providers";
import { systemText } from "@agenteschat/providers";
import {
  CAPABILITIES_LIMIT,
  COMPUTER_TOOLS_NOTE,
  describeCapabilities,
  drainOutbox,
  forComputerBrain,
  GITHUB_GUIDANCE,
  grantScopes,
  postPersonMessage,
  setAgentScopes,
  summarizeGrants,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { ALL_GITHUB_SCOPES, fakeGithub } from "./tool-fixtures";

let f: Fixture;
afterEach(async () => {
  // Some tests don't set up a database: close each one once.
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

test("capabilities come from the granted tools, grouped, with what needs approval", () => {
  const text = describeCapabilities([
    { name: "create_artifact", description: "Save a file people can open. More text.", scope: "drive:write" },
    { name: "read_artifact", description: "Read an artifact.", scope: "drive:read" },
    { name: "github_merge_pr", description: "Merge a pull request.", scope: "github:pr.merge" },
    { name: "ask_user", description: "Ask the person.", scope: "" },
  ]);
  expect(text).toContain("You can:");
  // Names only: each tool's description is already in its schema (ADR 0043).
  expect(text).toContain("- Files (Drive): `create_artifact`, `read_artifact`");
  expect(text).not.toContain("Save a file people can open");
  expect(text).toContain("- GitHub: `github_merge_pr`");
  expect(text).toContain("Download PDF");
  expect(text).toContain("Need a person's approval (you ask, someone approves in the chat): `github_merge_pr`.");
  expect(text).toContain("write there what you found and why");
  expect(text).toContain("suggest who can");
  const none = describeCapabilities([]);
  expect(none).toContain("You only write messages in this chat");
  expect(none).not.toContain("Download PDF");
});

test("## Your means comes last, after what needs a person and the connectors not usable yet", () => {
  const text = describeCapabilities(
    [
      { name: "web_search", description: "Search the web.", scope: "" },
      { name: "github_merge_pr", description: "Merge a pull request.", scope: "github:pr.merge" },
    ],
    [{ label: "Linear", reason: "nobody connected it" }],
  );
  const means = text.indexOf("## Your means");
  expect(means).toBeGreaterThan(text.indexOf("Need a person's approval"));
  expect(means).toBeGreaterThan(text.indexOf("- Linear: nobody connected it"));
  expect(text.slice(means)).toStartWith("## Your means\n- the web: `web_search`");
  // Only the limit line follows it.
  expect(text.slice(means).split("\n").slice(2)).toEqual([CAPABILITIES_LIMIT]);
});

test("a computer brain's prompt: its own tools are allowed and the limit line counts them", () => {
  const text = describeCapabilities([{ name: "read_artifact", description: "Read an artifact.", scope: "drive:read" }]);
  expect(text).toContain("Beyond this, you can't.");
  expect(text).not.toContain(COMPUTER_TOOLS_NOTE);
  const computer = forComputerBrain(`# Org\n\n${text}`);
  expect(computer).not.toContain("Beyond this, you can't.");
  expect(computer).toContain("Beyond this list and your computer's own tools, you can't.");
  expect(computer).toContain("Use them freely to read and investigate; that needs no approval.");
  expect(computer.startsWith("# Org")).toBe(true);
});

const promptOf = (req: ModelRequest | undefined) => systemText(req?.system ?? "");

test("the run's prompt lists exactly what the agent was granted", async () => {
  const gh = fakeGithub();
  f = await setup({ artifactTools: true, toolSources: [gh.source], reply: () => ({ chunks: ["ok"] }) });
  const ask = () =>
    postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev o que você faz?",
    });

  await ask();
  await drainOutbox(f.db, f.handlers);
  let prompt = promptOf(f.provider.calls.at(-1)?.request);
  expect(prompt).toContain("`create_artifact`"); // a default scope
  expect(prompt).not.toContain("github_");

  await grantScopes(f.db, f.org.id, f.agent.id, ALL_GITHUB_SCOPES);
  await ask();
  await drainOutbox(f.db, f.handlers);
  prompt = promptOf(f.provider.calls.at(-1)?.request);
  expect(prompt).toContain("`github_merge_pr`");
  expect(prompt).toMatch(/Need a person's approval[^\n]*`github_merge_pr`/);

  await setAgentScopes(f.db, f.owner.id, f.org.id, f.agent.id, []);
  await ask();
  await drainOutbox(f.db, f.handlers);
  prompt = promptOf(f.provider.calls.at(-1)?.request);
  expect(prompt).toContain("You only write messages in this chat");
  expect(prompt).not.toContain("`create_artifact`");
});

test("summarizeGrants: built-ins by group, connections by name, '*' with every connection, denials name nothing", () => {
  const row = (scope: string, connectionLabel: string | null = null) => ({ scope, connectionLabel });
  expect(summarizeGrants([row("issues:write"), row("connector:*", "Sentry"), row("tool:x", "Linear")], [])).toBe(
    "Issues, Sentry, Linear",
  );
  expect(summarizeGrants([row("*")], ["Sentry", "GitHub"])).toBe("every tool of the organization (Sentry, GitHub)");
  expect(summarizeGrants([row("deny:sentry_list_issues", "Sentry")], ["Sentry"])).toBe("conversation only");
  expect(summarizeGrants([], [])).toBe("conversation only");
});

test("GitHub work goes through the connector and the git proxy, never the person's own gh sign-in", () => {
  expect(GITHUB_GUIDANCE).toContain("Never sign the person in to gh (gh auth login)");
  expect(GITHUB_GUIDANCE).toContain("reconnect GitHub in Connectors");
  // Said to an agent with GitHub (git through our proxy, or the connector's tools), not to one without.
  for (const [name, scope] of [
    ["git_clone", "github:git.read"],
    ["github_issue_write", "github:issues.write"],
  ] as const) {
    expect(describeCapabilities([{ name, description: "x", scope }])).toContain(GITHUB_GUIDANCE);
  }
  expect(describeCapabilities([{ name: "run_code", description: "x", scope: "sandbox:run" }])).not.toContain(
    GITHUB_GUIDANCE,
  );
});

test("the workspace's extensions the agent can't use: named, a few, and how it gets one (ADR 0275 §7)", () => {
  const asks = { name: "request_permission", description: "Ask for access.", scope: "", sensitive: true };
  const support = { name: "Support", tables: ["tickets", "messages"] };
  const text = describeCapabilities([asks], [], false, [support, { name: "Hiring", tables: [] }]);
  expect(text).toContain(
    'Workspace extensions you can\'t use yet (installed here, not given to you):\n- "Support" (tables: tickets, messages)\n- "Hiring"\n',
  );
  expect(text).toContain("ask for access with `request_permission`");
  expect(text).toContain("Never look for it in other apps, connectors or code.");
  // Asked about one, the person hears in one line who gives it and where, even when the agent can ask itself.
  const where =
    "someone who manages you can give it on your page, in Tools and access › Extensions (in Portuguese, Ferramentas e acesso › Extensões)";
  expect(text).toContain("answer in one line: it is installed here but not given to you");
  expect(text).toContain(where);
  // Before "## Your means", which only the limit line follows.
  expect(text.indexOf("Workspace extensions")).toBeLessThan(text.indexOf("## Your means"));

  // A run that can't ask (a routine's): who gives it, and where.
  const routine = describeCapabilities([{ name: "web_search", description: "x", scope: "" }], [], false, [support]);
  expect(routine).toContain("answer in one line: it is installed here but not given to you");
  expect(routine).toContain(where);
  expect(routine).not.toContain("request_permission");

  // Six at most, then how many more.
  const eight = Array.from({ length: 8 }, (_, i) => ({ name: `Extension ${i + 1}`, tables: [] }));
  const many = describeCapabilities([asks], [], false, eight);
  expect(many).toContain('- "Extension 6"\n- and 2 more\n');
  expect(many).not.toContain('"Extension 7"');
  expect(describeCapabilities([asks])).not.toContain("Workspace extensions");
});
