/**
 * Generate JSON Schema from Zod definitions: one definition, two outputs
 * (Design section 14).
 *
 *   npm run schema:gen             Write .agentdesk/schema/*.json
 *   npm run schema:gen -- --check  Verify disk output only (CI / G6)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderAllSchemas } from "../src/schemaFiles.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, ".agentdesk", "schema");

const check = process.argv.includes("--check");
fs.mkdirSync(outDir, { recursive: true });

let drift = 0;
for (const target of renderAllSchemas()) {
  const file = path.join(outDir, target.file);

  if (check) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (current !== target.content) {
      console.error(
        `✗ ${target.file} is out of sync with the zod definitions, run: npm run schema:gen`,
      );
      drift += 1;
    } else {
      console.log(`✓ ${target.file}`);
    }
    continue;
  }

  fs.writeFileSync(file, target.content, "utf8");
  console.log(`✓ wrote .agentdesk/schema/${target.file}`);
}

if (check && drift > 0) process.exit(1);
