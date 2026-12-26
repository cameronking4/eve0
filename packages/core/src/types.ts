export type DiagnosticSeverity = "error" | "warning" | "info";

export interface EveDiagnostic {
  severity: DiagnosticSeverity;
  message: string;
  sourcePath?: string;
}

export type ApprovalMode = "always" | "once" | "never" | "auto" | "steered" | "none";

export type ReasoningEffort =
  | "provider-default"
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh";

export const EVE_REASONING_LEVELS: readonly ReasoningEffort[] = [
  "provider-default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const;

export interface EveModelCatalogEntry {
  id: string;
  label: string;
  provider: "Google" | "Anthropic" | "OpenAI";
  tier: "default" | "frontier" | "balanced" | "fast";
  description: string;
  recommendedReasoning?: ReasoningEffort;
}

/**
 * Latest late-2026 / 2027 Vercel AI Gateway models recommended for Eve 1.28+ agents.
 */
export const EVE_2027_MODELS: readonly EveModelCatalogEntry[] = [
  {
    id: "google/gemini-helium",
    label: "Gemini Helium (Eve default)",
    provider: "Google",
    tier: "default",
    description: "Eve 1.21+ default model — fast reasoning and strong general agentic tool use",
    recommendedReasoning: "medium",
  },
  {
    id: "anthropic/claude-opus-5.5",
    label: "Claude Opus 5.5",
    provider: "Anthropic",
    tier: "frontier",
    description: "Flagship frontier model for complex orchestration, architecture, and coding",
    recommendedReasoning: "high",
  },
  {
    id: "anthropic/claude-sonnet-5",
    label: "Claude Sonnet 5",
    provider: "Anthropic",
    tier: "balanced",
    description: "Balanced workhorse for coding, structured editing, and reliable tool loops",
    recommendedReasoning: "medium",
  },
  {
    id: "openai/gpt-6-sol",
    label: "GPT-6 Sol",
    provider: "OpenAI",
    tier: "frontier",
    description: "Deep engineering, verification, and multi-step analytical reasoning",
    recommendedReasoning: "high",
  },
  {
    id: "openai/gpt-6-luna",
    label: "GPT-6 Luna",
    provider: "OpenAI",
    tier: "balanced",
    description: "Fast general-purpose agentic model for responsive production workflows",
    recommendedReasoning: "medium",
  },
  {
    id: "openai/gpt-6-luna-fast",
    label: "GPT-6 Luna Fast",
    provider: "OpenAI",
    tier: "fast",
    description: "Low-latency interactive model (Eve direct openai() default)",
    recommendedReasoning: "low",
  },
  {
    id: "google/gemini-4-neon",
    label: "Gemini 4 Neon",
    provider: "Google",
    tier: "frontier",
    description: "1M-context multimodal and SWE model with configurable thinking levels",
    recommendedReasoning: "medium",
  },
  {
    id: "google/gemini-4-argon",
    label: "Gemini 4 Argon",
    provider: "Google",
    tier: "frontier",
    description: "Frontier reasoning for complex software engineering, security, and analysis",
    recommendedReasoning: "high",
  },
  {
    id: "google/gemini-3.6-flash",
    label: "Gemini 3.6 Flash",
    provider: "Google",
    tier: "fast",
    description: "Ultra-fast, low-cost agentic model ideal for compaction, triage, and subagents",
    recommendedReasoning: "low",
  },
] as const;

export const DEFAULT_EVE_MODEL = "google/gemini-helium";

export interface EveToolInfo {
  name: string;
  description?: string;
  sourcePath?: string;
  needsApproval?: boolean;
  approvalMode?: ApprovalMode | "predicate";
  kind?: "tool" | "workflow" | "code-mode" | "harness";
  deferred?: boolean;
  offloadContent?: boolean;
}

export interface EveSkillInfo {
  id: string;
  description?: string;
  sourcePath?: string;
}

export interface EveChannelInfo {
  id: string;
  kind?: string;
  sourcePath?: string;
  urlPath?: string;
}

export interface EveScheduleInfo {
  id: string;
  cron?: string;
  timezone?: string;
  mode?: "content" | "run" | "markdown";
  sourcePath?: string;
}

export interface EveConnectionInfo {
  id: string;
  description?: string;
  sourcePath?: string;
  url?: string;
  protocol?: "mcp" | "openapi";
  authKind?: string;
  approvalMode?: ApprovalMode | "predicate";
}

export interface EveSubagentInfo {
  id: string;
  description?: string;
  model?: string;
  sourcePath?: string;
  remote?: boolean;
}

export interface EveMemoryInfo {
  id: string;
  description?: string;
  provider?: string;
  scope?: string;
  sourcePath?: string;
}

export interface EveHookInfo {
  id: string;
  events?: string[];
  sourcePath?: string;
}

export interface EveExtensionInfo {
  id: string;
  packageName?: string;
  sourcePath?: string;
}

export interface EveSandboxInfo {
  provider?: "default" | "vercel" | "docker" | "host" | "just-bash" | "custom";
  networkPolicy?: string;
  sourcePath?: string;
}

export interface EveInstrumentationInfo {
  id: string;
  sourcePath?: string;
}

export interface EveManifest {
  name?: string;
  model?: string;
  reasoning?: ReasoningEffort;
  codeMode?: boolean;
  zeroDataRetention?: boolean;
  tools: EveToolInfo[];
  skills: EveSkillInfo[];
  channels: EveChannelInfo[];
  schedules: EveScheduleInfo[];
  connections: EveConnectionInfo[];
  subagents?: EveSubagentInfo[];
  memory?: EveMemoryInfo[];
  hooks?: EveHookInfo[];
  extensions?: EveExtensionInfo[];
  instrumentation?: EveInstrumentationInfo[];
  sandbox?: EveSandboxInfo;
  toolInputSchemas?: Record<string, Record<string, unknown>>;
  diagnostics: EveDiagnostic[];
  raw?: Record<string, unknown>;
}

export interface ForgeProject {
  root: string;
  agentDir: string;
  evalsDir: string;
  manifest: EveManifest;
}

export interface FileTreeNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: FileTreeNode[];
}

export interface SecurityNode {
  id: string;
  label: string;
  kind:
    | "tool"
    | "channel"
    | "connection"
    | "schedule"
    | "harness"
    | "subagent"
    | "memory"
    | "hook"
    | "extension"
    | "sandbox";
  risk: "low" | "medium" | "high" | "critical";
  sourcePath?: string;
  description?: string;
  needsApproval?: boolean;
}

export interface SecurityEdge {
  from: string;
  to: string;
  label?: string;
}

export interface SecuritySurface {
  nodes: SecurityNode[];
  edges: SecurityEdge[];
}

export interface SkillData {
  slug: string;
  description: string;
  body: string;
}

export interface ExportResult {
  outputPath: string;
  files: string[];
}
