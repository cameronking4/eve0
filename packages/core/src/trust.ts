import type { EveManifest } from "./types.js";

const WRITE_KEYWORDS = ["write", "send", "delete", "refund", "respond", "post", "update", "create", "sync", "notify"];
const HARNESS_TOOLS = new Set([
  "bash",
  "read_file",
  "write_file",
  "edit_file",
  "grep",
  "glob",
  "list_dir",
  "web_search",
  "web_fetch",
]);

export type TrustSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface TrustFinding {
  id: string;
  severity: TrustSeverity;
  title: string;
  detail: string;
  sourcePath?: string;
  toolName?: string;
  action?: "require-approval" | "open-file";
}

export interface TrustReport {
  score: number;
  findings: TrustFinding[];
  summary: {
    authoredTools: number;
    toolsNeedingApproval: number;
    writeCapableWithoutApproval: number;
    schedules: number;
    channels: number;
    connections: number;
    subagents: number;
    memorySlots: number;
  };
}

function isWriteCapable(name: string, description?: string): boolean {
  const text = `${name} ${description ?? ""}`.toLowerCase();
  return WRITE_KEYWORDS.some((k) => text.includes(k));
}

export function buildTrustReport(manifest: EveManifest): TrustReport {
  const findings: TrustFinding[] = [];
  const authoredTools = manifest.tools.filter((t) => t.sourcePath && !HARNESS_TOOLS.has(t.name));

  let writeCapableWithoutApproval = 0;
  let toolsNeedingApproval = 0;

  for (const tool of authoredTools) {
    if (tool.needsApproval) toolsNeedingApproval += 1;

    if (tool.name === "bash" || tool.name === "write_file" || tool.name === "edit_file") {
      findings.push({
        id: `harness-${tool.name}`,
        severity: "critical",
        title: `Harness tool exposed: ${tool.name}`,
        detail: "Shell and file-write harness tools can modify the sandbox environment. Gate with `approval` or `disableTool()` if unneeded.",
        toolName: tool.name,
      });
      continue;
    }

    if (tool.kind !== "code-mode" && isWriteCapable(tool.name, tool.description) && !tool.needsApproval) {
      writeCapableWithoutApproval += 1;
      findings.push({
        id: `approval-gap-${tool.name}`,
        severity: "high",
        title: `${tool.name} can mutate external state without approval`,
        detail: tool.description ?? "This tool appears write-capable but has no `approval` policy (always/once/auto).",
        sourcePath: tool.sourcePath,
        toolName: tool.name,
        action: "require-approval",
      });
    }
  }

  for (const sched of manifest.schedules) {
    findings.push({
      id: `schedule-${sched.id}`,
      severity: "medium",
      title: `Autonomous schedule: ${sched.id}`,
      detail: sched.cron
        ? `Runs on cron ${sched.cron}${sched.timezone ? ` (${sched.timezone})` : " (UTC)"} without a human in the loop.`
        : "Runs on a timer without a human in the loop.",
      sourcePath: sched.sourcePath,
      action: "open-file",
    });
  }

  for (const ch of manifest.channels) {
    findings.push({
      id: `channel-${ch.id}`,
      severity: ch.id === "eve" ? "low" : "medium",
      title: `Ingress channel: ${ch.id}`,
      detail: `Users can reach your agent through this channel${ch.kind ? ` (${ch.kind})` : ""}. Review route auth and sessionAccess.`,
      sourcePath: ch.sourcePath,
      action: "open-file",
    });
  }

  for (const conn of manifest.connections) {
    const gated = conn.approvalMode && conn.approvalMode !== "none" && conn.approvalMode !== "never";
    findings.push({
      id: `connection-${conn.id}`,
      severity: gated ? "medium" : "high",
      title: `External ${conn.protocol === "openapi" ? "OpenAPI" : "MCP"} connection: ${conn.id}`,
      detail:
        (conn.description ?? "Agent can call an external service.") +
        (gated ? ` Approval policy: ${conn.approvalMode}().` : " Consider adding `approval: once()` or `auto()`."),
      sourcePath: conn.sourcePath,
      action: "open-file",
    });
  }

  for (const sub of manifest.subagents ?? []) {
    findings.push({
      id: `subagent-${sub.id}`,
      severity: sub.remote ? "medium" : "info",
      title: `Delegated ${sub.remote ? "remote " : ""}subagent: ${sub.id}`,
      detail:
        (sub.description ?? "Specialist child agent.") +
        " Remember: delegation is not an approval boundary; protect sensitive tools directly.",
      sourcePath: sub.sourcePath,
      action: "open-file",
    });
  }

  if (manifest.sandbox?.provider === "host") {
    findings.push({
      id: "sandbox-host",
      severity: "critical",
      title: "HostSandbox has no container isolation",
      detail: "Switch to DefaultSandbox, VercelSandbox, or DockerSandbox before deploying to production.",
      sourcePath: manifest.sandbox.sourcePath,
      action: "open-file",
    });
  }

  if (authoredTools.length === 0) {
    findings.push({
      id: "no-tools",
      severity: "info",
      title: "No authored tools yet",
      detail: "Add tools from the Tools gallery or scaffold them in agent/tools/.",
    });
  }

  const penalty =
    findings.filter((f) => f.severity === "critical").length * 25 +
    findings.filter((f) => f.severity === "high").length * 12 +
    findings.filter((f) => f.severity === "medium").length * 5;

  const score = Math.max(0, Math.min(100, 100 - penalty));

  findings.sort((a, b) => severityRank(b.severity) - severityRank(a.severity));

  return {
    score,
    findings,
    summary: {
      authoredTools: authoredTools.length,
      toolsNeedingApproval,
      writeCapableWithoutApproval,
      schedules: manifest.schedules.length,
      channels: manifest.channels.length,
      connections: manifest.connections.length,
      subagents: manifest.subagents?.length ?? 0,
      memorySlots: manifest.memory?.length ?? 0,
    },
  };
}

function severityRank(severity: TrustSeverity): number {
  switch (severity) {
    case "critical":
      return 5;
    case "high":
      return 4;
    case "medium":
      return 3;
    case "low":
      return 2;
    default:
      return 1;
  }
}
