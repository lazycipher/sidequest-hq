import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as k from "./db.js";

const PORT = Number(process.env.SIDEQUEST_PORT ?? 4747);
const HOST = process.env.SIDEQUEST_HOST ?? "127.0.0.1";
const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

const send = (res: ServerResponse, code: number, data: unknown) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
};

const body = (req: IncomingMessage): Promise<any> =>
  new Promise((ok, bad) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { bad(e); } });
  });

type Handler = (m: RegExpMatchArray, url: URL, req: IncomingMessage) => unknown | Promise<unknown>;
const routes: [string, RegExp, Handler][] = [
  ["GET", /^\/api\/overview$/, () => k.overview()],
  ["GET", /^\/api\/projects$/, (_m, u) => k.listProjects(u.searchParams.get("archived") === "1")],
  ["POST", /^\/api\/projects$/, async (_m, _u, r) => k.createProject(await body(r))],
  ["PATCH", /^\/api\/projects\/(\d+)$/, async (m, _u, r) => k.updateProject(Number(m[1]), await body(r))],
  ["GET", /^\/api\/tasks$/, (_m, u) => {
    const p = u.searchParams.get("project");
    return k.listTasks({
      project_id: p ? Number(p) : undefined,
      include_done: true,
      search: u.searchParams.get("q") ?? undefined,
      tag: u.searchParams.get("tag") ?? undefined,
      limit: 2000,
    });
  }],
  ["POST", /^\/api\/tasks$/, async (_m, _u, r) => k.createTask(await body(r))],
  ["GET", /^\/api\/tasks\/(\d+)$/, (m) => k.getTask(Number(m[1]))],
  ["PATCH", /^\/api\/tasks\/(\d+)$/, async (m, _u, r) => k.updateTask(Number(m[1]), await body(r))],
  ["DELETE", /^\/api\/tasks\/(\d+)$/, (m) => { k.deleteTask(Number(m[1])); return { ok: true }; }],
  ["POST", /^\/api\/notes$/, async (_m, _u, r) => k.addNote({ author: "you", ...(await body(r)) })],
  ["GET", /^\/api\/notes$/, (_m, u) => {
    const p = u.searchParams.get("project");
    return k.listNotes({ project_id: p ? Number(p) : undefined, limit: 100 });
  }],
];

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      for (const [method, re, h] of routes) {
        const m = url.pathname.match(re);
        if (m && method === req.method) return send(res, 200, await h(m, url, req));
      }
      return send(res, 404, { error: "not found" });
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(readFileSync(join(PUBLIC, "index.html")));
  } catch (e) {
    send(res, 400, { error: e instanceof Error ? e.message : String(e) });
  }
}).on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Is Sidequest HQ already running? Try --port <n>.`);
    process.exit(1);
  }
  throw e;
}).listen(PORT, HOST, () => {
  console.log(`Sidequest HQ → http://${HOST}:${PORT}  (db: ${k.DB_PATH})`);
});
