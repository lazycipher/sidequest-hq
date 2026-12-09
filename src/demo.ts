// Seeds a throwaway database with sample side projects. Used by `sidequest demo`.
import * as k from "./db.js";

type Seed = {
  title: string; status: k.Status; priority?: k.Priority; tags?: string[]; notes?: string[]; ago: number;
  description?: string; due?: number; claimed?: string;
};
type ProjectSeed = {
  name: string; description: string; focus: k.Focus; tags: string[]; links?: string[]; idle: number;
  resume?: [string, string, number]; tasks: Seed[]; log?: [string, number][];
};

const projects: ProjectSeed[] = [
  {
    name: "recipe-roulette", description: "Spin a wheel, get dinner. Next.js + Supabase.", focus: "focus", tags: ["saas", "web"], idle: 0,
    links: ["Live https://reciperoulette.app", "Supabase https://supabase.com/dashboard"],
    resume: ["Exclude-ingredients filter UI is done; the spin query still ignores it.", "Pass excluded ingredient ids into get_random_recipe() and add a test", 0.05],
    tasks: [
      { title: "Fix image upload failing on Safari", status: "blocked", priority: "urgent", tags: ["bug"], ago: 0.2,
        notes: ["Safari sends HEIC; the resize lambda only handles JPEG/PNG. Blocked until we pick a HEIC decoder."] },
      { title: "Add 'exclude ingredients' filter", status: "in_progress", priority: "high", tags: ["feature"], ago: 0.05, claimed: "claude-code",
        notes: ["Filter UI done, wiring it into the spin query now."] },
      { title: "Share-a-spin link previews (OG images)", status: "todo", tags: ["feature", "growth"], ago: 3, due: 2 },
      { title: "Migrate auth to Supabase SSR helpers", status: "backlog", priority: "low", tags: ["tech-debt"], ago: 9 },
      { title: "Landing page copy pass", status: "done", ago: 2 },
    ],
    log: [["Decided to keep Supabase over Firebase: row-level security fits the sharing model.", 1.5]],
  },
  {
    name: "habit-hero", description: "Gamified habit tracker. Expo / React Native.", focus: "focus", tags: ["mobile", "paid"], idle: 0.4,
    links: ["TestFlight https://testflight.apple.com", "RevenueCat https://app.revenuecat.com"],
    resume: ["Streak freeze purchase flow is in review (PR #42).", "Merge PR #42, then submit build 1.4 to TestFlight", 0.4],
    tasks: [
      { title: "Streak freeze purchase flow", status: "review", priority: "high", tags: ["feature", "payments"], ago: 0.4,
        notes: ["PR #42 open. RevenueCat sandbox purchase verified on iOS."] },
      { title: "Push reminders drift by an hour after DST", status: "todo", priority: "high", tags: ["bug"], ago: 1, due: -2 },
      { title: "Android widget", status: "backlog", tags: ["feature"], ago: 14 },
      { title: "Onboarding flow v2", status: "done", ago: 4 },
    ],
  },
  {
    name: "invoice-gremlin", description: "Turns messy freelancer emails into invoices with an LLM.", focus: "active", tags: ["ai", "saas"], idle: 0.8,
    tasks: [
      { title: "Handle multi-currency line items", status: "in_progress", tags: ["feature"], ago: 0.8, claimed: "codex",
        notes: ["Parsing works for USD/EUR/INR, still need rounding rules per currency."] },
      { title: "Stripe webhook retries create duplicate invoices", status: "blocked", priority: "high", tags: ["bug", "payments"], ago: 9,
        notes: ["Need idempotency keys. Waiting to confirm Stripe account settings."] },
      { title: "PDF template: dark logo support", status: "todo", priority: "low", tags: ["design"], ago: 6 },
    ],
  },
  {
    name: "pixel-pets", description: "Tamagotchi in your terminal. Rust + ratatui.", focus: "low", tags: ["oss", "rust"], idle: 5,
    links: ["GitHub https://github.com/you/pixel-pets"],
    tasks: [
      { title: "Save files corrupt when the terminal is resized mid-write", status: "todo", priority: "high", tags: ["bug"], ago: 5 },
      { title: "Publish to crates.io", status: "backlog", tags: ["release"], ago: 30 },
      { title: "Hunger / mood state machine", status: "done", ago: 12 },
    ],
  },
  {
    name: "dotfiles", description: "Shell, editor and terminal config.", focus: "low", tags: ["oss"], idle: 2,
    tasks: [
      { title: "Switch prompt to starship", status: "todo", tags: ["chore"], ago: 2 },
      { title: "Bootstrap script for a new Mac", status: "done", ago: 3 },
    ],
  },
  {
    name: "portfolio-v4", description: "Yes, the fourth one. Astro.", focus: "active", tags: ["web"], idle: 20,
    tasks: [
      { title: "Case study: habit-hero", status: "todo", tags: ["content"], ago: 20 },
      { title: "Lighthouse 100 on mobile", status: "backlog", priority: "low", tags: ["perf"], ago: 25 },
      { title: "New hero section", status: "done", ago: 21 },
    ],
  },
  {
    name: "crypto-tax-bot", description: "Telegram bot for crypto tax estimates. On hold.", focus: "parked", tags: ["bot"], idle: 60,
    tasks: [{ title: "Support Solana wallets", status: "backlog", ago: 60 }],
  },
];

const ago = (days: number) => `-${Math.round(days * 86400)} seconds`;
const shift = (table: string, col: string, id: number, days: number) =>
  k.db.prepare(`UPDATE ${table} SET ${col} = datetime('now', ?) WHERE id = ?`).run(ago(days), id);

export function seedDemo() {
  if (k.listProjects({ include_archived: true }).length) return;
  for (const p of projects) {
    const proj = k.createProject({ name: p.name, description: p.description, path: `/home/you/code/${p.name}`, focus: p.focus, tags: p.tags, links: p.links });
    for (const t of p.tasks) {
      const task = k.createTask({ project_id: proj.id, title: t.title, description: t.description, status: t.status, priority: t.priority, tags: t.tags });
      for (const body of t.notes ?? []) {
        const n = k.addNote({ project_id: proj.id, task_id: task.id, author: t.claimed ?? "claude-code", body });
        shift("notes", "created_at", n.id, t.ago);
      }
      if (t.due !== undefined) k.db.prepare("UPDATE tasks SET due_date = date('now', ?) WHERE id = ?").run(`${t.due} days`, task.id);
      if (t.claimed) k.db.prepare("UPDATE tasks SET claimed_by = ?, claimed_at = datetime('now', ?) WHERE id = ?").run(t.claimed, ago(t.ago), task.id);
      shift("tasks", "updated_at", task.id, t.ago);
      shift("tasks", "created_at", task.id, t.ago + 3);
      if (t.status === "done") k.db.prepare("UPDATE tasks SET completed_at = updated_at WHERE id = ?").run(task.id);
    }
    for (const [body, days] of p.log ?? []) {
      const n = k.addNote({ project_id: proj.id, author: "claude-code", body });
      shift("notes", "created_at", n.id, days);
    }
    if (p.resume) {
      k.db.prepare("UPDATE projects SET resume = ?, next_step = ?, resume_updated_at = datetime('now', ?) WHERE id = ?")
        .run(p.resume[0], p.resume[1], ago(p.resume[2]), proj.id);
    }
    k.db.prepare("DELETE FROM notes WHERE project_id = ? AND author = 'system'").run(proj.id);
    shift("projects", "created_at", proj.id, 40);
    shift("projects", "updated_at", proj.id, Math.max(p.idle, 0.01) + 0.01);
  }
}
