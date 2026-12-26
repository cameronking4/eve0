import { createGateway, generateText, Output, type LanguageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { EVE_2027_MODELS } from "@forge/core";
import { scaffoldPlanSchema, type ScaffoldPlan } from "./plan.js";
import { offlinePlanFromPrompt, planFromPrompt } from "./examples.js";

export type PlanSource = "example" | "offline" | "llm";

export interface PlanResult {
  plan: ScaffoldPlan;
  source: PlanSource;
}

const DEFAULT_GATEWAY_PLANNER_MODEL =
  process.env.FORGE_PLANNER_MODEL ?? "anthropic/claude-sonnet-5";
const DEFAULT_OPENAI_PLANNER_MODEL =
  process.env.FORGE_PLANNER_MODEL ?? "gpt-6-luna";

/**
 * Resolve the AI SDK 7 planner model:
 *   1. AI_GATEWAY_API_KEY → Vercel AI Gateway (`createGateway` with creator/model IDs)
 *   2. OPENAI_API_KEY → OpenAI directly (`createOpenAI`)
 *   3. neither → null (caller falls back cleanly to the deterministic offline planner)
 */
export function getPlannerModel(modelId?: string): LanguageModel | null {
  if (process.env.AI_GATEWAY_API_KEY) {
    const gateway = createGateway({
      apiKey: process.env.AI_GATEWAY_API_KEY,
    });
    const id = modelId ?? DEFAULT_GATEWAY_PLANNER_MODEL;
    return gateway(id.includes("/") ? id : `openai/${id}`);
  }

  if (process.env.OPENAI_API_KEY) {
    const openai = createOpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    });
    const raw = modelId ?? DEFAULT_OPENAI_PLANNER_MODEL;
    const bare = raw.includes("/") ? raw.split("/").slice(1).join("/") : raw;
    return openai(bare);
  }

  return null;
}

const MODEL_GUIDE = EVE_2027_MODELS.map(
  (m) => `- "${m.id}" (${m.tier}): ${m.description}`,
).join("\n");

export const EVE_ARCHITECT_SYSTEM_PROMPT = `You are a Principal AI Agent Architect designing production agents on Vercel's Eve 1.28+ framework (2027 standard).

## Model Selection (Vercel AI Gateway IDs)
Pick the best model for the user's workload from this current catalog:
${MODEL_GUIDE}

Default to "google/gemini-helium" with reasoning: "medium" for balanced speed & quality.
For complex workloads that mix routine and hard tasks, you MAY set \`modelRouting\` with \`strategy: "auto"\` (powered by \`auto()\` from \`eve/models\` + \`typesafe-ai/jev\`) routing between a frontier model (e.g. "anthropic/claude-opus-5.5" or "openai/gpt-6-sol") and a fast model (e.g. "google/gemini-helium" or "openai/gpt-6-luna").

## Eve 1.28 Architecture & Best Practices
1. **Tools (\`agent/tools/\`)**:
   - Use snake_case filenames (never hyphens).
   - Gate destructive, financial, external-write, or side-effecting tools with \`approval: "always"\`, \`"once"\`, or \`"auto"\` (AI decision-model review via \`typesafe-ai/jev\`).
   - Use \`kind: "workflow"\` (\`defineWorkflowTool\` with \`"use workflow"\` / \`"use step"\` / \`ctx.ask()\`) for multi-step operations that wait for human confirmation, webhooks, or timers.
   - Set \`offloadContent: true\` on tools that return large lists/payloads so Eve spills >20KB responses to the sandbox via \`offloadContent()\`.
   - Set \`deferred: true\` for infrequently used tools so they stay out of the initial prompt until \`eve__search\` finds them.
   - For \`implementation\`, return ONLY a valid TypeScript function body (e.g. \`return { ok: true };\`) or omit it. Never return prose.
2. **Code Mode (\`codeMode: true\`)**:
   - Enable when the agent coordinates 3+ tools, MCP connections, or subagents so the model can run one QuickJS-WASM JS program via \`workflow({ mode: "execute", tools: true })\`.
3. **Connections (\`agent/connections/\`)**:
   - Prefer typed MCP (\`defineMcpClientConnection\`) or OpenAPI (\`defineOpenAPIConnection\`) connections when integrating with SaaS APIs (Linear, GitHub, Stripe, Notion, Sentry, Vercel, Supabase, or custom HTTP APIs).
4. **Cross-Session Memory (\`agent/memory/\`)**:
   - Add a \`memory\` slot (e.g. \`profile\` scoped to \`"principal"\`, or \`team\` scoped to \`"shared-space"\`) whenever the agent should remember user preferences, account context, or facts across conversations.
5. **Declared Specialist Subagents (\`agent/subagents/\`)**:
   - Add specialist subagents when work clearly splits into isolated roles (e.g. \`researcher\`, \`reviewer\`, \`analyst\`) with dedicated instructions or models.
6. **Hooks (\`agent/hooks/\`)**:
   - Add an \`audit\` hook subscribing to v27 events (\`session.started\`, \`call.settled\`, \`turn.settled\`) for compliance, monitoring, or financial/ops agents.
7. **Schedules (\`agent/schedules/\`)**:
   - Add cron schedules (with IANA \`timezone\` when relevant) for monitoring, digests, or recurring sweeps.
8. **Safety & Privacy**:
   - Set \`zeroDataRetention: true\` for regulated/financial/enterprise agents.
   - Configure \`sandbox: { provider: "vercel", networkPolicy: "deny-all" }\` when running untrusted code.`;

/** Generate (and validate) a structured Eve 1.28 plan using AI SDK 7 `generateText` + `Output.object`. */
export async function generatePlanObject(
  model: LanguageModel,
  prompt: string,
): Promise<ScaffoldPlan> {
  const { output } = await generateText({
    model,
    system: EVE_ARCHITECT_SYSTEM_PROMPT,
    prompt,
    output: Output.object({
      schema: scaffoldPlanSchema,
    }),
  });
  return scaffoldPlanSchema.parse(output);
}

export async function createPlanFromNL(
  prompt: string,
  options?: { model?: string },
): Promise<PlanResult> {
  const example = planFromPrompt(prompt);
  if (example) {
    return { plan: example, source: "example" };
  }

  const model = getPlannerModel(options?.model);
  if (!model) {
    return { plan: offlinePlanFromPrompt(prompt), source: "offline" };
  }

  try {
    const plan = await generatePlanObject(
      model,
      `Design a complete, production-ready Eve 1.28 agent plan for this request:\n\n${prompt}`,
    );
    return { plan, source: "llm" };
  } catch {
    // Graceful degradation — a failed LLM call falls back to the offline plan.
    return { plan: offlinePlanFromPrompt(prompt), source: "offline" };
  }
}
