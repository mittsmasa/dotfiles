import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runChecks } from "./checks.ts";
import type { CheckName, Finding } from "./checks.ts";
import { loadModel, ModelError } from "./model.ts";

const { values } = parseArgs({
  options: {
    model: { type: "string" },
    src: { type: "string", multiple: true },
  },
});

if (!values.model || !values.src?.length) {
  console.error("使い方: node scripts/check.ts --model <model.yaml> --src <ディレクトリかファイル> [--src ...]");
  process.exit(2);
}

const collect = (path: string): string[] => {
  const full = resolve(path);
  if (statSync(full).isFile()) return [full];
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
    const child = join(full, entry.name);
    if (entry.isDirectory()) return collect(child);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [child] : [];
  });
};

let model;
try {
  model = loadModel(values.model);
} catch (error) {
  if (error instanceof ModelError) {
    console.error(`YAML の誤り: ${error.message}`);
    process.exit(2);
  }
  throw error;
}

const files = values.src.flatMap(collect);
const findings = runChecks(model, files);

const titles: Record<CheckName, string> = {
  typecheck: "前提: 型エラー（tsc）",
  count: "個数",
  exhaustive: "網羅性",
  combination: "未宣言の組み合わせ",
  view: "画面",
};

const show = (f: Finding) => {
  const at = f.at ? `  ${relative(process.cwd(), f.at)}` : "";
  return `    ${f.level === "error" ? "✗" : "·"} ${f.message}${at}`;
};

let errors = 0;
for (const check of Object.keys(titles) as CheckName[]) {
  const mine = findings.filter((f) => f.check === check);
  const count = mine.filter((f) => f.level === "error").length;
  errors += count;
  console.log(`${count === 0 ? "✓" : "✗"} ${titles[check]}${count === 0 ? "" : `（${count}件）`}`);
  for (const f of mine) console.log(show(f));
}
process.exit(errors === 0 ? 0 : 1);
