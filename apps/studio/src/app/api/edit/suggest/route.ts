import { completeChat, getAiApiKey, stripCodeFences } from "@/lib/ai-complete";
import { getProjectRoot } from "@/lib/config";
import { loadProjectEnv } from "@forge/core";
import { NextResponse } from "next/server";

async function completeEdit(
  apiKey: string,
  system: string,
  user: string,
): Promise<string> {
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
      path?: string;
      content?: string;
      instruction?: string;
    };

    const { path = "file", content = "", instruction = "" } = body;
    if (!instruction.trim()) {
      return NextResponse.json({ error: "instruction is required" }, { status: 400 });
    }

    const text = await completeEdit(
      apiKey,
      `You are a precise code editor for an Eve agent project.
Return ONLY the full updated file contents.
Do not wrap the answer in markdown code fences.
Preserve formatting, imports, and conventions unless the user asks to change them.`,
      `File path: ${path}

Current file:
${content}

User instruction:
${instruction}`,
    );

    return NextResponse.json({
      proposedContent: stripCodeFences(text),
      summary: instruction.trim(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
