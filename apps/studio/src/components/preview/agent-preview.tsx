"use client";

import {
  Conversation,
  ConversationContent,
  ConversationDownload,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  PromptInput,
  type PromptInputMessage,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type { ChatStatus, UIMessage } from "ai";
import { activeTurn, failure, type Answer } from "eve/events";
import { useEveAgent } from "eve/react";
import { BotIcon, MessageSquare } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PreviewMessage } from "./preview-message";

type AgentStatus = ReturnType<typeof useEveAgent>["status"];

export function AgentPreview({
  agentName = "Agent",
  embedded = false,
  eveHost,
  agentScope,
}: {
  agentName?: string;
  embedded?: boolean;
  eveHost?: string | null;
  /** Changes when the active agent switches — starts a fresh Eve session. */
  agentScope?: string;
}) {
  const agent = useEveAgent(eveHost ? { baseUrl: eveHost } : undefined);
  const [input, setInput] = useState("");
  const isResuming = agent.status === "resuming";
  const isBusy = agent.status === "busy";
  const hasActiveTurn = activeTurn(agent.view) !== undefined;
  const isEmpty = agent.messages.length === 0;
  const turnError = !isBusy && !isResuming ? failure(agent.view)?.message : undefined;
  const errorMessage = agent.error?.message ?? turnError;

  const cancelRef = useRef(agent.cancel);
  cancelRef.current = agent.cancel;

  useEffect(() => {
    return () => {
      void cancelRef.current().catch(() => {});
    };
  }, [agentScope]);

  const handleSubmit = async (message: PromptInputMessage) => {
    const text = message.text.trim();
    if (!text || isResuming) return;
    setInput("");
    await agent.send(text);
  };

  const handleRespond = async (answers: readonly Answer[]) => {
    await agent.respond(answers);
  };

  const handleCancel = () => {
    void agent.cancel().catch(() => {});
  };

  const handleNewSession = () => {
    agent.newSession();
  };

  const chatStatus = toChatStatus(agent.status, Boolean(errorMessage));
  const downloadMessages: UIMessage[] = agent.messages.map((m) => ({
    id: m.id,
    role: m.role,
    parts: m.parts
      .filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text")
      .map((p) => ({ type: "text" as const, text: p.text })),
  }));

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-background")}>
      {!embedded ? (
        <header className="flex shrink-0 items-center justify-between gap-4 border-b px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              className="text-muted-foreground text-sm transition-colors hover:text-foreground"
              href="/"
            >
              ← Editor
            </Link>
            <div className="flex min-w-0 items-center gap-2">
              <BotIcon className="size-4 shrink-0 text-muted-foreground" />
              <h1 className="truncate font-semibold text-sm">{agentName}</h1>
              <StatusBadge status={agent.status} hasError={Boolean(errorMessage)} />
            </div>
            <Badge className="shrink-0" variant="secondary">
              Eve 1.x Live Preview
            </Badge>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              disabled={isBusy || isResuming}
              size="sm"
              type="button"
              variant="outline"
              onClick={handleNewSession}
            >
              New session
            </Button>
            {isBusy || hasActiveTurn ? (
              <Button size="sm" type="button" variant="outline" onClick={handleCancel}>
                Stop
              </Button>
            ) : null}
          </div>
        </header>
      ) : null}

      {errorMessage ? (
        <Alert className="mx-4 mt-4 shrink-0 border-destructive/40 bg-destructive/10" variant="destructive">
          <AlertTitle>Preview error</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>{errorMessage}</p>
            <p className="text-xs opacity-90">
              Restart with <code className="rounded bg-black/10 px-1">forge dev</code> from your agent
              folder, or verify <code className="rounded bg-black/10 px-1">AI_GATEWAY_API_KEY</code> in{" "}
              <code className="rounded bg-black/10 px-1">.env.local</code>.
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      <Conversation className="min-h-0 flex-1">
        <ConversationContent className={cn("mx-auto w-full max-w-3xl", embedded && "gap-6 p-3")}>
          {isEmpty ? (
            <ConversationEmptyState
              description="Send a message to test your Eve 1.x agent. Tool calls, Code Mode, subagents, reasoning, and approvals stream in real time."
              icon={<MessageSquare className="size-10" />}
              title={agentName}
            />
          ) : (
            agent.messages.map((message, index) => (
              <PreviewMessage
                key={message.id}
                canRespond={!isResuming}
                isStreaming={
                  isBusy &&
                  message.role === "assistant" &&
                  index === agent.messages.length - 1
                }
                message={message}
                onRespond={handleRespond}
              />
            ))
          )}
          {isBusy && agent.messages.at(-1)?.role !== "assistant" ? (
            <div className="flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner className="size-4" />
              <span>Thinking…</span>
            </div>
          ) : null}
        </ConversationContent>
        {!embedded && !isEmpty ? <ConversationDownload messages={downloadMessages} /> : null}
        <ConversationScrollButton />
      </Conversation>

      <div className="shrink-0 border-t bg-background px-4 py-3">
        <PromptInput
          className={cn(
            "relative mx-auto w-full",
            embedded ? "max-w-none" : "max-w-3xl",
          )}
          onSubmit={handleSubmit}
        >
          <PromptInputTextarea
            className="min-h-11 pr-12"
            disabled={isResuming}
            placeholder={isBusy ? "Send a steering message…" : "Message your agent…"}
            value={input}
            onChange={(event) => setInput(event.currentTarget.value)}
          />
          <PromptInputSubmit
            className="absolute right-1.5 bottom-1.5"
            disabled={!input.trim() && !isBusy}
            status={chatStatus}
            onStop={handleCancel}
          />
        </PromptInput>
      </div>
    </div>
  );
}

function StatusBadge({
  status,
  hasError,
}: {
  readonly status: AgentStatus;
  readonly hasError: boolean;
}) {
  if (status === "busy" || status === "resuming") {
    return (
      <Badge className="gap-1.5" variant="default">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary-foreground opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-primary-foreground" />
        </span>
        {status === "resuming" ? "Resuming" : "Streaming"}
      </Badge>
    );
  }

  if (hasError) {
    return <Badge variant="destructive">Error</Badge>;
  }

  return (
    <Badge className="text-muted-foreground" variant="outline">
      Ready
    </Badge>
  );
}

function toChatStatus(status: AgentStatus, hasError: boolean): ChatStatus {
  if (status === "busy") return "streaming";
  if (status === "resuming") return "submitted";
  if (hasError) return "error";
  return "ready";
}
