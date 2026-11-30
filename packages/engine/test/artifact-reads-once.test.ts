import { afterEach, expect, test } from "bun:test";
import { issuedBy } from "@agenteschat/db/testing";
import {
  type ArtifactDetailView,
  addChannelMember,
  createArtifact,
  createChannel,
  getArtifact,
  NotFoundError,
  removeChannelMember,
  sameReadsThroughout,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/**
 * A page of messages reads each of its files' details (`messageCards`), mostly files of its one conversation: whether
 * the person reads there is asked once for the page (`sameReadsThroughout`), never once per file, and never kept past it.
 */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const person = (userId: string) => ({ type: "person" as const, userId });
const doc = (title: string, channelId: string) => ({
  title,
  channelId,
  content: { kind: "document" as const, markdown: `# ${title}` },
});
/** The statement that asks whether a person reads a conversation's files (`readsWhereItLives`). */
const readerChecks = (issued: string[]) => issued.filter((s) => s.includes("ti.conversation_channel_id")).length;

test("files of one conversation read together ask once whether the person reads there", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "sala", visibility: "private" });
  await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { userId: bia.id });
  const files: { id: string }[] = [];
  for (const title of ["Plano", "Pauta", "Notas"])
    files.push(await createArtifact(f.artifactDeps, person(f.owner.id), f.org.id, doc(title, room.id)));
  const readAll = async () => {
    const out: ArtifactDetailView[] = [];
    for (const file of files) out.push(await getArtifact(f.artifactDeps, person(bia.id), f.org.id, file.id));
    return out;
  };

  let apart: unknown[] = [];
  const asked = await issuedBy(async () => {
    apart = await readAll();
  });
  expect(readerChecks(asked)).toBe(3);
  let together: unknown[] = [];
  const once = await issuedBy(async () => {
    together = await sameReadsThroughout(readAll);
  });
  expect(readerChecks(once)).toBe(1);
  // The same files, as each read alone gives them.
  expect(together).toEqual(apart);
});

test("what one page asked isn't kept for the next: a person who left the conversation reads none of its files", async () => {
  f = await setup();
  const bia = await addMember(f.db, f.org.id, "member", "bia");
  const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "sala", visibility: "private" });
  await addChannelMember(f.db, f.owner.id, f.org.id, room.id, { userId: bia.id });
  const file = await createArtifact(f.artifactDeps, person(f.owner.id), f.org.id, doc("Plano", room.id));
  const read = () => sameReadsThroughout(() => getArtifact(f.artifactDeps, person(bia.id), f.org.id, file.id));
  expect((await read()).id).toBe(file.id);
  await removeChannelMember(f.db, f.owner.id, f.org.id, room.id, { userId: bia.id });
  await expect(read()).rejects.toBeInstanceOf(NotFoundError);
  // Nor is one person's answer another's, in the same page.
  const caio = await addMember(f.db, f.org.id, "member", "caio");
  await expect(
    sameReadsThroughout(async () => {
      await getArtifact(f.artifactDeps, person(f.owner.id), f.org.id, file.id);
      return getArtifact(f.artifactDeps, person(caio.id), f.org.id, file.id);
    }),
  ).rejects.toBeInstanceOf(NotFoundError);
});
