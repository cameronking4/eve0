import type { EveManifest, SecurityEdge, SecurityNode, SecuritySurface } from "./types.js";

const WRITE_KEYWORDS = ["write", "send", "delete", "refund", "respond", "post", "update", "create"];
const READ_KEYWORDS = ["read", "get", "list", "fetch", "query"];

function classifyToolRisk(
  name: string,
  description?: string,
  needsApproval?: boolean,
  kind?: string,
): SecurityNode["risk"] {
  if (kind === "code-mode") return "medium";
  const text = `${name} ${description ?? ""}`.toLowerCase();
  if (WRITE_KEYWORDS.some((k) => text.includes(k))) {
    return needsApproval ? "medium" : "high";
  }
  if (READ_KEYWORDS.some((k) => text.includes(k))) return "low";
  if (name === "bash" || name === "write_file" || name === "edit_file") return "critical";
  if (name === "read_file" || name === "grep") return "medium";
  return "low";
}

export function analyzeSecuritySurface(manifest: EveManifest): SecuritySurface {
  const nodes: SecurityNode[] = [];
  const edges: SecurityEdge[] = [];

  const agentId = "agent:root";
  nodes.push({ id: agentId, label: manifest.name ?? "Agent", kind: "tool", risk: "low" });

  for (const tool of manifest.tools) {
    const id = `tool:${tool.name}`;
    nodes.push({
      id,
      label: tool.name,
      kind: tool.sourcePath ? "tool" : "harness",
      risk: classifyToolRisk(tool.name, tool.description, tool.needsApproval, tool.kind),
      sourcePath: tool.sourcePath,
      description: tool.description,
      needsApproval: tool.needsApproval,
    });
    edges.push({ from: agentId, to: id, label: tool.kind === "workflow" ? "durable workflow" : "can call" });
  }

  for (const ch of manifest.channels) {
    const id = `channel:${ch.id}`;
    nodes.push({
      id,
      label: ch.id,
      kind: "channel",
      risk: ch.id === "eve" ? "low" : "medium",
      sourcePath: ch.sourcePath,
      description: `Ingress channel${ch.kind ? `: ${ch.kind}` : ""}`,
    });
    edges.push({ from: id, to: agentId, label: "ingress" });
  }

  for (const conn of manifest.connections) {
    const id = `connection:${conn.id}`;
    const hasApproval = conn.approvalMode && conn.approvalMode !== "none" && conn.approvalMode !== "never";
    nodes.push({
      id,
      label: conn.id,
      kind: "connection",
      risk: hasApproval ? "medium" : "high",
      sourcePath: conn.sourcePath,
      description: conn.description,
      needsApproval: Boolean(hasApproval),
    });
    edges.push({ from: agentId, to: id, label: conn.protocol === "openapi" ? "OpenAPI" : "MCP" });
  }

  for (const sched of manifest.schedules) {
    const id = `schedule:${sched.id}`;
    nodes.push({
      id,
      label: sched.id,
      kind: "schedule",
      risk: "high",
      sourcePath: sched.sourcePath,
      description: sched.cron
        ? `Autonomous cron: ${sched.cron}${sched.timezone ? ` (${sched.timezone})` : ""}`
        : "Autonomous trigger",
    });
    edges.push({ from: id, to: agentId, label: "triggers" });
  }

  for (const sub of manifest.subagents ?? []) {
    const id = `subagent:${sub.id}`;
    nodes.push({
      id,
      label: sub.id,
      kind: "subagent",
      risk: sub.remote ? "high" : "medium",
      sourcePath: sub.sourcePath,
      description: sub.description ?? (sub.remote ? "Remote subagent" : "Declared specialist subagent"),
    });
    edges.push({ from: agentId, to: id, label: "delegates" });
  }

  for (const mem of manifest.memory ?? []) {
    const id = `memory:${mem.id}`;
    nodes.push({
      id,
      label: mem.id,
      kind: "memory",
      risk: mem.scope === "byPrincipal" ? "low" : "medium",
      sourcePath: mem.sourcePath,
      description: mem.description ?? `Memory slot (${mem.provider ?? "fileMemory"})`,
    });
    edges.push({ from: agentId, to: id, label: "recalls/captures" });
  }

  for (const ext of manifest.extensions ?? []) {
    const id = `extension:${ext.id}`;
    nodes.push({
      id,
      label: ext.id,
      kind: "extension",
      risk: "medium",
      sourcePath: ext.sourcePath,
      description: ext.packageName ? `Mounted extension: ${ext.packageName}` : "Mounted extension",
    });
    edges.push({ from: agentId, to: id, label: "mounts" });
  }

  if (manifest.sandbox) {
    const id = "sandbox:root";
    nodes.push({
      id,
      label: `sandbox (${manifest.sandbox.provider ?? "default"})`,
      kind: "sandbox",
      risk: manifest.sandbox.provider === "host" ? "critical" : manifest.sandbox.networkPolicy === "deny-all" ? "low" : "medium",
      sourcePath: manifest.sandbox.sourcePath,
      description: manifest.sandbox.networkPolicy
        ? `Network policy: ${manifest.sandbox.networkPolicy}`
        : "Isolated execution sandbox",
    });
    edges.push({ from: agentId, to: id, label: "executes in" });
  }

  return { nodes, edges };
}
