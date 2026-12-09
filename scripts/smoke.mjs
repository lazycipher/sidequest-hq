// End-to-end smoke test: drives the MCP server through the official client, then checks the web API sees the same data.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  assert.equal(tools.length, 12);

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
  const html = await (await fetch("http://127.0.0.1:4799/")).text();
  assert.ok(html.includes("Sidequest HQ"));

  console.log("✓ smoke test passed");
} finally {
  web?.kill();
  await client.close();
  rmSync(dir, { recursive: true, force: true });
}
