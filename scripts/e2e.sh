#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Building Forge..."
pnpm build

OUT="/tmp/forge-e2e-agent"
NAME="$(basename "$OUT")"
echo "==> Scaffolding Stripe chargeback agent (--sync, Eve 1.28)..."
rm -rf "$OUT"
node packages/cli/dist/index.js scaffold \
  "Monitor Stripe chargebacks over \$500, alert Slack before auto-responding" \
  -o "$OUT" --sync

echo "==> Verifying Forge Eve 1.28 semantic content..."
test -f "$OUT/agent/agent.ts"
test -f "$OUT/agent/instructions.md"
test -f "$OUT/agent/tools/stripe_disputes.ts"
test -f "$OUT/agent/tools/stripe_respond.ts"
test -f "$OUT/agent/tools/slack_notify.ts"
test -f "$OUT/agent/tools/workflow.ts"
test -f "$OUT/agent/skills/chargeback-triage.md"
test -f "$OUT/agent/subagents/evidence-analyst/agent.ts"
test -f "$OUT/agent/subagents/evidence-analyst/instructions.md"
test -f "$OUT/agent/memory/risk-patterns.ts"
test -f "$OUT/agent/hooks/audit.ts"
test -f "$OUT/agent/schedules/daily-dispute-sweep.ts"
test -f "$OUT/agent/instrumentation/traces.ts"
test -f "$OUT/evals/evals.config.ts"
test -f "$OUT/evals/smoke.eval.ts"
test -f "$OUT/CONNECTIONS.md"

echo "==> Verifying Eve 1.28 syntax (approval, defineWorkflowTool, Code Mode, v27 evals)..."
grep -q 'approval: always()' "$OUT/agent/tools/stripe_respond.ts"
grep -q 'defineWorkflowTool' "$OUT/agent/tools/stripe_respond.ts"
grep -q 'offloadContent' "$OUT/agent/tools/stripe_disputes.ts"
grep -q 'mode: "execute"' "$OUT/agent/tools/workflow.ts"
grep -q 't.succeeded()' "$OUT/evals/smoke.eval.ts"

echo "==> Verifying eve init owns the project shell..."
test -f "$OUT/package.json"
test -f "$OUT/tsconfig.json"
test -f "$OUT/agent/channels/eve.ts"
test -f "$OUT/AGENTS.md"
node -e '
  const p = require(process.argv[1] + "/package.json");
  if (p.name !== process.argv[2]) throw new Error("package.json name mismatch: " + p.name);
  if (!p.dependencies || !p.dependencies.eve) throw new Error("package.json missing eve dependency");
' "$OUT" "$NAME"

echo "==> Slack channel documented for manual setup..."
grep -qi "slack" "$OUT/CONNECTIONS.md"

echo "==> Typechecking & building generated Eve 1.28 agent..."
(cd "$OUT" && npm run typecheck && npx eve build --skip-sandbox-prewarm)

echo "==> Validating with forge info & forge doctor (clean, no errors)..."
FORGE_INFO="$(node packages/cli/dist/index.js info -p "$OUT" --json)"
echo "$FORGE_INFO" | node -e '
  let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
    const m = JSON.parse(s);
    const errs = (m.diagnostics||[]).filter(d=>d.severity==="error");
    if (errs.length) throw new Error("eve info has errors: " + JSON.stringify(errs));
    console.log("  eve info clean: " + m.tools.length + " tools, " + m.skills.length + " skills, " + (m.subagents||[]).length + " subagents, " + (m.memory||[]).length + " memory, " + (m.hooks||[]).length + " hooks");
  });
'
node packages/cli/dist/index.js doctor -p "$OUT"

echo "==> Exporting..."
FORGE_PROJECT_ROOT="$OUT" node packages/cli/dist/index.js export "$OUT/exported" -p "$OUT"
test -f "$OUT/exported/README.md"
test -f "$OUT/exported/SECURITY.md"

echo "==> E2E checks passed"
