import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "examples");
const shouldPass = (name: string) => name.startsWith("good") || name === "planned-implemented";

let wrong = 0;
for (const example of readdirSync(root)) {
  const dir = join(root, example);
  for (const sample of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, "check.ts"), "--model", join(dir, "model.yaml"), "--src", join(dir, sample.name)],
      { encoding: "utf8" },
    );
    const passed = result.status === 0;
    const ok = passed === shouldPass(sample.name);
    if (!ok) wrong += 1;
    console.log(`${ok ? "ok  " : "NG  "} ${example}/${sample.name}: ${passed ? "通った" : "止まった"}（期待: ${shouldPass(sample.name) ? "通る" : "止まる"}）`);
  }
}
for (const example of readdirSync(root)) {
  const expected = join(root, example, "schema.sql");
  if (!existsSync(expected)) continue;
  const result = spawnSync(process.execPath, [join(import.meta.dirname, "sql.ts"), "--model", join(root, example, "model.yaml")], {
    encoding: "utf8",
  });
  const ok = result.status === 0 && result.stdout === readFileSync(expected, "utf8");
  if (!ok) wrong += 1;
  console.log(`${ok ? "ok  " : "NG  "} ${example}/schema.sql: ${ok ? "生成した DDL と一致" : "生成した DDL と違う"}`);
}
process.exit(wrong === 0 ? 0 : 1);
