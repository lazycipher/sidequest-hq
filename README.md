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

**Know where everything stands**
- **🔥 Focus levels.** Mark each project *Focus*, *Active*, *Low* or *Parked*. The overview, the sidebar and your agents all put Focus projects first; parked ones get out of the way.
- **🏷 Project tags** like `oss`, `client`, `mobile`. Filter the whole overview by tag in one click.
- **📍 "Where I left off".** Every project keeps a pinned resume card (what state it's in, the next step) that agents update at the end of each session. Open any project weeks later and you know exactly what to do.
- **⚠️ Needs attention.** Focus projects that have gone quiet, tasks stuck in progress or blocked for over a week, and overdue tasks are surfaced at the top of the overview.
- **🌿 Git status on every card**: branch, last commit, uncommitted and unpushed work, read locally from each repo.
- **🗓 This week.** A digest of what shipped, what's new and what went quiet across all projects. Great for Friday reviews and "what I built this week" posts.

**Let your agents do the bookkeeping**
- **🤖 MCP-native.** Claude Code, Codex, Cursor or any MCP client can read the board, plan tasks, log progress and record where they left off. An agent passes its working directory and Sidequest works out which project it's in.
- **🙋 Agent claims.** When an agent starts a task it claims it, and the board shows *claude-code is working on this*. If two sessions grab the same task, the second one gets a warning.

**Zero-friction capture**
- **⌨️ Terminal commands.** `sidequest add "fix login bug"` from inside any repo, `sidequest status` for a colour summary, `sidequest resume` to see where you left off.
- **🔍 Discover repos.** `sidequest scan ~/code` (or the button in the UI) finds every git repo and registers the ones you pick, descriptions included.
- **📥 Import** `TODO`/`FIXME` comments or open GitHub issues as tasks. Re-running skips what's already there.
- **⌘K command palette** to jump to any project or task and run any action from the keyboard. Plus due dates, priorities, drag and drop, and light and dark themes.

**Yours**
- **🔒 Local-first, for real.** Everything lives in `~/.sidequest/sidequest.db`. No telemetry, no login, no server to shut down. It works on a plane.
- **🚀 Always on, if you want.** `sidequest service install` starts the board at login (launchd on macOS, systemd on Linux).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/project-dark.png">
  <img alt="A project page with the where-I-left-off card, git status and the task board" src="docs/project-light.png">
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
- At session start, call get_project with the current working directory and read
  "resume" (where things were left). If the project isn't registered, create it.
- When starting a task, update_task to in_progress with agent: "<your name>".
- Log progress, decisions and findings with add_note; create tasks for bugs or
  follow-ups you notice but don't fix. Use blocked (with a reason), review and done.
- Before finishing, call set_resume with where you left off and the next step.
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
| **Project** | A name, directory path, description, **focus level** (`focus`, `active`, `low`, `parked`), tags, links and a **resume** (where you left off and the next step). Any path *inside* the directory resolves to the project, so agents just pass their cwd. |
| **Task** | A title, description, status, priority, tags, optional due date and optional agent claim. Statuses: `backlog → todo → in_progress → blocked → review → done`. Priorities: `urgent`, `high`, `medium`, `low`. Status changes are logged automatically. |
| **Note** | A timestamped entry in the progress log, attached to a task or to a whole project. |

### MCP tools

| Tool | Description |
|---|---|
| `get_overview` | Shows every project ordered by focus, what needs attention, everything in flight and recent notes. Filter by tag |
| `get_project` | Shows one project's resume, git status, attention items, open tasks, recently done tasks and notes |
| `set_resume` | Records where work left off and the next step |
| `get_digest` | Shows what was completed, created and noted over the last N days, plus quiet projects |
| `list_projects` · `create_project` · `update_project` | Manage projects, including focus, tags (`add_tags`/`remove_tags`) and links |
| `list_tasks` · `get_task` · `create_task` · `update_task` · `delete_task` | Manage tasks, with due dates, filters by focus and overdue, and an optional `note` and `agent` |
| `claim_task` · `release_task` | Say who's working on what. A conflicting claim returns a warning |
| `add_note` · `list_notes` | Write and read the progress log |
| `discover_repos` · `import_tasks` | Find unregistered git repos, and import TODO comments or GitHub issues |

## CLI

```
sidequest [web]                   Start the board          --port <n>  --host <addr>  --open
sidequest demo                    Try it with sample projects (throwaway DB, port 4748)
sidequest service install         Start the board at login (launchd / systemd); also uninstall | status

sidequest status [--all]          Focus projects, what needs attention, what's in flight
sidequest add "title"             Add a task to the current repo's project
                                  -p <project> --priority <p> --tag <t> --status <s> --due YYYY-MM-DD
sidequest note "text"             Log a note (-p <project>, -t <task id>)
sidequest resume ["left" "next"]  Show or set where you left off
sidequest focus <level>           Set the current project's focus: focus | active | low | parked
sidequest scan [dir] [-y]         Find git repos and register them
sidequest import <todos|github>   Import TODO comments or open GitHub issues

sidequest mcp                     Run the MCP server over stdio
sidequest setup                   Print MCP config snippets for popular agents
```

Commands that act on a project use `-p <name|id|path>` or the directory you're in.

| Env var | Default |
|---|---|
| `SIDEQUEST_DB` | `~/.sidequest/sidequest.db` |
| `SIDEQUEST_PORT` | `4747` |
| `SIDEQUEST_HOST` | `127.0.0.1` |

> **Tip:** for the terminal commands and the login service, install globally: `npm i -g sidequest-hq`, then `sidequest service install`.

## Upgrading

Releases follow [semver](https://semver.org). While we're on `0.x`, a minor release can change behaviour, and anything that needs action from you is listed under **Upgrading** in the [changelog](CHANGELOG.md).

Your data lives in `~/.sidequest/sidequest.db`, outside the package, so upgrading never replaces it. Schema changes are additive and applied on startup. If you want a safety net first: `cp ~/.sidequest/sidequest.db ~/.sidequest/sidequest.db.bak`.

| How you run it | Upgrade |
|---|---|
| `npx sidequest-hq` | `npx sidequest-hq@latest` |
| MCP config using `npx -y sidequest-hq mcp` | Restart your agent session. Use `sidequest-hq@latest` in the config to always track the newest release. |
| Global install | `npm i -g sidequest-hq@latest` |
| Login service | After upgrading, run `sidequest service install`. It re-registers the service and restarts the board. |
| Git checkout | `git pull && npm install && npm run build`, then restart the board |

Check what you're on with `sidequest --version`.

## FAQ

**Does my data leave my machine?** No. Nothing is sent anywhere: no analytics and no accounts. The only network traffic is your browser talking to `127.0.0.1`, plus GitHub if *you* run "import GitHub issues" (that uses your own `gh` CLI).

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
- [ ] Recurring tasks and reminders
- [ ] Optional: start an agent on a task in a git worktree

Ideas and PRs welcome. Open an issue.

## License

[MIT](LICENSE) © Himanshu Singh
