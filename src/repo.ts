// Read-only helpers that look at projects' directories: git status, repo discovery, TODO / GitHub issue import.
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import * as k from "./db.js";

const run = promisify(execFile);
const sh = async (cmd: string, args: string[], cwd: string, timeout = 4000) =>
  (await run(cmd, args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024 })).stdout.trim();

// ---------- git status ----------

export interface GitInfo {
  branch: string; last_commit_at: string | null; last_commit: string | null;
  dirty: number; ahead: number | null; behind: number | null; remote: string | null;
}

const cache = new Map<string, { at: number; info: GitInfo | null }>();

export async function gitInfo(path: string | null, maxAgeMs = 30_000): Promise<GitInfo | null> {
  if (!path || !existsSync(join(path, ".git"))) return null;
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.info;
  let info: GitInfo | null = null;
  try {
    const [branch, last, status, remote, counts] = await Promise.all([
      sh("git", ["rev-parse", "--abbrev-ref", "HEAD"], path).catch(() => "?"),
      sh("git", ["log", "-1", "--format=%cI%x09%s"], path).catch(() => ""),
      sh("git", ["status", "--porcelain"], path).catch(() => ""),
      sh("git", ["remote", "get-url", "origin"], path).catch(() => ""),
      sh("git", ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"], path).catch(() => ""),
    ]);
    const [at, ...subject] = last.split("\t");
    const [behind, ahead] = counts ? counts.split(/\s+/).map(Number) : [null, null];
    info = {
      branch, last_commit_at: at || null, last_commit: subject.join("\t") || null,
      dirty: status ? status.split("\n").length : 0, ahead, behind,
      remote: remote ? remote.replace(/^git@([^:]+):/, "https://$1/").replace(/\.git$/, "") : null,
    };
  } catch { info = null; }
  cache.set(path, { at: Date.now(), info });
  return info;
}

export async function gitForProjects(projects: { id: number; path: string | null }[]) {
  const out: Record<number, GitInfo | null> = {};
  await Promise.all(projects.map(async (p) => { out[p.id] = await gitInfo(p.path); }));
  return out;
}

// ---------- repo discovery ----------

export interface RepoCandidate { name: string; path: string; description: string; registered: boolean; project?: string }

function describe(dir: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (pkg.description) return String(pkg.description).slice(0, 160);
  } catch {}
  for (const f of ["README.md", "readme.md", "README"]) {
    try {
      const line = readFileSync(join(dir, f), "utf8").split("\n").map((l) => l.trim())
        .find((l) => l && !l.startsWith("#") && !l.startsWith("<") && !l.startsWith("[!") && !l.startsWith("![") && !l.startsWith("```") && l.length > 15);
      if (line) return line.replace(/[*_`]/g, "").slice(0, 160);
    } catch {}
  }
  return "";
}

const SKIP = new Set(["node_modules", "Library", "Applications", "Pictures", "Music", "Movies", "vendor", "dist", "build", "target", ".Trash"]);

export function discoverRepos(root: string, maxDepth = 3): RepoCandidate[] {
  const start = k.expandHome(root);
  if (!existsSync(start) || !statSync(start).isDirectory()) throw new Error(`Not a directory: ${root}`);
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (existsSync(join(dir, ".git"))) { found.push(dir); return; }
    if (depth >= maxDepth || found.length >= 300) return;
    let entries: import("node:fs").Dirent[] = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)) walk(join(dir, e.name), depth + 1);
    }
  };
  walk(start, 0);
  return found.sort().map((path) => {
    const existing = k.findProjectByPath(path);
    return { name: basename(path), path, description: describe(path), registered: !!existing && existing.path === path, project: existing?.name };
  });
}

// ---------- import ----------

export async function importTodos(projectId: number) {
  const p = k.requireProject(projectId);
  if (!p.path || !existsSync(join(p.path, ".git"))) throw new Error(`${p.name} has no git repository path set`);
  let out = "";
  try {
    out = await sh("git", ["grep", "-n", "-I", "-w", "-E", "TODO|FIXME|HACK|XXX"], p.path, 10_000);
  } catch (e: any) { if (e.code !== 1) throw e; } // exit 1 = no matches
  // De-duplicate on file + text (line numbers shift as code changes).
  const existing = new Set(k.listTasks({ project_id: p.id, include_done: true, limit: 100000 })
    .map((t) => t.description.split("\n")[0].match(/^(.+?):\d+ (.*)$/)).filter(Boolean).map((m) => `${m![1]}|${m![2]}`));
  let created = 0, skipped = 0;
  for (const line of out.split("\n").filter(Boolean).slice(0, 300)) {
    const m = line.match(/^(.+?):(\d+):.*?\b(TODO|FIXME|HACK|XXX)\b[\s:(\-\]]*(?:[\w@.-]+\)\s*:?\s*)?(.*)$/);
    if (!m) continue;
    const [, file, lineNo, kind, rest] = m;
    const title = rest.replace(/\*\/\s*$|-->\s*$/, "").trim().slice(0, 140);
    const ref = `${file}:${lineNo}`;
    if (!title || title.length < 3 || line.length > 400 || /(^|\/)(node_modules|vendor|vendors|dist|build|third_party)\/|\.min\.|\.lock$|lock\.json$/.test(file)) { skipped++; continue; }
    if (existing.has(`${file}|${title}`)) { skipped++; continue; }
    k.createTask({ project_id: p.id, title, description: `${ref} ${title}\n\nImported from a ${kind} comment.`,
      status: "backlog", priority: kind === "FIXME" ? "high" : "medium", tags: ["todo", kind.toLowerCase()] });
    existing.add(`${file}|${title}`);
    created++;
  }
  if (created) k.addNote({ project_id: p.id, author: "sidequest", body: `Imported ${created} TODO/FIXME comments as backlog tasks.` });
  return { created, skipped };
}

export async function importGithubIssues(projectId: number) {
  const p = k.requireProject(projectId);
  if (!p.path) throw new Error(`${p.name} has no path set`);
  let json: string;
  try {
    json = await sh("gh", ["issue", "list", "--state", "open", "--limit", "100", "--json", "number,title,body,url,labels"], p.path, 30_000);
  } catch (e: any) {
    throw new Error(`gh issue list failed: ${(e.stderr || e.message || "").trim().split("\n")[0]}. Is the GitHub CLI installed and logged in?`);
  }
  const issues = JSON.parse(json) as { number: number; title: string; body: string; url: string; labels: { name: string }[] }[];
  const existing = k.listTasks({ project_id: p.id, include_done: true, limit: 100000 }).map((t) => t.description);
  let created = 0, skipped = 0;
  for (const i of issues) {
    if (existing.some((d) => d.includes(i.url))) { skipped++; continue; }
    const labels = i.labels.map((l) => l.name.toLowerCase());
    k.createTask({ project_id: p.id, title: `${i.title} (#${i.number})`, description: `${i.url}\n\n${(i.body || "").slice(0, 4000)}`,
      status: "todo", priority: labels.some((l) => /urgent|critical|p0/.test(l)) ? "urgent" : labels.includes("bug") ? "high" : "medium",
      tags: ["github", ...labels.slice(0, 5)] });
    created++;
  }
  if (created) k.addNote({ project_id: p.id, author: "sidequest", body: `Imported ${created} open GitHub issues.` });
  return { created, skipped };
}

export async function importTasks(projectId: number, source: "todos" | "github") {
  return source === "github" ? importGithubIssues(projectId) : importTodos(projectId);
}
