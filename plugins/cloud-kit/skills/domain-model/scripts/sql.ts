import { parseArgs } from "node:util";
import { loadModel, ModelError } from "./model.ts";
import type { Concept, Count, Field, Model, Relation } from "./model.ts";

class SqlError extends Error {}

const snake = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();

const reserved = new Set([
  "all", "and", "as", "case", "check", "column", "default", "desc", "end", "from", "group", "limit", "offset",
  "or", "order", "select", "table", "to", "user", "where", "with",
]);
const ident = (name: string) => (reserved.has(name) ? `"${name}"` : name);

const sqlType = { string: "text", number: "numeric", boolean: "boolean", datetime: "timestamptz" } as const;

const isMany = (count: Count) => count === "0..n" || count === "1..";

type Column = { name: string; type: string; notNull: boolean; extra?: string };

type Table = {
  name: string;
  source: string;
  columns: Column[];
  checks: string[];
  comments: string[];
};

type ForeignKey = { table: string; column: string; references: string };

type Owned = { owner: string; relation: Relation; variant?: string };

const pkType = (model: Model, name: string) => {
  const entity = model.concepts.get(name) ?? model.types.get(name);
  const id = entity?.attributes.find((f) => f.name === "id");
  if (!id) return "bigint";
  if (id.type.kind !== "primitive") throw new SqlError(`${name}.id はオブジェクトにできない`);
  return sqlType[id.type.name];
};

const flatten = (fields: Field[], prefix = "", parentOptional = false): Column[] =>
  fields.flatMap((field) => {
    const name = `${prefix}${snake(field.name)}`;
    const optional = parentOptional || field.optional;
    if (field.type.kind === "object") return flatten(field.type.fields, `${name}_`, optional);
    return [{ name, type: sqlType[field.type.name], notNull: !optional }];
  });

const addColumn = (table: Table, column: Column) => {
  const existing = table.columns.find((c) => c.name === column.name);
  if (!existing) {
    table.columns.push(column);
    return;
  }
  if (existing.type !== column.type) {
    throw new SqlError(`${table.source}: 列 ${column.name} の型が形ごとに違う（${existing.type} と ${column.type}）`);
  }
  existing.notNull = existing.notNull && column.notNull;
};

const relationsOf = (concept: Concept): Owned[] => [
  ...concept.relations.map((relation) => ({ owner: concept.name, relation })),
  ...(concept.shapes?.variants ?? [])
    .filter((v) => v.status === "implemented")
    .flatMap((v) => v.relations.map((relation) => ({ owner: concept.name, relation, variant: v.name }))),
];

const baseTable = (model: Model, name: string, source: string, attributes: Field[]): Table => {
  const table: Table = { name: snake(name), source, columns: [], checks: [], comments: [] };
  const hasId = attributes.some((f) => f.name === "id");
  table.columns.push(
    hasId
      ? { name: "id", type: pkType(model, name), notNull: true, extra: "primary key" }
      : { name: "id", type: "bigint", notNull: true, extra: "generated always as identity primary key" },
  );
  for (const column of flatten(attributes.filter((f) => f.name !== "id"))) addColumn(table, column);
  return table;
};

export const generateSql = (model: Model): string => {
  const tables = new Map<string, Table>();
  const fks: ForeignKey[] = [];
  const joins = new Map<string, Table>();
  const owned = [...model.concepts.values()].flatMap(relationsOf);

  for (const concept of model.concepts.values()) {
    tables.set(concept.name, baseTable(model, concept.name, concept.name, concept.attributes));
  }
  for (const type of model.types.values()) {
    const table = baseTable(model, type.name, type.name, type.attributes);
    const implemented = model.concepts.get(type.of)!.shapes!.variants.filter((v) => v.status === "implemented");
    addColumn(table, {
      name: snake(type.shapeField),
      type: "text",
      notNull: true,
      extra: `check (${ident(snake(type.shapeField))} in (${implemented.map((v) => `'${v.name}'`).join(", ")}))`,
    });
    tables.set(type.name, table);
  }

  for (const concept of model.concepts.values()) {
    const table = tables.get(concept.name)!;
    for (const [axis, values] of Object.entries(concept.axes)) {
      addColumn(table, {
        name: snake(axis),
        type: "text",
        notNull: true,
        extra: `check (${ident(snake(axis))} in (${values.map((v) => `'${v}'`).join(", ")}))`,
      });
    }
    const shapes = concept.shapes;
    if (!shapes) continue;
    const disc = ident(snake(shapes.discriminator));
    const implemented = shapes.variants.filter((v) => v.status === "implemented");
    addColumn(table, {
      name: snake(shapes.discriminator),
      type: "text",
      notNull: true,
      extra: `check (${disc} in (${implemented.map((v) => `'${v.name}'`).join(", ")}))`,
    });
    for (const variant of shapes.variants) {
      if (variant.status === "planned") {
        table.comments.push(`planned: ${variant.name}`);
        continue;
      }
      const required: string[] = [];
      for (const column of flatten(variant.attributes)) {
        if (column.notNull) required.push(column.name);
        addColumn(table, { ...column, notNull: false });
      }
      for (const rel of variant.relations) {
        if (rel.count === "1") required.push(`${snake(rel.name)}_id`);
      }
      if (required.length > 0) {
        table.checks.push(`check (${disc} <> '${variant.name}' or (${required.map((c) => `${ident(c)} is not null`).join(" and ")}))`);
      }
    }
  }

  for (const { owner, relation, variant } of owned) {
    const table = tables.get(owner)!;
    const target = tables.get(relation.to)!;
    if (!isMany(relation.count)) {
      const column = `${snake(relation.name)}_id`;
      addColumn(table, { name: column, type: pkType(model, relation.to), notNull: relation.count === "1" && !variant });
      fks.push({ table: table.name, column, references: target.name });
      continue;
    }
    if (relation.count === "1..") table.comments.push(`1..: ${snake(relation.name)} は 1 個以上（DDL では強制できない）`);
    const targetConcept = model.concepts.get(relation.to);
    const inverse = targetConcept ? relationsOf(targetConcept).filter((o) => o.relation.to === owner) : [];
    if (inverse.some((o) => !isMany(o.relation.count))) continue;
    if (inverse.length > 0) {
      const [a, b] = [owner, relation.to].sort();
      const key = `${a}:${b}`;
      if (joins.has(key)) continue;
      const join: Table = {
        name: `${snake(a)}_${snake(b)}`,
        source: `${a} と ${b} の中間テーブル`,
        columns: [
          { name: `${snake(a)}_id`, type: pkType(model, a), notNull: true },
          { name: `${snake(b)}_id`, type: pkType(model, b), notNull: true },
        ],
        checks: [`primary key (${snake(a)}_id, ${snake(b)}_id)`],
        comments: [],
      };
      joins.set(key, join);
      fks.push({ table: join.name, column: `${snake(a)}_id`, references: snake(a) });
      fks.push({ table: join.name, column: `${snake(b)}_id`, references: snake(b) });
      continue;
    }
    const others = owned.filter((o) => o.relation.to === relation.to && !(o.owner === owner && o.relation === relation));
    const column = `${snake(owner)}_id`;
    addColumn(target, { name: column, type: pkType(model, owner), notNull: !variant && others.length === 0 });
    fks.push({ table: target.name, column, references: table.name });
  }

  const render = (table: Table) => {
    const lines = [
      ...table.columns.map((c) => `  ${ident(c.name)} ${c.type}${c.notNull ? " not null" : ""}${c.extra ? ` ${c.extra}` : ""}`),
      ...table.checks.map((c) => `  ${c}`),
    ];
    const comments = table.comments.map((c) => `-- ${c}\n`).join("");
    return `${comments}create table ${ident(table.name)} (\n${lines.join(",\n")}\n);\n`;
  };

  const out = [...tables.values(), ...joins.values()].map(render);
  const statements = [
    ...new Set(fks.map((fk) => `alter table ${ident(fk.table)} add foreign key (${ident(fk.column)}) references ${ident(fk.references)} (id);`)),
  ];
  if (statements.length > 0) {
    out.push(statements.join("\n") + "\n");
  }
  return out.join("\n");
};

if (import.meta.main) {
  const { values } = parseArgs({ options: { model: { type: "string" } } });
  if (!values.model) {
    console.error("使い方: node scripts/sql.ts --model <model.yaml>");
    process.exit(2);
  }
  try {
    process.stdout.write(generateSql(loadModel(values.model)));
  } catch (error) {
    if (error instanceof ModelError) {
      console.error(`YAML の誤り: ${error.message}`);
      process.exit(2);
    }
    if (error instanceof SqlError) {
      console.error(`DDL にできない: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}
