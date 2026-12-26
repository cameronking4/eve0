import { access, mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { readProjectFile } from "../tree.js";
import { stageProjectFile, stageProjectFileDeletion } from "../staging.js";
import type { StagingManifest } from "../staging.js";
import type { ApprovalMode } from "../types.js";

const CONNECTION_FILE_PATH = /^agent\/connections\/[a-z0-9-]+\.ts$/;
const CONNECTION_SLUG_RE = /^[a-z][a-z0-9-]{0,47}$/;

export type ConnectionAuthSpec =
  | { kind: "none" }
  | { kind: "connect"; connector: string; service?: string; principalType?: "app" | "user" }
  | { kind: "bearer-env"; envVar: string; principalType?: "app" | "user" }
  | { kind: "header"; headers: Array<{ header: string; envVar: string }> };

export interface ConnectionCatalogEntry {
  slug: string;
  label: string;
  hint?: string;
  description: string;
  protocols: readonly ("mcp" | "openapi")[];
  mcp?: { url: string };
  openapi?: { spec: string; baseUrl?: string };
  auth: ConnectionAuthSpec;
  defaultApproval?: Exclude<ApprovalMode, "none">;
  docsUrl?: string;
}

export interface CustomConnectionInput {
  slug: string;
  description: string;
  protocols: readonly ("mcp" | "openapi")[];
  mcp?: { url: string };
  openapi?: { spec: string; baseUrl?: string };
  auth: ConnectionAuthSpec;
  approval?: Exclude<ApprovalMode, "none">;
}

export interface ConnectionMutationResult {
  slug: string;
  protocol: "mcp" | "openapi";
  action: "created" | "updated" | "skipped";
  filesWritten: string[];
  packageJsonUpdated: Array<{ path: string; added: string[] }>;
  envKeysRequired: string[];
  envKeysAdded: string[];
}

/**
 * Self-contained catalog of modern MCP & OpenAPI connections targeting Eve 1.28's
 * `defineMcpClientConnection` and `defineOpenAPIConnection` APIs (replacing the
 * removed `eve/setup/scaffold` module from Eve 0.x).
 */
export const CONNECTION_CATALOG: readonly ConnectionCatalogEntry[] = [
  {
    slug: "linear",
    label: "Linear",
    description: "Linear workspace issues, projects, cycles, and comments.",
    protocols: ["mcp"],
    mcp: { url: "https://mcp.linear.app/mcp" },
    auth: { kind: "connect", connector: "linear", service: "mcp.linear.app", principalType: "user" },
    defaultApproval: "once",
    docsUrl: "https://eve.dev/docs/connections",
  },
  {
    slug: "github",
    label: "GitHub",
    description: "GitHub repositories, issues, pull requests, and code search.",
    protocols: ["mcp"],
    mcp: { url: "https://api.githubcopilot.com/mcp/" },
    auth: { kind: "bearer-env", envVar: "GITHUB_TOKEN", principalType: "app" },
    defaultApproval: "once",
    docsUrl: "https://eve.dev/docs/connections/mcp",
  },
  {
    slug: "stripe",
    label: "Stripe",
    description: "Stripe customers, charges, disputes, invoices, and subscriptions.",
    protocols: ["mcp"],
    mcp: { url: "https://mcp.stripe.com" },
    auth: { kind: "bearer-env", envVar: "STRIPE_SECRET_KEY", principalType: "app" },
    defaultApproval: "always",
    docsUrl: "https://eve.dev/docs/connections/mcp",
  },
  {
    slug: "notion",
    label: "Notion",
    description: "Notion pages, databases, comments, and workspace search.",
    protocols: ["mcp"],
    mcp: { url: "https://mcp.notion.com/mcp" },
    auth: { kind: "connect", connector: "notion", service: "mcp.notion.com", principalType: "user" },
    defaultApproval: "once",
    docsUrl: "https://eve.dev/docs/connections/mcp",
  },
  {
    slug: "sentry",
    label: "Sentry",
    description: "Sentry error tracking, stack traces, issues, and release health.",
    protocols: ["mcp"],
    mcp: { url: "https://mcp.sentry.dev/mcp" },
    auth: { kind: "bearer-env", envVar: "SENTRY_AUTH_TOKEN", principalType: "app" },
    defaultApproval: "never",
    docsUrl: "https://eve.dev/docs/connections/mcp",
  },
  {
    slug: "vercel",
    label: "Vercel",
    description: "Vercel projects, deployments, logs, domains, and environment variables.",
    protocols: ["mcp"],
    mcp: { url: "https://mcp.vercel.com" },
    auth: { kind: "connect", connector: "vercel", service: "mcp.vercel.com", principalType: "user" },
    defaultApproval: "once",
    docsUrl: "https://eve.dev/docs/connections/mcp",
  },
  {
    slug: "context7",
    label: "Context7 Docs",
    description: "Up-to-date library and framework documentation search via MCP.",
    protocols: ["mcp"],
    mcp: { url: "https://mcp.context7.com/mcp" },
    auth: { kind: "none" },
    defaultApproval: "never",
    docsUrl: "https://eve.dev/docs/connections/mcp",
  },
  {
    slug: "supabase",
    label: "Supabase",
    description: "Supabase Postgres database, migrations, edge functions, and logs.",
    protocols: ["mcp"],
    mcp: { url: "https://mcp.supabase.com/mcp" },
    auth: { kind: "bearer-env", envVar: "SUPABASE_ACCESS_TOKEN", principalType: "app" },
    defaultApproval: "once",
    docsUrl: "https://eve.dev/docs/connections/mcp",
  },
] as const;

export function isValidConnectionSlug(slug: string): boolean {
  return CONNECTION_SLUG_RE.test(slug.trim());
}

export function getCatalogEntry(slug: string): ConnectionCatalogEntry | undefined {
  return CONNECTION_CATALOG.find((entry) => entry.slug === slug);
}

export async function listAuthoredConnections(projectRoot: string): Promise<string[]> {
  const dir = join(projectRoot, "agent/connections");
  try {
    const entries = await readdir(dir);
    return entries
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".spec.ts"))
      .map((f) => f.replace(/\.ts$/, ""))
      .sort();
  } catch {
    return [];
  }
}

function renderAuthAndHeaders(auth: ConnectionAuthSpec): {
  imports: string[];
  fields: string[];
} {
  const imports: string[] = [];
  const fields: string[] = [];

  switch (auth.kind) {
    case "connect": {
      imports.push('import { connect } from "@vercel/connect/eve";');
      const principal = auth.principalType ?? "user";
      if (principal === "app") {
        fields.push(
          `  auth: connect({ connector: ${JSON.stringify(auth.connector)}, principalType: "app" }),`,
        );
      } else {
        fields.push(`  auth: connect(${JSON.stringify(auth.connector)}),`);
      }
      break;
    }
    case "bearer-env": {
      const principal = auth.principalType ?? "app";
      fields.push(
        `  auth: {
    principalType: ${JSON.stringify(principal)},
    getToken: async () => ({ token: process.env.${auth.envVar}! }),
  },`,
      );
      break;
    }
    case "header": {
      const entries = auth.headers
        .map((h) => `    ${JSON.stringify(h.header)}: process.env.${h.envVar}!,`)
        .join("\n");
      fields.push(`  headers: {\n${entries}\n  },`);
      break;
    }
    case "none":
      break;
  }

  return { imports, fields };
}

export function generateConnectionFile(
  entry: ConnectionCatalogEntry | CustomConnectionInput,
  protocol: "mcp" | "openapi" = entry.protocols[0] ?? "mcp",
): string {
  const { imports, fields } = renderAuthAndHeaders(entry.auth);
  const approval =
    ("approval" in entry ? entry.approval : undefined) ??
    ("defaultApproval" in entry ? entry.defaultApproval : undefined);

  if (approval && approval !== "never") {
    imports.push(`import { ${approval} } from "eve/tools/approval";`);
    fields.push(`  approval: ${approval}(),`);
  }

  if (protocol === "openapi") {
    const spec = entry.openapi?.spec ?? "https://api.example.com/openapi.json";
    const baseUrlLine = entry.openapi?.baseUrl
      ? `  baseUrl: ${JSON.stringify(entry.openapi.baseUrl)},\n`
      : "";
    const extraImports = imports.length ? `${imports.join("\n")}\n` : "";
    const extraFields = fields.length ? `\n${fields.join("\n")}` : "";
    return `import { defineOpenAPIConnection } from "eve/connections";
${extraImports}
export default defineOpenAPIConnection({
  spec: ${JSON.stringify(spec)},
${baseUrlLine}  description: ${JSON.stringify(entry.description)},${extraFields}
});
`;
  }

  const url = entry.mcp?.url ?? "https://mcp.example.com/mcp";
  const extraImports = imports.length ? `${imports.join("\n")}\n` : "";
  const extraFields = fields.length ? `\n${fields.join("\n")}` : "";
  return `import { defineMcpClientConnection } from "eve/connections";
${extraImports}
export default defineMcpClientConnection({
  url: ${JSON.stringify(url)},
  description: ${JSON.stringify(entry.description)},${extraFields}
});
`;
}

export async function ensureConnection(options: {
  projectRoot: string;
  slug?: string;
  protocol: "mcp" | "openapi";
  entry: ConnectionCatalogEntry | CustomConnectionInput;
  force?: boolean;
}): Promise<ConnectionMutationResult> {
  const slug = (options.slug ?? options.entry.slug).trim();
  if (!isValidConnectionSlug(slug)) {
    throw new Error(
      "Connection name must be lowercase letters, numbers, or hyphens (e.g. linear, my-api)",
    );
  }

  const relPath = connectionFilePath(slug);
  const absPath = join(options.projectRoot, relPath);
  const existed = await projectPathExists(options.projectRoot, relPath);
  const envKeysRequired =
    options.entry.auth.kind === "bearer-env"
      ? [options.entry.auth.envVar]
      : options.entry.auth.kind === "header"
        ? options.entry.auth.headers.map((h) => h.envVar)
        : [];

  if (!options.force && existed) {
    return {
      slug,
      protocol: options.protocol,
      action: "skipped",
      filesWritten: [],
      packageJsonUpdated: [],
      envKeysRequired,
      envKeysAdded: [],
    };
  }

  const content = generateConnectionFile(options.entry, options.protocol);
  await mkdir(dirname(absPath), { recursive: true });
  await writeFile(absPath, content, "utf-8");

  return {
    slug,
    protocol: options.protocol,
    action: existed ? "updated" : "created",
    filesWritten: [absPath],
    packageJsonUpdated: [],
    envKeysRequired,
    envKeysAdded: [],
  };
}

function normalizeConnectionPath(sourcePath: string): string {
  return sourcePath.replace(/^\/+/, "");
}

function connectionFilePath(slug: string): string {
  return `agent/connections/${slug}.ts`;
}

async function projectPathExists(projectRoot: string, relPath: string): Promise<boolean> {
  try {
    await access(join(projectRoot, relPath));
    return true;
  } catch {
    return false;
  }
}

function assertSingleFileConnectionPath(sourcePath: string): string {
  const normalized = normalizeConnectionPath(sourcePath);
  if (!CONNECTION_FILE_PATH.test(normalized)) {
    throw new Error(
      "Only single-file connections in agent/connections/<slug>.ts can be managed here.",
    );
  }
  return normalized;
}

export async function stageConnectionDeletion(
  projectRoot: string,
  sourcePath: string,
): Promise<StagingManifest> {
  const normalized = assertSingleFileConnectionPath(sourcePath);
  return stageProjectFileDeletion(projectRoot, normalized);
}

export async function renameAuthoredConnection(
  projectRoot: string,
  sourcePath: string,
  newSlug: string,
): Promise<{ oldPath: string; newPath: string; slug: string }> {
  const oldPath = assertSingleFileConnectionPath(sourcePath);

  const slug = newSlug.trim();
  if (!isValidConnectionSlug(slug)) {
    throw new Error(
      "Connection name must be lowercase letters, numbers, or hyphens (e.g. linear, my-api)",
    );
  }

  const newPath = connectionFilePath(slug);
  if (newPath === oldPath) {
    return { oldPath, newPath, slug };
  }

  if (await projectPathExists(projectRoot, newPath)) {
    throw new Error(`Connection "${slug}" already exists`);
  }

  const content = await readProjectFile(projectRoot, oldPath);
  await stageProjectFile(projectRoot, newPath, content);
  await stageProjectFileDeletion(projectRoot, oldPath);

  return { oldPath, newPath, slug };
}

export type McpAuthKind = "none" | "connect" | "bearer-env" | "header";

export interface AddCustomMcpConnectionInput {
  slug: string;
  description: string;
  url: string;
  authKind: McpAuthKind;
  /** Vercel Connect connector id (e.g. `linear`). */
  connector?: string;
  /** Managed connector service host (e.g. `mcp.linear.app`). */
  service?: string;
  /** Environment variable for bearer token auth. */
  envVar?: string;
  /** Request header name for API key auth. */
  headerName?: string;
  /** Environment variable supplying the header value. */
  headerEnvVar?: string;
  /** Optional protocol override (defaults to mcp). */
  protocol?: "mcp" | "openapi";
  /** Optional approval gate. */
  approval?: Exclude<ApprovalMode, "none">;
}

function authSpecForInput(input: AddCustomMcpConnectionInput): ConnectionAuthSpec {
  switch (input.authKind) {
    case "connect":
      if (!input.connector?.trim()) {
        throw new Error("connector is required for OAuth via Vercel Connect");
      }
      return {
        kind: "connect",
        connector: input.connector.trim(),
        service: input.service?.trim() || undefined,
      };
    case "bearer-env":
      if (!input.envVar?.trim()) {
        throw new Error("envVar is required for bearer token auth");
      }
      return { kind: "bearer-env", envVar: input.envVar.trim(), principalType: "app" };
    case "header":
      if (!input.headerName?.trim() || !input.headerEnvVar?.trim()) {
        throw new Error("headerName and headerEnvVar are required for header auth");
      }
      return {
        kind: "header",
        headers: [{ header: input.headerName.trim(), envVar: input.headerEnvVar.trim() }],
      };
    case "none":
    default:
      return { kind: "none" };
  }
}

export function buildCustomMcpConnectionInput(
  input: AddCustomMcpConnectionInput,
): CustomConnectionInput {
  const slug = input.slug.trim();
  if (!isValidConnectionSlug(slug)) {
    throw new Error(
      "Connection name must be lowercase letters, numbers, or hyphens (e.g. linear, my-api)",
    );
  }
  const url = input.url.trim();
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    throw new Error(
      "Connection URL must use HTTP or HTTPS (Streamable HTTP MCP or OpenAPI spec). Stdio is not supported.",
    );
  }

  const protocol = input.protocol ?? "mcp";
  return {
    slug,
    description: input.description.trim() || `${protocol.toUpperCase()} connection: ${slug}`,
    protocols: [protocol],
    mcp: protocol === "mcp" ? { url } : undefined,
    openapi: protocol === "openapi" ? { spec: url } : undefined,
    auth: authSpecForInput(input),
    approval: input.approval,
  };
}

async function stageConnectionMutation(
  projectRoot: string,
  result: ConnectionMutationResult,
): Promise<string[]> {
  const staged: string[] = [];

  for (const absPath of result.filesWritten) {
    const rel = relative(projectRoot, absPath).replace(/\\/g, "/");
    const content = await readProjectFile(projectRoot, rel);
    await stageProjectFile(projectRoot, rel, content);
    staged.push(rel);
  }

  for (const mutation of result.packageJsonUpdated) {
    const rel = relative(projectRoot, mutation.path).replace(/\\/g, "/");
    const content = await readProjectFile(projectRoot, rel);
    await stageProjectFile(projectRoot, rel, content);
    if (!staged.includes(rel)) staged.push(rel);
  }

  return staged;
}

export async function addMcpConnectionFromCatalog(
  projectRoot: string,
  catalogSlug: string,
  force = false,
): Promise<{ result: ConnectionMutationResult; staged: string[] }> {
  const entry = getCatalogEntry(catalogSlug);
  if (!entry) {
    throw new Error(`Unknown connection: ${catalogSlug}`);
  }
  const protocol = entry.protocols[0] ?? "mcp";

  const result = await ensureConnection({
    projectRoot,
    protocol,
    entry,
    force,
  });

  const staged = await stageConnectionMutation(projectRoot, result);
  return { result, staged };
}

export async function addCustomMcpConnection(
  projectRoot: string,
  input: AddCustomMcpConnectionInput,
  force = false,
): Promise<{ result: ConnectionMutationResult; staged: string[] }> {
  const entry = buildCustomMcpConnectionInput(input);
  const protocol = input.protocol ?? "mcp";

  const result = await ensureConnection({
    projectRoot,
    slug: entry.slug,
    protocol,
    entry,
    force,
  });

  const staged = await stageConnectionMutation(projectRoot, result);
  return { result, staged };
}
