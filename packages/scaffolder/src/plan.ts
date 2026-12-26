import { z } from "zod";
import { DEFAULT_EVE_MODEL } from "@forge/core";

export const reasoningEffortSchema = z.enum([
  "provider-default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);

export const approvalModeSchema = z.enum([
  "always",
  "once",
  "auto",
  "steered",
  "never",
  "none",
]);

export const scaffoldToolSchema = z.object({
  name: z.string(),
  description: z.string(),
  kind: z.enum(["tool", "workflow"]).default("tool").optional(),
  inputFields: z.array(
    z.object({
      name: z.string(),
      type: z.enum(["string", "number", "boolean", "string[]"]),
      description: z.string().optional(),
      optional: z.boolean().optional(),
    }),
  ),
  /** Eve 1.x approval mode (always | once | auto | steered | never | none). */
  approval: approvalModeSchema.optional(),
  /** Backward-compatible boolean alias for approval: "always". */
  needsApproval: z.boolean().optional(),
  /** Keep tool out of initial prompt; model discovers it on demand via eve__search. */
  deferred: z.boolean().optional(),
  /** Attach toModelOutput: offloadContent() so large payloads spill to sandbox files. */
  offloadContent: z.boolean().optional(),
  /** Optional confirmation prompt for workflow tools using ctx.ask(). */
  askPrompt: z.string().optional(),
  implementation: z.string().optional(),
});

export const scaffoldConnectionSchema = z.object({
  slug: z.string(),
  protocol: z.enum(["mcp", "openapi"]).default("mcp"),
  url: z.string(),
  description: z.string(),
  authKind: z.enum(["none", "connect", "bearer-env", "header"]).default("none"),
  connector: z.string().optional(),
  envVar: z.string().optional(),
  headerName: z.string().optional(),
  headerEnvVar: z.string().optional(),
  approval: z.enum(["always", "once", "auto", "never"]).optional(),
});

export const scaffoldMemorySchema = z.object({
  slot: z.string(),
  description: z.string(),
  scope: z.enum(["principal", "shared-space", "static"]).default("principal"),
  staticScopeKey: z.string().optional(),
});

export const scaffoldSubagentSchema = z.object({
  name: z.string(),
  description: z.string(),
  model: z.string().default(DEFAULT_EVE_MODEL),
  reasoning: reasoningEffortSchema.optional(),
  instructions: z.string(),
  toolExposure: z.enum(["default", "deferred", "hidden"]).optional(),
});

export const scaffoldHookSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  events: z
    .array(z.enum(["session.started", "turn.settled", "call.settled", "content.completed"]))
    .min(1),
});

export const scaffoldExtensionSchema = z.object({
  name: z.string(),
  packageName: z.string(),
});

export const scaffoldPlanSchema = z.object({
  name: z.string(),
  model: z.string().default(DEFAULT_EVE_MODEL),
  reasoning: reasoningEffortSchema.optional(),
  /** Optional dynamic multi-model routing via `auto()` from `eve/models` (typesafe-ai/jev). */
  modelRouting: z
    .object({
      strategy: z.literal("auto"),
      fallback: z.string(),
      options: z.array(
        z.object({
          model: z.string(),
          when: z.string(),
          reasoning: reasoningEffortSchema.optional(),
        }),
      ),
    })
    .optional(),
  compaction: z
    .object({
      threshold: z.number().min(0.1).max(0.99).optional(),
      model: z.string().optional(),
    })
    .optional(),
  zeroDataRetention: z.boolean().optional(),
  gatewayAgentTag: z.boolean().optional(),
  /** Enable Eve 1.x Code Mode (`agent/tools/workflow.ts` via QuickJS-WASM). */
  codeMode: z.boolean().optional(),
  instructions: z.string(),
  tools: z.array(scaffoldToolSchema),
  skills: z.array(
    z.object({
      slug: z.string(),
      description: z.string(),
      body: z.string(),
    }),
  ),
  channels: z.array(
    z.object({
      kind: z.enum([
        "slack",
        "web",
        "discord",
        "linear",
        "github",
        "telegram",
        "teams",
        "mcp",
        "a2a",
        "http",
      ]),
      id: z.string(),
    }),
  ),
  schedules: z.array(
    z.object({
      id: z.string(),
      cron: z.string(),
      timezone: z.string().optional(),
      message: z.string(),
      channelId: z.string().optional(),
    }),
  ),
  connections: z.array(scaffoldConnectionSchema).optional(),
  memory: z.array(scaffoldMemorySchema).optional(),
  subagents: z.array(scaffoldSubagentSchema).optional(),
  hooks: z.array(scaffoldHookSchema).optional(),
  extensions: z.array(scaffoldExtensionSchema).optional(),
  sandbox: z
    .object({
      provider: z.enum(["default", "vercel", "docker", "just-bash"]),
      networkPolicy: z.enum(["deny-all", "allow-all"]).optional(),
      idleTimeoutMs: z.number().int().positive().optional(),
    })
    .optional(),
  instrumentation: z.enum(["local-traces", "otel"]).optional(),
  envVars: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
    }),
  ),
  evalPrompt: z.string().optional(),
});

export type ScaffoldPlan = z.infer<typeof scaffoldPlanSchema>;
