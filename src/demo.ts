// Seeds a throwaway database with sample side projects. Used by `sidequest demo`.
import * as k from "./db.js";

type Seed = { title: string; status: k.Status; priority?: k.Priority; tags?: string[]; notes?: string[]; ago: number; description?: string };

const projects: { name: string; description: string; tasks: Seed[]; log?: [string, number][] }[] = [
  {
    name: "recipe-roulette",
    description: "Spin a wheel, get dinner. Next.js + Supabase.",
    tasks: [
      { title: "Fix image upload failing on Safari", status: "blocked", priority: "urgent", tags: ["bug"], ago: 0.2,
        notes: ["Safari sends HEIC; the resize lambda only handles JPEG/PNG. Blocked until we pick a HEIC decoder."] },
      { title: "Add 'exclude ingredients' filter", status: "in_progress", priority: "high", tags: ["feature"], ago: 0.05,
        notes: ["Filter UI done, wiring it into the spin query now."] },
      { title: "Share-a-spin link previews (OG images)", status: "todo", tags: ["feature", "growth"], ago: 3 },
      { title: "Migrate auth to Supabase SSR helpers", status: "backlog", priority: "low", tags: ["tech-debt"], ago: 9 },
      { title: "Landing page copy pass", status: "done", ago: 2 },
    ],
    log: [["Decided to keep Supabase over Firebase: row-level security fits the sharing model.", 1.5]],
  },
  {
    name: "habit-hero",
    description: "Gamified habit tracker. Expo / React Native.",
    tasks: [
      { title: "Streak freeze purchase flow", status: "review", priority: "high", tags: ["feature", "payments"], ago: 0.4,
        notes: ["PR #42 open. RevenueCat sandbox purchase verified on iOS."] },
      { title: "Push reminders drift by an hour after DST", status: "todo", priority: "high", tags: ["bug"], ago: 1 },
      { title: "Android widget", status: "backlog", tags: ["feature"], ago: 14 },
      { title: "Onboarding flow v2", status: "done", ago: 4 },
    ],
  },
  {
    name: "invoice-gremlin",
    description: "Turns messy freelancer emails into invoices with an LLM.",
    tasks: [
      { title: "Handle multi-currency line items", status: "in_progress", priority: "medium", tags: ["feature"], ago: 0.8,
        notes: ["Parsing works for USD/EUR/INR, still need rounding rules per currency."] },
      { title: "Stripe webhook retries create duplicate invoices", status: "blocked", priority: "high", tags: ["bug", "payments"], ago: 2,
        notes: ["Need idempotency keys. Waiting to confirm Stripe account settings."] },
      { title: "PDF template: dark logo support", status: "todo", priority: "low", tags: ["design"], ago: 6 },
    ],
  },
  {
    name: "portfolio-v4",
    description: "Yes, the fourth one. Astro.",
    tasks: [
      { title: "Case study: habit-hero", status: "todo", tags: ["content"], ago: 20 },
      { title: "Lighthouse 100 on mobile", status: "backlog", priority: "low", tags: ["perf"], ago: 25 },
      { title: "New hero section", status: "done", ago: 21 },
    ],
  },
  {
    name: "pixel-pets",
    description: "Tamagotchi in your terminal. Rust + ratatui.",
    tasks: [
      { title: "Save files corrupt when the terminal is resized mid-write", status: "todo", priority: "high", tags: ["bug"], ago: 5 },
      { title: "Publish to crates.io", status: "backlog", tags: ["release"], ago: 30 },
      { title: "Hunger / mood state machine", status: "done", ago: 12 },
    ],
  },
];

const shift = (table: string, col: string, id: number, days: number) =>
  k.db.prepare(`UPDATE ${table} SET ${col} = datetime('now', ?) WHERE id = ?`).run(`-${Math.round(days * 86400)} seconds`, id);

export function seedDemo() {
  if (k.listProjects(true).length) return;
  for (const p of projects) {
    const proj = k.createProject({ name: p.name, description: p.description, path: `/home/you/code/${p.name}` });
    shift("projects", "created_at", proj.id, 40);
    shift("projects", "updated_at", proj.id, 40);
    for (const t of p.tasks) {
      const task = k.createTask({ project_id: proj.id, title: t.title, description: t.description, status: t.status, priority: t.priority, tags: t.tags });
      for (const body of t.notes ?? []) {
        const n = k.addNote({ project_id: proj.id, task_id: task.id, author: "claude-code", body });
        shift("notes", "created_at", n.id, t.ago);
      }
      shift("tasks", "updated_at", task.id, t.ago);
      shift("tasks", "created_at", task.id, t.ago + 3);
      if (t.status === "done") k.db.prepare("UPDATE tasks SET completed_at = updated_at WHERE id = ?").run(task.id);
    }
    for (const [body, ago] of p.log ?? []) {
      const n = k.addNote({ project_id: proj.id, author: "claude-code", body });
      shift("notes", "created_at", n.id, ago);
    }
  }
}
