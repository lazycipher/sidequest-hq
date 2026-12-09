import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as k from "./db.js";
import * as repo from "./repo.js";

const server = new McpServer(
  { name: "sidequest", version: "0.2.0" },
  {
    instructions: `Sidequest HQ: the user's local tracker covering all of their projects and side projects.
- Projects are referenced by id, name, or any absolute path inside the project's directory: pass your working directory to resolve the current project.
- Each project has a focus level (focus > active > low > parked) and tags (e.g. oss, client). Prioritise focus projects when the user asks what to work on.
- START of a session: call get_project with your working directory. Read "resume" (where work left off and the next step) before doing anything else. If the project isn't registered, offer to create_project with its path.
- When you START a task: update_task with status "in_progress" and agent set to your name (e.g. "claude-code"). If the response contains a warning that another agent claimed it, tell the user.
- While working: log meaningful progress, decisions and findings with add_note. Create tasks for bugs or follow-ups you notice but don't fix. Use blocked (with a note saying why), review and done to keep the board truthful.
- END of a session, or when the user wraps up: call set_resume with where things were left and the concrete next step.
- Statuses: ${k.STATUSES.join(", ")}. Priorities: ${k.PRIORITIES.join(", ")}. Focus levels: ${k.FOCUS.join(", ")}.`,
  },
);

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }] });
const wrap = <A>(fn: (a: A) => unknown) => async (a: A) => { try { return json(await fn(a)); } catch (e) { return fail(e); } };

const projectRef = z.string().describe("Project id, name, or an absolute path inside the project directory (e.g. your cwd)");
const status = z.enum(k.STATUSES);
const priority = z.enum(k.PRIORITIES);
const focus = z.enum(k.FOCUS);
const dueDate = z.string().nullable().optional().describe("YYYY-MM-DD, or null to clear");
const agent = z.string().optional().describe("Your agent name, e.g. claude-code or codex. Claims the task when moving it to in_progress.");
const links = z.array(z.union([z.string(), z.object({ label: z.string(), url: z.string() })])).optional()
  .describe('Links like "Live https://app.example.com" or {label, url}. Replaces existing links.');
const pid = (ref?: string) => (ref ? k.requireProject(ref).id : undefined);

const compactTask = (t: k.Task) => ({
  id: t.id, project: t.project_name, title: t.title, status: t.status, priority: t.priority, tags: t.tags,
  ...(t.due_date ? { due_date: t.due_date } : {}), ...(t.claimed_by ? { claimed_by: t.claimed_by } : {}), updated_at: t.updated_at,
});
const compactProject = (p: k.ProjectWithStats) => ({
  id: p.id, name: p.name, focus: p.focus, tags: p.tags, path: p.path, description: p.description,
  open_tasks: p.open_tasks, in_progress: p.in_progress, blocked: p.blocked, done: p.done, overdue: p.overdue,
  idle_days: p.idle_days, ...(p.next_step ? { next_step: p.next_step } : {}),
});

// ---------- overview ----------

server.registerTool("get_overview", {
  description: "Dashboard across all projects, ordered by focus: per-project counts and next steps, things needing attention (cold projects, stuck and overdue tasks), everything in progress/blocked/in review, and the latest progress notes. Parked projects are hidden unless include_parked. Use for 'what's going on', 'where was I' and 'what should I work on'.",
  inputSchema: { tag: z.string().optional().describe("Only projects with this tag"), include_parked: z.boolean().optional() },
}, wrap(({ tag, include_parked }) => {
  const o = k.overview({ tag, include_parked });
  return { projects: o.projects.map(compactProject), needs_attention: o.attention, active_tasks: o.active.map(compactTask),
    recent_notes: o.recent.map((n) => ({ project: n.project_name, task: n.task_title, author: n.author, body: n.body, at: n.created_at })),
    parked_projects: o.parked_count };
}));

server.registerTool("get_digest", {
  description: "What happened over the last N days (default 7), per project: tasks completed, tasks created and progress notes, plus quiet projects with no activity. Good for weekly reviews and 'what did I ship'.",
  inputSchema: { days: z.number().int().optional(), project: projectRef.optional() },
}, wrap(({ days, project }) => k.digest(days ?? 7, pid(project))));

// ---------- projects ----------

server.registerTool("list_projects", {
  description: "List projects with focus, tags, task counts and idle days, ordered by focus then recent activity.",
  inputSchema: {
    focus: z.array(focus).optional(), tag: z.string().optional(),
    include_parked: z.boolean().optional().describe("Default true"), include_archived: z.boolean().optional(),
  },
}, wrap((f) => k.listProjects(f).map(compactProject)));

server.registerTool("create_project", {
  description: "Register a project. Give its directory path so agents working there resolve it automatically.",
  inputSchema: {
    name: z.string(), path: z.string().optional().describe("Absolute path to the project root"), description: z.string().optional(),
    focus: focus.optional().describe("Default: active"), tags: z.array(z.string()).optional(), links,
  },
}, wrap((a) => k.createProject(a)));

server.registerTool("update_project", {
  description: "Change a project's name, path, description, focus level, tags or links, or archive it. E.g. 'mark pixel-pets as parked', 'tag this oss'.",
  inputSchema: {
    project: projectRef, name: z.string().optional(), path: z.string().optional(), description: z.string().optional(),
    focus: focus.optional(), tags: z.array(z.string()).optional().describe("Replaces existing tags"),
    add_tags: z.array(z.string()).optional(), remove_tags: z.array(z.string()).optional(), links, archived: z.boolean().optional(),
  },
}, wrap(({ project, add_tags, remove_tags, ...patch }) => {
  const p = k.requireProject(project);
  let tags = patch.tags ?? (add_tags || remove_tags ? [...p.tags] : undefined);
  if (tags && add_tags) tags.push(...add_tags);
  if (tags && remove_tags) tags = tags.filter((t) => !remove_tags.map((r) => r.toLowerCase()).includes(t));
  return k.updateProject(p.id, { ...patch, tags });
}));

server.registerTool("get_project", {
  description: "Everything about one project: details, resume (where work left off and the next step), git status, things needing attention, open tasks grouped by status, recently done tasks and recent notes. Call this first when starting work in a project.",
  inputSchema: { project: projectRef, notes_limit: z.number().int().optional() },
}, wrap(async ({ project, notes_limit }) => {
  const p = k.requireProject(project);
  const tasks = k.listTasks({ project_id: p.id });
  const open: Record<string, ReturnType<typeof compactTask>[]> = {};
  for (const s of k.STATUSES) if (s !== "done") open[s] = tasks.filter((t) => t.status === s).map(compactTask);
  return {
    project: { id: p.id, name: p.name, path: p.path, description: p.description, focus: p.focus, tags: p.tags, links: p.links },
    resume: { where_left_off: p.resume || null, next_step: p.next_step || null, updated_at: p.resume_updated_at },
    git: await repo.gitInfo(p.path),
    needs_attention: k.attention(p.id),
    open_tasks: open,
    recently_done: k.listTasks({ project_id: p.id, status: ["done"], limit: 10 }).map(compactTask),
    recent_notes: k.listNotes({ project_id: p.id, limit: notes_limit ?? 15 }),
  };
}));

server.registerTool("set_resume", {
  description: "Record where work on a project left off and the concrete next step, so the user (or the next agent) can pick it up instantly. Call at the end of every work session.",
  inputSchema: {
    project: projectRef, where_left_off: z.string().describe("What state things are in right now"),
    next_step: z.string().describe("The single most useful next action"), author: z.string().optional(),
  },
}, wrap(({ project, where_left_off, next_step, author }) => {
  const p = k.setResume(k.requireProject(project).id, { resume: where_left_off, next_step, author });
  return { project: p.name, where_left_off: p.resume, next_step: p.next_step };
}));

server.registerTool("discover_repos", {
  description: "Find git repositories under a directory (default ~/) and report which are not yet registered as projects, with a suggested description. Use to onboard many projects at once; then create_project for the ones the user wants.",
  inputSchema: { dir: z.string().optional(), depth: z.number().int().optional().describe("Default 3") },
}, wrap(({ dir, depth }) => repo.discoverRepos(dir ?? "~", depth ?? 3)));

server.registerTool("import_tasks", {
  description: "Import tasks into a project: 'todos' turns TODO/FIXME comments in the repo into backlog tasks; 'github' imports open GitHub issues via the gh CLI. Re-running skips items already imported.",
  inputSchema: { project: projectRef, source: z.enum(["todos", "github"]) },
}, wrap(({ project, source }) => repo.importTasks(k.requireProject(project).id, source)));

// ---------- tasks ----------

server.registerTool("list_tasks", {
  description: "Search/filter tasks. Excludes done tasks unless status includes 'done' or include_done is true.",
  inputSchema: {
    project: projectRef.optional(), status: z.array(status).optional(), tag: z.string().optional(), search: z.string().optional(),
    focus: z.array(focus).optional().describe("Only tasks in projects with these focus levels"),
    overdue: z.boolean().optional(), include_done: z.boolean().optional(), limit: z.number().int().optional(),
  },
}, wrap(({ project, ...f }) => k.listTasks({ ...f, project_id: pid(project) }).map(compactTask)));

server.registerTool("get_task", {
  description: "Full task details including description, claim, due date and its note/status history.",
  inputSchema: { id: z.number().int() },
}, wrap(({ id }) => k.getTask(id)));

server.registerTool("create_task", {
  description: "Create a task (feature, bug, chore, follow-up) in a project.",
  inputSchema: {
    project: projectRef, title: z.string(), description: z.string().optional(),
    status: status.optional().describe("Default: todo"), priority: priority.optional().describe("Default: medium"),
    tags: z.array(z.string()).optional().describe("e.g. bug, feature, tech-debt"), due_date: dueDate, agent,
  },
}, wrap(({ project, agent, ...t }) => {
  const task = k.createTask({ ...t, project_id: k.requireProject(project).id });
  return agent && task.status === "in_progress" ? k.claimTask(task.id, agent) : task;
}));

server.registerTool("update_task", {
  description: "Update a task's fields or move it between statuses. Moving to in_progress with `agent` claims it (you'll get a warning if another agent holds it); leaving in_progress releases the claim. Pass `note` to explain (why blocked, what was done).",
  inputSchema: {
    id: z.number().int(), title: z.string().optional(), description: z.string().optional(),
    status: status.optional(), priority: priority.optional(), tags: z.array(z.string()).optional(), due_date: dueDate,
    project: projectRef.optional().describe("Move the task to another project"),
    note: z.string().optional().describe("Progress note to attach to the task"), agent,
  },
}, wrap(({ id, project, note, agent, ...patch }) => {
  let warning: string | undefined;
  if (agent && patch.status === "in_progress") {
    warning = k.claimTask(id, agent).warning;
    delete patch.status;
  }
  k.updateTask(id, { ...patch, project_id: pid(project) }, agent ?? "system");
  if (note) k.addNote({ project_id: k.getTask(id).project_id, task_id: id, body: note, author: agent ?? "agent" });
  return warning ? { warning, task: k.getTask(id) } : k.getTask(id);
}));

server.registerTool("claim_task", {
  description: "Mark a task as being worked on by you (also moves it to in_progress). Returns a warning if another agent already holds a recent claim.",
  inputSchema: { id: z.number().int(), agent: z.string().describe("Your agent name, e.g. claude-code") },
}, wrap(({ id, agent }) => k.claimTask(id, agent)));

server.registerTool("release_task", {
  description: "Release your claim on a task without changing its status.",
  inputSchema: { id: z.number().int() },
}, wrap(({ id }) => k.releaseTask(id)));

server.registerTool("delete_task", {
  description: "Permanently delete a task (prefer marking done for completed work).",
  inputSchema: { id: z.number().int() },
}, wrap(({ id }) => { k.deleteTask(id); return { deleted: id }; }));

// ---------- notes ----------

server.registerTool("add_note", {
  description: "Log progress, a decision, a finding or context to a task or to a project's activity log. These notes are how the user catches up later, so be specific.",
  inputSchema: {
    body: z.string(), task_id: z.number().int().optional(),
    project: projectRef.optional().describe("Required if task_id is not given"), author: z.string().optional().describe("Default: agent"),
  },
}, wrap(({ body, task_id, project, author }) => {
  const project_id = task_id ? k.getTask(task_id).project_id : pid(project);
  if (!project_id) throw new Error("Give task_id or project");
  return k.addNote({ project_id, task_id, body, author });
}));

server.registerTool("list_notes", {
  description: "Recent progress notes, across all projects or one project.",
  inputSchema: { project: projectRef.optional(), limit: z.number().int().optional() },
}, wrap(({ project, limit }) => k.listNotes({ project_id: pid(project), limit })));

await server.connect(new StdioServerTransport());
