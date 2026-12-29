"use client";

import {
  Confirmation,
  ConfirmationAccepted,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRejected,
  ConfirmationRequest,
  ConfirmationTitle,
} from "@/components/ai-elements/confirmation";
import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements/tool";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ToolUIPart } from "ai";
import { APPROVE_OPTION_ID, DENY_OPTION_ID, type Answer } from "eve/events";
import type {
  EveInteractionPart,
  EveMessage,
  EveMessagePart,
  EveToolPart as EveMessageToolPart,
  Interaction,
} from "eve/react";
import { CheckIcon, XIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

export type InputResponse = Answer;

export function PreviewMessage({
  canRespond,
  isStreaming,
  message,
  onRespond,
}: {
  readonly canRespond: boolean;
  readonly isStreaming: boolean;
  readonly message: EveMessage;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
}) {
  const reasoningParts = message.parts.filter(
    (part): part is Extract<EveMessagePart, { type: "reasoning" }> => part.type === "reasoning",
  );
  const reasoningText = reasoningParts.map((part) => part.text).join("\n\n");
  const hasReasoning = reasoningParts.length > 0;
  const lastPart = message.parts.at(-1);
  const isReasoningStreaming =
    isStreaming && message.role === "assistant" && lastPart?.type === "reasoning";

  const lastTextIndex = message.parts.reduce(
    (last, part, index) => (part.type === "text" ? index : last),
    -1,
  );

  return (
    <Message from={message.role}>
      <MessageContent>
        {hasReasoning && message.role === "assistant" ? (
          <Reasoning className="w-full" isStreaming={isReasoningStreaming}>
            <ReasoningTrigger />
            <ReasoningContent>{reasoningText}</ReasoningContent>
          </Reasoning>
        ) : null}

        {message.parts.map((part, index) => (
          <PreviewMessagePart
            key={partKey(part, index)}
            canRespond={canRespond}
            isStreaming={isStreaming}
            onRespond={onRespond}
            part={part}
            showCaret={index === lastTextIndex && isStreaming && message.role === "assistant"}
          />
        ))}
      </MessageContent>
    </Message>
  );
}

function PreviewMessagePart({
  canRespond,
  isStreaming,
  onRespond,
  part,
  showCaret,
}: {
  readonly canRespond: boolean;
  readonly isStreaming: boolean;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly part: EveMessagePart;
  readonly showCaret: boolean;
}) {
  switch (part.type) {
    case "text":
      return <MessageResponse isAnimating={showCaret}>{part.text}</MessageResponse>;
    case "reasoning":
      return null;
    case "tool":
      if (part.hidden || part.kind === "control") return null;
      return (
        <EveToolCallView
          canRespond={canRespond}
          isStreaming={isStreaming}
          onRespond={onRespond}
          part={part}
        />
      );
    case "interaction":
      return (
        <InteractionView
          canRespond={canRespond}
          interaction={part}
          onRespond={onRespond}
        />
      );
    case "file":
      return (
        <div className="rounded-md border px-3 py-2 text-xs text-muted-foreground">
          Attachment: {part.filename ?? part.mediaType}
        </div>
      );
    case "data":
      return (
        <pre className="overflow-x-auto rounded-md border bg-muted/40 p-2 text-xs">
          {JSON.stringify({ kind: part.kind, value: part.value }, null, 2)}
        </pre>
      );
  }
}

function mapToolState(state: EveMessageToolPart["state"]): ToolUIPart["state"] {
  switch (state) {
    case "streaming":
      return "input-streaming";
    case "requested":
    case "running":
    case "blocked":
      return "input-available";
    case "approval":
      return "approval-requested";
    case "completed":
      return "output-available";
    case "rejected":
      return "output-denied";
    case "failed":
    case "cancelled":
      return "output-error";
  }
}

function EveToolCallView({
  canRespond,
  isStreaming,
  onRespond,
  part,
}: {
  readonly canRespond: boolean;
  readonly isStreaming: boolean;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly part: EveMessageToolPart;
}) {
  const uiState = mapToolState(part.state);
  const title =
    part.kind !== "tool"
      ? `${part.label || part.name} (${part.kind})`
      : part.label || part.name;
  const shouldAutoOpen =
    part.state === "approval" ||
    part.state === "blocked" ||
    part.state === "completed" ||
    part.state === "failed" ||
    (isStreaming && (part.state === "streaming" || part.state === "running"));
  const [open, setOpen] = useState(shouldAutoOpen);

  useEffect(() => {
    if (shouldAutoOpen) {
      setOpen(true);
    }
  }, [shouldAutoOpen]);

  const inputValue = part.state === "streaming" ? part.inputText : part.input;
  const output = formatToolOutput(part);
  const errorText = part.state !== "streaming" ? part.error?.message : undefined;
  const interaction = part.interaction;

  return (
    <div className="w-full space-y-3">
      <Tool open={open} onOpenChange={setOpen}>
        <ToolHeader
          state={uiState}
          title={title}
          toolName={part.name}
          type="dynamic-tool"
        />
        <ToolContent>
          {inputValue !== undefined ? <ToolInput input={inputValue} /> : null}
          <ToolOutput errorText={errorText} output={output} />
        </ToolContent>
      </Tool>

      {interaction ? (
        <InteractionView
          canRespond={canRespond}
          interaction={interaction}
          onRespond={onRespond}
          toolName={part.name}
        />
      ) : null}
    </div>
  );
}

function InteractionView({
  canRespond,
  interaction,
  onRespond,
  toolName,
}: {
  readonly canRespond: boolean;
  readonly interaction: Interaction | EveInteractionPart;
  readonly onRespond: (answers: readonly Answer[]) => void | Promise<void>;
  readonly toolName?: string;
}) {
  const req = interaction.request;
  const isApproval =
    req.display === "confirmation" ||
    (req.options?.some((o) => o.id === APPROVE_OPTION_ID) &&
      req.options?.some((o) => o.id === DENY_OPTION_ID));

  if (isApproval) {
    const isSettled = interaction.status === "settled";
    const approved =
      isSettled && interaction.answer?.optionId === APPROVE_OPTION_ID;
    const state: ToolUIPart["state"] = isSettled
      ? approved
        ? "approval-responded"
        : "output-denied"
      : "approval-requested";
    const approvalObj: ToolUIPart["approval"] = isSettled
      ? { id: interaction.interactionId, approved }
      : { id: interaction.interactionId };

    return (
      <Confirmation approval={approvalObj} state={state}>
        <ConfirmationRequest>
          <ConfirmationTitle>
            {req.prompt || (
              <>
                Approval required to run <strong>{toolName ?? "tool"}</strong>.
              </>
            )}
          </ConfirmationTitle>
        </ConfirmationRequest>
        <ConfirmationAccepted>
          <CheckIcon className="size-4" />
          <span>Approved</span>
        </ConfirmationAccepted>
        <ConfirmationRejected>
          <XIcon className="size-4" />
          <span>Denied</span>
        </ConfirmationRejected>
        <ConfirmationActions>
          <ConfirmationAction
            disabled={!canRespond || isSettled}
            variant="outline"
            onClick={() =>
              void onRespond([
                { interactionId: interaction.interactionId, optionId: DENY_OPTION_ID },
              ])
            }
          >
            Deny
          </ConfirmationAction>
          <ConfirmationAction
            disabled={!canRespond || isSettled}
            onClick={() =>
              void onRespond([
                { interactionId: interaction.interactionId, optionId: APPROVE_OPTION_ID },
              ])
            }
          >
            Approve
          </ConfirmationAction>
        </ConfirmationActions>
      </Confirmation>
    );
  }

  return (
    <Alert className="border-dashed">
      <AlertDescription className="space-y-3">
        <p>{req.prompt}</p>
        {req.signIn?.url ? (
          <a
            className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
            href={req.signIn.url}
            rel="noreferrer"
            target="_blank"
          >
            Connect {req.signIn.displayName ?? req.signIn.name}
          </a>
        ) : null}
        {interaction.status === "settled" && interaction.answer ? (
          <p className="text-muted-foreground text-sm">
            Responded:{" "}
            {req.options?.find((option) => option.id === interaction.answer?.optionId)?.label ??
              interaction.answer.text ??
              interaction.answer.optionId}
          </p>
        ) : req.options?.length ? (
          <div className="flex flex-wrap gap-2">
            {req.options.map((option) => (
              <Button
                key={option.id}
                disabled={!canRespond}
                size="sm"
                type="button"
                variant={option.style === "danger" ? "destructive" : "default"}
                onClick={() =>
                  void onRespond([
                    { interactionId: interaction.interactionId, optionId: option.id },
                  ])
                }
              >
                {option.label}
              </Button>
            ))}
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

function formatToolOutput(part: EveMessageToolPart): ReactNode | undefined {
  if (part.state === "streaming" || part.output === undefined) {
    return undefined;
  }

  if (typeof part.output === "string") {
    return <MessageResponse>{part.output}</MessageResponse>;
  }

  return part.output as ReactNode;
}

function partKey(part: EveMessagePart, index: number): string {
  if (part.type === "tool") return part.callId;
  if (part.type === "interaction") return part.interactionId;
  if ((part.type === "text" || part.type === "reasoning") && part.id) return part.id;
  return `${part.type}:${index}`;
}
