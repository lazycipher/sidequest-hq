// End-to-end smoke test: drives the MCP server through the official client, then checks the web API sees the same data.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "sidequest-test-"));
const env = { ...process.env, SIDEQUEST_DB: join(dir, "test.db"), SIDEQUEST_PORT: "4799" };
const projectDir = join(dir, "my-app");

const client = new Client({ name: "smoke", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/cli.js", "mcp"], env }));
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
  return JSON.parse(r.content[0].text);
};

let web;
try {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 18);

  const p = await call("create_project", { name: "my-app", path: projectDir });
  const t = await call("create_task", { project: join(projectDir, "src", "deep"), title: "Fix bug", tags: ["bug"], priority: "high" });
  assert.equal(t.project_id, p.id, "project resolves from a nested path");

  await call("update_task", { id: t.id, status: "blocked", note: "waiting on API key" });
  await call("add_note", { project: "MY-APP", body: "decided on sqlite" });

  const summary = await call("get_project", { project: "my-app" });
  assert.equal(summary.open_tasks.blocked.length, 1);
  assert.equal(summary.recent_notes.length, 2, "system notes excluded from recent notes");

  const task = await call("get_task", { id: t.id });
  assert.ok(task.notes.some((n) => n.body.includes("todo → blocked")), "status change logged");

  await call("update_task", { id: t.id, status: "done" });
  assert.equal((await call("list_tasks", {})).length, 0, "done hidden by default");
  assert.ok((await call("get_task", { id: t.id })).completed_at);

  // focus levels and project tags
  const side = await call("create_project", { name: "side", focus: "parked", tags: ["OSS", "rust"] });
  assert.deepEqual(side.tags, ["oss", "rust"], "tags are normalised");
  await call("update_project", { project: "my-app", focus: "focus", add_tags: ["client"] });
  assert.deepEqual((await call("list_projects", { focus: ["focus"] })).map((p) => p.name), ["my-app"]);
  assert.deepEqual((await call("list_projects", { tag: "oss" })).map((p) => p.name), ["side"]);
  let ov = await call("get_overview", {});
  assert.equal(ov.projects.length, 1, "parked hidden from overview");
  assert.equal(ov.parked_projects, 1);
  assert.equal((await call("get_overview", { include_parked: true })).projects[0].name, "my-app", "focus sorts first");

  // resume
  await call("set_resume", { project: projectDir, where_left_off: "auth half done", next_step: "write callback handler" });
  const proj = await call("get_project", { project: "my-app" });
  assert.equal(proj.resume.next_step, "write callback handler");
  assert.ok(proj.resume.updated_at);

  // claims
  const t2 = await call("create_task", { project: "my-app", title: "Second" });
  const c1 = await call("update_task", { id: t2.id, status: "in_progress", agent: "claude-code" });
  assert.equal(c1.claimed_by, "claude-code");
  const c2 = await call("claim_task", { id: t2.id, agent: "codex" });
  assert.match(c2.warning, /claude-code/, "conflicting claim warns");
  const released = await call("update_task", { id: t2.id, status: "review" });
  assert.equal(released.claimed_by, null, "leaving in_progress releases the claim");

  // due dates and attention
  await call("create_task", { project: "my-app", title: "Late", due_date: "2020-01-01" });
  assert.equal((await call("list_tasks", { overdue: true })).length, 1);
  ov = await call("get_overview", {});
  assert.ok(ov.needs_attention.some((a) => a.kind === "overdue"));
  const bad = await client.callTool({ name: "create_task", arguments: { project: "my-app", title: "x", due_date: "tomorrow" } });
  assert.ok(bad.isError, "invalid due date rejected");

  // digest
  const dg = await call("get_digest", { days: 7 });
  assert.equal(dg.totals.completed, 1);
  assert.ok(dg.projects.some((x) => x.project.name === "my-app"));

  // discovery + TODO import on a real git repo
  const repoDir = join(dir, "code", "todo-app");
  mkdirSync(repoDir, { recursive: true });
  writeFileSync(join(repoDir, "a.js"), "// TODO: handle empty cart\nx(); // FIXME race on retry\n");
  execFileSync("git", ["init", "-q"], { cwd: repoDir });
  execFileSync("git", ["add", "."], { cwd: repoDir });
  const found = await call("discover_repos", { dir: join(dir, "code") });
  assert.deepEqual(found.map((r) => [r.name, r.registered]), [["todo-app", false]]);
  await call("create_project", { name: "todo-app", path: repoDir });
  assert.deepEqual(await call("import_tasks", { project: "todo-app", source: "todos" }), { created: 2, skipped: 0 });
  assert.deepEqual(await call("import_tasks", { project: "todo-app", source: "todos" }), { created: 0, skipped: 2 }, "re-import is idempotent");

  const err = await client.callTool({ name: "get_task", arguments: { id: 999 } });
  assert.ok(err.isError);

  // web API shares the database
  web = spawn(process.execPath, ["dist/cli.js", "web"], { env, stdio: "ignore" });
  let overview;
  for (let i = 0; i < 50 && !overview; i++) {
    try { overview = await (await fetch("http://127.0.0.1:4799/api/overview")).json(); }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  assert.equal(overview.projects[0].name, "my-app");
  assert.equal(overview.projects[0].done, 1);
  assert.ok(overview.tags.some((t) => t.tag === "client"));
  const git = await (await fetch("http://127.0.0.1:4799/api/git")).json();
  assert.ok(Object.values(git).some((g) => g && g.branch), "git info for repo projects");
  const html = await (await fetch("http://127.0.0.1:4799/")).text();
  assert.ok(html.includes("Sidequest HQ"));

  // notes take their project from the task
  const post = (path, body, method = "POST") => fetch(`http://127.0.0.1:4799/api${path}`, { method, body: JSON.stringify(body) });
  const noted = await post("/notes", { task_id: t2.id, body: "task only" });
  assert.equal(noted.status, 200);
  assert.equal((await noted.json()).project_id, p.id, "project_id derived from task_id");
  const mismatch = await post("/notes", { task_id: t2.id, project_id: side.id, body: "wrong project" });
  assert.equal(mismatch.status, 400, "conflicting project_id rejected over HTTP");
  assert.match((await mismatch.json()).error, /belongs to project/);
  assert.equal((await post("/notes", { body: "orphan" })).status, 400);
  assert.equal((await call("add_note", { task_id: t2.id, body: "mcp task only" })).project_id, p.id);
  const mcpMismatch = await client.callTool({ name: "add_note", arguments: { task_id: t2.id, project: "side", body: "x" } });
  assert.ok(mcpMismatch.isError, "conflicting project rejected over MCP");
  const cli = (...args) => execFileSync(process.execPath, ["dist/cli.js", "note", ...args], { env, stdio: "pipe" });
  cli("cli task only", "-t", String(t2.id));
  assert.throws(() => cli("x", "-t", String(t2.id), "-p", "side"), /belongs to project/);
  const moved = await post(`/tasks/${t2.id}`, { project_id: side.id, status: "todo" }, "PATCH");
  assert.equal(moved.status, 200, "changing project and status together still works");

  console.log("✓ smoke test passed");
} finally {
  web?.kill();
  await client.close();
  rmSync(dir, { recursive: true, force: true });
}
