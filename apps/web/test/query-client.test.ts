import { expect, test } from "bun:test";
import { ApiError } from "@agenteschat/client";
import { QueryObserver } from "@tanstack/react-query";
import { createQueryClient } from "@/app/query-client";

/** The 503 a native server answers while it starts (ADR 0060 §2), with a wait short enough for a test. */
const starting = () => new ApiError(503, "server_starting", "agentes.chat is starting.", undefined, 1);

async function until(holds: () => boolean, ms = 2_000) {
  const end = Date.now() + ms;
  while (!holds()) {
    if (Date.now() > end) throw new Error("never held");
    await Bun.sleep(5);
  }
}

function client() {
  const said = { unauthorized: 0, toasts: [] as string[] };
  const qc = createQueryClient({
    onUnauthorized: () => {
      said.unauthorized++;
    },
    onMutationError: (message) => {
      said.toasts.push(message);
    },
    describeError: () => "failed",
  });
  return { qc, said };
}

test("a read waits for a starting server, keeping what it showed, with no sign-out", async () => {
  const { qc, said } = client();
  qc.setQueryData(["lists"], "saved on this device");
  let up = false;
  let asked = 0;
  const read = qc.fetchQuery({
    queryKey: ["lists"],
    staleTime: 0,
    queryFn: async () => {
      asked++;
      if (!up) throw starting();
      return "from the server";
    },
  });
  await until(() => asked >= 3);
  expect(qc.getQueryData(["lists"])).toBe("saved on this device");
  up = true;
  expect(await read).toBe("from the server");
  expect(said).toEqual({ unauthorized: 0, toasts: [] });
});

test("a read that gave up on its own while the server started is read again once the server answers", async () => {
  const { qc } = client();
  let up = false;
  let asked = 0;
  const observer = new QueryObserver(qc, {
    queryKey: ["skills"],
    retry: false,
    queryFn: async () => {
      asked++;
      if (!up) throw starting();
      return "the library";
    },
  });
  const off = observer.subscribe(() => {});
  await until(() => qc.getQueryState(["skills"])?.status === "error");
  up = true;
  // Any read that lands means the server answers.
  await qc.fetchQuery({ queryKey: ["me"], queryFn: async () => "me" });
  await until(() => qc.getQueryData(["skills"]) === "the library");
  expect(asked).toBe(2);
  off();
});

test("a write turned away while the server started goes again as it was, and says nothing meanwhile", async () => {
  const { qc, said } = client();
  let tries = 0;
  const write = qc.getMutationCache().build(qc, {
    mutationFn: async (text: string) => {
      tries++;
      if (tries < 3) throw starting();
      return `sent ${text}`;
    },
  });
  expect(await write.execute("hello")).toBe("sent hello");
  expect(tries).toBe(3);
  expect(said.toasts).toEqual([]);
  // Any other failure is the write's own, at once.
  const refused = qc.getMutationCache().build(qc, {
    mutationFn: async () => {
      tries++;
      throw new ApiError(409, "conflict", "no");
    },
  });
  const before = tries;
  await refused.execute(undefined).catch(() => undefined);
  expect(tries - before).toBe(1);
  expect(said.toasts).toEqual(["failed"]);
});
