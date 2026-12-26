import { runEve } from "../eve-cli.js";
import { fetchEveInfo } from "../manifest.js";
import { stageProjectFileDeletion, type StagingManifest } from "../staging.js";
import type { EveChannelInfo } from "../types.js";

export const CHANNEL_CATALOG = [
  {
    kind: "eve",
    label: "Eve (HTTP / dev chat)",
    description: "Built-in durable HTTP/SSE channel for `eve dev`, web UI, and Forge preview.",
    docsUrl: "https://eve.dev/docs/channels/eve",
  },
  {
    kind: "slack",
    label: "Slack",
    description: "Thread-aware Slack bot with interactive approvals, Stop button, and mentions.",
    docsUrl: "https://eve.dev/docs/channels/slack",
    cli: true,
  },
  {
    kind: "web",
    label: "Web Chat (Next.js / TanStack)",
    description: "Full web chat UI with `useEveAgent` and Vercel service composition.",
    docsUrl: "https://eve.dev/docs/guides/frontend/nextjs",
    cli: true,
  },
  {
    kind: "discord",
    label: "Discord",
    description: "Discord bot interactions and threads via `discordChannel()`.",
    docsUrl: "https://eve.dev/docs/channels/discord",
    cli: true,
  },
  {
    kind: "linear",
    label: "Linear",
    description: "Linear Agent Sessions triggered from issues and comments.",
    docsUrl: "https://eve.dev/docs/channels/linear",
    cli: true,
  },
  {
    kind: "github",
    label: "GitHub",
    description: "GitHub PR reviews, issue mentions, and repository workflows.",
    docsUrl: "https://eve.dev/docs/channels/github",
    cli: true,
  },
  {
    kind: "telegram",
    label: "Telegram",
    description: "Telegram chats, groups, and forum topics via `telegramChannel()`.",
    docsUrl: "https://eve.dev/docs/channels/telegram",
    cli: true,
  },
  {
    kind: "teams",
    label: "Microsoft Teams",
    description: "Teams messaging and adaptive approval cards via `teamsChannel()`.",
    docsUrl: "https://eve.dev/docs/channels/teams",
    cli: true,
  },
  {
    kind: "mcp",
    label: "MCP Server",
    description: "Expose this agent itself as an MCP server (`mcpChannel()`).",
    docsUrl: "https://eve.dev/docs/channels/mcp",
    cli: true,
  },
  {
    kind: "a2a",
    label: "A2A (Agent-to-Agent)",
    description: "Expose an Agent Card and A2A protocol endpoint (`a2aChannel()`).",
    docsUrl: "https://eve.dev/docs/channels/a2a",
    cli: true,
  },
] as const;

/** Channel kinds Forge can install via `eve add channel/<kind>`. */
export const EVE_CLI_CHANNEL_KINDS = [
  "slack",
  "web",
  "discord",
  "linear",
  "github",
  "telegram",
  "teams",
  "mcp",
  "a2a",
] as const;
export type EveCliChannelKind = (typeof EVE_CLI_CHANNEL_KINDS)[number];

export async function addChannelViaEveCli(
  projectRoot: string,
  kind: EveCliChannelKind,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    // Eve 1.x installs channels through the unified registry installer:
    // `eve add channel/<kind> --non-interactive --yes`.
    const { stdout, stderr, exitCode } = await runEve({
      cwd: projectRoot,
      args: ["add", `channel/${kind}`, "--non-interactive", "--yes"],
      maxBuffer: 10 * 1024 * 1024,
    });
    // Exit 0 = installed & configured; exit 2 = installed, awaiting interactive secret/answer.
    return { ok: exitCode === 0 || exitCode === 2, stdout, stderr };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? err.message ?? String(error),
    };
  }
}

/**
 * The Eve channel is created by `eve init`, never by a Forge template.
 * Verify it exists by asking the authoritative manifest.
 */
export async function verifyEveChannel(
  projectRoot: string,
): Promise<{ present: boolean; channels: string[] }> {
  const manifest = await fetchEveInfo(projectRoot);
  const channels = manifest.channels.map((c) => c.id);
  return { present: channels.includes("eve"), channels };
}

export async function listChannelFiles(projectRoot: string): Promise<string[]> {
  const { readdir } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const dir = join(projectRoot, "agent/channels");
  try {
    const files = await readdir(dir);
    return files.filter((f) => f.endsWith(".ts")).map((f) => `agent/channels/${f}`);
  } catch {
    return [];
  }
}

/** The Eve dev channel is required for local preview and must not be removed. */
export function isProtectedChannel(channel: Pick<EveChannelInfo, "id" | "sourcePath">): boolean {
  return (
    channel.id === "eve" ||
    channel.sourcePath === "agent/channels/eve.ts" ||
    channel.sourcePath?.endsWith("/channels/eve.ts") === true
  );
}

export async function stageChannelDeletion(
  projectRoot: string,
  sourcePath: string,
): Promise<StagingManifest> {
  const normalized = sourcePath.replace(/^\/+/, "");
  if (!normalized.startsWith("agent/channels/") || !normalized.endsWith(".ts")) {
    throw new Error(`Not a channel file: ${sourcePath}`);
  }
  const id = normalized.replace(/^agent\/channels\//, "").replace(/\.ts$/, "");
  if (id === "eve") {
    throw new Error("The Eve channel is required for local preview and cannot be deleted.");
  }
  return stageProjectFileDeletion(projectRoot, normalized);
}
