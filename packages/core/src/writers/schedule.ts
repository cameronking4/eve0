import matter from "gray-matter";
import { join } from "node:path";
import { writeProjectFile } from "../tree.js";

export interface ScheduleData {
  id: string;
  cron: string;
  timezone?: string;
  prompt: string;
  format: "markdown" | "typescript";
  sourcePath: string;
}

export function scheduleMarkdownPath(id: string): string {
  return `agent/schedules/${id}.md`;
}

export function scheduleTypeScriptPath(id: string): string {
  return `agent/schedules/${id}.ts`;
}

export function generateScheduleTypeScript(
  cron: string,
  prompt: string,
  timezone?: string,
): string {
  const tzLine = timezone ? `\n  timezone: ${JSON.stringify(timezone)},` : "";
  return `import { defineSchedule } from "eve/schedules";

export default defineSchedule({
  cron: ${JSON.stringify(cron)},${tzLine}
  content: ${JSON.stringify(prompt)},
});
`;
}

export function generateScheduleMarkdown(
  cron: string,
  prompt: string,
  timezone?: string,
): string {
  const frontmatter: Record<string, string> = { cron };
  if (timezone) frontmatter.timezone = timezone;
  return matter.stringify(`${prompt.trim()}\n`, frontmatter);
}

export function serializeSchedule(schedule: ScheduleData): string {
  return schedule.format === "typescript"
    ? generateScheduleTypeScript(schedule.cron, schedule.prompt, schedule.timezone)
    : generateScheduleMarkdown(schedule.cron, schedule.prompt, schedule.timezone);
}

export async function writeSchedule(
  projectRoot: string,
  schedule: Pick<ScheduleData, "id" | "cron" | "prompt" | "format" | "timezone">,
): Promise<string> {
  const path =
    schedule.format === "typescript"
      ? scheduleTypeScriptPath(schedule.id)
      : scheduleMarkdownPath(schedule.id);

  const content =
    schedule.format === "typescript"
      ? generateScheduleTypeScript(schedule.cron, schedule.prompt, schedule.timezone)
      : generateScheduleMarkdown(schedule.cron, schedule.prompt, schedule.timezone);

  await writeProjectFile(projectRoot, path, content);
  return path;
}

export async function deleteSchedule(projectRoot: string, id: string): Promise<void> {
  const { unlink } = await import("node:fs/promises");
  const root = join(projectRoot, "agent/schedules");
  for (const ext of [".md", ".ts"]) {
    try {
      await unlink(join(root, `${id}${ext}`));
    } catch {
      // try next extension
    }
  }
}

export async function listSchedules(projectRoot: string): Promise<ScheduleData[]> {
  const { readdir, readFile } = await import("node:fs/promises");
  const dir = join(projectRoot, "agent/schedules");
  const schedules: ScheduleData[] = [];

  try {
    const files = await readdir(dir);
    for (const file of files) {
      if (file.endsWith(".md")) {
        const id = file.replace(/\.md$/, "");
        const raw = await readFile(join(dir, file), "utf-8");
        const parsed = matter(raw);
        schedules.push({
          id,
          cron: String(parsed.data.cron ?? ""),
          timezone: parsed.data.timezone ? String(parsed.data.timezone) : undefined,
          prompt: parsed.content.trim(),
          format: "markdown",
          sourcePath: `agent/schedules/${file}`,
        });
      } else if (file.endsWith(".ts")) {
        const id = file.replace(/\.ts$/, "");
        const raw = await readFile(join(dir, file), "utf-8");
        const cronMatch = raw.match(/cron:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
        const tzMatch = raw.match(/timezone:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
        // Eve 1.x uses `content`; fall back to legacy `markdown` when reading older files.
        const contentMatch =
          raw.match(/content:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/) ??
          raw.match(/markdown:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
        schedules.push({
          id,
          cron: cronMatch ? JSON.parse(cronMatch[1].replace(/^'|'$/g, '"')) : "",
          timezone: tzMatch ? JSON.parse(tzMatch[1].replace(/^'|'$/g, '"')) : undefined,
          prompt: contentMatch ? JSON.parse(contentMatch[1].replace(/^'|'$/g, '"')) : "",
          format: "typescript",
          sourcePath: `agent/schedules/${file}`,
        });
      }
    }
  } catch {
    return [];
  }

  return schedules.sort((a, b) => a.id.localeCompare(b.id));
}
