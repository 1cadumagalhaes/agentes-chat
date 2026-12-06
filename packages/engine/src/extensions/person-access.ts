import type { Database } from "@agenteschat/db";
import type { Membership } from "../organizations";
import type { LoadedExtension } from "./store";

/**
 * What a person reaches of an installed extension's records (ADR 0275): the one place an agent working in place for
 * them reads it. Its start (the record must be theirs to read, the answer's fields theirs to see), the record its run
 * reads (only the fields they see), its finds (only tables they read, with the fields they see, never filtering or
 * searching through a hidden one) and the values shown beside its answer all ask here, so the run never knows more
 * of the extension than the person who asked. Roles a workspace gives in a package fill it in when they come; until
 * then every member reads every table and field of an installed extension, as its screens show them.
 */
export interface PersonExtensionAccess {
  readsTable(table: string): boolean;
  seesField(table: string, field: string): boolean;
}

export type PersonAccessReader = (
  db: Database,
  membership: Membership,
  ext: LoadedExtension,
) => Promise<PersonExtensionAccess>;

const EVERYTHING: PersonExtensionAccess = { readsTable: () => true, seesField: () => true };

/** The person's access to an extension's records (`PersonExtensionAccess`). */
export const personExtensionAccess: PersonAccessReader = async () => EVERYTHING;
