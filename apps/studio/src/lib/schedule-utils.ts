import type { ScheduleData } from "@forge/core";

function generateScheduleTypeScript(cron: string, prompt: string, timezone?: string): string {
  const tzLine = timezone ? `\n  timezone: ${JSON.stringify(timezone)},` : "";
  return `import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: ${JSON.stringify(cron)},${tzLine}
  content: ${JSON.stringify(prompt)},
});
`;
}

function generateScheduleMarkdown(cron: string, prompt: string, timezone?: string): string {
  const tzLine = timezone ? `\ntimezone: ${JSON.stringify(timezone)}` : "";
  return `---\ncron: ${JSON.stringify(cron)}${tzLine}\n---\n\n${prompt.trim()}\n`;
}

export function serializeSchedule(
  schedule: Pick<ScheduleData, "cron" | "prompt" | "format" | "timezone">,
): string {
  return schedule.format === "typescript"
    ? generateScheduleTypeScript(schedule.cron, schedule.prompt, schedule.timezone)
    : generateScheduleMarkdown(schedule.cron, schedule.prompt, schedule.timezone);
}

export function scheduleFilePath(id: string, format: ScheduleData["format"]): string {
  return format === "typescript" ? `agent/schedules/${id}.ts` : `agent/schedules/${id}.md`;
}
