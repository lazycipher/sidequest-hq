import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const STATUSES = ["backlog", "todo", "in_progress", "blocked", "review", "done"] as const;
export type Status = (typeof STATUSES)[number];
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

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

export interface Project {
  id: number; name: string; path: string | null; description: string;
  archived: number; created_at: string; updated_at: string;
}
export interface Task {
  id: number; project_id: number; project_name?: string; title: string; description: string;
  status: Status; priority: Priority; tags: string[]; position: number;
  created_at: string; updated_at: string; completed_at: string | null;
}
export interface Note {
  id: number; project_id: number; task_id: number | null; author: string; body: string; created_at: string;
}

const rowToTask = (r: any): Task => ({ ...r, tags: JSON.parse(r.tags || "[]") });

// ---------- projects ----------

export function listProjects(includeArchived = false) {
  return db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'done') AS open_tasks,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'in_progress') AS in_progress,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'blocked') AS blocked,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done,
      (SELECT MAX(x) FROM (SELECT MAX(updated_at) x FROM tasks WHERE project_id = p.id
                           UNION SELECT MAX(created_at) FROM notes WHERE project_id = p.id
                           UNION SELECT p.updated_at)) AS last_activity
    FROM projects p ${includeArchived ? "" : "WHERE p.archived = 0"}
    ORDER BY last_activity DESC
  `).all() as (Project & Record<string, any>)[];
}

/** Resolve a project by id, exact name (case-insensitive) or a path inside its directory. */
export function findProject(ref: string | number): Project | undefined {
  if (typeof ref === "number" || /^\d+$/.test(String(ref))) {
    const p = db.prepare("SELECT * FROM projects WHERE id = ?").get(Number(ref)) as Project | undefined;
    if (p) return p;
  }
  const s = String(ref);
  const byName = db.prepare("SELECT * FROM projects WHERE lower(name) = lower(?)").get(s) as Project | undefined;
  if (byName) return byName;
  if (s.startsWith("/") || s.startsWith("~")) return findProjectByPath(s);
  return undefined;
}

export function findProjectByPath(p: string): Project | undefined {
  const abs = resolve(p.replace(/^~/, homedir()));
  const all = db.prepare("SELECT * FROM projects WHERE path IS NOT NULL").all() as Project[];
  // longest matching path wins (handles nested repos)
  return all
    .filter((x) => abs === x.path || abs.startsWith(x.path!.replace(/\/$/, "") + "/"))
    .sort((a, b) => b.path!.length - a.path!.length)[0];
}

export function requireProject(ref: string | number): Project {
  const p = findProject(ref);
  if (!p) throw new Error(`Project not found: ${ref}. Use list_projects or create_project.`);
  return p;
}

export function createProject(input: { name: string; path?: string; description?: string }): Project {
  const path = input.path ? resolve(input.path.replace(/^~/, homedir())) : null;
  const info = db.prepare("INSERT INTO projects (name, path, description) VALUES (?, ?, ?)")
    .run(input.name, path, input.description ?? "");
  return requireProject(Number(info.lastInsertRowid));
}

export function updateProject(id: number, patch: { name?: string; path?: string | null; description?: string; archived?: boolean }): Project {
  const p = requireProject(id);
  const path = patch.path === undefined ? p.path : patch.path ? resolve(patch.path.replace(/^~/, homedir())) : null;
  db.prepare(`UPDATE projects SET name = ?, path = ?, description = ?, archived = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(patch.name ?? p.name, path, patch.description ?? p.description,
      patch.archived === undefined ? p.archived : patch.archived ? 1 : 0, id);
  return requireProject(id);
}

// ---------- tasks ----------

export function listTasks(f: { project_id?: number; status?: Status[]; tag?: string; search?: string; include_done?: boolean; limit?: number } = {}): Task[] {
  const where: string[] = ["p.archived = 0"];
  const args: any[] = [];
  if (f.project_id) { where.push("t.project_id = ?"); args.push(f.project_id); }
  if (f.status?.length) { where.push(`t.status IN (${f.status.map(() => "?").join(",")})`); args.push(...f.status); }
  else if (!f.include_done) where.push("t.status != 'done'");
  if (f.tag) { where.push("EXISTS (SELECT 1 FROM json_each(t.tags) WHERE value = ?)"); args.push(f.tag); }
  if (f.search) { where.push("(t.title LIKE ? OR t.description LIKE ?)"); args.push(`%${f.search}%`, `%${f.search}%`); }
  const rows = db.prepare(`
    SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE ${where.join(" AND ")}
    ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.position, t.id
    LIMIT ?
  `).all(...args, f.limit ?? 500);
  return rows.map(rowToTask);
}

export function getTask(id: number): Task & { notes: Note[] } {
  const r = db.prepare("SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ?").get(id);
  if (!r) throw new Error(`Task not found: ${id}`);
  const notes = db.prepare("SELECT * FROM notes WHERE task_id = ? ORDER BY created_at, id").all(id) as Note[];
  return { ...rowToTask(r), notes };
}

export function createTask(input: { project_id: number; title: string; description?: string; status?: Status; priority?: Priority; tags?: string[] }): Task {
  const pos = (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM tasks WHERE project_id = ?").get(input.project_id) as any).p;
  const status = input.status ?? "todo";
  const info = db.prepare(`INSERT INTO tasks (project_id, title, description, status, priority, tags, position, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(input.project_id, input.title, input.description ?? "", status,
    input.priority ?? "medium", JSON.stringify(input.tags ?? []), pos, status === "done" ? new Date().toISOString() : null);
  return getTask(Number(info.lastInsertRowid));
}

export function updateTask(id: number, patch: { title?: string; description?: string; status?: Status; priority?: Priority; tags?: string[]; position?: number; project_id?: number }): Task {
  const t = getTask(id);
  const status = patch.status ?? t.status;
  const completed_at = status === "done" ? (t.completed_at ?? new Date().toISOString()) : null;
  db.prepare(`UPDATE tasks SET project_id = ?, title = ?, description = ?, status = ?, priority = ?, tags = ?, position = ?,
    completed_at = ?, updated_at = datetime('now') WHERE id = ?`).run(
    patch.project_id ?? t.project_id, patch.title ?? t.title, patch.description ?? t.description, status,
    patch.priority ?? t.priority, JSON.stringify(patch.tags ?? t.tags), patch.position ?? t.position, completed_at, id);
  if (patch.status && patch.status !== t.status) {
    addNote({ project_id: t.project_id, task_id: id, author: "system", body: `Status: ${t.status} → ${patch.status}` });
  }
  return getTask(id);
}

export function deleteTask(id: number) {
  getTask(id);
  db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
}

// ---------- notes (progress log) ----------

export function addNote(input: { project_id: number; task_id?: number | null; author?: string; body: string }): Note {
  const info = db.prepare("INSERT INTO notes (project_id, task_id, author, body) VALUES (?, ?, ?, ?)")
    .run(input.project_id, input.task_id ?? null, input.author ?? "agent", input.body);
  if (input.task_id) db.prepare("UPDATE tasks SET updated_at = datetime('now') WHERE id = ?").run(input.task_id);
  return db.prepare("SELECT * FROM notes WHERE id = ?").get(Number(info.lastInsertRowid)) as Note;
}

export function listNotes(f: { project_id?: number; limit?: number; include_system?: boolean } = {}) {
  const where: string[] = [];
  const args: any[] = [];
  if (f.project_id) { where.push("n.project_id = ?"); args.push(f.project_id); }
  if (!f.include_system) where.push("n.author != 'system'");
  return db.prepare(`
    SELECT n.*, p.name AS project_name, t.title AS task_title FROM notes n
    JOIN projects p ON p.id = n.project_id LEFT JOIN tasks t ON t.id = n.task_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY n.created_at DESC, n.id DESC LIMIT ?
  `).all(...args, f.limit ?? 50) as (Note & { project_name: string; task_title: string | null })[];
}

// ---------- overview ----------

export function overview() {
  const projects = listProjects();
  const active = listTasks({ status: ["in_progress", "blocked", "review"] });
  const recent = listNotes({ limit: 20 });
  return { projects, active, recent };
}
