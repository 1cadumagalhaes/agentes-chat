import { afterEach, describe, expect, test } from "bun:test";
import { previewExtension } from "../src";
import { installDeps, installPackage, SERVICE_HOST, servicePackage } from "./connection-fixtures";
import { editJson, pack } from "./extension-fixtures";
import { type VaultFixture, vaultSetup } from "./vault-fixtures";

/**
 * What the install review, an install's settings row and an agent's page say about a package's outside services (ADR
 * 0276 §6.8, §7.3, §7.5): where each one reaches, what it asks for, what it reads, changes and sends, which calls agents
 * may use, and who learns who is asking; and the hosts an agent reaches at each level.
 */

let v: VaultFixture;
afterEach(async () => {
  await v?.f.close();
  v = undefined as never;
});

const preview = (files: Map<string, string>, locale = "en") =>
  previewExtension(v.f.db, installDeps(v), v.ana.id, v.f.org.id, { source: { file: pack(files).base64 }, locale });

type Calls = Record<string, Record<string, unknown>>;

describe("the install review (§7.3)", () => {
  test("each service: where, what it asks for, reads, changes, sends, and the calls agents may use", async () => {
    v = await vaultSetup();
    const { connections } = await preview(servicePackage());
    expect(connections).toEqual([
      {
        name: "svc",
        label: "Service",
        host: SERVICE_HOST,
        hostSet: "package",
        under: null,
        asks: { workspace: "paste", person: null },
        password: false,
        queryKey: false,
        identity: false,
        shares: [],
        link: null,
        fallback: false,
        reads: [
          { name: "me", label: "Who am I" },
          { name: "items", label: "Items" },
          { name: "item", label: "Item" },
        ],
        // A change asks first unless the package says it doesn't.
        writes: [
          { name: "rerun", label: "Run again", sensitive: true },
          { name: "note", label: "Add a note", sensitive: false },
        ],
        // Every value it can send, once each, by its label or else its name, in the order declared.
        sends: ["owner", "q", "id", "text"],
        // The key's check isn't offered to agents.
        agents: [
          { name: "items", label: "Items", write: false, sensitive: false },
          { name: "item", label: "Item", write: false, sensitive: false },
          { name: "rerun", label: "Run again", write: true, sensitive: true },
          { name: "note", label: "Add a note", write: true, sensitive: false },
        ],
      },
    ]);
  });

  test("who learns who is asking, and which of the person's details go with it", async () => {
    v = await vaultSetup();
    const coded = await preview(
      servicePackage((svc) => {
        svc.identity = true;
      }),
    );
    expect(coded.connections[0]).toMatchObject({ identity: true, shares: [] });
    const named = await preview(
      servicePackage((svc) => {
        svc.identity = { share: ["email", "name"] };
      }),
    );
    // Said in one order whatever the package's, so the review reads the same everywhere.
    expect(named.connections[0]).toMatchObject({ identity: true, shares: ["name", "email"] });
  });

  test("in the language of who reads it, from the package's own texts", async () => {
    v = await vaultSetup();
    const files = servicePackage((svc) => {
      svc.label = { t: "svc.label" };
      const calls = svc.calls as Calls;
      (calls.items?.params as Calls).owner = { type: "text", max: 100, label: { t: "svc.owner" } };
    });
    editJson(files, "locales/en.json", (m) => {
      m["svc.label"] = "Builds service";
      m["svc.owner"] = "Owner";
    });
    editJson(files, "locales/pt-BR.json", (m) => {
      m["svc.label"] = "Serviço de builds";
      m["svc.owner"] = "Dono";
    });
    expect((await preview(files, "pt-BR")).connections[0]).toMatchObject({
      label: "Serviço de builds",
      sends: ["Dono", "q", "id", "text"],
    });
    expect((await preview(files, "en")).connections[0]).toMatchObject({
      label: "Builds service",
      sends: ["Owner", "q", "id", "text"],
    });
  });
});

describe("an install's row and an agent's page (§6.8, §7.5)", () => {
  test("its services, what each needs, and the hosts an agent reaches at each level", async () => {
    v = await vaultSetup();
    const summary = await installPackage(v, servicePackage());
    expect(summary.connections).toEqual([
      { name: "svc", label: "Service", host: SERVICE_HOST, needs: { workspace: "paste", person: null } },
    ]);
    // A read is reached at Read; a change at Read and write.
    expect(summary.agentHosts).toEqual({ read: [SERVICE_HOST], write: [SERVICE_HOST] });
  });

  test("a service whose changes aren't offered to agents is reached by reads only", async () => {
    v = await vaultSetup();
    const summary = await installPackage(
      v,
      servicePackage((svc) => {
        const calls = svc.calls as Calls;
        for (const name of ["rerun", "note"]) (calls[name] as Record<string, unknown>).agents = false;
      }),
    );
    expect(summary.agentHosts).toEqual({ read: [SERVICE_HOST], write: [] });
  });
});
