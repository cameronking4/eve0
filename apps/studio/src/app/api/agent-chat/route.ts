import { streamText } from "ai";
import { getProjectRoot } from "@/lib/config";
import { buildAgentContext, buildAgentSystemPrompt } from "@/lib/agent-context";
import { getAiApiKey, resolveStudioLanguageModel } from "@/lib/ai-complete";
import { loadProjectEnv } from "@forge/core";
import { NextResponse } from "next/server";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export async function POST(request: Request) {
  let projectRoot: string;
  try {
    projectRoot = await getProjectRoot();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }

  loadProjectEnv(projectRoot);
  const apiKey = getAiApiKey();
  if (!apiKey) {
    return NextResponse.json(
      { error: "Set AI_GATEWAY_API_KEY or OPENAI_API_KEY in the agent project's .env.local" },
      { status: 503 },
    );
  }

  const body = (await request.json()) as {
    messages?: ChatMessage[];
    agentName?: string;
  };
  const messages = (body.messages ?? []).filter(
    (m) => (m.role === "user" || m.role === "assistant") && m.content.trim(),
  );
  if (messages.length === 0) {
    return NextResponse.json({ error: "messages required" }, { status: 400 });
  }

  let systemPrompt: string;
  try {
    const context = await buildAgentContext(projectRoot);
    systemPrompt = buildAgentSystemPrompt(context, body.agentName);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }

  try {
    const result = streamText({
      model: resolveStudioLanguageModel(),
      system: systemPrompt,
      messages,
      temperature: 0.3,
    });

    return result.toTextStreamResponse({
      headers: {
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502 },
    );
  }
}
