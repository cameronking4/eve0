import { createGateway, generateText, type LanguageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";

const DEFAULT_GATEWAY_MODEL = "anthropic/claude-sonnet-5";
const DEFAULT_OPENAI_MODEL = "gpt-6-luna";

export function getAiApiKey(): string | undefined {
  return process.env.AI_GATEWAY_API_KEY ?? process.env.OPENAI_API_KEY;
}

export function getDefaultEditModelId(): string {
  if (process.env.FORGE_EDIT_MODEL) return process.env.FORGE_EDIT_MODEL;
  return process.env.AI_GATEWAY_API_KEY ? DEFAULT_GATEWAY_MODEL : DEFAULT_OPENAI_MODEL;
}

export function resolveStudioLanguageModel(modelOverride?: string): LanguageModel {
  if (process.env.AI_GATEWAY_API_KEY) {
    const gw = createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY });
    const id = modelOverride ?? process.env.FORGE_EDIT_MODEL ?? DEFAULT_GATEWAY_MODEL;
    return gw(id.includes("/") ? id : `openai/${id}`);
  }
  if (process.env.OPENAI_API_KEY) {
    const oa = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const raw = modelOverride ?? process.env.FORGE_EDIT_MODEL ?? DEFAULT_OPENAI_MODEL;
    const bare = raw.includes("/") ? raw.split("/").slice(1).join("/") : raw;
    return oa(bare);
  }
  throw new Error("Set AI_GATEWAY_API_KEY or OPENAI_API_KEY in .env.local");
}

export async function completeChat(
  _apiKey: string,
  system: string,
  user: string,
  options?: { temperature?: number; model?: string },
): Promise<string> {
  const model = resolveStudioLanguageModel(options?.model);
  const { text } = await generateText({
    model,
    system,
    prompt: user,
    temperature: options?.temperature ?? 0.2,
  });
  if (!text) throw new Error("Model returned empty content");
  return text;
}

export function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[\w]*\n([\s\S]*?)\n```$/);
  return match ? match[1] : trimmed;
}
