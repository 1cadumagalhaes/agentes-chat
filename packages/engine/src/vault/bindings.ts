/**
 * Items bound to an extension's connection (ADR 0276 §3B.2), as the Vault reads them: the binding a bound-only item's
 * seal names, and "Used by" on an item's page. The bindings themselves are made and removed by the extension's
 * credentials (`extensions/credentials.ts`); the Vault only reads them, so a new value is sealed the way the item is.
 */
import { and, type Executor, eq, inArray, isNull, schema } from "@agenteschat/db";
import type { ItemRow } from "./access";
import { type ItemBinding, type SealedItemColumns, sealItemValue } from "./seal";
import type { VaultBoundTo, VaultDeps } from "./service";

const { extensions, vaultBindings } = schema;

/** The binding row of an item, joined on the same workspace and owner (a row copied across them finds nothing). */
const sameOwner = (ownerUserId: string | null) =>
  ownerUserId ? eq(vaultBindings.ownerUserId, ownerUserId) : isNull(vaultBindings.ownerUserId);

/** The binding a bound-only item's seal names, or null when it isn't bound-only (or its binding is gone). */
export async function sealBindingOf(
  db: Executor,
  item: Pick<ItemRow, "orgId" | "id" | "ownerUserId" | "boundOnly">,
): Promise<ItemBinding | null> {
  if (!item.boundOnly) return null;
  const [row] = await db
    .select({
      extensionId: vaultBindings.extensionId,
      connection: vaultBindings.connection,
      host: vaultBindings.host,
      sendTag: vaultBindings.sendTag,
    })
    .from(vaultBindings)
    .where(and(eq(vaultBindings.orgId, item.orgId), eq(vaultBindings.itemId, item.id), sameOwner(item.ownerUserId)))
    .limit(1);
  return row ?? null;
}

/**
 * A new value for an item, sealed the way the item is kept: with its binding when it is bound-only. Every place
 * that gives an existing item a new value (its page, a key import, a request card) seals through this, so a bound
 * item never ends up with a value its calls can't open.
 */
export async function sealForItem(
  db: Executor,
  deps: Pick<VaultDeps, "keyWrapper">,
  item: Pick<ItemRow, "orgId" | "id" | "ownerUserId" | "boundOnly">,
  version: number,
  plaintext: string,
): Promise<SealedItemColumns & { boundOnly: boolean }> {
  const binding = await sealBindingOf(db, item);
  return { ...(await sealItemValue(deps, item, version, plaintext, binding)), boundOnly: binding !== null };
}

/** "Used by" for these items (or every bound item of the workspace): the extension, connection, host and health. */
export async function boundToOf(
  db: Executor,
  orgId: string,
  itemIds?: readonly string[],
): Promise<Map<string, VaultBoundTo>> {
  if (itemIds && itemIds.length === 0) return new Map();
  const rows = await db
    .select({
      itemId: vaultBindings.itemId,
      extensionId: vaultBindings.extensionId,
      extension: extensions.name,
      connection: vaultBindings.connection,
      host: vaultBindings.host,
      status: vaultBindings.status,
    })
    .from(vaultBindings)
    .innerJoin(extensions, and(eq(extensions.id, vaultBindings.extensionId), eq(extensions.orgId, orgId)))
    .where(and(eq(vaultBindings.orgId, orgId), itemIds ? inArray(vaultBindings.itemId, [...itemIds]) : undefined));
  return new Map(
    rows.map((r) => [
      r.itemId,
      {
        extensionId: r.extensionId,
        extension: r.extension,
        connection: r.connection,
        host: r.host,
        status: r.status as VaultBoundTo["status"],
      },
    ]),
  );
}
