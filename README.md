<div align="center">

# ⚔︎ Sidequest HQ

**Mission control for all your vibe-coded side projects.**

Your coding agents keep it up to date. You just look at it.
Local. Free. One SQLite file. No account, ever.

[![npm](https://img.shields.io/npm/v/sidequest-hq?color=6ea8fe)](https://www.npmjs.com/package/sidequest-hq)
[![license](https://img.shields.io/badge/license-MIT-4ade80)](LICENSE)
[![MCP](https://img.shields.io/badge/MCP-native-c084fc)](https://modelcontextprotocol.io)
[![CI](https://github.com/lazycipher/sidequest-hq/actions/workflows/ci.yml/badge.svg)](https://github.com/lazycipher/sidequest-hq/actions/workflows/ci.yml)

```sh
npx sidequest-hq demo
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/overview-dark.png">
  <img alt="Sidequest HQ overview" src="docs/overview-light.png">
</picture>

</div>

---

## The problem

You have 7 side projects. Claude Code fixed a bug in one of them on Tuesday. Codex is halfway through a feature in another. A third has been blocked on a Stripe setting for two weeks and you forgot it exists.

Plenty of task trackers and agent orchestrators exist. They're built for teams, they live in someone's cloud, or they track one repo at a time. **Sidequest HQ is the one place that tracks all of your projects at once, and your agents do the updating.**

## What you get

- **🗺 One overview of everything:** every project's open, active and blocked counts, everything in progress or waiting on you, and a feed of what your agents did recently.
- **🤖 Agent-native via MCP:** Claude Code, Codex, Cursor or any MCP client can read the board, create tasks, move them through statuses and log progress notes. An agent passes its working directory and Sidequest works out which project it's in.
- **📝 A progress log you'll actually read:** agents leave notes like *"blocked: Safari sends HEIC, need a decoder"* so you can pick any project back up weeks later.
- **🖱 A fast web board:** drag and drop, quick-add, search, tags, priorities and full task history. It refreshes live while agents work, has light and dark themes (or follows your system), and supports keyboard shortcuts (`/` search, `n` new task, `Esc` close).
- **🔒 Local-first, for real:** everything lives in `~/.sidequest/sidequest.db`. No telemetry, no login, no server to shut down. It works on a plane.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/board-dark.png">
  <img alt="All tasks across projects" src="docs/board-light.png">
</picture>

## Quick start

Requires **Node.js 22+**.

**1. Start the board**

```sh
npx sidequest-hq --open        # http://127.0.0.1:4747
```

**2. Connect your coding agent**

<details open>
<summary><b>Claude Code</b></summary>

```sh
claude mcp add --scope user sidequest -- npx -y sidequest-hq mcp
```
</details>

<details>
<summary><b>Codex CLI</b>: <code>~/.codex/config.toml</code></summary>

```toml
[mcp_servers.sidequest]
command = "npx"
args = ["-y", "sidequest-hq", "mcp"]
```
</details>

<details>
<summary><b>Cursor, Windsurf, Claude Desktop, or any MCP client</b></summary>

```json
{
  "mcpServers": {
    "sidequest": { "command": "npx", "args": ["-y", "sidequest-hq", "mcp"] }
  }
}
```
</details>

**3. Tell your agent to use it.** Add this to your global `~/.claude/CLAUDE.md`, `AGENTS.md` or rules file:

```md
## Project tracking
Track work on the Sidequest board (MCP server `sidequest`):
- At session start, call get_project with the current working directory.
  If the project isn't registered, create it with create_project (name + path).
- Move tasks through statuses as you work (in_progress → review/done; blocked with a reason).
- Log progress, decisions and handoff context with add_note.
- Create tasks for bugs or follow-ups you notice but don't fix.
```

Then ask an agent *"what's on my plate across all my projects?"* and watch it call `get_overview`.

## How it works

```
 Claude Code ─┐                                  ┌─ web board  (sidequest web)
 Codex ───────┼── MCP (stdio) ── sidequest mcp ──┤
 Cursor ──────┘                                  └─ ~/.sidequest/sidequest.db (SQLite, WAL)
```

Each agent session starts its own small `sidequest mcp` process. All processes share one SQLite database in WAL mode, so the web board shows agent changes within seconds. No daemon is required for agents to work; the board only needs to be running when you want to look.

### The model

| Thing | What it is |
|---|---|
| **Project** | A name, a directory path and a description. Any path *inside* that directory resolves to the project, so agents just pass their cwd. |
| **Task** | A title, description, status, priority and tags. Statuses: `backlog → todo → in_progress → blocked → review → done`. Priorities: `urgent`, `high`, `medium`, `low`. Status changes are logged automatically. |
| **Note** | A timestamped entry in the progress log, attached to a task or to a whole project. |

### MCP tools

| Tool | Description |
|---|---|
| `get_overview` | Shows all projects, everything in progress, blocked or in review, and recent notes |
| `get_project` | Shows one project's open tasks by status, recently done tasks and notes |
| `list_projects` · `create_project` · `update_project` | Manage projects |
| `list_tasks` · `get_task` · `create_task` · `update_task` · `delete_task` | Manage tasks. `update_task` takes an optional `note` |
| `add_note` · `list_notes` | Write and read the progress log |

## CLI

```
sidequest [web]     Start the board            --port <n>  --host <addr>  --open
sidequest demo      Try it with sample projects (throwaway DB, port 4748)
sidequest mcp       Run the MCP server over stdio
sidequest setup     Print MCP config snippets for popular agents
```

| Env var | Default |
|---|---|
| `SIDEQUEST_DB` | `~/.sidequest/sidequest.db` |
| `SIDEQUEST_PORT` | `4747` |
| `SIDEQUEST_HOST` | `127.0.0.1` |

> **Tip:** to keep the board always on, run `npm i -g sidequest-hq` and start `sidequest` at login with launchd, systemd or a terminal tab you never close.

## FAQ

**Does my data leave my machine?** No. Nothing is sent anywhere: no analytics and no accounts. The only network traffic is your browser talking to `127.0.0.1`.

**Can I back it up or sync it?** It's a single SQLite file, so you can copy it, put it in iCloud or Dropbox, or commit a snapshot. Run `sqlite3 ~/.sidequest/sidequest.db .dump` for a plain-text export.

**Does it run my agents for me?** No, on purpose. Sidequest is the source of truth for *what's going on*. Run your agents however you like (terminal, IDE, worktrees, orchestrators) and they report back here.

**Why not GitHub Issues or Linear?** Those are great for team projects. Side projects need something with zero ceremony that covers many repos at once and works offline, and that agents can update without API tokens.

## Development

```sh
git clone https://github.com/lazycipher/sidequest-hq && cd sidequest-hq
npm install
npm run dev                     # build and start the board
SIDEQUEST_DB=/tmp/dev.db npm run dev   # use a scratch database
```

The stack is TypeScript, `better-sqlite3`, the official MCP SDK, Node's `http` module and a single dependency-free HTML page. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Roadmap

- [ ] Task dependencies and sub-tasks
- [ ] Link tasks to branches and PRs
- [ ] Import from GitHub Issues and `TODO` comments
- [ ] Optional: start an agent on a task in a git worktree

Ideas and PRs welcome. Open an issue.

## License

[MIT](LICENSE) © Himanshu Singh
