#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";

const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));
const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith("-") ? args[0] : "web";
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const HELP = `sidequest ${pkg.version}: mission control for all your vibe-coded side projects. Local, free, agent-native

Usage:
  sidequest [web]            Start the board (default: http://127.0.0.1:4747)
      --port <n>             Port to listen on            (env SIDEQUEST_PORT)
      --host <addr>          Interface to bind            (env SIDEQUEST_HOST)
      --open                 Open the board in your browser
  sidequest demo             Try it with sample projects (throwaway DB, port 4748)
  sidequest mcp              Run the MCP server over stdio (for your coding agent)
  sidequest setup            Print MCP config for Claude Code, Cursor, Codex & co.

Data lives in ~/.sidequest/sidequest.db (override with SIDEQUEST_DB).
`;

if (args.includes("-h") || args.includes("--help") || cmd === "help") {
  process.stdout.write(HELP);
} else if (args.includes("-v") || args.includes("--version")) {
  console.log(pkg.version);
} else if (cmd === "mcp") {
  await import("./mcp.js");
} else if (cmd === "web" || cmd === "demo") {
  if (cmd === "demo") {
    const { tmpdir } = await import("node:os");
    process.env.SIDEQUEST_DB = join(tmpdir(), "sidequest-demo.db");
    process.env.SIDEQUEST_PORT ??= "4748";
    const { seedDemo } = await import("./demo.js");
    seedDemo();
  }
  if (flag("--port")) process.env.SIDEQUEST_PORT = flag("--port");
  if (flag("--host")) process.env.SIDEQUEST_HOST = flag("--host");
  await import("./web.js");
  if (args.includes("--open")) {
    const url = `http://${process.env.SIDEQUEST_HOST ?? "127.0.0.1"}:${process.env.SIDEQUEST_PORT ?? 4747}`;
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    execFile(opener, [url], () => {});
  }
} else if (cmd === "setup") {
  process.stdout.write(`Add Sidequest HQ to your coding agent:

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
`);
} else {
  process.stderr.write(`Unknown command: ${cmd}\n\n${HELP}`);
  process.exit(1);
}
