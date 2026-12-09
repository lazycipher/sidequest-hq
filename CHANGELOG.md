# Changelog

## 0.2.0

- **Focus levels** (focus, active, low, parked) and **project tags**, with tag filters and focus-first ordering everywhere.
- **Where I left off**: a pinned resume and next step per project, set by agents with `set_resume`.
- **Needs attention**: cold focus projects, tasks stuck for 7+ days, and overdue tasks.
- **Git status** per project: branch, last commit, uncommitted and unpushed work.
- **This week** digest view and the `get_digest` tool.
- **Agent claims** with conflict warnings (`claim_task`, `release_task`, `update_task` with `agent`).
- **Due dates** on tasks.
- **Terminal commands**: `status`, `add`, `note`, `resume`, `focus`, `scan`, `import`, `service`.
- **Discover repos** (CLI, UI and MCP) and **import** TODO comments or GitHub issues.
- **Login service** for macOS (launchd) and Linux (systemd).
- **⌘K command palette**, project links, and a project header with an inline focus switcher.
- The MCP server now has 18 tools.

## 0.1.0 (unreleased)

First public release.

- Web board with light and dark themes, an overview across all projects, per-project and all-tasks boards, drag and drop, quick-add, search and task history.
- MCP server with 12 tools for projects, tasks and progress notes. Projects resolve from any path inside their directory.
- `sidequest` CLI with `web`, `demo`, `mcp` and `setup` commands.
- All data in one local SQLite file (`~/.sidequest/sidequest.db`).
