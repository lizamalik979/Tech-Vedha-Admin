// Copies every row of the current database (DATABASE_URL in .env) into a new, empty one.
//
//   1. Create the tables in the new database:
//        DATABASE_URL="<new url>" npx prisma db push --skip-generate
//   2. Copy the rows:
//        NEW_DATABASE_URL="<new url>" npm run migrate:db -- --dry   # counts only
//        NEW_DATABASE_URL="<new url>" npm run migrate:db
//
// Refuses to write into a database that already has rows. Every row is copied with its own ids and dates,
// in one transaction with foreign-key checks off (so table order does not matter), then the row counts of
// both databases are compared. The old database is only read.

import "dotenv/config";
import { Prisma, PrismaClient } from "@prisma/client";

const dryRun = process.argv.includes("--dry");
const newUrl = process.env.NEW_DATABASE_URL;
if (!newUrl) throw new Error("Set NEW_DATABASE_URL");
if (newUrl === process.env.DATABASE_URL) throw new Error("NEW_DATABASE_URL is the same as DATABASE_URL");

const from = new PrismaClient();
const to = new PrismaClient({ datasources: { db: { url: newUrl } } });
const models = Prisma.dmmf.datamodel.models;
const delegate = (client: unknown, model: string) =>
  (client as Record<string, any>)[model.charAt(0).toLowerCase() + model.slice(1)];
/** Implicit many-to-many join tables (no model of their own). */
const joinTables = ["_PostCategories"];

async function counts(client: PrismaClient) {
  const out: Record<string, number> = {};
  for (const m of models) out[m.dbName ?? m.name] = await delegate(client, m.name).count();
  for (const t of joinTables) out[t] = Number(((await client.$queryRawUnsafe(`SELECT COUNT(*) n FROM \`${t}\``)) as any[])[0].n);
  return out;
}

async function main() {
  const before = await counts(from);
  const target = await counts(to); // also fails here if the tables were not created yet
  const busy = Object.entries(target).filter(([, n]) => n > 0);
  if (busy.length) throw new Error(`The new database already has rows: ${busy.map(([t, n]) => `${t}=${n}`).join(", ")}`);
  console.table(before);
  if (dryRun) return console.log("Dry run: nothing copied.");

  const data: Record<string, unknown[]> = {};
  for (const m of models) data[m.name] = await delegate(from, m.name).findMany();
  const joins: Record<string, any[]> = {};
  for (const t of joinTables) joins[t] = await from.$queryRawUnsafe(`SELECT A, B FROM \`${t}\``);

  await to.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 0");
      for (const m of models) {
        const rows = data[m.name];
        for (let i = 0; i < rows.length; i += 200) await delegate(tx, m.name).createMany({ data: rows.slice(i, i + 200) });
        if (rows.length) console.log(`copied ${rows.length} ${m.dbName ?? m.name}`);
      }
      for (const t of joinTables)
        for (const r of joins[t]) await tx.$executeRawUnsafe(`INSERT INTO \`${t}\` (A, B) VALUES (?, ?)`, r.A, r.B);
      await tx.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
    },
    { timeout: 120_000, maxWait: 20_000 },
  );

  const after = await counts(to);
  const wrong = Object.keys(before).filter((t) => before[t] !== after[t]);
  if (wrong.length) throw new Error(`Row counts differ for: ${wrong.map((t) => `${t} ${before[t]}→${after[t]}`).join(", ")}`);
  console.log("\nAll row counts match.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([from.$disconnect(), to.$disconnect()]));
