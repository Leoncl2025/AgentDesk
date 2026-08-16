import { zodToJsonSchema } from "zod-to-json-schema";
import type { ZodTypeAny } from "zod";
import { Config } from "./config.js";
import { IndexFile } from "./indexFile.js";
import { Job } from "./job.js";
import { Task } from "./task.js";

/**
 * Single source for JSON Schema output.
 * `agentdesk init` and `npm run schema:gen` share this renderer so their output
 * cannot drift.
 */

export const SCHEMA_TARGETS: { file: string; schema: ZodTypeAny; name: string }[] = [
  { file: "task.schema.json", schema: Task, name: "Task" },
  { file: "config.schema.json", schema: Config, name: "Config" },
  { file: "index.schema.json", schema: IndexFile, name: "IndexFile" },
  { file: "job.schema.json", schema: Job, name: "Job" },
];

export function renderSchema(schema: ZodTypeAny, name: string): string {
  const json = zodToJsonSchema(schema, {
    name,
    $refStrategy: "root",
    target: "jsonSchema2019-09",
  });
  return `${JSON.stringify(json, null, 2)}\n`;
}

export function renderAllSchemas(): { file: string; content: string }[] {
  return SCHEMA_TARGETS.map((t) => ({
    file: t.file,
    content: renderSchema(t.schema, t.name),
  }));
}
