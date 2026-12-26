import { completeChat, getAiApiKey, stripCodeFences } from "@/lib/ai-complete";
import { getProjectRoot } from "@/lib/config";
import { jsonSchemaToInputFields, loadProjectEnv } from "@forge/core";
import { NextResponse } from "next/server";

async function completeJson(apiKey: string, system: string, user: string): Promise<string> {
  return completeChat(apiKey, system, user, { temperature: 0.2 });
}

export async function POST(request: Request) {
  try {
    const projectRoot = await getProjectRoot();
    loadProjectEnv(projectRoot);

    const apiKey = getAiApiKey();
    if (!apiKey) {
      return NextResponse.json(
        { error: "Set AI_GATEWAY_API_KEY or OPENAI_API_KEY in the agent project's .env.local" },
        { status: 503 },
      );
    }

    const body = (await request.json()) as {
      connectionPath?: string;
      toolName?: string;
      inputSchema?: Record<string, unknown>;
    };

    if (!body.toolName) {
      return NextResponse.json({ error: "toolName required" }, { status: 400 });
    }

    const fields = jsonSchemaToInputFields(body.inputSchema ?? {});
    if (fields.length === 0) {
      return NextResponse.json({ input: {}, fields: [] });
    }

    const text = await completeJson(
      apiKey,
      `You generate realistic JSON tool inputs for Eve MCP connection debugging.
Return ONLY valid JSON — no markdown fences, no commentary.
Use plausible demo values (fake IDs, dates in ISO format, safe test strings).
Respect required vs optional fields.`,
      `Connection: ${body.connectionPath ?? "unknown"}
MCP tool: ${body.toolName}
Input schema:
${JSON.stringify(body.inputSchema ?? {}, null, 2)}`,
    );

    const input = JSON.parse(stripCodeFences(text)) as Record<string, unknown>;
    return NextResponse.json({ input, fields });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
