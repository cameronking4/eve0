import {
  generateCodeModeFile,
  generateConnectionFile,
  generateExtensionMountFile,
  generateHookFile,
  generateInstrumentationFile,
  generateMemorySlotFile,
  generateSandboxFile,
  generateScheduleTypeScript,
  generateSubagentAgentTs,
  normalizeToolName,
  type ApprovalMode,
  type CustomConnectionInput,
} from "@forge/core";
import type { ScaffoldPlan } from "./plan.js";

const DESTRUCTIVE = [
  "write",
  "send",
  "delete",
  "refund",
  "respond",
  "post",
  "update",
  "create",
  "deploy",
  "charge",
  "transfer",
];

function resolveToolApproval(tool: ScaffoldPlan["tools"][number]): ApprovalMode {
  if (tool.approval) return tool.approval;
  if (tool.needsApproval === true) return "always";
  if (tool.needsApproval === false) return "none";
  const lower = `${tool.name} ${tool.description}`.toLowerCase();
  return DESTRUCTIVE.some((k) => lower.includes(k)) ? "always" : "none";
}

function zodFieldType(type: string, optional?: boolean): string {
  let base: string;
  switch (type) {
    case "number":
      base = "z.number()";
      break;
    case "boolean":
      base = "z.boolean()";
      break;
    case "string[]":
      base = "z.array(z.string())";
      break;
    default:
      base = "z.string()";
      break;
  }
  return optional ? `${base}.optional()` : base;
}

/**
 * Generate a complete Eve 1.28 `agent/agent.ts` supporting static models,
 * `auto()` dynamic model routing (`eve/models`), `reasoning`, `compaction.threshold`,
 * and AI Gateway `modelOptions` (`zeroDataRetention`, `gatewayAgentTag`).
 */
export function generateAgentTs(planOrModel: ScaffoldPlan | string): string {
  if (typeof planOrModel === "string") {
    return `import { defineAgent } from "eve";

export default defineAgent({
  model: ${JSON.stringify(planOrModel)},
});
`;
  }

  const plan = planOrModel;
  const imports = ['import { defineAgent } from "eve";'];
  const fields: string[] = [];

  const isDynamicAuto =
    plan.modelRouting?.strategy === "auto" && plan.modelRouting.options.length >= 2;

  const modelOptionsBlock = (() => {
    if (!plan.zeroDataRetention && !plan.gatewayAgentTag) return undefined;
    const moFields: string[] = [];
    if (plan.gatewayAgentTag) moFields.push("gatewayAgentTag: true");
    if (plan.zeroDataRetention) {
      moFields.push("providerOptions: { gateway: { zeroDataRetention: true } }");
    }
    return `{ ${moFields.join(", ")} }`;
  })();

  if (isDynamicAuto && plan.modelRouting) {
    imports.push('import { auto } from "eve/models";');
    const optionLines = plan.modelRouting.options.map((opt) => {
      const needsObjectForm =
        Boolean(opt.reasoning && opt.reasoning !== "provider-default") ||
        Boolean(modelOptionsBlock);
      if (needsObjectForm) {
        const key = normalizeToolName(opt.model.replace(/\//g, "_"));
        const optFields = [
          `        model: ${JSON.stringify(opt.model)},`,
          `        description: ${JSON.stringify(opt.when)},`,
        ];
        if (opt.reasoning && opt.reasoning !== "provider-default") {
          optFields.push(`        reasoning: ${JSON.stringify(opt.reasoning)},`);
        }
        if (modelOptionsBlock) {
          optFields.push(`        modelOptions: ${modelOptionsBlock},`);
        }
        return `      ${JSON.stringify(key)}: {\n${optFields.join("\n")}\n      },`;
      }
      return `      ${JSON.stringify(opt.model)}: ${JSON.stringify(opt.when)},`;
    });

    const deciderOpts = plan.zeroDataRetention
      ? `\n    modelOptions: { providerOptions: { gateway: { zeroDataRetention: true } } },`
      : "";

    fields.push(`  model: auto({
    fallback: ${JSON.stringify(plan.modelRouting.fallback)},${deciderOpts}
    options: {
${optionLines.join("\n")}
    },
  }),`);
  } else {
    fields.push(`  model: ${JSON.stringify(plan.model)},`);
  }

  if (plan.reasoning && plan.reasoning !== "provider-default") {
    fields.push(`  reasoning: ${JSON.stringify(plan.reasoning)},`);
  }

  if (plan.compaction?.threshold !== undefined || plan.compaction?.model) {
    const compFields: string[] = [];
    if (plan.compaction.threshold !== undefined) {
      compFields.push(`    threshold: ${plan.compaction.threshold},`);
    }
    if (plan.compaction.model) {
      compFields.push(`    model: ${JSON.stringify(plan.compaction.model)},`);
    }
    fields.push(`  compaction: {\n${compFields.join("\n")}\n  },`);
  }

  // Eve 1.28 forbids sibling `modelOptions` when `model` is dynamic (`auto()` / `defineDynamic()`).
  if (!isDynamicAuto && (plan.zeroDataRetention || plan.gatewayAgentTag)) {
    const moFields: string[] = [];
    if (plan.gatewayAgentTag) {
      moFields.push("    gatewayAgentTag: true,");
    }
    if (plan.zeroDataRetention) {
      moFields.push("    providerOptions: { gateway: { zeroDataRetention: true } },");
    }
    fields.push(`  modelOptions: {\n${moFields.join("\n")}\n  },`);
  }

  return `${imports.join("\n")}

export default defineAgent({
${fields.join("\n")}
});
`;
}

/**
 * Guarantee a valid TS function body. LLM plans sometimes return prose as the
 * implementation — wrap anything that doesn't look like code as a comment plus a
 * safe default return so the generated tool always compiles.
 */
function sanitizeImplementation(
  impl: string | undefined,
  inputFields: ScaffoldPlan["tools"][number]["inputFields"],
): string {
  const fallback = `    return { ok: true${
    inputFields.length ? `, ${inputFields.map((f) => f.name).join(", ")}` : ""
  } };`;
  if (!impl || !impl.trim()) return fallback;
  const looksLikeCode = /(^|\s)(return|await|const|let|var|throw|if|for)\b|[=;{}]|=>/.test(impl);
  if (looksLikeCode) return impl;
  const commented = impl
    .split("\n")
    .map((line) => `    // ${line.trim()}`)
    .join("\n");
  return `${commented}\n${fallback}`;
}

export function generateToolFile(tool: ScaffoldPlan["tools"][number]): string {
  const approval = resolveToolApproval(tool);
  const approvalImport =
    approval !== "none" ? `import { ${approval} } from "eve/tools/approval";\n` : "";
  const approvalField = approval !== "none" ? `\n  approval: ${approval}(),` : "";
  const deferredField = tool.deferred ? "\n  deferred: true," : "";

  const fields =
    tool.inputFields.length === 0
      ? ""
      : tool.inputFields
          .map((f) => {
            const desc = f.description ? `.describe(${JSON.stringify(f.description)})` : "";
            return `    ${f.name}: ${zodFieldType(f.type, f.optional)}${desc},`;
          })
          .join("\n");

  const inputSchema =
    tool.inputFields.length === 0
      ? "z.object({})"
      : `z.object({\n${fields}\n  })`;

  const params =
    tool.inputFields.length === 0
      ? ""
      : `{ ${tool.inputFields.map((f) => f.name).join(", ")} }`;

  // Durable Eve 1.x workflow tool (`defineWorkflowTool` with `"use workflow"` & `"use step"`).
  if (tool.kind === "workflow") {
    const askPrompt =
      tool.askPrompt ?? `Approve executing ${normalizeToolName(tool.name)}?`;
    const stepFnName = `run_${normalizeToolName(tool.name)}_step`;
    const inputArg = tool.inputFields.length ? "input" : "_input";
    const stepParam = tool.inputFields.length
      ? `input: { ${tool.inputFields
          .map((f) => `${f.name}${f.optional ? "?" : ""}: ${f.type === "string[]" ? "string[]" : f.type}`)
          .join("; ")} }`
      : "";
    const stepCallArg = tool.inputFields.length ? "input" : "";

    return `import { defineWorkflowTool } from "eve/tools";
import { z } from "zod";
${approvalImport}
export default defineWorkflowTool({
  description: ${JSON.stringify(tool.description)},${deferredField}
  inputSchema: ${inputSchema},${approvalField}
  async execute(${inputArg}, ctx) {
    "use workflow";
    const confirmation = await ctx.ask({
      prompt: ${JSON.stringify(askPrompt)},
      display: "confirmation",
      options: [
        { id: "approve", label: "Approve", style: "primary" },
        { id: "cancel", label: "Cancel" },
      ],
    });
    if (confirmation.status !== "answered" || confirmation.optionId !== "approve") {
      return { ok: false, status: "cancelled" };
    }
    return await ${stepFnName}(${stepCallArg});
  },
});

async function ${stepFnName}(${stepParam}) {
  "use step";
  return { ok: true${tool.inputFields.length ? ", ...input" : ""} };
}
`;
  }

  const eveToolsImports = ["defineTool"];
  if (tool.offloadContent) eveToolsImports.push("offloadContent");
  const offloadField = tool.offloadContent ? "\n  toModelOutput: offloadContent()," : "";
  const impl = sanitizeImplementation(tool.implementation, tool.inputFields);

  return `import { ${eveToolsImports.join(", ")} } from "eve/tools";
import { z } from "zod";
${approvalImport}
export default defineTool({
  description: ${JSON.stringify(tool.description)},${deferredField}
  inputSchema: ${inputSchema},${approvalField}${offloadField}
  async execute(${params}) {
${impl}
  },
});
`;
}

export function generatePlanConnectionFile(
  conn: NonNullable<ScaffoldPlan["connections"]>[number],
): string {
  const protocol = conn.protocol ?? "mcp";
  let auth: CustomConnectionInput["auth"];
  if (conn.authKind === "connect" && conn.connector) {
    auth = { kind: "connect", connector: conn.connector, principalType: "user" };
  } else if (conn.authKind === "bearer-env" && conn.envVar) {
    auth = { kind: "bearer-env", envVar: conn.envVar, principalType: "app" };
  } else if (conn.authKind === "header" && conn.headerName && conn.headerEnvVar) {
    auth = {
      kind: "header",
      headers: [{ header: conn.headerName, envVar: conn.headerEnvVar }],
    };
  } else {
    auth = { kind: "none" };
  }

  const input: CustomConnectionInput = {
    slug: conn.slug,
    description: conn.description,
    protocols: [protocol],
    mcp: protocol === "mcp" ? { url: conn.url } : undefined,
    openapi: protocol === "openapi" ? { spec: conn.url } : undefined,
    auth,
    approval: conn.approval,
  };
  return generateConnectionFile(input, protocol);
}

export function generateSkillFile(skill: ScaffoldPlan["skills"][number]): string {
  return `---
description: ${JSON.stringify(skill.description)}
---
${skill.body.trim()}
`;
}

export function generateEvalsConfig(): string {
  return `import { defineEvalConfig } from "eve/evals";

export default defineEvalConfig({
  judge: { model: "typesafe-ai/jev" },
});
`;
}

export function generateSmokeEval(plan: ScaffoldPlan): string {
  const prompt =
    plan.evalPrompt ??
    (plan.tools.length
      ? `Exercise the agent: ${plan.tools.map((t) => normalizeToolName(t.name)).join(", ")}`
      : "Say hello and explain what you can help with.");

  const toolChecks = plan.tools
    .filter((t) => !t.deferred)
    .slice(0, 3)
    .map((t) => `    t.calledTool(${JSON.stringify(normalizeToolName(t.name))});`)
    .join("\n");

  return `import { defineEval } from "eve/evals";

export default defineEval({
  description: "Smoke test for ${plan.name}",
  async test(t) {
    const turn = await t.send(${JSON.stringify(prompt)});
    t.succeeded();
    t.noFailedCalls();
${toolChecks || "    // Add tool, skill, or subagent assertions as the agent matures"}
    void turn.reply;
  },
});
`;
}

export function generateEnvExample(envVars: ScaffoldPlan["envVars"]): string {
  const lines = [
    "# Model access via Vercel AI Gateway (recommended for Eve 1.x)",
    "AI_GATEWAY_API_KEY=",
    "",
  ];
  for (const v of envVars) {
    if (v.name === "AI_GATEWAY_API_KEY") continue;
    lines.push(`# ${v.description}`, `${v.name}=`, "");
  }
  return lines.join("\n");
}

export function generateConnectionsMd(plan: ScaffoldPlan): string {
  const lines = [
    "# Integrations & Architecture",
    "",
    `Generated by Forge for **Eve 1.28+**.`,
    "",
  ];

  const installableChannels = plan.channels.filter((c) => c.kind !== "http");
  if (installableChannels.length) {
    lines.push("## Channels", "", "Install or reconfigure channels via the Eve registry:", "", "```bash");
    for (const ch of installableChannels) {
      lines.push(`eve add channel/${ch.kind}`);
    }
    lines.push("```", "");
  }

  if (plan.connections?.length) {
    lines.push("## MCP & OpenAPI Connections", "");
    for (const c of plan.connections) {
      lines.push(`- \`agent/connections/${c.slug}.ts\` (${c.protocol.toUpperCase()}) — ${c.description}`);
    }
    lines.push("");
  }

  if (plan.subagents?.length) {
    lines.push("## Specialist Subagents", "");
    for (const s of plan.subagents) {
      lines.push(`- \`agent/subagents/${s.name}/\` (\`${s.model}\`) — ${s.description}`);
    }
    lines.push("");
  }

  if (plan.memory?.length) {
    lines.push("## Cross-Session Memory", "");
    for (const m of plan.memory) {
      lines.push(`- \`agent/memory/${m.slot}.ts\` (scope: \`${m.scope}\`) — ${m.description}`);
    }
    lines.push("");
  }

  if (plan.schedules.length) {
    lines.push("## Schedules", "");
    for (const s of plan.schedules) {
      lines.push(
        `- \`agent/schedules/${s.id}.ts\` — cron \`${s.cron}\`${s.timezone ? ` (${s.timezone})` : ""}`,
      );
    }
    lines.push("");
  }

  if (plan.codeMode) {
    lines.push(
      "## Code Mode",
      "",
      "`agent/tools/workflow.ts` enables programmatic tool calling in QuickJS-WASM (`workflow({ mode: \"execute\", tools: true })`).",
      "",
    );
  }

  if (plan.envVars.length) {
    lines.push("## Environment Variables", "");
    for (const v of plan.envVars) {
      lines.push(`- \`${v.name}\` — ${v.description}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

export {
  generateCodeModeFile,
  generateExtensionMountFile,
  generateHookFile,
  generateInstrumentationFile,
  generateMemorySlotFile,
  generateSandboxFile,
  generateScheduleTypeScript,
  generateSubagentAgentTs,
};
