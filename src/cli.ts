#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { createInterface } from "node:readline/promises";

const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));

// ---------- args ----------
const BOOL = new Set(["--open", "--yes", "-y", "--help", "-h", "--version", "-v", "--all", "--json"]);
const ALIAS: Record<string, string> = { "-p": "--project", "-t": "--task", "-y": "--yes", "-h": "--help", "-v": "--version" };
const pos: string[] = [];
const flags: Record<string, string[]> = {};
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("-") && a.length > 1) {
      const [name0, inline] = a.split(/=(.*)/s);
      const name = ALIAS[name0] ?? name0;
      const val = BOOL.has(name0) || BOOL.has(name) ? "true" : inline ?? argv[++i] ?? "";
      (flags[name] ??= []).push(val);
    } else pos.push(a);
  }
}
const flag = (n: string) => flags[n]?.[flags[n].length - 1];
const has = (n: string) => n in flags;
const cmd = pos[0] ?? "web";

// ---------- output helpers ----------
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code: string) => (s: string | number) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = c("1"), dim = c("2"), red = c("31"), green = c("32"), yellow = c("33"), blue = c("34"), magenta = c("35"), cyan = c("36");
const die = (msg: string): never => { process.stderr.write(red("✖ ") + msg + "\n"); process.exit(1); };

const HELP = `${bold("sidequest")} ${pkg.version}: mission control for all your vibe-coded side projects

${bold("Board")}
  sidequest [web]                 Start the board (http://127.0.0.1:4747)
      --port <n> --host <addr>    Where to listen        --open   open in browser
  sidequest demo                  Try it with sample projects (throwaway DB, port 4748)
  sidequest service install       Start the board automatically at login (launchd / systemd)
  sidequest service uninstall|status

${bold("Terminal")}
  sidequest status [--all]        Focus projects, what needs attention, what's in flight
  sidequest add "title"           Add a task to the project in the current directory
      -p <project>  --priority <low|medium|high|urgent>  --tag <t>  --status <s>  --due YYYY-MM-DD
  sidequest note "text"           Log a note (-p <project>, -t <task id>)
  sidequest resume ["left off" "next step"]   Show or set where you left off
  sidequest focus <focus|active|low|parked> [-p <project>]
  sidequest scan [dir] [-y]       Find git repos and register them as projects
  sidequest import <todos|github> [-p <project>]

${bold("Agents")}
  sidequest mcp                   Run the MCP server over stdio
  sidequest setup                 Print MCP config for Claude Code, Codex, Cursor & co.

Projects resolve from -p (name, id or path) or the current directory.
Data: ~/.sidequest/sidequest.db (override with SIDEQUEST_DB).
`;

async function db() { return await import("./db.js"); }
async function currentProject(k: typeof import("./db.js")) {
  const ref = flag("--project");
  const p = ref ? k.findProject(ref) : k.findProjectByPath(process.cwd());
  if (!p) die(ref ? `No project "${ref}". Run \`sidequest status --all\` to list projects.`
    : `This directory isn't part of a registered project. Use -p <project>, or run \`sidequest scan\` to register repos.`);
  return p!;
}
const ago = (ts: string | null) => {
  if (!ts) return "";
  const s = (Date.now() - Date.parse(ts.replace(" ", "T") + (/[Z+]/.test(ts) ? "" : "Z"))) / 1000;
  return s < 3600 ? `${Math.max(1, Math.floor(s / 60))}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};

// ---------- commands ----------
async function status() {
  const k = await db();
  const o = k.overview({ include_parked: has("--all") });
  if (!o.projects.length) return console.log(`No projects yet. Run ${bold("sidequest scan ~/code")} or ${bold("sidequest web --open")}.`);
  const open = o.projects.reduce((a, p) => a + p.open_tasks, 0);
  const blocked = o.projects.reduce((a, p) => a + p.blocked, 0);
  console.log(`${bold("⚔︎ Sidequest HQ")}  ${dim(`${o.projects.length} projects · ${open} open · `)}${blocked ? red(`${blocked} blocked`) : dim("0 blocked")}\n`);
  const LABEL: Record<string, string> = { focus: magenta("🔥 FOCUS"), active: blue("ACTIVE"), low: dim("LOW FOCUS"), parked: dim("PARKED") };
  const width = Math.min(28, Math.max(...o.projects.map((p) => p.name.length)) + 2);
  for (const f of k.FOCUS) {
    const list = o.projects.filter((p) => p.focus === f);
    if (!list.length) continue;
    console.log(bold(LABEL[f]));
    for (const p of list) {
      const bits = [`${p.open_tasks} open`, p.in_progress && blue(`${p.in_progress} active`), p.blocked && red(`${p.blocked} blocked`),
        p.overdue && yellow(`${p.overdue} overdue`), dim(ago(p.last_activity))].filter(Boolean);
      console.log(`  ${p.name.padEnd(width)}${bits.join(dim(" · "))}${p.tags.length ? "  " + dim(p.tags.map((t) => "#" + t).join(" ")) : ""}`);
      if (p.next_step && f !== "parked") console.log(`  ${" ".repeat(width)}${green("→")} ${p.next_step}`);
    }
    console.log();
  }
  if (o.attention.length) {
    console.log(bold(yellow("⚠ NEEDS ATTENTION")));
    for (const a of o.attention.slice(0, 10)) console.log(`  ${yellow("•")} ${a.message}`);
    console.log();
  }
  const inflight = o.active.filter((t) => t.status !== "review");
  if (inflight.length) {
    console.log(bold("IN FLIGHT"));
    for (const t of inflight.slice(0, 12)) {
      const st = t.status === "blocked" ? red("blocked ") : blue("working ");
      console.log(`  ${st}${dim("#" + t.id)} ${t.title} ${dim("· " + t.project_name)}${t.claimed_by ? cyan(` · ${t.claimed_by}`) : ""}`);
    }
  }
}

async function add() {
  const k = await db();
  const title = pos.slice(1).join(" ").trim() || die('Usage: sidequest add "task title" [-p project]');
  const p = await currentProject(k);
  const t = k.createTask({ project_id: p.id, title, priority: flag("--priority") as any, status: flag("--status") as any,
    tags: flags["--tag"], due_date: flag("--due") });
  console.log(`${green("✓")} Added ${dim("#" + t.id)} ${bold(t.title)} to ${p.name} ${dim(`(${t.status})`)}`);
}

async function note() {
  const k = await db();
  const body = pos.slice(1).join(" ").trim() || die('Usage: sidequest note "what happened" [-p project] [-t task]');
  const taskId = flag("--task") ? Number(flag("--task")) : undefined;
  // With --task the project comes from the task; an explicit -p still has to match it.
  const project_id = !taskId || has("--project") ? (await currentProject(k)).id : undefined;
  k.addNote({ project_id, task_id: taskId, body, author: "you" });
  console.log(`${green("✓")} Noted.`);
}

async function resume() {
  const k = await db();
  const p = await currentProject(k);
  if (pos[1]) {
    k.setResume(p.id, { resume: pos[1], next_step: pos[2], author: "you" });
    return console.log(`${green("✓")} Saved where you left off on ${p.name}.`);
  }
  console.log(bold(p.name) + (p.resume_updated_at ? dim(`  updated ${ago(p.resume_updated_at)}`) : ""));
  console.log(`${dim("Left off:")} ${p.resume || dim("(nothing recorded)")}`);
  console.log(`${dim("Next:    ")} ${p.next_step ? green(p.next_step) : dim("(nothing recorded)")}`);
}

async function focus() {
  const k = await db();
  const level = pos[1] as any;
  if (!k.FOCUS.includes(level)) die(`Usage: sidequest focus <${k.FOCUS.join("|")}> [-p project]`);
  const p = await currentProject(k);
  k.updateProject(p.id, { focus: level });
  console.log(`${green("✓")} ${p.name} → ${bold(level)}`);
}

async function scan() {
  const k = await db();
  const { discoverRepos } = await import("./repo.js");
  const dir = pos[1] ?? "~";
  const repos = discoverRepos(dir).filter((r) => !r.registered);
  if (!repos.length) return console.log(`No unregistered git repos found under ${dir}.`);
  console.log(`Found ${bold(repos.length)} unregistered repo${repos.length === 1 ? "" : "s"} under ${dir}:\n`);
  repos.forEach((r, i) => console.log(`  ${dim(String(i + 1).padStart(2))}  ${bold(r.name)}  ${dim(r.path)}${r.description ? "\n      " + r.description : ""}`));
  let pick = repos;
  if (!has("--yes")) {
    if (!process.stdin.isTTY) die("Run with -y to register all of them non-interactively.");
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ans = (await rl.question(`\nRegister which? ${dim("[all / 1,3,5 / none]")} `)).trim().toLowerCase();
    rl.close();
    if (!ans || ans === "none" || ans === "n") return console.log("Nothing registered.");
    if (ans !== "all" && ans !== "a" && ans !== "y") {
      const idx = new Set(ans.split(/[\s,]+/).map(Number).filter((n) => n >= 1 && n <= repos.length));
      pick = repos.filter((_, i) => idx.has(i + 1));
    }
  }
  const taken = new Set(k.listProjects({ include_archived: true }).map((p) => p.name.toLowerCase()));
  for (const r of pick) {
    let name = r.name;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${r.name}-${n}`;
    taken.add(name.toLowerCase());
    k.createProject({ name, path: r.path, description: r.description });
    console.log(`${green("✓")} ${name}`);
  }
  console.log(`\nRegistered ${pick.length}. Set focus levels on the board, or with ${bold("sidequest focus <level> -p <name>")}.`);
}

async function importCmd() {
  const k = await db();
  const source = pos[1];
  if (source !== "todos" && source !== "github") die("Usage: sidequest import <todos|github> [-p project]");
  const { importTasks } = await import("./repo.js");
  const p = await currentProject(k);
  const r = await importTasks(p.id, source as "todos" | "github");
  console.log(`${green("✓")} ${p.name}: imported ${bold(r.created)} ${source === "github" ? "issues" : "TODOs"}${r.skipped ? dim(` (${r.skipped} skipped)`) : ""}`);
}

async function service() {
  const svc = await import("./service.js");
  const sub = pos[1] ?? "status";
  if (sub === "install") console.log(green("✓ ") + svc.install(flag("--port")));
  else if (sub === "uninstall") console.log(green("✓ ") + svc.uninstall());
  else console.log(svc.status());
}

async function web(demo = false) {
  if (demo) {
    const { tmpdir } = await import("node:os");
    process.env.SIDEQUEST_DB = join(tmpdir(), "sidequest-demo.db");
    process.env.SIDEQUEST_PORT ??= "4748";
    const { seedDemo } = await import("./demo.js");
    seedDemo();
  }
  if (flag("--port")) process.env.SIDEQUEST_PORT = flag("--port");
  if (flag("--host")) process.env.SIDEQUEST_HOST = flag("--host");
  await import("./web.js");
  if (has("--open") || demo) {
    const url = `http://${process.env.SIDEQUEST_HOST ?? "127.0.0.1"}:${process.env.SIDEQUEST_PORT ?? 4747}`;
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    execFile(opener, [url], () => {});
  }
}

const SETUP = `Add Sidequest HQ to your coding agent:

  Claude Code
    claude mcp add --scope user sidequest -- npx -y sidequest-hq mcp

  Codex CLI  (~/.codex/config.toml)
    [mcp_servers.sidequest]
    command = "npx"
    args = ["-y", "sidequest-hq", "mcp"]

  Cursor / Windsurf / Claude Desktop / any MCP client (JSON config)
    "mcpServers": {
      "sidequest": { "command": "npx", "args": ["-y", "sidequest-hq", "mcp"] }
    }

Then start the board with:  npx sidequest-hq --open
`;

try {
  if (has("--help") || cmd === "help") process.stdout.write(HELP);
  else if (has("--version")) console.log(pkg.version);
  else switch (cmd) {
    case "web": await web(); break;
    case "demo": await web(true); break;
    case "mcp": await import("./mcp.js"); break;
    case "setup": process.stdout.write(SETUP); break;
    case "status": case "st": await status(); break;
    case "add": await add(); break;
    case "note": await note(); break;
    case "resume": await resume(); break;
    case "focus": await focus(); break;
    case "scan": await scan(); break;
    case "import": await importCmd(); break;
    case "service": await service(); break;
    default: die(`Unknown command: ${cmd}\n\n${HELP}`);
  }
} catch (e) {
  die(e instanceof Error ? e.message : String(e));
}
