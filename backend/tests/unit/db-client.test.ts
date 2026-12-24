import { createServer, type AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createDatabase } from "../../src/db/client.ts";

const message = (type: string, body: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeInt32BE(body.length + 4);
  return Buffer.concat([Buffer.from(type), length, body]);
};
const NOTHING = Buffer.alloc(0);
/** "Ready for the next query": I = idle, T = inside a transaction. */
const ready = (state: "I" | "T") => message("Z", Buffer.from(state));

/** Speaks just enough of the PostgreSQL protocol: every query is answered slowly and finds no rows. */
async function startServer() {
  /** The queries of each connection, in order. */
  const connections: string[][] = [];
  const seen = { mostWaiting: 0 };
  const server = createServer((socket) => {
    const queries: string[] = [];
    connections.push(queries);
    let started = false;
    let waiting = 0;
    let state: "I" | "T" = "I";
    let rest = Buffer.alloc(0);
    const begin = (text: string) => {
      queries.push(text);
      seen.mostWaiting = Math.max(seen.mostWaiting, ++waiting);
    };
    const reply = (answer: Buffer, isEnd = false) =>
      setTimeout(() => {
        if (isEnd) waiting--;
        socket.write(answer);
      }, 5);
    const done = () => {
      const command = queries.at(-1)!.trim().split(" ")[0]!.toUpperCase();
      if (command === "BEGIN") state = "T";
      if (command === "COMMIT" || command === "ROLLBACK") state = "I";
      return message("C", Buffer.from(`${command}\0`));
    };
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      rest = Buffer.concat([rest, chunk]);
      if (!started) {
        started = true;
        rest = rest.subarray(rest.readInt32BE(0));
        socket.write(Buffer.concat([message("R", Buffer.alloc(4)), ready(state)]));
      }
      while (rest.length >= 5 && rest.length >= rest.readInt32BE(1) + 1) {
        const type = String.fromCharCode(rest[0]!);
        const [first = "", second = ""] = rest.subarray(5, rest.readInt32BE(1) + 1).toString().split("\0");
        rest = rest.subarray(rest.readInt32BE(1) + 1);
        if (type === "Q") {
          begin(first); // a query without values is one message
          reply(Buffer.concat([done(), ready(state)]), true);
        } else if (type === "P") {
          begin(second);
          reply(message("1", NOTHING));
        } else if (type === "D") {
          reply(Buffer.concat([message("t", Buffer.from([0, 1, 0, 0, 0, 25])), message("n", NOTHING)])); // one text value
        } else if (type === "B") reply(message("2", NOTHING));
        else if (type === "E") reply(done());
        else if (type === "S") reply(ready(state), true);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `postgresql://test:test@127.0.0.1:${port}/test`, connections, seen, close: () => server.close() };
}

let server: Awaited<ReturnType<typeof startServer>>;
let database: ReturnType<typeof createDatabase>;
beforeEach(async () => {
  server = await startServer();
  database = createDatabase(server.url, 2);
});
afterEach(async () => {
  await database.close();
  server.close();
});
/** Queries with and without values. Only after one without values would postgres.js send the next one ahead. */
const ask = (i: number) => database.db.execute(i % 2 ? sql`select ${i}` : sql`select 1`);

it("never sends a query on a connection that still waits for an answer", async () => {
  await Promise.all(Array.from({ length: 20 }, (_, i) => ask(i)));
  expect(server.connections.flat().filter((q) => q.startsWith("select"))).not.toHaveLength(0);
  expect(server.seen.mostWaiting).toBe(1);
});

it("keeps a transaction together while other queries run", async () => {
  const transaction = (name: string) =>
    database.db.transaction(async (tx) => {
      await tx.execute(sql.raw(`insert ${name} 1`));
      await tx.execute(sql.raw(`insert ${name} 2`));
    });
  await Promise.all([ask(0), transaction("a"), ask(1), ask(2), transaction("b"), ask(3), ask(4)]);
  const all = server.connections.map((queries) => queries.map((q) => q.trim()).join("; ")).join(" | ");
  for (const name of ["a", "b"]) expect(all).toMatch(new RegExp(`begin; insert ${name} 1; insert ${name} 2; commit`));
  expect(server.seen.mostWaiting).toBe(1);
});
