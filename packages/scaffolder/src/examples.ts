import { DEFAULT_EVE_MODEL } from "@forge/core";
import type { ScaffoldPlan } from "./plan.js";

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "my-agent"
  );
}

/** Offline showcase: Stripe chargeback monitor upgraded to 2027 Eve 1.28 patterns */
export function stripeChargebackPlan(): ScaffoldPlan {
  return {
    name: "stripe-chargeback-monitor",
    model: "anthropic/claude-sonnet-5",
    reasoning: "medium",
    modelRouting: {
      strategy: "auto",
      fallback: "anthropic/claude-sonnet-5",
      options: [
        {
          model: "anthropic/claude-opus-5.5",
          when: "High-value disputes over $500, complex fraud patterns, or evidence package drafting",
          reasoning: "high",
        },
        {
          model: "google/gemini-helium",
          when: "Routine status checks, low-risk lookups, and Slack status summaries",
          reasoning: "low",
        },
      ],
    },
    compaction: {
      threshold: 0.85,
      model: "google/gemini-3.6-flash",
    },
    zeroDataRetention: true,
    codeMode: true,
    instructions: `You monitor Stripe chargebacks and disputes for the finance and risk team.

## Responsibilities
- Poll for open disputes and chargebacks and summarize severity
- Flag chargebacks over $500 for immediate attention and delegate evidence analysis to the \`evidence-analyst\` subagent
- Send a Slack alert before taking any automated response action
- Use durable workflow approval before submitting any dispute response to Stripe

## Rules
- Never submit a dispute response without explicit human approval
- Always load the \`chargeback-triage\` skill before categorizing disputes
- State amounts in USD with two decimal places and redact raw card/PII fields`,
    tools: [
      {
        name: "stripe_disputes",
        description: "Read open Stripe disputes and chargebacks",
        inputFields: [
          { name: "status", type: "string", description: "Filter by dispute status", optional: true },
          { name: "minAmount", type: "number", description: "Minimum amount in cents", optional: true },
        ],
        approval: "never",
        offloadContent: true,
        implementation: `    // Wire to Stripe API with process.env.STRIPE_SECRET_KEY
    return { disputes: [], status: status ?? "needs_response", minAmount: minAmount ?? 0 };`,
      },
      {
        name: "stripe_respond",
        description: "Submit a dispute response and evidence package to Stripe (durable human-approved workflow)",
        kind: "workflow",
        inputFields: [
          { name: "disputeId", type: "string", description: "Stripe dispute ID (dp_...)" },
          { name: "evidence", type: "string", description: "Compiled evidence summary" },
        ],
        approval: "always",
        askPrompt: "Submit this Stripe dispute evidence package? This action cannot be undone.",
      },
      {
        name: "slack_notify",
        description: "Post a chargeback alert summary to Slack",
        inputFields: [
          { name: "message", type: "string", description: "Alert summary" },
          { name: "channelId", type: "string", description: "Target Slack channel ID" },
        ],
        approval: "once",
        implementation: `    return { sent: true, channelId, preview: message.slice(0, 120) };`,
      },
    ],
    skills: [
      {
        slug: "chargeback-triage",
        description: "Decision tree for dispute types, severity thresholds, and escalation",
        body: `## Chargeback triage

1. **Fraudulent** — gather AVS/CVV match, device fingerprint, prior successful charges
2. **Product not received** — pull tracking, delivery confirmation, customer comms
3. **Duplicate** — compare charge IDs and timestamps
4. **Over $500** — always alert Slack and invoke \`evidence-analyst\` before any response`,
      },
      {
        slug: "evidence-builder",
        description: "Checklist for compiling winning Stripe dispute evidence packages",
        body: `## Evidence package checklist

- Customer email and verified account history
- Receipt and invoice records
- Shipping/tracking confirmation for physical goods
- Terms of service acceptance timestamp
- Prior undisputed payments from the same payment method`,
      },
    ],
    subagents: [
      {
        name: "evidence-analyst",
        description: "Analyze dispute records and draft structured Stripe evidence packages.",
        model: "anthropic/claude-opus-5.5",
        reasoning: "high",
        instructions: `You are a specialist payments risk analyst.
Review dispute metadata and produce concise, factual evidence packages structured for Stripe dispute submission. Never fabricate receipts, tracking numbers, or timestamps.`,
      },
    ],
    memory: [
      {
        slot: "risk-patterns",
        description: "Remember recurring merchant fraud signals, escalation contacts, and team preferences.",
        scope: "shared-space",
      },
    ],
    hooks: [
      {
        name: "audit",
        description: "Audit log for session start, tool completions, and settled turns",
        events: ["session.started", "call.settled", "turn.settled"],
      },
    ],
    channels: [{ kind: "slack", id: "slack" }],
    schedules: [
      {
        id: "daily-dispute-sweep",
        cron: "0 9 * * 1-5",
        timezone: "America/New_York",
        message: "Check open Stripe disputes needing response within 48 hours and summarize urgent items.",
      },
    ],
    instrumentation: "local-traces",
    envVars: [
      { name: "STRIPE_SECRET_KEY", description: "Stripe API secret key" },
      { name: "SLACK_BOT_TOKEN", description: "Slack bot token for notifications" },
      { name: "SLACK_SIGNING_SECRET", description: "Slack signing secret" },
    ],
    evalPrompt: "A $750 chargeback was opened. Triage it and alert Slack before responding.",
  };
}

/** Offline showcase: Plaid financial data agent on Eve 1.28 */
export function plaidAgentPlan(title = "Plaid Agent"): ScaffoldPlan {
  const name = slugify(title);
  return {
    name,
    model: DEFAULT_EVE_MODEL,
    reasoning: "medium",
    zeroDataRetention: true,
    instructions: `You are a financial data assistant powered by Plaid.

## Responsibilities
- Help users understand balances and transactions from linked accounts
- Answer questions about spending patterns and account activity
- Remember user budgeting preferences across sessions via the \`profile\` memory slot
- Never move money or initiate payments without explicit human approval

## Rules
- Scope every query to accounts the authenticated user has access to
- Load the \`plaid-workflow\` skill before answering transaction questions
- Redact full account numbers in replies; show only the last four digits`,
    tools: [
      {
        name: "plaid_accounts",
        description: "List Plaid-linked accounts for the user",
        inputFields: [
          { name: "userId", type: "string", description: "Internal user identifier" },
        ],
        approval: "never",
        implementation: `    // Wire Plaid /accounts/get with process.env.PLAID_SECRET
    return { accounts: [], userId };`,
      },
      {
        name: "plaid_transactions",
        description: "Fetch transactions for a Plaid account over a date range",
        inputFields: [
          { name: "accountId", type: "string" },
          { name: "startDate", type: "string", description: "YYYY-MM-DD" },
          { name: "endDate", type: "string", description: "YYYY-MM-DD" },
        ],
        approval: "never",
        offloadContent: true,
        implementation: `    // Wire Plaid /transactions/get
    return { transactions: [], accountId, startDate, endDate };`,
      },
      {
        name: "plaid_sync",
        description: "Trigger a Plaid transaction refresh/sync for an item",
        inputFields: [{ name: "itemId", type: "string" }],
        approval: "auto",
        implementation: `    return { synced: true, itemId };`,
      },
    ],
    skills: [
      {
        slug: "plaid-workflow",
        description: "How to query Plaid data safely and answer common money questions",
        body: `## Plaid workflow

1. Resolve the user's linked items before querying transactions
2. Default date range to last 30 days unless the user specifies otherwise
3. Summarize in plain language; include totals and notable merchants
4. For large or unusual transactions, call out amount and date explicitly`,
      },
    ],
    memory: [
      {
        slot: "profile",
        description: "Remember the user's budgeting goals, currency preference, and recurring categories.",
        scope: "principal",
      },
    ],
    hooks: [
      {
        name: "audit",
        description: "Track tool calls for financial compliance",
        events: ["call.settled", "turn.settled"],
      },
    ],
    channels: [],
    schedules: [],
    envVars: [
      { name: "PLAID_CLIENT_ID", description: "Plaid client ID" },
      { name: "PLAID_SECRET", description: "Plaid secret (sandbox or production)" },
      { name: "PLAID_ENV", description: "sandbox | development | production" },
    ],
    evalPrompt: "What did I spend on groceries in the last two weeks?",
  };
}

/** Offline showcase: 2027 Multi-agent Research & Engineering Orchestrator */
export function researchOrchestratorPlan(title = "Research & Engineering Orchestrator"): ScaffoldPlan {
  return {
    name: slugify(title),
    model: "anthropic/claude-opus-5.5",
    reasoning: "high",
    modelRouting: {
      strategy: "auto",
      fallback: "anthropic/claude-sonnet-5",
      options: [
        {
          model: "openai/gpt-6-sol",
          when: "Deep architecture design, mathematical verification, and complex debugging",
          reasoning: "high",
        },
        {
          model: "google/gemini-helium",
          when: "Fast synthesis, literature triage, and routine coordination",
          reasoning: "medium",
        },
      ],
    },
    compaction: {
      threshold: 0.8,
      model: "google/gemini-3.6-flash",
    },
    codeMode: true,
    instructions: `You are a Principal Research & Engineering Orchestrator built on Eve 1.28.

## Strategy
- Use Code Mode (\`workflow\`) when coordinating multiple searches, tool calls, and subagent runs in parallel
- Delegate deep source investigation to \`researcher\` and final verification to \`reviewer\`
- Persist stable user preferences and recurring project context in the \`workspace\` memory slot
- Always cite sources and explicitly separate verified facts from hypotheses`,
    tools: [
      {
        name: "fetch_spec",
        description: "Fetch and parse a remote JSON/Markdown specification or API document",
        inputFields: [{ name: "url", type: "string", description: "HTTPS URL to fetch" }],
        approval: "never",
        offloadContent: true,
        implementation: `    const res = await fetch(url);
    if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
    const text = await res.text();
    return { url, length: text.length, preview: text.slice(0, 2000) };`,
      },
      {
        name: "publish_brief",
        description: "Publish an executive research brief after human confirmation",
        kind: "workflow",
        inputFields: [
          { name: "title", type: "string" },
          { name: "summary", type: "string" },
        ],
        approval: "always",
        askPrompt: "Publish this research brief to the shared workspace?",
      },
    ],
    connections: [
      {
        slug: "context7",
        protocol: "mcp",
        url: "https://mcp.context7.com/mcp",
        description: "Up-to-date framework and library documentation via MCP.",
        authKind: "none",
      },
    ],
    skills: [
      {
        slug: "synthesis-rubric",
        description: "Quality bar and structure for technical research briefs",
        body: `## Research Brief Rubric

1. **Executive Summary** — answer the core question in 3 bullets
2. **Evidence & Trade-offs** — compare options with concrete metrics
3. **Recommendation** — clear next step with risks and mitigations`,
      },
    ],
    subagents: [
      {
        name: "researcher",
        description: "Investigate documentation, APIs, and technical trade-offs with isolated context.",
        model: "google/gemini-4-neon",
        reasoning: "medium",
        instructions: "Investigate the requested topic thoroughly, verify claims, and return a concise structured findings summary with sources.",
      },
      {
        name: "reviewer",
        description: "Critically audit technical designs and briefs for gaps, bugs, or security issues.",
        model: "openai/gpt-6-sol",
        reasoning: "high",
        instructions: "Act as a strict principal reviewer. Identify factual errors, security risks, missing edge cases, and unsupported claims.",
      },
    ],
    memory: [
      {
        slot: "workspace",
        description: "Remember architectural decisions, preferred stacks, and recurring research topics.",
        scope: "principal",
      },
    ],
    hooks: [
      {
        name: "audit",
        description: "Log sessions and tool completions",
        events: ["session.started", "call.settled", "turn.settled"],
      },
    ],
    sandbox: {
      provider: "default",
      idleTimeoutMs: 300_000,
    },
    instrumentation: "local-traces",
    channels: [],
    schedules: [],
    envVars: [],
    evalPrompt: "Research the best approach for durable background agent workflows and draft a brief.",
  };
}

/** Match well-known demo/example prompts to curated Eve 1.28 plans. */
export function planFromPrompt(prompt: string): ScaffoldPlan | null {
  const lower = prompt.toLowerCase();
  if (lower.includes("stripe") && (lower.includes("chargeback") || lower.includes("dispute"))) {
    return stripeChargebackPlan();
  }
  if (lower.includes("plaid")) {
    return plaidAgentPlan(prompt.trim().length <= 48 ? prompt.trim() : "Plaid Agent");
  }
  if (
    (lower.includes("orchestrator") || lower.includes("multi-agent") || lower.includes("subagent")) &&
    lower.includes("research")
  ) {
    return researchOrchestratorPlan(prompt.trim().length <= 48 ? prompt.trim() : undefined);
  }
  return null;
}

/**
 * Deterministic Eve 1.28 offline plan for any arbitrary prompt when no LLM API key is set.
 * Detects intent keywords to enable modern primitives (Code Mode, Memory, Subagents, Schedules, MCP).
 */
export function offlinePlanFromPrompt(prompt: string): ScaffoldPlan {
  const curated = planFromPrompt(prompt);
  if (curated) return curated;

  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();
  const name = slugify(trimmed.split(/[.,\n]/)[0] || trimmed);
  const title = trimmed || "Custom Agent";

  const wantsSlack = lower.includes("slack");
  const wantsLinear = lower.includes("linear");
  const wantsGithub = lower.includes("github") || lower.includes("pull request") || lower.includes("pr ");
  const wantsMemory = lower.includes("memory") || lower.includes("remember") || lower.includes("personal");
  const wantsSchedule = lower.includes("daily") || lower.includes("cron") || lower.includes("monitor") || lower.includes("schedule");
  const wantsMultiAgent = lower.includes("subagent") || lower.includes("multi-agent") || lower.includes("delegate") || lower.includes("review");
  const wantsCodeMode = wantsMultiAgent || wantsLinear || wantsGithub || lower.includes("code mode") || lower.includes("workflow");

  const channels: ScaffoldPlan["channels"] = [];
  if (wantsSlack) channels.push({ kind: "slack", id: "slack" });
  if (wantsLinear) channels.push({ kind: "linear", id: "linear" });
  if (wantsGithub) channels.push({ kind: "github", id: "github" });

  const connections: NonNullable<ScaffoldPlan["connections"]> = [];
  if (wantsLinear) {
    connections.push({
      slug: "linear",
      protocol: "mcp",
      url: "https://mcp.linear.app/mcp",
      description: "Linear issues, projects, and cycles.",
      authKind: "bearer-env",
      envVar: "LINEAR_API_TOKEN",
      approval: "once",
    });
  }
  if (wantsGithub) {
    connections.push({
      slug: "github",
      protocol: "mcp",
      url: "https://api.githubcopilot.com/mcp/",
      description: "GitHub repositories, pull requests, and issues.",
      authKind: "bearer-env",
      envVar: "GITHUB_TOKEN",
      approval: "once",
    });
  }

  return {
    name,
    model: DEFAULT_EVE_MODEL,
    reasoning: "medium",
    codeMode: wantsCodeMode,
    instructions: `You are an Eve 1.28 AI agent built for the following purpose:

> ${title}

## Guidelines
- Be concise, accurate, and grounded in tool results
- Load the \`core-workflow\` skill before executing multi-step tasks
- Confirm with a human before performing any external write or irreversible action`,
    tools: [
      {
        name: "fetch_context",
        description: `Fetch domain data needed to fulfill requests for ${name}`,
        inputFields: [{ name: "query", type: "string", description: "Search query or record identifier" }],
        approval: "never",
        offloadContent: true,
        implementation: `    // Replace with your API or database lookup
    return { query, items: [] };`,
      },
      {
        name: "perform_action",
        description: `Execute a gated action for ${name}`,
        inputFields: [
          { name: "action", type: "string", description: "Action name" },
          { name: "payload", type: "string", description: "JSON payload summary", optional: true },
        ],
        approval: "always",
        implementation: `    return { ok: true, action, payload: payload ?? null };`,
      },
    ],
    skills: [
      {
        slug: "core-workflow",
        description: `Operating procedure and checklist for ${name}`,
        body: `## Operating procedure

1. Clarify the user's goal and gather context via \`fetch_context\`
2. Verify any assumptions before acting
3. Use \`perform_action\` (human-approved) for external mutations
4. Return a clear, structured summary of what was completed`,
      },
    ],
    connections: connections.length ? connections : undefined,
    memory: wantsMemory
      ? [
          {
            slot: "profile",
            description: "Remember stable user preferences and recurring context across sessions.",
            scope: "principal",
          },
        ]
      : undefined,
    subagents: wantsMultiAgent
      ? [
          {
            name: "specialist",
            description: `Deep-dive specialist subagent for ${name}.`,
            model: "anthropic/claude-sonnet-5",
            reasoning: "medium",
            instructions: `Handle focused analysis and verification tasks delegated by ${name}. Return concise, verifiable findings.`,
          },
        ]
      : undefined,
    hooks: [
      {
        name: "audit",
        description: "Log session and tool outcomes",
        events: ["session.started", "call.settled"],
      },
    ],
    channels,
    schedules: wantsSchedule
      ? [
          {
            id: "daily-check",
            cron: "0 9 * * *",
            timezone: "UTC",
            message: `Run the scheduled check for ${name} and summarize any noteworthy updates.`,
          },
        ]
      : [],
    envVars: [
      ...(wantsLinear ? [{ name: "LINEAR_API_TOKEN", description: "Linear API token" }] : []),
      ...(wantsGithub ? [{ name: "GITHUB_TOKEN", description: "GitHub personal access token or App token" }] : []),
    ],
    evalPrompt: `Help me with a typical task for ${name}.`,
  };
}

export const genericPlanFromPrompt = offlinePlanFromPrompt;
