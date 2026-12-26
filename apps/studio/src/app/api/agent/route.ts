import { getProjectRoot } from "@/lib/config";
import { readAgentConfig, writeAgentConfig, type ReasoningEffort } from "@forge/core";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    const root = await getProjectRoot();
    const config = await readAgentConfig(root);
    return NextResponse.json(config);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function PUT(req: Request) {
  const body = (await req.json()) as {
    model?: string;
    reasoning?: ReasoningEffort | null;
    compactionThreshold?: number | null;
    zeroDataRetention?: boolean;
    gatewayAgentTag?: boolean;
  };
  try {
    const root = await getProjectRoot();
    await writeAgentConfig(root, body);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
