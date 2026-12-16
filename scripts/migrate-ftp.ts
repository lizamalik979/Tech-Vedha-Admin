// Moves the Tech Vedha media folder to another FTP account, in two steps.
//
// 1. With the OLD FTP details still in .env, copy every file of HOSTINGER_MEDIA_PATH (subfolders included,
//    e.g. drawing-previews/) to a local folder:
//      npm run migrate:ftp -- download ../ftp-migration-backup
//
// 2. Put the NEW FTP details and the new HOSTINGER_MEDIA_URL in .env, then upload the same files under the
//    same names and change every stored address from the old media URL to the new one:
//      npm run migrate:ftp -- upload ../ftp-migration-backup --old-url https://old-host/tech-vedha/media --dry
//      npm run migrate:ftp -- upload ../ftp-migration-backup --old-url https://old-host/tech-vedha/media
//
//    Addresses are rewritten in media_assets.url and in every page's JSON content (jmt_site_pages). The rows
//    are saved to <folder>/db-backup-<time>.json before they change. --dry uploads nothing and changes nothing.
//
// Files keep their names, so only the start of each address changes. Re-running is safe.

import "dotenv/config";
import { mkdir, readdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import prisma from "@/app/lib/config/db";
import { mediaFolder, withClient } from "@/app/lib/utils/hostingerFtp";

const [command, dirArg] = process.argv.slice(2);
const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const dryRun = process.argv.includes("--dry");
const trimSlash = (url: string) => url.trim().replace(/\/+$/, "");

async function download(dir: string) {
  const root = mediaFolder();
  let count = 0;
  await withClient(async (client) => {
    const walk = async (remote: string, local: string) => {
      await mkdir(local, { recursive: true });
      for (const entry of await client.list(remote)) {
        if (entry.name === "." || entry.name === "..") continue;
        const r = `${remote}/${entry.name}`;
        const l = path.join(local, entry.name);
        if (entry.isDirectory) await walk(r, l);
        else {
          await client.downloadTo(l, r);
          console.log(`downloaded ${path.relative(dir, l)}  (${entry.size} bytes)`);
          count++;
        }
      }
    };
    await walk(root, dir);
  });
  console.log(`\n${count} files from ${process.env.HOSTINGER_FTP_HOST}:${root} saved in ${path.resolve(dir)}`);
}

async function listLocal(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listLocal(full, base)));
    else if (!(dir === base && e.name.startsWith("db-backup-"))) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

/** Every string inside a JSON value with oldUrl replaced by newUrl. */
function rewrite(value: unknown, oldUrl: string, newUrl: string): unknown {
  if (typeof value === "string") return value.split(oldUrl).join(newUrl);
  if (Array.isArray(value)) return value.map((v) => rewrite(v, oldUrl, newUrl));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, oldUrl, newUrl)]));
  return value;
}

async function upload(dir: string) {
  const oldUrl = trimSlash(flag("--old-url") ?? "");
  const newUrl = trimSlash(process.env.HOSTINGER_MEDIA_URL ?? "");
  if (!oldUrl) throw new Error("Pass --old-url <old HOSTINGER_MEDIA_URL>");
  if (!newUrl) throw new Error("HOSTINGER_MEDIA_URL is not set in .env");
  if (oldUrl === newUrl) throw new Error("HOSTINGER_MEDIA_URL in .env is still the old URL: update .env first");

  const files = await listLocal(dir);
  if (files.length === 0) throw new Error(`No files in ${dir}. Run the download step first.`);
  const root = mediaFolder();
  console.log(`${dryRun ? "[dry] " : ""}${files.length} files → ${process.env.HOSTINGER_FTP_HOST}:${root}`);
  console.log(`${dryRun ? "[dry] " : ""}addresses ${oldUrl} → ${newUrl}\n`);

  // 1. Files, same relative paths.
  if (!dryRun) {
    await withClient(async (client) => {
      for (const rel of files) {
        const remoteDir = path.posix.join(root, path.posix.dirname(rel));
        await client.ensureDir(remoteDir); // also changes into it
        await client.uploadFrom(Readable.from(await readFile(path.join(dir, rel))), path.posix.basename(rel));
        console.log(`uploaded ${rel}`);
      }
    });
  }

  // 2. Check a few files are reachable at the new address before touching the database.
  if (!dryRun) {
    for (const rel of files.slice(0, 3)) {
      const res = await fetch(`${newUrl}/${rel}`, { method: "HEAD" });
      if (!res.ok) throw new Error(`${newUrl}/${rel} answers ${res.status}: check HOSTINGER_MEDIA_URL/PATH. Database not changed.`);
    }
    console.log("\nnew addresses answer 200");
  }

  // 3. Database.
  const assets = await prisma.mediaAsset.findMany({ where: { url: { contains: oldUrl } } });
  const pages = (await prisma.jmtSitePage.findMany()).filter((p) => JSON.stringify(p.content).includes(oldUrl));
  console.log(`\n${assets.length} media_assets rows and ${pages.length} pages (${pages.map((p) => p.key).join(", ")}) use the old address`);
  if (dryRun) return;

  const backup = path.join(dir, `db-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(backup, JSON.stringify({ oldUrl, newUrl, assets, pages }, null, 2));
  console.log(`rows saved to ${backup}`);

  await prisma.$transaction([
    ...assets.map((a) => prisma.mediaAsset.update({ where: { id: a.id }, data: { url: a.url.split(oldUrl).join(newUrl) } })),
    ...pages.map((p) =>
      prisma.jmtSitePage.update({ where: { id: p.id }, data: { content: rewrite(p.content, oldUrl, newUrl) as object } }),
    ),
  ]);
  console.log("database updated");
}

async function main() {
  if (!dirArg || !["download", "upload"].includes(command))
    throw new Error("Usage: npm run migrate:ftp -- download <folder> | upload <folder> --old-url <url> [--dry]");
  if (command === "download") await download(dirArg);
  else await upload(dirArg);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
