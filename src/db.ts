import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const STATUSES = ["backlog", "todo", "in_progress", "blocked", "review", "done"] as const;
export type Status = (typeof STATUSES)[number];
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const FOCUS = ["focus", "active", "low", "parked"] as const;
export type Focus = (typeof FOCUS)[number];

/** Days without activity before a project counts as "going cold". */
export const COLD_AFTER: Record<Focus, number | null> = { focus: 5, active: 14, low: null, parked: null };
/** Days a task can sit in progress / blocked before it's flagged as stuck. */
export const STUCK_AFTER = 7;
/** Hours a claim stays fresh; claims older than this don't trigger conflict warnings. */
export const CLAIM_TTL_HOURS = 12;

export const expandHome = (p: string) => resolve(p.replace(/^~(?=$|\/)/, homedir()));

export const DB_PATH = process.env.SIDEQUEST_DB ?? join(homedir(), ".sidequest", "sidequest.db");
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("busy_timeout = 5000");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  path TEXT,
  description TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'medium',
  tags TEXT NOT NULL DEFAULT '[]',
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS tasks_project_status ON tasks(project_id, status);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
  author TEXT NOT NULL DEFAULT 'agent',
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS notes_project ON notes(project_id, created_at);
CREATE INDEX IF NOT EXISTS notes_task ON notes(task_id, created_at);
`);

// Additive migrations: existing databases pick up new columns on startup.
function addColumn(table: string, column: string, def: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
addColumn("projects", "focus", "TEXT NOT NULL DEFAULT 'active'");
addColumn("projects", "tags", "TEXT NOT NULL DEFAULT '[]'");
addColumn("projects", "links", "TEXT NOT NULL DEFAULT '[]'");
addColumn("projects", "resume", "TEXT NOT NULL DEFAULT ''");
addColumn("projects", "next_step", "TEXT NOT NULL DEFAULT ''");
addColumn("projects", "resume_updated_at", "TEXT");
addColumn("tasks", "due_date", "TEXT");
addColumn("tasks", "claimed_by", "TEXT");
addColumn("tasks", "claimed_at", "TEXT");

export interface Link { label: string; url: string }
export interface Project {
  id: number; name: string; path: string | null; description: string; archived: number;
  focus: Focus; tags: string[]; links: Link[]; resume: string; next_step: string; resume_updated_at: string | null;
  created_at: string; updated_at: string;
}
export interface ProjectWithStats extends Project {
  open_tasks: number; in_progress: number; blocked: number; done: number; overdue: number;
  last_activity: string; idle_days: number;
}
export interface Task {
  id: number; project_id: number; project_name?: string; project_focus?: Focus; title: string; description: string;
  status: Status; priority: Priority; tags: string[]; position: number; due_date: string | null;
  claimed_by: string | null; claimed_at: string | null;
  created_at: string; updated_at: string; completed_at: string | null;
}
export interface Note {
  id: number; project_id: number; task_id: number | null; author: string; body: string; created_at: string;
}

const parse = <T>(s: string | null | undefined, fallback: T): T => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const rowToProject = (r: any): any => r && ({ ...r, tags: parse(r.tags, []), links: parse(r.links, []) });
const rowToTask = (r: any): Task => ({ ...r, tags: parse(r.tags, []) });
const daysSince = (ts: string | null) => ts ? Math.floor((Date.now() - Date.parse(ts.replace(" ", "T") + (ts.includes("Z") || ts.includes("+") ? "" : "Z"))) / 86400000) : 0;
const FOCUS_RANK = `CASE p.focus WHEN 'focus' THEN 0 WHEN 'active' THEN 1 WHEN 'low' THEN 2 ELSE 3 END`;
const cleanTags = (tags: string[] | undefined) => tags ? [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))] : undefined;

export function normalizeLinks(links: (Link | string)[] | undefined): Link[] | undefined {
  if (!links) return undefined;
  return links.map((l) => {
    if (typeof l !== "string") return { label: l.label || l.url, url: l.url };
    const m = l.trim().match(/^(.*?)\s*(https?:\/\/\S+)$/);
    const url = m ? m[2] : l.trim();
    let label = m && m[1] ? m[1].replace(/[:|\-–]\s*$/, "").trim() : "";
    if (!label) { try { label = new URL(url).hostname.replace(/^www\./, ""); } catch { label = url; } }
    return { label, url };
  }).filter((l) => l.url);
}

// ---------- projects ----------

export function listProjects(f: { include_archived?: boolean; include_parked?: boolean; focus?: Focus[]; tag?: string } = {}): ProjectWithStats[] {
  const where: string[] = [];
  const args: any[] = [];
  if (!f.include_archived) where.push("p.archived = 0");
  if (f.focus?.length) { where.push(`p.focus IN (${f.focus.map(() => "?").join(",")})`); args.push(...f.focus); }
  else if (f.include_parked === false) where.push("p.focus != 'parked'");
  if (f.tag) { where.push("EXISTS (SELECT 1 FROM json_each(p.tags) WHERE value = ?)"); args.push(f.tag.toLowerCase()); }
  const rows = db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'done') AS open_tasks,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'in_progress') AS in_progress,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'blocked') AS blocked,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'done' AND t.due_date < date('now')) AS overdue,
      (SELECT MAX(x) FROM (SELECT MAX(updated_at) x FROM tasks WHERE project_id = p.id
                           UNION SELECT MAX(created_at) FROM notes WHERE project_id = p.id
                           UNION SELECT p.updated_at)) AS last_activity
    FROM projects p ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY ${FOCUS_RANK}, last_activity DESC
  `).all(...args);
  return rows.map((r: any) => ({ ...rowToProject(r), idle_days: daysSince(r.last_activity) }));
}

export function allProjectTags(): { tag: string; count: number }[] {
  return db.prepare(`SELECT j.value AS tag, COUNT(*) AS count FROM projects p, json_each(p.tags) j
    WHERE p.archived = 0 GROUP BY j.value ORDER BY count DESC, tag`).all() as any;
}

/** Resolve a project by id, exact name (case-insensitive) or a path inside its directory. */
export function findProject(ref: string | number): Project | undefined {
  if (typeof ref === "number" || /^\d+$/.test(String(ref))) {
    const p = rowToProject(db.prepare("SELECT * FROM projects WHERE id = ?").get(Number(ref)));
    if (p) return p;
  }
  const s = String(ref);
  const byName = rowToProject(db.prepare("SELECT * FROM projects WHERE lower(name) = lower(?)").get(s));
  if (byName) return byName;
  if (s.startsWith("/") || s.startsWith("~") || s.startsWith(".")) return findProjectByPath(s);
  return undefined;
}

export function findProjectByPath(p: string): Project | undefined {
  const abs = expandHome(p);
  const all = (db.prepare("SELECT * FROM projects WHERE path IS NOT NULL").all() as any[]).map(rowToProject) as Project[];
  return all
    .filter((x) => abs === x.path || abs.startsWith(x.path!.replace(/\/$/, "") + "/"))
    .sort((a, b) => b.path!.length - a.path!.length)[0];
}

export function requireProject(ref: string | number): Project {
  const p = findProject(ref);
  if (!p) throw new Error(`Project not found: ${ref}. Use list_projects or create_project.`);
  return p;
}

export interface ProjectInput {
  name?: string; path?: string | null; description?: string; archived?: boolean;
  focus?: Focus; tags?: string[]; links?: (Link | string)[]; resume?: string; next_step?: string;
}

export function createProject(input: ProjectInput & { name: string }): Project {
  const info = db.prepare("INSERT INTO projects (name, path, description, focus, tags, links) VALUES (?, ?, ?, ?, ?, ?)").run(
    input.name.trim(), input.path ? expandHome(input.path) : null, input.description ?? "", input.focus ?? "active",
    JSON.stringify(cleanTags(input.tags) ?? []), JSON.stringify(normalizeLinks(input.links) ?? []));
  return requireProject(Number(info.lastInsertRowid));
}

export function updateProject(id: number, patch: ProjectInput): Project {
  const p = requireProject(id);
  const path = patch.path === undefined ? p.path : patch.path ? expandHome(patch.path) : null;
  const resumeChanged = (patch.resume !== undefined && patch.resume !== p.resume) || (patch.next_step !== undefined && patch.next_step !== p.next_step);
  db.prepare(`UPDATE projects SET name = ?, path = ?, description = ?, archived = ?, focus = ?, tags = ?, links = ?,
    resume = ?, next_step = ?, resume_updated_at = ${resumeChanged ? "datetime('now')" : "resume_updated_at"}, updated_at = datetime('now') WHERE id = ?`)
    .run(patch.name?.trim() ?? p.name, path, patch.description ?? p.description,
      patch.archived === undefined ? p.archived : patch.archived ? 1 : 0, patch.focus ?? p.focus,
      JSON.stringify(cleanTags(patch.tags) ?? p.tags), JSON.stringify(normalizeLinks(patch.links) ?? p.links),
      patch.resume ?? p.resume, patch.next_step ?? p.next_step, id);
  return requireProject(id);
}

/** Record where work stopped and what comes next. Also logged to the activity feed. */
export function setResume(id: number, input: { resume?: string; next_step?: string; author?: string }) {
  const p = updateProject(id, { resume: input.resume, next_step: input.next_step });
  const parts = [input.resume && `Left off: ${input.resume}`, input.next_step && `Next: ${input.next_step}`].filter(Boolean);
  if (parts.length) addNote({ project_id: id, author: input.author ?? "agent", body: parts.join("\n") });
  return p;
}

// ---------- tasks ----------

export interface TaskFilter {
  project_id?: number; status?: Status[]; tag?: string; search?: string; include_done?: boolean;
  focus?: Focus[]; overdue?: boolean; limit?: number;
}

export function listTasks(f: TaskFilter = {}): Task[] {
  const where: string[] = ["p.archived = 0"];
  const args: any[] = [];
  if (f.project_id) { where.push("t.project_id = ?"); args.push(f.project_id); }
  if (f.status?.length) { where.push(`t.status IN (${f.status.map(() => "?").join(",")})`); args.push(...f.status); }
  else if (!f.include_done) where.push("t.status != 'done'");
  if (f.tag) { where.push("EXISTS (SELECT 1 FROM json_each(t.tags) WHERE value = ?)"); args.push(f.tag); }
  if (f.search) { where.push("(t.title LIKE ? OR t.description LIKE ?)"); args.push(`%${f.search}%`, `%${f.search}%`); }
  if (f.focus?.length) { where.push(`p.focus IN (${f.focus.map(() => "?").join(",")})`); args.push(...f.focus); }
  if (f.overdue) where.push("t.due_date < date('now') AND t.status != 'done'");
  const rows = db.prepare(`
    SELECT t.*, p.name AS project_name, p.focus AS project_focus FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE ${where.join(" AND ")}
    ORDER BY ${FOCUS_RANK}, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.position, t.id
    LIMIT ?
  `).all(...args, f.limit ?? 500);
  return rows.map(rowToTask);
}

export function getTask(id: number): Task & { notes: Note[] } {
  const r = db.prepare("SELECT t.*, p.name AS project_name, p.focus AS project_focus FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?").get(id);
  if (!r) throw new Error(`Task not found: ${id}`);
  const notes = db.prepare("SELECT * FROM notes WHERE task_id = ? ORDER BY created_at, id").all(id) as Note[];
  return { ...rowToTask(r), notes };
}

const validDate = (d: string | null | undefined) => {
  if (d === undefined || d === null || d === "") return d === undefined ? undefined : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`due_date must be YYYY-MM-DD, got "${d}"`);
  return d;
};

export interface TaskInput {
  title?: string; description?: string; status?: Status; priority?: Priority; tags?: string[];
  position?: number; project_id?: number; due_date?: string | null;
}

export function createTask(input: TaskInput & { project_id: number; title: string }): Task {
  const pos = (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM tasks WHERE project_id = ?").get(input.project_id) as any).p;
  const status = input.status ?? "todo";
  const info = db.prepare(`INSERT INTO tasks (project_id, title, description, status, priority, tags, position, due_date, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${status === "done" ? "datetime('now')" : "NULL"})`).run(input.project_id, input.title.trim(),
    input.description ?? "", status, input.priority ?? "medium", JSON.stringify(cleanTags(input.tags) ?? []), pos, validDate(input.due_date) ?? null);
  return getTask(Number(info.lastInsertRowid));
}

export function updateTask(id: number, patch: TaskInput, author = "system"): Task {
  const t = getTask(id);
  const status = patch.status ?? t.status;
  const due = validDate(patch.due_date);
  const leavingProgress = t.status === "in_progress" && status !== "in_progress";
  db.prepare(`UPDATE tasks SET project_id = ?, title = ?, description = ?, status = ?, priority = ?, tags = ?, position = ?, due_date = ?,
    completed_at = CASE WHEN ? = 'done' THEN COALESCE(completed_at, datetime('now')) ELSE NULL END,
    claimed_by = ${leavingProgress ? "NULL" : "claimed_by"}, claimed_at = ${leavingProgress ? "NULL" : "claimed_at"},
    updated_at = datetime('now') WHERE id = ?`).run(
    patch.project_id ?? t.project_id, patch.title?.trim() || t.title, patch.description ?? t.description, status,
    patch.priority ?? t.priority, JSON.stringify(cleanTags(patch.tags) ?? t.tags), patch.position ?? t.position,
    due === undefined ? t.due_date : due, status, id);
  if (patch.status && patch.status !== t.status) {
    addNote({ task_id: id, author: "system", body: `Status: ${t.status} → ${patch.status}${author !== "system" ? ` (${author})` : ""}` });
  }
  return getTask(id);
}

/** Mark a task as being worked on by an agent. Returns a warning if another agent holds a fresh claim. */
export function claimTask(id: number, agent: string): { task: Task; warning?: string } {
  const t = getTask(id);
  let warning: string | undefined;
  if (t.claimed_by && t.claimed_by !== agent && t.claimed_at
      && (Date.now() - Date.parse(t.claimed_at.replace(" ", "T") + "Z")) / 3600000 < CLAIM_TTL_HOURS) {
    warning = `Task #${id} was already claimed by "${t.claimed_by}" at ${t.claimed_at} UTC. Another session may be working on it: check with the user before continuing.`;
  }
  db.prepare("UPDATE tasks SET claimed_by = ?, claimed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(agent, id);
  if (t.claimed_by !== agent) addNote({ project_id: t.project_id, task_id: id, author: "system", body: `Claimed by ${agent}` });
  if (t.status !== "in_progress") updateTask(id, { status: "in_progress" }, agent);
  return { task: getTask(id), warning };
}

export function releaseTask(id: number): Task {
  getTask(id);
  db.prepare("UPDATE tasks SET claimed_by = NULL, claimed_at = NULL WHERE id = ?").run(id);
  return getTask(id);
}

export function deleteTask(id: number) {
  getTask(id);
  db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
}

// ---------- notes (progress log) ----------

/** A note on a task belongs to that task's project, so project_id is optional when task_id is given (and must match if both are). */
export function addNote(input: { project_id?: number | null; task_id?: number | null; author?: string; body: string }): Note {
  let project_id = input.project_id;
  if (input.task_id) {
    const t = getTask(input.task_id);
    if (project_id != null && project_id !== t.project_id) throw new Error(`Task #${t.id} belongs to project ${t.project_id}, not ${project_id}`);
    project_id = t.project_id;
  }
  if (project_id == null) throw new Error("Give task_id or project_id");
  const info = db.prepare("INSERT INTO notes (project_id, task_id, author, body) VALUES (?, ?, ?, ?)")
    .run(project_id, input.task_id ?? null, input.author ?? "agent", input.body);
  if (input.task_id) db.prepare("UPDATE tasks SET updated_at = datetime('now') WHERE id = ?").run(input.task_id);
  return db.prepare("SELECT * FROM notes WHERE id = ?").get(Number(info.lastInsertRowid)) as Note;
}

export function listNotes(f: { project_id?: number; limit?: number; include_system?: boolean; include_parked?: boolean } = {}) {
  const where: string[] = ["p.archived = 0"];
  const args: any[] = [];
  if (f.project_id) { where.push("n.project_id = ?"); args.push(f.project_id); }
  else if (f.include_parked === false) where.push("p.focus != 'parked'");
  if (!f.include_system) where.push("n.author != 'system'");
  return db.prepare(`
    SELECT n.*, p.name AS project_name, p.focus AS project_focus, t.title AS task_title FROM notes n
    JOIN projects p ON p.id = n.project_id LEFT JOIN tasks t ON t.id = n.task_id
    WHERE ${where.join(" AND ")}
    ORDER BY n.created_at DESC, n.id DESC LIMIT ?
  `).all(...args, f.limit ?? 50) as (Note & { project_name: string; task_title: string | null })[];
}

// ---------- attention, overview, digest ----------

export type AttentionItem =
  | { kind: "cold"; project_id: number; project: string; focus: Focus; idle_days: number; message: string }
  | { kind: "stuck" | "overdue"; project_id: number; project: string; task_id: number; title: string; status: Status; days: number; message: string };

export function attention(project_id?: number): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const p of listProjects({ include_parked: false })) {
    if (project_id && p.id !== project_id) continue;
    const limit = COLD_AFTER[p.focus];
    if (limit !== null && p.idle_days >= limit) {
      items.push({ kind: "cold", project_id: p.id, project: p.name, focus: p.focus, idle_days: p.idle_days,
        message: `${p.name} (${p.focus}) has had no activity for ${p.idle_days} days` });
    }
  }
  const scope = project_id ? "AND t.project_id = ?" : "";
  const args = project_id ? [project_id] : [];
  const stuck = db.prepare(`SELECT t.id, t.title, t.status, t.updated_at, p.id AS pid, p.name FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE p.archived = 0 AND p.focus != 'parked' AND t.status IN ('in_progress', 'blocked') AND t.updated_at < datetime('now', ?) ${scope}
    ORDER BY t.updated_at`).all(`-${STUCK_AFTER} days`, ...args) as any[];
  for (const t of stuck) {
    const days = daysSince(t.updated_at);
    items.push({ kind: "stuck", project_id: t.pid, project: t.name, task_id: t.id, title: t.title, status: t.status, days,
      message: `#${t.id} "${t.title}" has been ${t.status === "blocked" ? "blocked" : "in progress"} for ${days} days` });
  }
  const overdue = db.prepare(`SELECT t.id, t.title, t.status, t.due_date, p.id AS pid, p.name FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE p.archived = 0 AND t.status != 'done' AND t.due_date < date('now') ${scope} ORDER BY t.due_date`).all(...args) as any[];
  for (const t of overdue) {
    const days = daysSince(t.due_date + " 00:00:00");
    items.push({ kind: "overdue", project_id: t.pid, project: t.name, task_id: t.id, title: t.title, status: t.status, days,
      message: `#${t.id} "${t.title}" was due ${t.due_date} (${days}d overdue)` });
  }
  return items;
}

export function overview(f: { tag?: string; include_parked?: boolean } = {}) {
  const projects = listProjects({ tag: f.tag, include_parked: f.include_parked ?? false });
  const ids = new Set(projects.map((p) => p.id));
  const active = listTasks({ status: ["in_progress", "blocked", "review"] }).filter((t) => ids.has(t.project_id));
  const recent = listNotes({ limit: 60, include_parked: f.include_parked ?? false }).filter((n) => ids.has(n.project_id)).slice(0, 25);
  return {
    projects, active, recent,
    attention: attention().filter((a) => ids.has(a.project_id)),
    tags: allProjectTags(),
    parked_count: (db.prepare("SELECT COUNT(*) c FROM projects WHERE archived = 0 AND focus = 'parked'").get() as any).c,
  };
}

export function digest(days = 7, project_id?: number) {
  const since = `-${Math.max(1, Math.min(365, Math.floor(days)))} days`;
  const scope = project_id ? "AND p.id = ?" : "";
  const args = project_id ? [project_id] : [];
  const completed = db.prepare(`SELECT t.id, t.title, t.project_id, t.completed_at FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE p.archived = 0 AND t.status = 'done' AND datetime(t.completed_at) >= datetime('now', ?) ${scope} ORDER BY datetime(t.completed_at) DESC`).all(since, ...args) as any[];
  const created = db.prepare(`SELECT t.id, t.title, t.status, t.project_id, t.created_at FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE p.archived = 0 AND t.created_at >= datetime('now', ?) ${scope} ORDER BY t.created_at DESC`).all(since, ...args) as any[];
  const notes = db.prepare(`SELECT n.id, n.body, n.author, n.task_id, n.project_id, n.created_at, t.title AS task_title FROM notes n
    JOIN projects p ON p.id = n.project_id LEFT JOIN tasks t ON t.id = n.task_id
    WHERE p.archived = 0 AND n.author != 'system' AND n.created_at >= datetime('now', ?) ${scope} ORDER BY n.created_at DESC`).all(since, ...args) as any[];
  const projects = listProjects({ include_parked: true }).filter((p) => !project_id || p.id === project_id);
  const per = projects.map((p) => ({
    project: { id: p.id, name: p.name, focus: p.focus, tags: p.tags },
    completed: completed.filter((x) => x.project_id === p.id),
    created: created.filter((x) => x.project_id === p.id),
    notes: notes.filter((x) => x.project_id === p.id),
  }));
  const isActive = (x: (typeof per)[number]) => x.completed.length + x.created.length + x.notes.length > 0;
  return {
    days, totals: { completed: completed.length, created: created.length, notes: notes.length },
    projects: per.filter(isActive),
    quiet: per.filter((x) => !isActive(x) && x.project.focus !== "parked").map((x) => x.project),
  };
}
