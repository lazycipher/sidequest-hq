# Changelog

## 0.3.0 - 2026-12-25

### Upgrading from 0.2.x

- **No data migration.** Your database is untouched (schema changes are additive and automatic, and there are none in this release).
- **Restart the board** if it runs as a login service, so the new server code loads: `sidequest service install` re-registers it and restarts it. The UI itself only needs a browser refresh.
- Board URLs changed from `/#p4` to `/projects/4`. Old links and bookmarks redirect automatically.
- `POST /api/notes` now accepts a `task_id` on its own, and answers `400` if `project_id` and `task_id` disagree.

### Changes

- Real URLs for every view (`/overview`, `/tasks`, `/week`, `/projects/:id`) and for open tasks (`?task=:id`), with working back and forward. Old `#p4` links redirect.
- **Where I left off** can be collapsed.
- Fixed the comment box being clipped in the task drawer once a task had some activity. It's now pinned to the bottom.
- The board no longer jumps back to the top when it refreshes itself: scroll position is kept on the dashboard, in every board column, in the sidebar and in the task drawer.
- Notes on a task take their project from the task; a conflicting project is rejected (API, MCP and CLI).

## 0.2.0 - 2026-12-09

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
