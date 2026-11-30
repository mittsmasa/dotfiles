import { readFileSync } from "node:fs";
import { parse } from "yaml";

export type Count = "1" | "0..1" | "0..n" | "1..";

export type FieldType =
  | { kind: "primitive"; name: "string" | "number" | "boolean" | "datetime" }
  | { kind: "object"; fields: Field[] };

export type Field = {
  name: string;
  optional: boolean;
  type: FieldType;
};

export type Relation = {
  name: string;
  to: string;
  count: Count;
};

export type Variant = {
  name: string;
  where: Record<string, string[]>;
  status: "implemented" | "planned";
  attributes: Field[];
  relations: Relation[];
  meta: Record<string, unknown>;
};

export type Shapes = {
  discriminator: string;
  variants: Variant[];
};

export type Concept = {
  name: string;
  attributes: Field[];
  relations: Relation[];
  axes: Record<string, string[]>;
  shapes?: Shapes;
};

export type TypeConcept = {
  name: string;
  of: string;
  shapeField: string;
  attributes: Field[];
};

export type View = {
  name: string;
  concept: string;
  kind: "list" | "detail";
  component: string;
};

export type Model = {
  concepts: Map<string, Concept>;
  types: Map<string, TypeConcept>;
  views: Map<string, View>;
};

const primitives = new Set(["string", "number", "boolean", "datetime"]);
const counts = new Set(["1", "0..1", "0..n", "1.."]);
const variantKeys = new Set(["where", "status", "attributes", "relations"]);

export class ModelError extends Error {}

const fail = (path: string, message: string): never => {
  throw new ModelError(`${path}: ${message}`);
};

const asRecord = (value: unknown, path: string): Record<string, unknown> => {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) fail(path, "マップで書く");
  return value as Record<string, unknown>;
};

const parseFieldType = (value: unknown, path: string): { type: FieldType; optional: boolean } => {
  if (typeof value === "string") {
    const optional = value.endsWith("?");
    const name = optional ? value.slice(0, -1) : value;
    if (!primitives.has(name)) fail(path, `属性の型は ${[...primitives].join(" / ")} のどれか（${value}）`);
    return { type: { kind: "primitive", name: name as "string" }, optional };
  }
  return { type: { kind: "object", fields: parseFields(value, path) }, optional: false };
};

const parseFields = (value: unknown, path: string): Field[] =>
  Object.entries(asRecord(value, path)).map(([name, raw]) => {
    const { type, optional } = parseFieldType(raw, `${path}.${name}`);
    return { name, optional, type };
  });

const parseRelations = (value: unknown, path: string): Relation[] =>
  Object.entries(asRecord(value, path)).map(([name, raw]) => {
    const rel = asRecord(raw, `${path}.${name}`);
    const count = String(rel.count ?? "");
    if (typeof rel.to !== "string") fail(`${path}.${name}`, "to に関係先の概念名を書く");
    if (!counts.has(count)) fail(`${path}.${name}`, `count は ${[...counts].join(" / ")} のどれか（${count}）`);
    return { name, to: rel.to as string, count: count as Count };
  });

const toList = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [String(value)]);

const parseShapes = (value: unknown, path: string, axes: Record<string, string[]>): Shapes | undefined => {
  if (value === undefined) return undefined;
  const raw = asRecord(value, path);
  if (typeof raw.discriminator !== "string") fail(path, "discriminator に判別子のフィールド名を書く");
  const variants = Object.entries(asRecord(raw.variants, `${path}.variants`)).map(([name, v]): Variant => {
    const vpath = `${path}.variants.${name}`;
    const rv = asRecord(v, vpath);
    const where = Object.fromEntries(
      Object.entries(asRecord(rv.where, `${vpath}.where`)).map(([axis, values]) => {
        const declared = axes[axis];
        if (!declared) fail(`${vpath}.where`, `軸 ${axis} が axes にない`);
        const list = toList(values);
        for (const value of list) {
          if (!declared.includes(value)) fail(`${vpath}.where.${axis}`, `${value} は軸 ${axis} の値にない`);
        }
        return [axis, list];
      }),
    );
    const status = rv.status === undefined ? "implemented" : String(rv.status);
    if (status !== "implemented" && status !== "planned") fail(vpath, "status は planned だけ書ける");
    const meta = Object.fromEntries(Object.entries(rv).filter(([key]) => !variantKeys.has(key)));
    return {
      name,
      where,
      status: status as Variant["status"],
      attributes: parseFields(rv.attributes, `${vpath}.attributes`),
      relations: parseRelations(rv.relations, `${vpath}.relations`),
      meta,
    };
  });
  if (variants.length === 0) fail(path, "variants が空");
  const combos = new Map<string, string>();
  for (const variant of variants) {
    for (const combo of expand(variant.where)) {
      const other = combos.get(combo);
      if (other) fail(`${path}.variants.${variant.name}`, `${other} と同じ軸の組み合わせ（${combo}）`);
      combos.set(combo, variant.name);
    }
  }
  return { discriminator: raw.discriminator as string, variants };
};

const expand = (where: Record<string, string[]>): string[] => {
  const axes = Object.keys(where).sort();
  if (axes.length === 0) return [];
  return axes.reduce<string[]>(
    (acc, axis) => acc.flatMap((prefix) => where[axis].map((value) => `${prefix}${prefix ? ", " : ""}${axis}=${value}`)),
    [""],
  );
};

export const loadModel = (file: string): Model => {
  const root = asRecord(parse(readFileSync(file, "utf8")), "model");
  const concepts = new Map<string, Concept>();
  for (const [name, raw] of Object.entries(asRecord(root.concepts, "concepts"))) {
    const path = `concepts.${name}`;
    const rc = asRecord(raw, path);
    const axes = Object.fromEntries(
      Object.entries(asRecord(rc.axes, `${path}.axes`)).map(([axis, values]) => [axis, toList(values)]),
    );
    concepts.set(name, {
      name,
      attributes: parseFields(rc.attributes, `${path}.attributes`),
      relations: parseRelations(rc.relations, `${path}.relations`),
      axes,
      shapes: parseShapes(rc.shapes, `${path}.shapes`, axes),
    });
  }
  const types = new Map<string, TypeConcept>();
  for (const [name, raw] of Object.entries(asRecord(root.types, "types"))) {
    const path = `types.${name}`;
    const rt = asRecord(raw, path);
    if (typeof rt.of !== "string") fail(path, "of に形を持つ概念名を書く");
    const target = concepts.get(rt.of as string);
    if (!target?.shapes) fail(path, `${String(rt.of)} は shapes を持つ概念ではない`);
    types.set(name, {
      name,
      of: rt.of as string,
      shapeField: typeof rt.shapeField === "string" ? rt.shapeField : "shape",
      attributes: parseFields(rt.attributes, `${path}.attributes`),
    });
  }
  const known = new Set([...concepts.keys(), ...types.keys()]);
  const relations = [...concepts.values()].flatMap((c) => [
    ...c.relations.map((r) => [c.name, r] as const),
    ...(c.shapes?.variants ?? []).flatMap((v) => v.relations.map((r) => [`${c.name}.${v.name}`, r] as const)),
  ]);
  for (const [owner, rel] of relations) {
    if (!known.has(rel.to)) fail(`${owner}.${rel.name}`, `関係先 ${rel.to} が concepts にも types にもない`);
  }
  const views = new Map<string, View>();
  for (const [name, raw] of Object.entries(asRecord(root.views, "views"))) {
    const path = `views.${name}`;
    const rv = asRecord(raw, path);
    if (typeof rv.concept !== "string" || !concepts.has(rv.concept)) fail(path, `concept に概念名を書く（${String(rv.concept)}）`);
    if (rv.kind !== "list" && rv.kind !== "detail") fail(path, `kind は list / detail のどちらか（${String(rv.kind)}）`);
    if (typeof rv.component !== "string" || rv.component === "") fail(path, "component に export するコンポーネント名を書く");
    views.set(name, { name, concept: rv.concept as string, kind: rv.kind as View["kind"], component: rv.component as string });
  }
  if (views.size > 0) {
    for (const concept of concepts.values()) {
      for (const variant of concept.shapes?.variants ?? []) {
        const placement = variant.meta.placement;
        if (placement === undefined) continue;
        for (const viewName of toList(placement)) {
          const vpath = `concepts.${concept.name}.shapes.variants.${variant.name}.placement`;
          const view = views.get(viewName);
          if (!view) fail(vpath, `ビュー ${viewName} が views にない`);
          if (view!.concept !== concept.name) fail(vpath, `ビュー ${viewName} は ${view!.concept} のビューで、${concept.name} のものではない`);
        }
      }
    }
  }
  return { concepts, types, views };
};

export const placedVariants = (concept: Concept, view: View): string[] =>
  (concept.shapes?.variants ?? [])
    .filter((v) => v.meta.placement === undefined || toList(v.meta.placement).includes(view.name))
    .map((v) => v.name);
