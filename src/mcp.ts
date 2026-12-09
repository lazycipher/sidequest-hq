import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as k from "./db.js";

const server = new McpServer(
  { name: "sidequest", version: "0.1.0" },
  {
    instructions: `Sidequest HQ: the user's local project tracker (SQLite) covering all of their projects and side projects.
- Projects are referenced by id, name, or any absolute path inside the project's directory: pass your working directory to resolve the current project.
- At the start of work on a project, call get_project with your working directory to see open tasks and recent progress.
- Keep the board truthful: move tasks to in_progress when you start, blocked (with a note saying why) when stuck, review/done when finished.
- Log meaningful progress, decisions and discovered issues with add_note, so the user can pick up later. Create tasks for bugs or follow-ups you find but don't fix.
- Statuses: ${k.STATUSES.join(", ")}. Priorities: ${k.PRIORITIES.join(", ")}.`,
  },
);

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] });
const wrap = <A>(fn: (a: A) => unknown) => async (a: A) => { try { return json(await fn(a)); } catch (e) { return fail(e); } };

const projectRef = z.string().describe("Project id, name, or an absolute path inside the project directory (e.g. your cwd)");
const status = z.enum(k.STATUSES);
const priority = z.enum(k.PRIORITIES);

const compactTask = (t: k.Task) => ({
  id: t.id, project: t.project_name, title: t.title, status: t.status, priority: t.priority,
  tags: t.tags, updated_at: t.updated_at,
});

server.registerTool("get_overview", {
  description: "Dashboard across all projects: per-project counts, everything in progress/blocked/in review, and the latest progress notes. Use this to answer 'what's going on' / 'where was I'.",
  inputSchema: {},
}, wrap(() => {
  const o = k.overview();
  return { projects: o.projects, active_tasks: o.active.map(compactTask), recent_notes: o.recent };
}));

server.registerTool("list_projects", {
  description: "List projects with open/in-progress/blocked/done counts and last activity.",
  inputSchema: { include_archived: z.boolean().optional() },
}, wrap(({ include_archived }) => k.listProjects(include_archived)));

server.registerTool("create_project", {
  description: "Register a project. Give its directory path so agents working there resolve it automatically.",
  inputSchema: {
    name: z.string(),
    path: z.string().optional().describe("Absolute path to the project root"),
    description: z.string().optional(),
  },
}, wrap((a) => k.createProject(a)));

server.registerTool("update_project", {
  description: "Rename, re-path, describe, or archive/unarchive a project.",
  inputSchema: {
    project: projectRef, name: z.string().optional(), path: z.string().optional(),
    description: z.string().optional(), archived: z.boolean().optional(),
  },
}, wrap(({ project, ...patch }) => k.updateProject(k.requireProject(project).id, patch)));

server.registerTool("get_project", {
  description: "Project summary: details, open tasks grouped by status, and recent progress notes. Call this first when starting work in a project.",
  inputSchema: { project: projectRef, notes_limit: z.number().int().optional() },
}, wrap(({ project, notes_limit }) => {
  const p = k.requireProject(project);
  const tasks = k.listTasks({ project_id: p.id });
  const byStatus: Record<string, ReturnType<typeof compactTask>[]> = {};
  for (const s of k.STATUSES) if (s !== "done") byStatus[s] = tasks.filter((t) => t.status === s).map(compactTask);
  const recentlyDone = k.listTasks({ project_id: p.id, status: ["done"], limit: 10 }).map(compactTask);
  return { project: p, open_tasks: byStatus, recently_done: recentlyDone, recent_notes: k.listNotes({ project_id: p.id, limit: notes_limit ?? 15 }) };
}));

server.registerTool("list_tasks", {
  description: "Search/filter tasks. Excludes done tasks unless status includes 'done' or include_done is true.",
  inputSchema: {
    project: projectRef.optional(), status: z.array(status).optional(), tag: z.string().optional(),
    search: z.string().optional(), include_done: z.boolean().optional(), limit: z.number().int().optional(),
  },
}, wrap(({ project, ...f }) => k.listTasks({ ...f, project_id: project ? k.requireProject(project).id : undefined }).map(compactTask)));

server.registerTool("get_task", {
  description: "Full task details including description and its note/status history.",
  inputSchema: { id: z.number().int() },
}, wrap(({ id }) => k.getTask(id)));

server.registerTool("create_task", {
  description: "Create a task (feature, bug, chore, follow-up) in a project.",
  inputSchema: {
    project: projectRef, title: z.string(), description: z.string().optional(),
    status: status.optional().describe("Default: todo"), priority: priority.optional().describe("Default: medium"),
    tags: z.array(z.string()).optional().describe("e.g. bug, feature, tech-debt"),
  },
}, wrap(({ project, ...t }) => k.createTask({ ...t, project_id: k.requireProject(project).id })));

server.registerTool("update_task", {
  description: "Update a task's fields or move it between statuses. Status changes are logged automatically; pass `note` to explain (e.g. why blocked, what was done).",
  inputSchema: {
    id: z.number().int(), title: z.string().optional(), description: z.string().optional(),
    status: status.optional(), priority: priority.optional(), tags: z.array(z.string()).optional(),
    project: projectRef.optional().describe("Move the task to another project"),
    note: z.string().optional().describe("Progress note to attach to the task"),
  },
}, wrap(({ id, project, note, ...patch }) => {
  const t = k.updateTask(id, { ...patch, project_id: project ? k.requireProject(project).id : undefined });
  if (note) k.addNote({ project_id: t.project_id, task_id: id, body: note });
  return k.getTask(id);
}));

server.registerTool("delete_task", {
  description: "Permanently delete a task (prefer marking done for completed work).",
  inputSchema: { id: z.number().int() },
}, wrap(({ id }) => { k.deleteTask(id); return { deleted: id }; }));

server.registerTool("add_note", {
  description: "Log progress, a decision, a finding or context to a task or to a project's activity log. These notes are how the user catches up later, so be specific.",
  inputSchema: {
    body: z.string(), task_id: z.number().int().optional(),
    project: projectRef.optional().describe("Required if task_id is not given"),
    author: z.string().optional().describe("Default: agent"),
  },
}, wrap(({ body, task_id, project, author }) => {
  const project_id = task_id ? k.getTask(task_id).project_id : project ? k.requireProject(project).id : undefined;
  if (!project_id) throw new Error("Give task_id or project");
  return k.addNote({ project_id, task_id, body, author });
}));

server.registerTool("list_notes", {
  description: "Recent progress notes, across all projects or one project.",
  inputSchema: { project: projectRef.optional(), limit: z.number().int().optional() },
}, wrap(({ project, limit }) => k.listNotes({ project_id: project ? k.requireProject(project).id : undefined, limit })));

await server.connect(new StdioServerTransport());
