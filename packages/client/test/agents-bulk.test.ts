import { expect, test } from "bun:test";
import { ownerInput, sameSetups, sectorsBefore, setupsBefore } from "../src/lib/agents-bulk";

test("sectors before: each agent's sector and place, lowest places first so each lands where it was", () => {
  const groups = [
    { id: "g1", name: "Vendas", agentIds: ["a", "b", "c"] },
    { id: "g2", name: "Suporte", agentIds: ["d"] },
  ];
  expect(sectorsBefore(groups, ["c", "e", "a", "d"])).toEqual([
    { agentId: "e", groupId: null },
    { agentId: "a", groupId: "g1", index: 0 },
    { agentId: "d", groupId: "g2", index: 0 },
    { agentId: "c", groupId: "g1", index: 2 },
  ]);
});

test("Desfazer after Mudar IA: only the applied agents, one call per setup they go back to", () => {
  const api = { brain: "model" as const, model: "auto", key: null };
  const plan = { brain: "claude_code" as const, model: null, machineId: "m1", account: "x" };
  const back = setupsBefore([
    { agentId: "a", status: "applied", before: api },
    { agentId: "b", status: "same" },
    { agentId: "c", status: "applied", before: plan },
    { agentId: "d", status: "applied", before: { ...api } },
    { agentId: "e", status: "skipped", reason: "not_allowed" },
    // Only its Autonomia changed: it goes back too.
    {
      agentId: "f",
      status: "same",
      autonomy: { from: "always", to: "never" },
      before: { ...api, autonomy: "always" },
    },
  ]);
  expect(sameSetups(back)).toEqual([
    { setup: api, agentIds: ["a", "d"] },
    { setup: plan, agentIds: ["c"] },
    { setup: { ...api, autonomy: "always" }, agentIds: ["f"] },
  ]);
});

test("an owner goes as a role or as a person (nobody: null), never both", () => {
  expect(ownerInput({ agentId: "a", ownerUserId: null, ownerRoleId: "r1" })).toEqual({ ownerRoleId: "r1" });
  expect(ownerInput({ agentId: "a", ownerUserId: "u1", ownerRoleId: null })).toEqual({ ownerUserId: "u1" });
  expect(ownerInput({ agentId: "a", ownerUserId: null, ownerRoleId: null })).toEqual({ ownerUserId: null });
});
