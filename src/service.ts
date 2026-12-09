// Install the board as a login service: launchd on macOS, a systemd user unit on Linux.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "dev.sidequest.hq";
const CLI = join(dirname(fileURLToPath(import.meta.url)), "cli.js");
const LOG = join(homedir(), ".sidequest", "web.log");
const PLIST = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const UNIT = join(homedir(), ".config", "systemd", "user", "sidequest.service");
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function env(port?: string) {
  const vars: Record<string, string> = {};
  for (const k of ["SIDEQUEST_DB", "SIDEQUEST_HOST"]) if (process.env[k]) vars[k] = process.env[k]!;
  if (port || process.env.SIDEQUEST_PORT) vars.SIDEQUEST_PORT = port ?? process.env.SIDEQUEST_PORT!;
  return vars;
}

export function install(port?: string): string {
  mkdirSync(dirname(LOG), { recursive: true });
  const vars = env(port);
  if (process.platform === "darwin") {
    mkdirSync(dirname(PLIST), { recursive: true });
    writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(CLI)}</string><string>web</string></array>
  <key>EnvironmentVariables</key><dict>${Object.entries(vars).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join("")}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
</dict></plist>
`);
    const domain = `gui/${process.getuid!()}`;
    try { execFileSync("launchctl", ["bootout", `${domain}/${LABEL}`], { stdio: "ignore" }); } catch {}
    execFileSync("launchctl", ["bootstrap", domain, PLIST]);
    return `Installed launchd agent ${PLIST}\nThe board now starts at login. Logs: ${LOG}`;
  }
  if (process.platform === "linux") {
    mkdirSync(dirname(UNIT), { recursive: true });
    writeFileSync(UNIT, `[Unit]
Description=Sidequest HQ board

[Service]
ExecStart="${process.execPath}" "${CLI}" web
${Object.entries(vars).map(([k, v]) => `Environment="${k}=${v}"`).join("\n")}
Restart=on-failure

[Install]
WantedBy=default.target
`);
    execFileSync("systemctl", ["--user", "daemon-reload"]);
    execFileSync("systemctl", ["--user", "enable", "--now", "sidequest.service"]);
    return `Installed systemd user unit ${UNIT}\nThe board now starts at login. Logs: journalctl --user -u sidequest`;
  }
  throw new Error("Service install supports macOS (launchd) and Linux (systemd). On Windows, add `sidequest` to Task Scheduler.");
}

export function uninstall(): string {
  if (process.platform === "darwin") {
    try { execFileSync("launchctl", ["bootout", `gui/${process.getuid!()}/${LABEL}`], { stdio: "ignore" }); } catch {}
    if (existsSync(PLIST)) rmSync(PLIST);
    return "Removed the launchd agent.";
  }
  if (process.platform === "linux") {
    try { execFileSync("systemctl", ["--user", "disable", "--now", "sidequest.service"], { stdio: "ignore" }); } catch {}
    if (existsSync(UNIT)) rmSync(UNIT);
    return "Removed the systemd user unit.";
  }
  return "Nothing to remove on this platform.";
}

export function status(): string {
  if (process.platform === "darwin") {
    if (!existsSync(PLIST)) return "Not installed. Run: sidequest service install";
    try {
      const out = execFileSync("launchctl", ["print", `gui/${process.getuid!()}/${LABEL}`], { encoding: "utf8" });
      const state = out.match(/state = (\w+)/)?.[1] ?? "unknown";
      return `Installed (${PLIST}), state: ${state}. Logs: ${LOG}`;
    } catch { return `Installed (${PLIST}) but not loaded. Run: sidequest service install`; }
  }
  if (process.platform === "linux") {
    if (!existsSync(UNIT)) return "Not installed. Run: sidequest service install";
    try { return execFileSync("systemctl", ["--user", "is-active", "sidequest.service"], { encoding: "utf8" }).trim(); }
    catch { return "Installed but not active."; }
  }
  return "Service management isn't supported on this platform.";
}
