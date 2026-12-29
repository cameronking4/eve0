import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { EveCliError, runEveJson } from "./eve-cli.js";
import type {
  EveChannelInfo,
  EveConnectionInfo,
  EveDiagnostic,
  EveExtensionInfo,
  EveHookInfo,
  EveInstrumentationInfo,
  EveManifest,
  EveMemoryInfo,
  EveSandboxInfo,
  EveScheduleInfo,
  EveSkillInfo,
  EveSubagentInfo,
  EveToolInfo,
} from "./types.js";

const DEFAULT_HARNESS_TOOLS = [
  "bash",
  "read_file",
  "write_file",
  "edit_file",
  "grep",
  "glob",
  "web_search",
  "web_fetch",
];

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function toolNameFromPath(path: string): string {
  return basename(path).replace(/\.ts$/i, "");
}

function skillIdFromPath(path: string): string {
  return basename(path).replace(/\.(md|ts)$/i, "");
}

function agentRelativePath(logicalPath: string): string {
  const normalized = logicalPath.replace(/^\/+/, "");
  return normalized.startsWith("agent/") ? normalized : `agent/${normalized}`;
}

function parseToolEntry(entry: unknown, agentPrefix = "agent"): EveToolInfo {
  if (typeof entry === "string") {
    return {
      name: entry,
      sourcePath: `${agentPrefix}/tools/${entry}.ts`,
      needsApproval: false,
      approvalMode: "none",
    };
  }

  const raw = asRecord(entry) ?? {};
  const logicalPath = asString(raw.logicalPath) ?? asString(raw.sourcePath) ?? asString(raw.path);
  const sourcePath = logicalPath ? agentRelativePath(logicalPath) : undefined;
  const name =
    asString(raw.name) ??
    asString(raw.id) ??
    (sourcePath ? toolNameFromPath(sourcePath) : undefined) ??
    "unknown";

  const approval = raw.approval ?? raw.needsApproval;
  let approvalMode: EveToolInfo["approvalMode"] = "none";
  if (approval === true) approvalMode = "always";
  else if (typeof approval === "string") approvalMode = approval as EveToolInfo["approvalMode"];

  const definition = asRecord(raw.definition);
  const description =
    asString(raw.description) ??
    asString(definition?.description) ??
    asString(definition?.summary);

  return {
    name,
    description,
    sourcePath,
    needsApproval: approvalMode !== "none" && approvalMode !== "never",
    approvalMode,
  };
}

function parseSkillEntry(entry: unknown, agentPrefix = "agent"): EveSkillInfo {
  if (typeof entry === "string") {
    return {
      id: entry,
      sourcePath: `${agentPrefix}/skills/${entry}.md`,
    };
  }

  const raw = asRecord(entry) ?? {};
  const logicalPath = asString(raw.logicalPath) ?? asString(raw.sourcePath) ?? asString(raw.path);
  const sourcePath = logicalPath ? agentRelativePath(logicalPath) : undefined;
  const id =
    asString(raw.id) ??
    asString(raw.name) ??
    (sourcePath ? skillIdFromPath(sourcePath) : undefined) ??
    "unknown";

  const definition = asRecord(raw.definition);
  const description =
    asString(raw.description) ?? asString(definition?.description);

  return { id, description, sourcePath };
}

function parseChannel(entry: unknown): EveChannelInfo {
  if (typeof entry === "string") {
    return { id: entry, sourcePath: `agent/channels/${entry}.ts` };
  }
  const raw = asRecord(entry) ?? {};
  const logicalPath = asString(raw.logicalPath) ?? asString(raw.sourcePath) ?? asString(raw.path);
  const sourcePath = logicalPath ? agentRelativePath(logicalPath) : undefined;
  const id =
    asString(raw.id) ??
    asString(raw.name) ??
    (sourcePath ? basename(sourcePath).replace(/\.ts$/i, "") : "unknown");
  return {
    id,
    kind: asString(raw.kind) ?? asString(raw.type) ?? asString(raw.sourceKind),
    urlPath: asString(raw.urlPath),
    sourcePath: sourcePath ?? `agent/channels/${id}.ts`,
  };
}

function parseSchedule(entry: unknown): EveScheduleInfo {
  if (typeof entry === "string") {
    return {
      id: entry,
      sourcePath: `agent/schedules/${entry}.ts`,
    };
  }
  const raw = asRecord(entry) ?? {};
  const logicalPath = asString(raw.logicalPath) ?? asString(raw.sourcePath) ?? asString(raw.path);
  const sourcePath = logicalPath ? agentRelativePath(logicalPath) : undefined;
  const definition = asRecord(raw.definition);
  const id =
    asString(raw.id) ??
    asString(raw.name) ??
    (sourcePath ? skillIdFromPath(sourcePath) : undefined) ??
    "unknown";

  return {
    id,
    cron: asString(raw.cron) ?? asString(definition?.cron),
    timezone: asString(raw.timezone) ?? asString(definition?.timezone),
    sourcePath,
  };
}

function parseConnection(entry: unknown): EveConnectionInfo {
  if (typeof entry === "string") {
    return { id: entry, sourcePath: `agent/connections/${entry}.ts` };
  }
  const raw = asRecord(entry) ?? {};
  const logicalPath = asString(raw.logicalPath) ?? asString(raw.sourcePath) ?? asString(raw.path);
  const sourcePath = logicalPath ? agentRelativePath(logicalPath) : undefined;
  const id =
    asString(raw.connectionName) ??
    asString(raw.id) ??
    asString(raw.name) ??
    (sourcePath ? basename(sourcePath).replace(/\.ts$/i, "") : undefined) ??
    "unknown";

  const definition = asRecord(raw.definition);
  const description =
    asString(raw.description) ?? asString(definition?.description);

  return {
    id,
    description,
    sourcePath,
  };
}

function parseSubagent(entry: unknown): EveSubagentInfo {
  if (typeof entry === "string") {
    return { id: entry, sourcePath: `agent/subagents/${entry}/agent.ts` };
  }
  const raw = asRecord(entry) ?? {};
  const id = asString(raw.name) ?? asString(raw.id) ?? "unknown";
  const logicalPath = asString(raw.logicalPath) ?? asString(raw.sourcePath) ?? asString(raw.path);
  return {
    id,
    description: asString(raw.description),
    model: asString(raw.model),
    sourcePath: logicalPath ? agentRelativePath(logicalPath) : `agent/subagents/${id}/agent.ts`,
    remote: Boolean(raw.remote),
  };
}

function parseDiagnostic(raw: Record<string, unknown>): EveDiagnostic {
  const severity = asString(raw.severity) ?? "info";
  return {
    severity: severity === "error" || severity === "warning" ? severity : "info",
    message: asString(raw.message) ?? "Unknown diagnostic",
    sourcePath: asString(raw.sourcePath) ?? asString(raw.path),
  };
}

function parseDiagnosticsBlock(value: unknown): EveDiagnostic[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => asRecord(entry))
      .filter((entry): entry is Record<string, unknown> => entry !== undefined)
      .map(parseDiagnostic);
  }

  const summary = asRecord(value) ?? asRecord(asRecord(value)?.summary);
  if (!summary) return [];

  const diagnostics: EveDiagnostic[] = [];
  const errors = typeof summary.errors === "number" ? summary.errors : 0;
  const warnings = typeof summary.warnings === "number" ? summary.warnings : 0;

  if (errors > 0) {
    diagnostics.push({
      severity: "error",
      message: `${errors} discovery error(s) — see .eve/discovery/diagnostics.json`,
    });
  }
  if (warnings > 0) {
    diagnostics.push({
      severity: "warning",
      message: `${warnings} discovery warning(s) — see .eve/discovery/diagnostics.json`,
    });
  }
  return diagnostics;
}

export async function loadDiscoveryDiagnostics(projectRoot: string): Promise<EveDiagnostic[]> {
  try {
    const content = await readFile(
      join(projectRoot, ".eve/discovery/diagnostics.json"),
      "utf-8",
    );
    const parsed = JSON.parse(content) as Record<string, unknown>;
    return parseDiagnosticsBlock(parsed.diagnostics);
  } catch {
    return [];
  }
}

export function normalizeEveInfo(raw: Record<string, unknown>): EveManifest {
  if (raw.kind === "eve-agent-discovery-manifest") {
    return normalizeDiscoveryManifest(raw);
  }

  const agent = asRecord(raw.agent) ?? raw;
  const agentPrefix = "agent";

  const tools = asArray<unknown>(raw.tools ?? agent.tools).map((entry) =>
    parseToolEntry(entry, agentPrefix),
  );
  const skills = asArray<unknown>(raw.skills ?? agent.skills).map((entry) =>
    parseSkillEntry(entry, agentPrefix),
  );
  // Deduplicate channels by id (Eve 1.28 `eve info --json` lists one entry per route)
  const rawChannels = asArray<unknown>(raw.channels ?? agent.channels).map(parseChannel);
  const channelsById = new Map<string, EveChannelInfo>();
  for (const ch of rawChannels) {
    if (!channelsById.has(ch.id)) channelsById.set(ch.id, ch);
  }
  const channels = [...channelsById.values()];

  const schedules = asArray<unknown>(raw.schedules ?? agent.schedules).map(parseSchedule);
  const connections = asArray<unknown>(raw.connections ?? agent.connections).map(parseConnection);
  const subagents = asArray<unknown>(raw.subagents ?? agent.subagents).map(parseSubagent);

  const diagnostics = [
    ...parseDiagnosticsBlock(raw.diagnostics),
    ...parseDiagnosticsBlock(raw.diagnosticsSummary),
  ];

  const model =
    asString(agent.model) ??
    asString(asRecord(agent.config)?.model) ??
    asString(raw.model);

  const name =
    asString(raw.name) ??
    asString(agent.name) ??
    asString(raw.agentId);

  const toolInputSchemasRoot = asRecord(asRecord(raw.toolInputSchemas)?.root) as
    | Record<string, Record<string, unknown>>
    | undefined;

  return {
    name,
    model,
    tools,
    skills,
    channels,
    schedules,
    connections,
    subagents,
    memory: [],
    hooks: [],
    extensions: [],
    instrumentation: [],
    toolInputSchemas: toolInputSchemasRoot,
    diagnostics,
    raw,
  };
}

function normalizeDiscoveryManifest(raw: Record<string, unknown>): EveManifest {
  const diagnostics = [
    ...parseDiagnosticsBlock(raw.diagnostics),
    ...parseDiagnosticsBlock(raw.diagnosticsSummary),
  ];

  return {
    name: asString(raw.agentId),
    tools: asArray<unknown>(raw.tools).map((entry) => parseToolEntry(entry)),
    skills: asArray<unknown>(raw.skills).map((entry) => parseSkillEntry(entry)),
    channels: asArray<unknown>(raw.channels).map(parseChannel),
    schedules: asArray<unknown>(raw.schedules).map(parseSchedule),
    connections: asArray<unknown>(raw.connections).map(parseConnection),
    subagents: asArray<unknown>(raw.subagents).map(parseSubagent),
    memory: [],
    hooks: [],
    extensions: [],
    instrumentation: [],
    diagnostics,
    raw,
  };
}

export async function readCachedManifest(projectRoot: string): Promise<EveManifest | null> {
  const paths = [
    join(projectRoot, ".eve/discovery/agent-discovery-manifest.json"),
    join(projectRoot, ".eve/compile/compiled-agent-manifest.json"),
  ];

  for (const path of paths) {
    try {
      const content = await readFile(path, "utf-8");
      return normalizeEveInfo(JSON.parse(content) as Record<string, unknown>);
    } catch {
      // try next
    }
  }
  return null;
}

async function readStringFieldFromFile(
  projectRoot: string,
  sourcePath: string,
  field: string,
): Promise<string | undefined> {
  try {
    const content = await readFile(join(projectRoot, sourcePath), "utf-8");
    const match = content.match(
      new RegExp(`\\b${field}:\\s*("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')`),
    );
    if (!match) return undefined;
    return JSON.parse(match[1].replace(/^'|'$/g, '"')) as string;
  } catch {
    return undefined;
  }
}

async function readConnectionMetaFromFile(
  projectRoot: string,
  sourcePath: string,
): Promise<Partial<EveConnectionInfo>> {
  try {
    const content = await readFile(join(projectRoot, sourcePath), "utf-8");
    const protocol: "mcp" | "openapi" = content.includes("defineOpenAPIConnection")
      ? "openapi"
      : "mcp";
    const descMatch = content.match(/description:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
    const urlMatch = content.match(/(?:url|spec):\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
    const authKind = content.includes("connect(")
      ? "connect"
      : content.includes("getToken")
        ? "bearer-env"
        : content.includes("headers:")
          ? "header"
          : "none";
    const approvalMode = /\balways\s*\(/.test(content)
      ? "always"
      : /\bonce\s*\(/.test(content)
        ? "once"
        : /\bauto\s*\(/.test(content)
          ? "auto"
          : /\bnever\s*\(/.test(content)
            ? "never"
            : "none";

    return {
      protocol,
      description: descMatch ? (JSON.parse(descMatch[1].replace(/^'|'$/g, '"')) as string) : undefined,
      url: urlMatch ? (JSON.parse(urlMatch[1].replace(/^'|'$/g, '"')) as string) : undefined,
      authKind,
      approvalMode,
    };
  } catch {
    return {};
  }
}

async function discoverSubagentsFromDisk(projectRoot: string): Promise<EveSubagentInfo[]> {
  const dir = join(projectRoot, "agent/subagents");
  if (!existsSync(dir)) return [];
  const subagents: EveSubagentInfo[] = [];
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const sourcePath = `agent/subagents/${entry.name}/agent.ts`;
        if (!existsSync(join(projectRoot, sourcePath))) continue;
        const description = await readStringFieldFromFile(projectRoot, sourcePath, "description");
        const model = await readStringFieldFromFile(projectRoot, sourcePath, "model");
        subagents.push({ id: entry.name, description, model, sourcePath, remote: false });
      } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
        const id = entry.name.replace(/\.ts$/, "");
        const sourcePath = `agent/subagents/${entry.name}`;
        const description = await readStringFieldFromFile(projectRoot, sourcePath, "description");
        subagents.push({ id, description, sourcePath, remote: true });
      }
    }
  } catch {
    return [];
  }
  return subagents.sort((a, b) => a.id.localeCompare(b.id));
}

async function discoverMemoryFromDisk(projectRoot: string): Promise<EveMemoryInfo[]> {
  const results: EveMemoryInfo[] = [];
  const singleFile = join(projectRoot, "agent/memory.ts");
  if (existsSync(singleFile)) {
    const sourcePath = "agent/memory.ts";
    const raw = await readFile(singleFile, "utf-8").catch(() => "");
    results.push({
      id: "memory",
      description: await readStringFieldFromFile(projectRoot, sourcePath, "description"),
      provider: raw.includes("fileMemory") ? "fileMemory" : "custom",
      scope: raw.includes("byPrincipal") ? "byPrincipal" : "custom",
      sourcePath,
    });
    return results;
  }

  const dir = join(projectRoot, "agent/memory");
  if (!existsSync(dir)) return [];
  try {
    const files = await readdir(dir);
    for (const file of files) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
      const id = file.replace(/\.ts$/, "");
      const sourcePath = `agent/memory/${file}`;
      const raw = await readFile(join(projectRoot, sourcePath), "utf-8").catch(() => "");
      results.push({
        id,
        description: await readStringFieldFromFile(projectRoot, sourcePath, "description"),
        provider: raw.includes("fileMemory") ? "fileMemory" : "custom",
        scope: raw.includes("byPrincipal") ? "byPrincipal" : "custom",
        sourcePath,
      });
    }
  } catch {
    return [];
  }
  return results.sort((a, b) => a.id.localeCompare(b.id));
}

async function discoverHooksFromDisk(projectRoot: string): Promise<EveHookInfo[]> {
  const dir = join(projectRoot, "agent/hooks");
  if (!existsSync(dir)) return [];
  const results: EveHookInfo[] = [];
  try {
    const files = await readdir(dir);
    for (const file of files) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
      const id = file.replace(/\.ts$/, "");
      const sourcePath = `agent/hooks/${file}`;
      const raw = await readFile(join(projectRoot, sourcePath), "utf-8").catch(() => "");
      const events = [...raw.matchAll(/["']([a-z]+\.[a-z_]+|\*)["']\s*\(/g)].map((m) => m[1]);
      results.push({ id, events: [...new Set(events)], sourcePath });
    }
  } catch {
    return [];
  }
  return results.sort((a, b) => a.id.localeCompare(b.id));
}

async function discoverExtensionsFromDisk(projectRoot: string): Promise<EveExtensionInfo[]> {
  const dir = join(projectRoot, "agent/extensions");
  if (!existsSync(dir)) return [];
  const results: EveExtensionInfo[] = [];
  try {
    const files = await readdir(dir);
    for (const file of files) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
      const id = file.replace(/\.ts$/, "");
      const sourcePath = `agent/extensions/${file}`;
      const raw = await readFile(join(projectRoot, sourcePath), "utf-8").catch(() => "");
      const pkgMatch = raw.match(/from\s+["']([^"']+)["']/);
      results.push({ id, packageName: pkgMatch?.[1], sourcePath });
    }
  } catch {
    return [];
  }
  return results.sort((a, b) => a.id.localeCompare(b.id));
}

async function discoverSandboxFromDisk(projectRoot: string): Promise<EveSandboxInfo | undefined> {
  const candidates = ["agent/sandbox/sandbox.ts", "agent/sandbox.ts"];
  for (const sourcePath of candidates) {
    const abs = join(projectRoot, sourcePath);
    if (!existsSync(abs)) continue;
    const raw = await readFile(abs, "utf-8").catch(() => "");
    const provider: EveSandboxInfo["provider"] = raw.includes("VercelSandbox")
      ? "vercel"
      : raw.includes("DockerSandbox")
        ? "docker"
        : raw.includes("JustBashSandbox")
          ? "just-bash"
          : raw.includes("HostSandbox")
            ? "host"
            : raw.includes("DefaultSandbox")
              ? "default"
              : "custom";
    const netMatch = raw.match(/networkPolicy:\s*["']([^"']+)["']/);
    return { provider, networkPolicy: netMatch?.[1], sourcePath };
  }
  return undefined;
}

async function discoverInstrumentationFromDisk(
  projectRoot: string,
): Promise<EveInstrumentationInfo[]> {
  const dir = join(projectRoot, "agent/instrumentation");
  if (!existsSync(dir)) return [];
  try {
    const files = await readdir(dir);
    return files
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => ({ id: f.replace(/\.ts$/, ""), sourcePath: `agent/instrumentation/${f}` }))
      .sort((a, b) => a.id.localeCompare(b.id));
  } catch {
    return [];
  }
}

export async function fetchEveInfo(projectRoot: string): Promise<EveManifest> {
  try {
    const raw = await runEveJson<Record<string, unknown>>(projectRoot, ["info"]);
    const info = normalizeEveInfo(raw);
    const discovery = await readCachedManifest(projectRoot);
    if (!discovery) return info;
    return mergeManifests(info, discovery);
  } catch (error) {
    const cached = await readCachedManifest(projectRoot);
    if (cached) {
      return {
        ...cached,
        diagnostics: [
          {
            severity: "warning",
            message:
              "Using cached Eve manifest (eve info unavailable). Install Eve in the project or run forge dev for live diagnostics.",
          },
          ...cached.diagnostics,
        ],
      };
    }

    const hint = error instanceof EveCliError ? error.hint : undefined;
    const message = error instanceof Error ? error.message : String(error);
    return {
      tools: [],
      skills: [],
      channels: [],
      schedules: [],
      connections: [],
      subagents: [],
      memory: [],
      hooks: [],
      extensions: [],
      instrumentation: [],
      diagnostics: [
        {
          severity: "warning",
          message: `Could not run eve info: ${hint ?? message}`,
        },
      ],
    };
  }
}

function mergeManifests(info: EveManifest, discovery: EveManifest): EveManifest {
  const toolByName = new Map(discovery.tools.map((t) => [t.name, t]));
  const skillById = new Map(discovery.skills.map((s) => [s.id, s]));
  const connectionById = new Map(discovery.connections.map((c) => [c.id, c]));

  const connections =
    discovery.connections.length > 0
      ? discovery.connections.map((conn) => {
          const rich = connectionById.get(conn.id);
          if (!rich) return conn;
          return {
            ...conn,
            description: conn.description ?? rich.description,
            sourcePath: conn.sourcePath ?? rich.sourcePath,
          };
        })
      : info.connections;

  return {
    ...info,
    connections,
    tools: info.tools.map((tool) => {
      const rich = toolByName.get(tool.name);
      if (!rich) return tool;
      return {
        ...tool,
        description: tool.description ?? rich.description,
        sourcePath: tool.sourcePath ?? rich.sourcePath,
      };
    }),
    skills: info.skills.map((skill) => {
      const rich = skillById.get(skill.id);
      if (!rich) return skill;
      return {
        ...skill,
        description: skill.description ?? rich.description,
        sourcePath: skill.sourcePath ?? rich.sourcePath,
      };
    }),
  };
}

export async function enrichManifestFromDisk(
  projectRoot: string,
  manifest: EveManifest,
): Promise<EveManifest> {
  const { readAgentConfig, readToolApprovalFromFile } = await import("./writers/agent.js");
  const { listSchedules } = await import("./writers/schedule.js");

  const [agentConfig, diskSubagents, diskMemory, diskHooks, diskExtensions, diskSandbox, diskInstrumentation, diskSchedules] =
    await Promise.all([
      readAgentConfig(projectRoot),
      discoverSubagentsFromDisk(projectRoot),
      discoverMemoryFromDisk(projectRoot),
      discoverHooksFromDisk(projectRoot),
      discoverExtensionsFromDisk(projectRoot),
      discoverSandboxFromDisk(projectRoot),
      discoverInstrumentationFromDisk(projectRoot),
      listSchedules(projectRoot),
    ]);

  const enrichedTools = await Promise.all(
    manifest.tools.map(async (tool) => {
      let next = { ...tool };
      const sourcePath = next.sourcePath;
      if (sourcePath && existsSync(join(projectRoot, sourcePath))) {
        const meta = await readToolApprovalFromFile(join(projectRoot, sourcePath));
        next = { ...next, ...meta };
        if (!next.description) {
          const description = await readStringFieldFromFile(projectRoot, sourcePath, "description");
          if (description) next = { ...next, description };
        }
      } else if (sourcePath) {
        next = {
          ...next,
          sourcePath: undefined,
          kind: next.kind ?? "harness",
          description: next.description ?? `Default Eve harness tool: ${next.name}`,
        };
      }
      return next;
    }),
  );

  const codeMode = enrichedTools.some((t) => t.kind === "code-mode");

  let enrichedConnections = await Promise.all(
    manifest.connections.map(async (conn) => {
      if (!conn.sourcePath) return conn;
      const meta = await readConnectionMetaFromFile(projectRoot, conn.sourcePath);
      return {
        ...conn,
        ...meta,
        description: conn.description ?? meta.description,
        url: conn.url ?? meta.url,
      };
    }),
  );

  if (enrichedConnections.length === 0) {
    const { listAuthoredConnections } = await import("./writers/connection.js");
    const slugs = await listAuthoredConnections(projectRoot);
    enrichedConnections = await Promise.all(
      slugs.map(async (slug) => {
        const sourcePath = `agent/connections/${slug}.ts`;
        const meta = await readConnectionMetaFromFile(projectRoot, sourcePath);
        return { id: slug, sourcePath, ...meta };
      }),
    );
  }

  // Merge schedules with disk metadata (cron, timezone, sourcePath)
  const scheduleById = new Map(diskSchedules.map((s) => [s.id, s]));
  const enrichedSchedules: EveScheduleInfo[] = manifest.schedules.length
    ? manifest.schedules.map((s) => {
        const disk = scheduleById.get(s.id);
        return {
          ...s,
          cron: s.cron ?? disk?.cron,
          timezone: s.timezone ?? disk?.timezone,
          sourcePath: s.sourcePath ?? disk?.sourcePath,
        };
      })
    : diskSchedules.map((s) => ({
        id: s.id,
        cron: s.cron,
        timezone: s.timezone,
        sourcePath: s.sourcePath,
      }));

  // Merge subagents with disk metadata
  const subagentById = new Map(diskSubagents.map((s) => [s.id, s]));
  const manifestSubagents = manifest.subagents ?? [];
  const mergedSubagents: EveSubagentInfo[] =
    manifestSubagents.length > 0
      ? manifestSubagents.map((s) => ({ ...s, ...(subagentById.get(s.id) ?? {}) }))
      : diskSubagents;

  const existingNames = new Set(enrichedTools.map((t) => t.name));
  const harnessTools: EveToolInfo[] = DEFAULT_HARNESS_TOOLS.filter((n) => !existingNames.has(n)).map(
    (name) => ({
      name,
      description: `Default Eve harness tool: ${name}`,
      kind: "harness",
      needsApproval: name === "bash" || name === "write_file" || name === "edit_file",
      approvalMode: name === "bash" || name === "write_file" || name === "edit_file" ? "never" : "none",
    }),
  );

  const discoveryDiagnostics = await loadDiscoveryDiagnostics(projectRoot);
  const diagnosticKeys = new Set(manifest.diagnostics.map((d) => `${d.severity}:${d.message}`));
  const mergedDiagnostics = [
    ...manifest.diagnostics,
    ...discoveryDiagnostics.filter((d) => !diagnosticKeys.has(`${d.severity}:${d.message}`)),
  ];

  return {
    ...manifest,
    model: manifest.model ?? agentConfig.model,
    reasoning: agentConfig.reasoning,
    codeMode,
    zeroDataRetention: agentConfig.zeroDataRetention,
    tools: [...enrichedTools, ...harnessTools],
    connections: enrichedConnections,
    schedules: enrichedSchedules,
    subagents: mergedSubagents,
    memory: diskMemory,
    hooks: diskHooks,
    extensions: diskExtensions,
    sandbox: diskSandbox,
    instrumentation: diskInstrumentation,
    diagnostics: mergedDiagnostics,
  };
}
