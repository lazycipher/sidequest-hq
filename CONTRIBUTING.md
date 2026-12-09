# Contributing

Thanks for helping. Sidequest HQ aims to stay **small, local-first and dependency-light**, so please keep that in mind when proposing features.

## Setup

```sh
npm install
npm run dev                            # build and start the board on :4747
SIDEQUEST_DB=/tmp/dev.db npm run dev   # use a scratch database
node dist/cli.js demo                  # board with sample data on :4748
npm test                               # build and run the MCP smoke test
```

## Layout

| Path | What it is |
|---|---|
| `src/db.ts` | Schema and all data access. Both the MCP server and the web server use only this module. |
| `src/mcp.ts` | MCP tool definitions (stdio) |
| `src/web.ts` | JSON API and static file server |
| `src/cli.ts` | `sidequest` command entry point |
| `src/demo.ts` | Sample data for `sidequest demo` |
| `public/index.html` | The whole UI: plain HTML, CSS and JS with no build step |

## Guidelines

- **No network calls** apart from the local web server. Sidequest never phones home.
- **Schema changes** must be additive and run automatically on startup, because users' existing databases have to keep working.
- **New MCP tools** need clear descriptions, since agents rely on them to decide when to call a tool. Prefer extending an existing tool over adding a new one.
- Keep the UI framework-free unless there's a strong reason to change that.
- Run `npm test` before opening a PR.

## Reporting bugs

Open an issue with your OS, your Node version (`node -v`), the agent or MCP client you use, and steps to reproduce.
