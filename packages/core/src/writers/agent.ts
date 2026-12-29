import { Project, SyntaxKind } from "ts-morph";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stageProjectFile, stageProjectFileDeletion } from "../staging.js";
import { readProjectFile } from "../tree.js";
import type { ApprovalMode, ReasoningEffort } from "../types.js";
import type { StagingManifest } from "../staging.js";

const AUTHORED_TOOL_PATH = /^agent\/tools\/[a-zA-Z][a-zA-Z0-9_-]*\.ts$/;
const HARNESS_TOOL_NAMES = new Set([
  "bash",
  "read_file",
  "write_file",
  "edit_file",
  "grep",
  "glob",
  "list_dir",
  "web_search",
  "web_fetch",
  "agent",
  "ask_question",
  "no_reply",
  "sleep",
]);

export interface AgentConfigSnapshot {
  model?: string;
  reasoning?: ReasoningEffort;
  compactionThreshold?: number;
  zeroDataRetention?: boolean;
  gatewayAgentTag?: boolean;
  dynamicModel?: boolean;
}

export function normalizeToolName(name: string): string {
  const normalized = name.trim().replace(/\W/g, "_").replace(/^_+|_+$/g, "");
  return normalized;
}

export function toolRelPath(name: string): string {
  return `agent/tools/${normalizeToolName(name)}.ts`;
}

function normalizeToolPath(sourcePath: string): string {
  return sourcePath.replace(/^\/+/, "");
}

async function projectPathExists(projectRoot: string, relPath: string): Promise<boolean> {
  try {
    await access(join(projectRoot, relPath));
    return true;
  } catch {
    return false;
  }
}

export async function stageToolDeletion(
  projectRoot: string,
  sourcePath: string,
): Promise<StagingManifest> {
  const normalized = normalizeToolPath(sourcePath);
  if (!AUTHORED_TOOL_PATH.test(normalized)) {
    throw new Error(`Not an authored tool file: ${sourcePath}`);
  }
  const name = normalized.replace(/^agent\/tools\//, "").replace(/\.ts$/, "");
  if (HARNESS_TOOL_NAMES.has(name)) {
    throw new Error(`Harness tool "${name}" cannot be deleted.`);
  }
  return stageProjectFileDeletion(projectRoot, normalized);
}

export async function renameAuthoredTool(
  projectRoot: string,
  sourcePath: string,
  newName: string,
): Promise<{ oldPath: string; newPath: string; name: string }> {
  const oldPath = normalizeToolPath(sourcePath);
  if (!AUTHORED_TOOL_PATH.test(oldPath)) {
    throw new Error(`Not an authored tool file: ${sourcePath}`);
  }

  const name = normalizeToolName(newName);
  if (!name) {
    throw new Error("Tool name is required");
  }
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(
      "Tool name must start with a letter or underscore and use only letters, numbers, and underscores",
    );
  }
  if (HARNESS_TOOL_NAMES.has(name)) {
    throw new Error(`"${name}" is reserved for Eve harness tools`);
  }

  const newPath = toolRelPath(name);
  if (newPath === oldPath) {
    return { oldPath, newPath, name };
  }

  if (await projectPathExists(projectRoot, newPath)) {
    throw new Error(`Tool "${name}" already exists`);
  }

  const content = await readProjectFile(projectRoot, oldPath);
  await stageProjectFile(projectRoot, newPath, content);
  await stageProjectFileDeletion(projectRoot, oldPath);

  return { oldPath, newPath, name };
}

export async function readAgentConfig(projectRoot: string): Promise<AgentConfigSnapshot> {
  const path = join(projectRoot, "agent/agent.ts");
  try {
    const source = await readFile(path, "utf-8");
    const project = new Project({ useInMemoryFileSystem: true });
    const file = project.createSourceFile("agent.ts", source, { overwrite: true });
    const call = file
      .getDescendantsOfKind(SyntaxKind.CallExpression)
      .find((c) => c.getExpression().getText().includes("defineAgent"));
    const arg = call?.getArguments()[0];

    if (arg?.isKind(SyntaxKind.ObjectLiteralExpression)) {
      const stripQuotes = (raw: string) => raw.trim().replace(/^["'`]|["'`]$/g, "");
      const modelProp = arg.getProperty("model");
      let dynamicModel = false;
      let model: string | undefined;
      if (modelProp?.isKind(SyntaxKind.PropertyAssignment)) {
        const init = modelProp.getInitializer();
        if (
          init?.isKind(SyntaxKind.StringLiteral) ||
          init?.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)
        ) {
          model = stripQuotes(init.getText());
        } else if (init?.isKind(SyntaxKind.CallExpression)) {
          const callee = init.getExpression().getText();
          if (/\b(?:auto|defineDynamic|defineModel)\b/.test(callee)) {
            dynamicModel = true;
            const autoArg = init.getArguments()[0];
            if (autoArg?.isKind(SyntaxKind.ObjectLiteralExpression)) {
              const fb = autoArg.getProperty("fallback");
              if (fb?.isKind(SyntaxKind.PropertyAssignment)) {
                const fbInit = fb.getInitializer();
                if (
                  fbInit?.isKind(SyntaxKind.StringLiteral) ||
                  fbInit?.isKind(SyntaxKind.NoSubstitutionTemplateLiteral)
                ) {
                  model = stripQuotes(fbInit.getText());
                }
              }
            }
          }
        }
      }

      let reasoning: ReasoningEffort | undefined;
      const reasoningProp = arg.getProperty("reasoning");
      if (reasoningProp?.isKind(SyntaxKind.PropertyAssignment)) {
        const val = stripQuotes(reasoningProp.getInitializer()?.getText() ?? "");
        if (
          val === "provider-default" ||
          val === "none" ||
          val === "minimal" ||
          val === "low" ||
          val === "medium" ||
          val === "high" ||
          val === "xhigh"
        ) {
          reasoning = val;
        }
      }

      let compactionThreshold: number | undefined;
      const compactionProp = arg.getProperty("compaction");
      if (compactionProp?.isKind(SyntaxKind.PropertyAssignment)) {
        const compInit = compactionProp.getInitializer();
        if (compInit?.isKind(SyntaxKind.ObjectLiteralExpression)) {
          const threshProp =
            compInit.getProperty("threshold") ?? compInit.getProperty("thresholdPercent");
          if (threshProp?.isKind(SyntaxKind.PropertyAssignment)) {
            const num = Number(threshProp.getInitializer()?.getText());
            if (Number.isFinite(num)) compactionThreshold = num;
          }
        }
      }

      const zeroDataRetention = /zeroDataRetention:\s*true/.test(source);
      const gatewayAgentTag = /gatewayAgentTag:\s*true/.test(source);

      return {
        model,
        reasoning,
        compactionThreshold,
        zeroDataRetention,
        gatewayAgentTag,
        dynamicModel,
      };
    }

    const dynamicModel = /\bmodel:\s*(?:auto|defineDynamic|defineModel)\s*\(/.test(source);
    const modelMatch = dynamicModel
      ? source.match(/fallback:\s*["'`]([^"'`]+)["'`]/)
      : source.match(/\bmodel:\s*["'`]([^"'`]+)["'`]/);
    const thresholdMatch = source.match(/\bthreshold:\s*(0?\.\d+|1(?:\.0)?)/);
    const zeroDataRetention = /zeroDataRetention:\s*true/.test(source);
    const gatewayAgentTag = /gatewayAgentTag:\s*true/.test(source);

    return {
      model: modelMatch?.[1],
      reasoning: undefined,
      compactionThreshold: thresholdMatch ? Number(thresholdMatch[1]) : undefined,
      zeroDataRetention,
      gatewayAgentTag,
      dynamicModel,
    };
  } catch {
    return {};
  }
}

export async function readAgentModel(projectRoot: string): Promise<string | undefined> {
  const config = await readAgentConfig(projectRoot);
  return config.model;
}

export async function writeAgentModel(projectRoot: string, model: string): Promise<void> {
  await writeAgentConfig(projectRoot, { model });
}

export async function writeAgentConfig(
  projectRoot: string,
  updates: {
    model?: string;
    reasoning?: ReasoningEffort | null;
    compactionThreshold?: number | null;
    zeroDataRetention?: boolean;
    gatewayAgentTag?: boolean;
  },
): Promise<void> {
  const path = join(projectRoot, "agent/agent.ts");
  let source: string;
  try {
    source = await readFile(path, "utf-8");
  } catch {
    const lines = ['import { defineAgent } from "eve";', "", "export default defineAgent({"];
    lines.push(`  model: ${JSON.stringify(updates.model ?? "google/gemini-helium")},`);
    if (updates.reasoning) {
      lines.push(`  reasoning: ${JSON.stringify(updates.reasoning)},`);
    }
    if (typeof updates.compactionThreshold === "number") {
      lines.push(`  compaction: { threshold: ${updates.compactionThreshold} },`);
    }
    if (updates.zeroDataRetention || updates.gatewayAgentTag) {
      const inner: string[] = [];
      if (updates.gatewayAgentTag) inner.push("    gatewayAgentTag: true,");
      if (updates.zeroDataRetention) {
        inner.push("    providerOptions: { gateway: { zeroDataRetention: true } },");
      }
      lines.push(`  modelOptions: {\n${inner.join("\n")}\n  },`);
    }
    lines.push("});", "");
    await writeFile(path, lines.join("\n"), "utf-8");
    return;
  }

  const project = new Project({ useInMemoryFileSystem: true });
  const file = project.createSourceFile("agent.ts", source, { overwrite: true });
  const call = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((c) => c.getExpression().getText().includes("defineAgent"));

  if (!call) {
    throw new Error("Could not find defineAgent() in agent/agent.ts");
  }

  const arg = call.getArguments()[0];
  if (!arg || !arg.isKind(SyntaxKind.ObjectLiteralExpression)) {
    throw new Error("defineAgent() must receive an object literal");
  }

  const obj = arg.asKindOrThrow(SyntaxKind.ObjectLiteralExpression);

  if (updates.model !== undefined) {
    const modelProp = obj.getProperty("model");
    if (modelProp?.isKind(SyntaxKind.PropertyAssignment)) {
      modelProp.getInitializerOrThrow().replaceWithText(JSON.stringify(updates.model));
    } else {
      obj.addPropertyAssignment({ name: "model", initializer: JSON.stringify(updates.model) });
    }
  }

  if (updates.reasoning !== undefined) {
    const existing = obj.getProperty("reasoning");
    if (updates.reasoning === null || updates.reasoning === "provider-default") {
      existing?.remove();
    } else if (existing?.isKind(SyntaxKind.PropertyAssignment)) {
      existing.getInitializerOrThrow().replaceWithText(JSON.stringify(updates.reasoning));
    } else {
      obj.addPropertyAssignment({
        name: "reasoning",
        initializer: JSON.stringify(updates.reasoning),
      });
    }
  }

  if (updates.compactionThreshold !== undefined) {
    const existing = obj.getProperty("compaction");
    if (updates.compactionThreshold === null) {
      existing?.remove();
    } else if (existing?.isKind(SyntaxKind.PropertyAssignment)) {
      const init = existing.getInitializer();
      if (init?.isKind(SyntaxKind.ObjectLiteralExpression)) {
        const thresh = init.getProperty("threshold") ?? init.getProperty("thresholdPercent");
        if (thresh?.isKind(SyntaxKind.PropertyAssignment)) {
          if (thresh.getName() === "thresholdPercent") {
            thresh.rename("threshold");
          }
          thresh.getInitializerOrThrow().replaceWithText(String(updates.compactionThreshold));
        } else {
          init.addPropertyAssignment({
            name: "threshold",
            initializer: String(updates.compactionThreshold),
          });
        }
      } else {
        existing
          .getInitializerOrThrow()
          .replaceWithText(`{ threshold: ${updates.compactionThreshold} }`);
      }
    } else {
      obj.addPropertyAssignment({
        name: "compaction",
        initializer: `{ threshold: ${updates.compactionThreshold} }`,
      });
    }
  }

  if (updates.zeroDataRetention !== undefined) {
    const existingModelOptions = obj.getProperty("modelOptions");
    if (updates.zeroDataRetention) {
      if (!existingModelOptions) {
        obj.addPropertyAssignment({
          name: "modelOptions",
          initializer: "{\n    providerOptions: { gateway: { zeroDataRetention: true } },\n  }",
        });
      } else if (existingModelOptions.isKind(SyntaxKind.PropertyAssignment)) {
        const moObj = existingModelOptions.getInitializer();
        if (moObj?.isKind(SyntaxKind.ObjectLiteralExpression)) {
          const poProp = moObj.getProperty("providerOptions");
          if (!poProp) {
            moObj.addPropertyAssignment({
              name: "providerOptions",
              initializer: "{ gateway: { zeroDataRetention: true } }",
            });
          } else if (poProp.isKind(SyntaxKind.PropertyAssignment)) {
            const poObj = poProp.getInitializer();
            if (poObj?.isKind(SyntaxKind.ObjectLiteralExpression)) {
              const gwProp = poObj.getProperty("gateway");
              if (!gwProp) {
                poObj.addPropertyAssignment({
                  name: "gateway",
                  initializer: "{ zeroDataRetention: true }",
                });
              } else if (gwProp.isKind(SyntaxKind.PropertyAssignment)) {
                const gwObj = gwProp.getInitializer();
                if (gwObj?.isKind(SyntaxKind.ObjectLiteralExpression)) {
                  const zdr = gwObj.getProperty("zeroDataRetention");
                  if (zdr?.isKind(SyntaxKind.PropertyAssignment)) {
                    zdr.getInitializerOrThrow().replaceWithText("true");
                  } else {
                    gwObj.addPropertyAssignment({
                      name: "zeroDataRetention",
                      initializer: "true",
                    });
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  await writeFile(path, file.getFullText(), "utf-8");
}

export async function readToolApprovalFromFile(
  filePath: string,
): Promise<{
  needsApproval: boolean;
  approvalMode: ApprovalMode | "predicate";
  kind?: "tool" | "workflow" | "code-mode";
  deferred?: boolean;
  offloadContent?: boolean;
}> {
  try {
    const source = await readFile(filePath, "utf-8");
    const kind: "tool" | "workflow" | "code-mode" =
      /workflow\s*\(\s*\{[\s\S]*tools:\s*true/.test(source)
        ? "code-mode"
        : /defineWorkflowTool\s*\(/.test(source)
          ? "workflow"
          : "tool";
    const deferred = /\bdeferred:\s*true\b/.test(source);
    const offloadContent = /\boffloadContent\s*\(/.test(source);

    const hasApprovalProp = /\b(approval|needsApproval)\s*:/.test(source);
    if (!hasApprovalProp) {
      return { needsApproval: false, approvalMode: "none", kind, deferred, offloadContent };
    }
    if (/\balways\s*\(/.test(source)) {
      return { needsApproval: true, approvalMode: "always", kind, deferred, offloadContent };
    }
    if (/\bonce\s*\(/.test(source)) {
      return { needsApproval: true, approvalMode: "once", kind, deferred, offloadContent };
    }
    if (/\bauto\s*\(/.test(source)) {
      return { needsApproval: true, approvalMode: "auto", kind, deferred, offloadContent };
    }
    if (/\bsteered\s*\(/.test(source)) {
      return { needsApproval: true, approvalMode: "steered", kind, deferred, offloadContent };
    }
    if (/\bnever\s*\(/.test(source)) {
      return { needsApproval: false, approvalMode: "never", kind, deferred, offloadContent };
    }
    return { needsApproval: true, approvalMode: "predicate", kind, deferred, offloadContent };
  } catch {
    return { needsApproval: false, approvalMode: "none" };
  }
}

export async function writeToolApproval(
  projectRoot: string,
  toolRelPathValue: string,
  mode: ApprovalMode,
): Promise<void> {
  const path = join(projectRoot, toolRelPathValue);
  const source = await readFile(path, "utf-8");
  const project = new Project({ useInMemoryFileSystem: true });
  const file = project.createSourceFile("tool.ts", source, { overwrite: true });

  const obj = findDefineToolObject(file);
  if (!obj) throw new Error("Could not find defineTool() or defineWorkflowTool() call");

  if (mode === "none") {
    file.getImportDeclarations().forEach((imp) => {
      if (imp.getModuleSpecifierValue().includes("eve/tools/approval")) {
        imp.remove();
      }
    });
    obj.getProperty("approval")?.remove();
    obj.getProperty("needsApproval")?.remove();
    await writeFile(path, file.getFullText(), "utf-8");
    return;
  }

  const helper = mode; // "always" | "once" | "never" | "auto" | "steered"
  const approvalImp = file
    .getImportDeclarations()
    .find((i) => i.getModuleSpecifierValue() === "eve/tools/approval");

  if (!approvalImp) {
    file.addImportDeclaration({
      moduleSpecifier: "eve/tools/approval",
      namedImports: [helper],
    });
  } else if (!approvalImp.getNamedImports().some((n) => n.getName() === helper)) {
    approvalImp.addNamedImport(helper);
  }

  // Migrate legacy `needsApproval` -> Eve 1.x `approval`.
  const legacy = obj.getProperty("needsApproval");
  if (legacy) legacy.remove();

  const existing = obj.getProperty("approval");
  const initializer = `${helper}()`;
  if (existing?.isKind(SyntaxKind.PropertyAssignment)) {
    existing.getInitializerOrThrow().replaceWithText(initializer);
  } else {
    obj.addPropertyAssignment({ name: "approval", initializer });
  }

  await writeFile(path, file.getFullText(), "utf-8");
}

function findDefineToolObject(file: import("ts-morph").SourceFile) {
  const call = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((c) => {
      const text = c.getExpression().getText();
      return text.includes("defineTool") || text.includes("defineWorkflowTool");
    });
  const arg = call?.getArguments()[0];
  return arg?.isKind(SyntaxKind.ObjectLiteralExpression) ? arg : undefined;
}

export async function scaffoldTool(
  projectRoot: string,
  name: string,
  description: string,
  needsApproval: boolean | ApprovalMode = false,
  options?: { deferred?: boolean; offloadContent?: boolean },
): Promise<void> {
  const approvalMode: ApprovalMode =
    typeof needsApproval === "string"
      ? needsApproval
      : needsApproval
        ? "always"
        : "none";

  const eveToolsImports = ["defineTool"];
  if (options?.offloadContent) eveToolsImports.push("offloadContent");

  const approvalImport =
    approvalMode !== "none"
      ? `import { ${approvalMode} } from "eve/tools/approval";\n`
      : "";
  const approvalField = approvalMode !== "none" ? `\n  approval: ${approvalMode}(),` : "";
  const deferredField = options?.deferred ? "\n  deferred: true," : "";
  const offloadField = options?.offloadContent ? "\n  toModelOutput: offloadContent()," : "";

  const content = `import { ${eveToolsImports.join(", ")} } from "eve/tools";
import { z } from "zod";
${approvalImport}
export default defineTool({
  description: ${JSON.stringify(description)},${deferredField}
  inputSchema: z.object({}),${approvalField}${offloadField}
  async execute() {
    return { ok: true };
  },
});
`;

  const { writeProjectFile } = await import("../tree.js");
  await writeProjectFile(projectRoot, toolRelPath(name), content);
}
