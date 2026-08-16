import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Test entrypoint.
 *
 * Node 20 `--test` discovers only JavaScript filename patterns, and glob support
 * requires Node 21. A hand-maintained list could silently omit new tests, so
 * discover TypeScript test files here.
 */
const dir = fileURLToPath(new URL(".", import.meta.url));

for (const file of readdirSync(dir).filter((f) => f.endsWith(".test.ts")).sort()) {
  await import(`./${file}`);
}
