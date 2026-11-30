import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface LinkConfig {
  name: string;
  url: string;
  category?: string;
  description?: string;
}

export interface AppConfig {
  port: number;
  host: string;
  publicBaseUrl: string | null;
  allowedOrigins: string[];
  trustProxy: boolean;
  sessionSecret: string;
  iapEmailHeader: string;
  rdpHost: string;
  rdpPort: number;
  useSudo: boolean;
  vmUserShell: string;
  vmUserGroups: string[];
  setupUserScript: string | null;
  onConnectScript: string | null;
  hasExplicitOnConnectOverride: boolean;
  keepSessionsRunning: boolean;
  isCompiledBinary: boolean;
  maxConnectCpuAvg5m: number;
  portalHost: string | null;
  portalAdminClientId: string | null;
  portalAdminClientSecret: string | null;
  links: LinkConfig[];
  linksFile: string | null;
  usersFile: string;
  dataDir: string;
  configDir: string;
  publicDir: string;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}

function normalizeLinkItems(items: unknown[], defaultCategory?: string): LinkConfig[] {
  return items
    .filter(
      (item): item is { name: string; url: string; category?: unknown; description?: unknown } =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as { name?: unknown }).name === "string" &&
        (item as { name: string }).name.trim().length > 0 &&
        typeof (item as { url?: unknown }).url === "string" &&
        (item as { url: string }).url.trim().length > 0
    )
    .map((item) => {
      const explicitCategory = typeof item.category === "string" ? item.category.trim() : "";
      const category = explicitCategory || defaultCategory?.trim() || "";
      const description = typeof item.description === "string" ? item.description.trim() : "";
      const link: LinkConfig = { name: item.name.trim(), url: item.url.trim() };
      if (category) link.category = category;
      if (description) link.description = description;
      return link;
    });
}

function normalizeLinksData(parsed: unknown): LinkConfig[] {
  if (Array.isArray(parsed)) {
    return normalizeLinkItems(parsed);
  }
  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.links)) {
      return normalizeLinkItems(obj.links);
    }
    const grouped: LinkConfig[] = [];
    for (const [category, items] of Object.entries(obj)) {
      if (Array.isArray(items)) {
        grouped.push(...normalizeLinkItems(items, category));
      }
    }
    return grouped;
  }
  return [];
}

function parseLinks(value: string | undefined): LinkConfig[] {
  const raw = value?.trim();
  if (!raw) return [];
  try {
    return normalizeLinksData(JSON.parse(raw));
  } catch {
    console.warn("[config] Invalid LINKS JSON; ignoring.");
    return [];
  }
}

function loadLinksFile(filePath: string): LinkConfig[] | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw.trim()) return [];
    return normalizeLinksData(Bun.YAML.parse(raw));
  } catch (err) {
    console.warn(`[config] Failed to load LINKS_FILE (${filePath}):`, err instanceof Error ? err.message : err);
    return null;
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  // Automatically use `sudo -n` when not running as root unless explicitly disabled via USE_SUDO=false
  const useSudo = !isRoot && parseBool(env.USE_SUDO, true);

  let sessionSecret = env.SESSION_SECRET?.trim() ?? "";
  if (!sessionSecret) {
    sessionSecret = crypto.randomBytes(32).toString("hex");
  }

  const startDir = process.cwd();
  const isCompiledBinary = import.meta.dir.startsWith("/$bunfs");
  const baseDir = isCompiledBinary ? startDir : path.resolve(import.meta.dir, "..");

  const rawOnConnect = env.ON_CONNECT_SCRIPT?.trim();
  const hasExplicitOnConnectOverride = Boolean(rawOnConnect);
  const onConnectScript =
    rawOnConnect && ["false", "none", "off", "0"].includes(rawOnConnect.toLowerCase())
      ? null
      : rawOnConnect
        ? path.resolve(baseDir, rawOnConnect)
        : path.join(baseDir, "scripts", "on-connect.sh");

  const parsedMaxCpu = env.MAX_CONNECT_CPU_AVG_5M
    ? Number.parseFloat(env.MAX_CONNECT_CPU_AVG_5M)
    : Number.NaN;
  const maxConnectCpuAvg5m =
    Number.isFinite(parsedMaxCpu) && parsedMaxCpu > 0 && parsedMaxCpu <= 100 ? parsedMaxCpu : 70;

  const usersFile = env.USERS_FILE?.trim()
    ? path.resolve(startDir, env.USERS_FILE.trim())
    : path.join(startDir, "users.yaml");

  const linksFile = env.LINKS_FILE?.trim()
    ? path.resolve(startDir, env.LINKS_FILE.trim())
    : null;
  const links = (linksFile ? loadLinksFile(linksFile) : null) ?? parseLinks(env.LINKS);

  return {
    port: parsePort(env.PORT, 8080),
    host: env.HOST?.trim() || "0.0.0.0",
    publicBaseUrl: env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || null,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim().replace(/\/+$/, ""))
      .filter(Boolean),
    trustProxy: parseBool(env.TRUST_PROXY, true),
    sessionSecret,
    iapEmailHeader: (env.IAP_EMAIL_HEADER?.trim() || "x-goog-authenticated-user-email").toLowerCase(),
    rdpHost: env.RDP_HOST?.trim() || "127.0.0.1",
    rdpPort: parsePort(env.RDP_PORT, 3389),
    useSudo,
    vmUserShell: env.VM_USER_SHELL?.trim() || "/bin/bash",
    vmUserGroups: (env.VM_USER_GROUPS ?? "")
      .split(",")
      .map((g) => g.trim())
      .filter(Boolean),
    setupUserScript: env.SETUP_USER_SCRIPT?.trim() || null,
    onConnectScript,
    hasExplicitOnConnectOverride,
    keepSessionsRunning: parseBool(env.KEEP_SESSIONS_RUNNING, true),
    isCompiledBinary,
    maxConnectCpuAvg5m,
    portalHost: env.PORTAL_HOST?.trim().replace(/\/+$/, "") || null,
    portalAdminClientId: env.PORTAL_ADMIN_CLIENT_ID?.trim() || null,
    portalAdminClientSecret: env.PORTAL_ADMIN_CLIENT_SECRET?.trim() || null,
    links,
    linksFile,
    usersFile,
    dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(baseDir, "data"),
    configDir: path.join(baseDir, "config"),
    publicDir: path.join(baseDir, "public"),
  };
}
