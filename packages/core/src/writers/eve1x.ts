import { writeProjectFile } from "../tree.js";
import type { ReasoningEffort } from "../types.js";

export interface SubagentSpec {
  name: string;
  description: string;
  model: string;
  reasoning?: ReasoningEffort;
  instructions: string;
  toolExposure?: "default" | "deferred" | "hidden";
}

export interface MemorySlotSpec {
  slot: string;
  description: string;
  scope: "principal" | "shared-space" | "static";
  staticScopeKey?: string;
}

export interface HookSpec {
  name: string;
  events: Array<"session.started" | "turn.settled" | "call.settled" | "content.completed">;
  description?: string;
}

export interface SandboxSpec {
  provider: "default" | "vercel" | "docker" | "just-bash";
  networkPolicy?: "deny-all" | "allow-all";
  idleTimeoutMs?: number;
}

export interface ExtensionMountSpec {
  name: string;
  packageName: "eve/extensions/code" | "eve/extensions/git" | "eve/extensions/computer-use" | string;
}

export function slugifyIdentifier(raw: string, separator: "-" | "_" = "-"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, separator)
    .replace(new RegExp(`^${separator}+|${separator}+$`, "g"), "");
  return cleaned || `item${separator}1`;
}

export function generateSubagentAgentTs(spec: SubagentSpec): string {
  const lines = ['import { defineAgent } from "eve";', "", "export default defineAgent({"];
  lines.push(`  description: ${JSON.stringify(spec.description)},`);
  lines.push(`  model: ${JSON.stringify(spec.model)},`);
  if (spec.reasoning && spec.reasoning !== "provider-default") {
    lines.push(`  reasoning: ${JSON.stringify(spec.reasoning)},`);
  }
  if (spec.toolExposure === "deferred") {
    lines.push('  tool: "deferred",');
  } else if (spec.toolExposure === "hidden") {
    lines.push("  tool: false,");
  }
  lines.push("});", "");
  return lines.join("\n");
}

export async function writeSubagent(
  projectRoot: string,
  spec: SubagentSpec,
): Promise<{ agentTsPath: string; instructionsPath: string }> {
  const slug = slugifyIdentifier(spec.name, "-");
  const agentTsPath = `agent/subagents/${slug}/agent.ts`;
  const instructionsPath = `agent/subagents/${slug}/instructions.md`;
  await writeProjectFile(projectRoot, agentTsPath, generateSubagentAgentTs(spec));
  await writeProjectFile(projectRoot, instructionsPath, `${spec.instructions.trim()}\n`);
  return { agentTsPath, instructionsPath };
}

export function generateMemorySlotFile(spec: MemorySlotSpec): string {
  if (spec.scope === "shared-space") {
    return `import { defineMemory } from "eve/memory";
import { fileMemory } from "eve/memory/file";

export default defineMemory({
  description: ${JSON.stringify(spec.description)},
  provider: fileMemory(),
  scope: (ctx) => {
    const space = ctx.conversation?.space;
    return space?.type === "shared" ? space.id : null;
  },
});
`;
  }

  if (spec.scope === "static") {
    return `import { defineMemory } from "eve/memory";
import { fileMemory } from "eve/memory/file";

export default defineMemory({
  description: ${JSON.stringify(spec.description)},
  provider: fileMemory(),
  scope: ${JSON.stringify(spec.staticScopeKey ?? spec.slot)},
});
`;
  }

  return `import { defineMemory } from "eve/memory";
import { fileMemory } from "eve/memory/file";
import { byPrincipal } from "eve/memory/scope";

export default defineMemory({
  description: ${JSON.stringify(spec.description)},
  provider: fileMemory(),
  scope: byPrincipal,
});
`;
}

export async function writeMemorySlot(
  projectRoot: string,
  spec: MemorySlotSpec,
): Promise<string> {
  const slug = slugifyIdentifier(spec.slot, "-");
  const relPath = `agent/memory/${slug}.ts`;
  await writeProjectFile(projectRoot, relPath, generateMemorySlotFile(spec));
  return relPath;
}

export function generateHookFile(spec: HookSpec): string {
  const handlers: string[] = [];
  for (const eventName of spec.events) {
    if (eventName === "session.started") {
      handlers.push(`    async "session.started"(_event, ctx) {
      console.info("[eve:hook] session started", {
        sessionId: ctx.session.id,
        channel: ctx.channel.kind,
      });
    },`);
    } else if (eventName === "call.settled") {
      handlers.push(`    async "call.settled"(event, ctx) {
      console.info("[eve:hook] call settled", {
        sessionId: ctx.session.id,
        callId: event.data.callId,
        outcome: event.data.outcome,
      });
    },`);
    } else if (eventName === "turn.settled") {
      handlers.push(`    async "turn.settled"(event, ctx) {
      console.info("[eve:hook] turn settled", {
        sessionId: ctx.session.id,
        turnId: event.data.turnId,
        outcome: event.data.outcome,
      });
    },`);
    } else if (eventName === "content.completed") {
      handlers.push(`    async "content.completed"(event, ctx) {
      if (event.data.phase !== "reply" || event.data.kind !== "text") return;
      console.info("[eve:hook] reply completed", {
        sessionId: ctx.session.id,
        chars: String(event.data.value ?? "").length,
      });
    },`);
    }
  }

  const headerComment = spec.description ? `// ${spec.description}\n` : "";
  return `${headerComment}import { defineHook } from "eve/hooks";

export default defineHook({
  events: {
${handlers.join("\n")}
  },
});
`;
}

export async function writeHook(projectRoot: string, spec: HookSpec): Promise<string> {
  const slug = slugifyIdentifier(spec.name, "-");
  const relPath = `agent/hooks/${slug}.ts`;
  await writeProjectFile(projectRoot, relPath, generateHookFile(spec));
  return relPath;
}

export function generateCodeModeFile(options?: {
  exclude?: string[];
  maxSubagents?: number;
}): string {
  const extra: string[] = [];
  if (options?.exclude?.length) {
    extra.push(`  exclude: ${JSON.stringify(options.exclude)},`);
  }
  if (typeof options?.maxSubagents === "number") {
    extra.push(`  maxSubagents: ${options.maxSubagents},`);
  }
  const extraBlock = extra.length ? `\n${extra.join("\n")}` : "";

  return `import { workflow } from "eve/tools/workflow";

// Code Mode: lets the model compose tools, MCP connections, and subagents in
// a single QuickJS-WASM JavaScript program with durable approval & wait support.
export default workflow({
  mode: "execute",
  tools: true,${extraBlock}
});
`;
}

export async function writeCodeModeTool(
  projectRoot: string,
  options?: { exclude?: string[]; maxSubagents?: number },
): Promise<string> {
  const relPath = "agent/tools/workflow.ts";
  await writeProjectFile(projectRoot, relPath, generateCodeModeFile(options));
  return relPath;
}

export function generateSandboxFile(spec: SandboxSpec): string {
  const idleOpt =
    typeof spec.idleTimeoutMs === "number" ? `{ idleTimeoutMs: ${spec.idleTimeoutMs} }` : "";

  if (spec.provider === "vercel") {
    const openArg = spec.networkPolicy ? `{ networkPolicy: ${JSON.stringify(spec.networkPolicy)} }` : "";
    return `import { defineSandbox } from "eve/sandbox";
import { VercelSandbox } from "eve/sandbox/vercel";

export const environment = VercelSandbox.environment(${idleOpt});

export default defineSandbox(async () => {
  return environment.open(${openArg});
});
`;
  }

  if (spec.provider === "docker") {
    return `import { defineSandbox } from "eve/sandbox";
import { DockerSandbox } from "eve/sandbox/docker";

export const environment = DockerSandbox.environment(${idleOpt});

export default defineSandbox(() => environment.open());
`;
  }

  if (spec.provider === "just-bash") {
    return `import { defineSandbox } from "eve/sandbox";
import { JustBashSandbox } from "eve/sandbox/just-bash";

export const environment = JustBashSandbox.environment();

export default defineSandbox(() => environment.open());
`;
  }

  return `import { DefaultSandbox, defineSandbox } from "eve/sandbox";

export const environment = DefaultSandbox.environment(${idleOpt});

export default defineSandbox(() => environment.open());
`;
}

export async function writeSandboxConfig(
  projectRoot: string,
  spec: SandboxSpec,
): Promise<string> {
  const relPath = "agent/sandbox/sandbox.ts";
  await writeProjectFile(projectRoot, relPath, generateSandboxFile(spec));
  return relPath;
}

export function generateExtensionMountFile(spec: ExtensionMountSpec): string {
  if (
    spec.packageName === "eve/extensions/code" ||
    spec.packageName === "eve/extensions/git" ||
    spec.packageName === "eve/extensions/computer-use"
  ) {
    return `import extension from ${JSON.stringify(spec.packageName)};

export default extension();
`;
  }
  return `export { default } from ${JSON.stringify(spec.packageName)};
`;
}

export async function writeExtensionMount(
  projectRoot: string,
  spec: ExtensionMountSpec,
): Promise<string> {
  const slug = slugifyIdentifier(spec.name, "-");
  const relPath = `agent/extensions/${slug}.ts`;
  await writeProjectFile(projectRoot, relPath, generateExtensionMountFile(spec));
  return relPath;
}

export function generateInstrumentationFile(kind: "otel" | "local-traces" = "local-traces"): string {
  if (kind === "otel") {
    return `import { otel } from "eve/instrumentation/otel";

export default otel({});
`;
  }
  return `import { localTraces } from "eve/instrumentation/otel";

export default localTraces();
`;
}

export async function writeInstrumentation(
  projectRoot: string,
  name = "traces",
  kind: "otel" | "local-traces" = "local-traces",
): Promise<string> {
  const slug = slugifyIdentifier(name, "-");
  const relPath = `agent/instrumentation/${slug}.ts`;
  await writeProjectFile(projectRoot, relPath, generateInstrumentationFile(kind));
  return relPath;
}
