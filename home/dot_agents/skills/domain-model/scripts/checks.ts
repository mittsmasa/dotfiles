import ts from "typescript";
import { placedVariants } from "./model.ts";
import type { Concept, Count, Field, Model, Relation, TypeConcept, View } from "./model.ts";

export type CheckName = "typecheck" | "count" | "exhaustive" | "combination" | "view";

export type Finding = {
  check: CheckName;
  level: "error" | "note";
  message: string;
  at?: string;
};

type Ctx = {
  program: ts.Program;
  checker: ts.TypeChecker;
  model: Model;
  named: Map<string, { type: ts.Type; node: ts.Node }>;
  findings: Finding[];
};

const where = (node: ts.Node | undefined): string | undefined => {
  if (!node) return undefined;
  const file = node.getSourceFile();
  const { line } = file.getLineAndCharacterOfPosition(node.getStart());
  return `${file.fileName}:${line + 1}`;
};

const add = (ctx: Ctx, check: CheckName, message: string, node?: ts.Node, level: Finding["level"] = "error") => {
  ctx.findings.push({ check, level, message, at: where(node) });
};

const collectNamedTypes = (program: ts.Program, checker: ts.TypeChecker) => {
  const named = new Map<string, { type: ts.Type; node: ts.Node }>();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    for (const statement of file.statements) {
      if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
        named.set(statement.name.text, { type: checker.getTypeAtLocation(statement.name), node: statement.name });
      }
    }
  }
  return named;
};

const members = (type: ts.Type): ts.Type[] => (type.isUnion() ? type.types : [type]);

const stringLiterals = (checker: ts.TypeChecker, type: ts.Type): string[] | undefined => {
  const parts = members(checker.getNonNullableType(type));
  if (!parts.every((t) => t.isStringLiteral())) return undefined;
  return parts.map((t) => (t as ts.StringLiteralType).value);
};

const propType = (checker: ts.TypeChecker, prop: ts.Symbol) => checker.getTypeOfSymbol(prop);

const isNullish = (type: ts.Type) =>
  members(type).some((t) => (t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0);

const arrayElement = (checker: ts.TypeChecker, type: ts.Type): ts.Type | undefined => {
  if (checker.isArrayType(type)) return checker.getTypeArguments(type as ts.TypeReference)[0];
  if (checker.isTupleType(type)) {
    const args = checker.getTypeArguments(type as ts.TypeReference);
    return args.length > 0 ? checker.getUnionType(args) : undefined;
  }
  return undefined;
};

const isNonEmptyTuple = (checker: ts.TypeChecker, type: ts.Type) => {
  if (!checker.isTupleType(type)) return false;
  const target = (type as ts.TypeReference).target as ts.TupleType;
  return target.minLength >= 1 && target.elementFlags.some((f) => (f & ts.ElementFlags.Rest) !== 0);
};

const describe = (checker: ts.TypeChecker, type: ts.Type) => checker.typeToString(type);

const primitiveMatches = (checker: ts.TypeChecker, type: ts.Type, name: string) => {
  const target = {
    string: checker.getStringType(),
    number: checker.getNumberType(),
    boolean: checker.getBooleanType(),
    datetime: checker.getUnionType([checker.getStringType(), dateType(checker) ?? checker.getStringType()]),
  }[name];
  return target !== undefined && checker.isTypeAssignableTo(type, target);
};

let cachedDate: ts.Type | undefined;
const dateType = (checker: ts.TypeChecker) => {
  if (cachedDate) return cachedDate;
  const symbol = checker.resolveName("Date", undefined, ts.SymbolFlags.Type, false);
  cachedDate = symbol ? checker.getDeclaredTypeOfSymbol(symbol) : undefined;
  return cachedDate;
};

const fieldCount = (field: Field): Count => (field.optional ? "0..1" : "1");

const countLabel: Record<Count, string> = {
  "1": "必ず1つ",
  "0..1": "0か1つ",
  "0..n": "0個以上",
  "1..": "1個以上",
};

const checkCardinality = (
  ctx: Ctx,
  owner: string,
  prop: ts.Symbol,
  count: Count,
  matchesElement: (t: ts.Type) => boolean,
  elementLabel: string,
) => {
  const { checker } = ctx;
  const node = prop.declarations?.[0];
  const name = `${owner}.${prop.name}`;
  const optional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
  const raw = propType(checker, prop);
  const nullable = optional || isNullish(raw);
  const type = checker.getNonNullableType(raw);
  const element = arrayElement(checker, type);
  const expect = `YAML は ${countLabel[count]}（count: ${count}）`;
  if (count === "1" || count === "0..1") {
    if (element) return add(ctx, "count", `${name} が配列（${describe(checker, raw)}）。${expect}`, node);
    if (count === "1" && nullable) return add(ctx, "count", `${name} が省略できる（${optional ? "?" : describe(checker, raw)}）。${expect}`, node);
    if (count === "0..1" && !nullable) return add(ctx, "count", `${name} が省略できない。${expect}`, node);
    if (!matchesElement(type)) return add(ctx, "count", `${name} の型が ${elementLabel} ではない（${describe(checker, type)}）`, node);
    return;
  }
  if (nullable) return add(ctx, "count", `${name} が省略できる。${expect}なので、空なら空配列で表す`, node);
  if (!element) return add(ctx, "count", `${name} が配列ではない（${describe(checker, type)}）。${expect}`, node);
  if (count === "1.." && !isNonEmptyTuple(checker, type)) {
    return add(ctx, "count", `${name} が空配列を許す（${describe(checker, type)}）。${expect}なので [T, ...T[]] で書く`, node);
  }
  if (!matchesElement(element)) add(ctx, "count", `${name} の要素が ${elementLabel} ではない（${describe(checker, element)}）`, node);
};

const checkFields = (ctx: Ctx, owner: string, type: ts.Type, fields: Field[], at: ts.Node | undefined) => {
  const { checker } = ctx;
  for (const field of fields) {
    const prop = checker.getPropertyOfType(type, field.name);
    if (!prop) {
      add(ctx, "count", `${owner}.${field.name} がない（YAML の属性）`, at);
      continue;
    }
    if (field.type.kind === "primitive") {
      const name = field.type.name;
      checkCardinality(ctx, owner, prop, fieldCount(field), (t) => primitiveMatches(checker, t, name), name);
      continue;
    }
    const nested = field.type.fields;
    checkCardinality(ctx, owner, prop, fieldCount(field), () => true, "object");
    const inner = checker.getNonNullableType(propType(checker, prop));
    checkFields(ctx, `${owner}.${field.name}`, inner, nested, prop.declarations?.[0]);
  }
};

const checkRelations = (ctx: Ctx, owner: string, type: ts.Type, relations: Relation[], at: ts.Node | undefined) => {
  const { checker } = ctx;
  for (const rel of relations) {
    const prop = checker.getPropertyOfType(type, rel.name);
    if (!prop) {
      add(ctx, "count", `${owner}.${rel.name} がない（YAML の関係 → ${rel.to}）`, at);
      continue;
    }
    const target = ctx.named.get(rel.to)?.type;
    const matches = (t: ts.Type) =>
      target !== undefined && checker.isTypeAssignableTo(t, target) && checker.isTypeAssignableTo(target, t);
    checkCardinality(ctx, owner, prop, rel.count, matches, rel.to);
  }
};

type Matched = { concept: Concept; implemented: Set<string>; members: Map<string, ts.Type> };

const discriminatorOf = (ctx: Ctx, member: ts.Type, field: string) => {
  const prop = ctx.checker.getPropertyOfType(member, field);
  if (!prop) return { prop, values: undefined };
  return { prop, values: stringLiterals(ctx.checker, propType(ctx.checker, prop)) };
};

const memberNode = (member: ts.Type, fallback: ts.Node) =>
  member.getSymbol()?.declarations?.[0] ?? member.aliasSymbol?.declarations?.[0] ?? fallback;

const checkShapedConcept = (ctx: Ctx, concept: Concept, type: ts.Type, node: ts.Node): Matched => {
  const shapes = concept.shapes!;
  const { checker } = ctx;
  const byName = new Map(shapes.variants.map((v) => [v.name, v]));
  const found = new Map<string, ts.Type>();
  for (const member of members(type)) {
    const at = memberNode(member, node);
    const { prop, values } = discriminatorOf(ctx, member, shapes.discriminator);
    if (prop && values && values.length > 1) {
      add(
        ctx,
        "count",
        `${concept.name} が形ごとの union になっていない（${shapes.discriminator}: ${values.map((v) => `"${v}"`).join(" | ")} を1つの型で持つ）。これでは形ごとの個数が型に出ない`,
        prop.declarations?.[0] ?? at,
      );
      checkFields(ctx, concept.name, member, concept.attributes, at);
      checkRelations(ctx, concept.name, member, concept.relations, at);
      for (const value of values) if (byName.has(value)) found.set(value, member);
      continue;
    }
    if (!prop || !values || values.length !== 1) {
      add(ctx, "combination", `${concept.name} の変種に判別子 ${shapes.discriminator} が1つの文字列リテラルとしてない`, at);
      continue;
    }
    const name = values[0];
    const variant = byName.get(name);
    if (!variant) {
      add(ctx, "combination", `${concept.name} の形 "${name}" は YAML に宣言されていない`, prop.declarations?.[0] ?? at);
      continue;
    }
    found.set(name, member);
    if (variant.status === "planned") {
      add(ctx, "combination", `${concept.name} の形 "${name}" は planned だが実装された。YAML の status を外す`, prop.declarations?.[0] ?? at, "note");
    }
    for (const [axis, allowed] of Object.entries(concept.axes)) {
      const axisProp = checker.getPropertyOfType(member, axis);
      const axisValues = axisProp ? stringLiterals(checker, propType(checker, axisProp)) : undefined;
      if (!axisProp || !axisValues) {
        add(ctx, "combination", `${concept.name}."${name}" に軸 ${axis} が文字列リテラルとしてない`, at);
        continue;
      }
      const declared = variant.where[axis] ?? allowed;
      for (const value of axisValues) {
        if (!allowed.includes(value)) {
          add(ctx, "combination", `${concept.name}."${name}" の ${axis}: "${value}" は軸 ${axis} の値 [${allowed.join(", ")}] にない`, axisProp.declarations?.[0]);
        } else if (!declared.includes(value)) {
          add(ctx, "combination", `${concept.name}."${name}" の ${axis}: "${value}" は宣言にない組み合わせ。YAML は ${axis}: [${declared.join(", ")}]`, axisProp.declarations?.[0]);
        }
      }
    }
    const owner = `${concept.name}."${name}"`;
    checkFields(ctx, owner, member, [...concept.attributes, ...variant.attributes], at);
    checkRelations(ctx, owner, member, [...concept.relations, ...variant.relations], at);
  }
  for (const variant of shapes.variants) {
    if (variant.status === "implemented" && !found.has(variant.name)) {
      add(ctx, "combination", `${concept.name} の形 "${variant.name}" が型にない（YAML では実装済み）`, node);
    }
  }
  return { concept, implemented: new Set(found.keys()), members: found };
};

const checkTypeConcept = (ctx: Ctx, tc: TypeConcept, matched: Map<string, Matched>) => {
  const entry = ctx.named.get(tc.name);
  if (!entry) return add(ctx, "count", `型 ${tc.name} が見つからない（YAML の types）`);
  checkFields(ctx, tc.name, entry.type, tc.attributes, entry.node);
  const prop = ctx.checker.getPropertyOfType(entry.type, tc.shapeField);
  const implemented = matched.get(tc.of)?.implemented ?? new Set<string>();
  if (!prop) return add(ctx, "combination", `${tc.name}.${tc.shapeField} がない。タイプは ${tc.of} の形を指す`, entry.node);
  const node = prop.declarations?.[0];
  if ((prop.flags & ts.SymbolFlags.Optional) !== 0 || isNullish(propType(ctx.checker, prop))) {
    add(ctx, "count", `${tc.name}.${tc.shapeField} が省略できる。タイプは必ずどれかの形を指す`, node);
  }
  const values = stringLiterals(ctx.checker, propType(ctx.checker, prop));
  if (!values) return add(ctx, "combination", `${tc.name}.${tc.shapeField} が形の名前の union ではない（${describe(ctx.checker, propType(ctx.checker, prop))}）`, node);
  const extra = values.filter((v) => !implemented.has(v));
  const missing = [...implemented].filter((v) => !values.includes(v));
  if (extra.length > 0) add(ctx, "combination", `${tc.name}.${tc.shapeField} が実装されていない形を指せる: ${extra.join(", ")}`, node);
  if (missing.length > 0) add(ctx, "combination", `${tc.name}.${tc.shapeField} が実装済みの形を指せない: ${missing.join(", ")}`, node);
};

const containsNever = (checker: ts.TypeChecker, root: ts.Node) => {
  let hit = false;
  const visit = (node: ts.Node) => {
    if (hit) return;
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      if ((checker.getTypeAtLocation(node).flags & ts.TypeFlags.Never) !== 0) {
        hit = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return hit;
};

const callsNeverGuard = (checker: ts.TypeChecker, root: ts.Node) => {
  let hit = false;
  const visit = (node: ts.Node) => {
    if (hit) return;
    if (ts.isCallExpression(node)) {
      const signature = checker.getResolvedSignature(node);
      const params = signature?.getParameters() ?? [];
      if (params.some((p) => (checker.getTypeOfSymbol(p).flags & ts.TypeFlags.Never) !== 0)) {
        hit = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return hit;
};

const checkSwitches = (ctx: Ctx, matched: Map<string, Matched>) => {
  const { checker } = ctx;
  const shaped = [...matched.values()];
  for (const file of ctx.program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const visit = (node: ts.Node) => {
      if (ts.isSwitchStatement(node) && ts.isPropertyAccessExpression(node.expression)) {
        const access = node.expression;
        const subject = checker.getNonNullableType(checker.getTypeAtLocation(access.expression));
        const target = shaped.find(({ concept }) => {
          const entry = ctx.named.get(concept.name);
          return (
            access.name.text === concept.shapes!.discriminator &&
            entry !== undefined &&
            checker.isTypeAssignableTo(subject, entry.type)
          );
        });
        if (target) {
          const concept = target.concept.name;
          const handled = new Set<string>();
          let fallback: ts.DefaultClause | undefined;
          for (const clause of node.caseBlock.clauses) {
            if (ts.isDefaultClause(clause)) {
              fallback = clause;
              continue;
            }
            for (const value of stringLiterals(checker, checker.getTypeAtLocation(clause.expression)) ?? []) handled.add(value);
          }
          const reachable = stringLiterals(checker, checker.getTypeAtLocation(access)) ?? [...target.implemented];
          const missing = reachable.filter((v) => !handled.has(v));
          const guarded = fallback !== undefined && (containsNever(checker, fallback) || callsNeverGuard(checker, fallback));
          if (fallback && !guarded) {
            add(ctx, "exhaustive", `${concept}.${access.name.text} の switch の default が形を握りつぶす。never で受ける`, fallback);
          }
          if (missing.length > 0) {
            add(ctx, "exhaustive", `${concept}.${access.name.text} の switch が形 ${missing.map((m) => `"${m}"`).join(", ")} を扱っていない`, node);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
};

const isExported = (node: ts.Node) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

const findComponent = (ctx: Ctx, name: string): ts.Node | undefined => {
  for (const file of ctx.program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    for (const statement of file.statements) {
      if (!isExported(statement)) continue;
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement.name;
      if (ts.isVariableStatement(statement)) {
        for (const decl of statement.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.name.text === name) return decl.name;
        }
      }
    }
  }
  return undefined;
};

const checkView = (ctx: Ctx, view: View, matched: Map<string, Matched>) => {
  const { checker } = ctx;
  const label = `ビュー ${view.name}（${view.component}）`;
  const node = findComponent(ctx, view.component);
  if (!node) return add(ctx, "view", `${label}: export された ${view.component} が見つからない`);
  const signature = checker.getTypeAtLocation(node).getCallSignatures()[0];
  const param = signature?.getParameters()[0];
  if (!param) return add(ctx, "view", `${label}: 第 1 引数（props）がない`, node);
  const conceptType = ctx.named.get(view.concept)?.type;
  if (!conceptType) return;
  const props = checker.getPropertiesOfType(checker.getNonNullableType(checker.getTypeOfSymbol(param)));
  const candidates = props.flatMap((prop) => {
    const type = checker.getNonNullableType(propType(checker, prop));
    const element = view.kind === "list" ? arrayElement(checker, type) : type;
    if (!element || !checker.isTypeAssignableTo(element, conceptType)) return [];
    return [{ prop, element }];
  });
  const shape = view.kind === "list" ? `${view.concept} の配列` : view.concept;
  if (candidates.length === 0) return add(ctx, "view", `${label}: props に ${shape} のプロパティがない（kind: ${view.kind}）`, node);
  if (candidates.length > 1) {
    return add(ctx, "view", `${label}: props に ${shape} のプロパティが複数あり判定できない（${candidates.map((c) => c.prop.name).join(", ")}）`, node);
  }
  const concept = ctx.model.concepts.get(view.concept)!;
  if (!concept.shapes) return;
  const { prop, element } = candidates[0];
  const at = prop.declarations?.[0] ?? node;
  const discProp = checker.getPropertyOfType(element, concept.shapes.discriminator);
  const accepted = discProp ? stringLiterals(checker, propType(checker, discProp)) : undefined;
  if (!accepted) return add(ctx, "view", `${label}: ${prop.name} の ${concept.shapes.discriminator} が形の名前の union ではない`, at);
  const implemented = matched.get(view.concept)?.implemented ?? new Set<string>();
  const placed = placedVariants(concept, view).filter((v) => implemented.has(v));
  const extra = accepted.filter((v) => !placed.includes(v));
  const missing = placed.filter((v) => !accepted.includes(v));
  if (extra.length > 0) add(ctx, "view", `${label}: ${prop.name} が置いていない形を受け取れる: ${extra.join(", ")}`, at);
  if (missing.length > 0) add(ctx, "view", `${label}: ${prop.name} が置いた形を受け取れない: ${missing.join(", ")}`, at);
};

export const runChecks = (model: Model, files: string[]): Finding[] => {
  const program = ts.createProgram(files, {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  cachedDate = undefined;
  const ctx: Ctx = { program, checker, model, named: collectNamedTypes(program, checker), findings: [] };
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n").split("\n")[0];
    const at =
      diagnostic.file && diagnostic.start !== undefined
        ? `${diagnostic.file.fileName}:${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1}`
        : undefined;
    ctx.findings.push({ check: "typecheck", level: "error", message, at });
  }
  const matched = new Map<string, Matched>();
  for (const concept of model.concepts.values()) {
    const entry = ctx.named.get(concept.name);
    if (!entry) {
      add(ctx, "count", `型 ${concept.name} が見つからない（YAML の concepts）`);
      continue;
    }
    if (concept.shapes) {
      matched.set(concept.name, checkShapedConcept(ctx, concept, entry.type, entry.node));
    } else {
      checkFields(ctx, concept.name, entry.type, concept.attributes, entry.node);
      checkRelations(ctx, concept.name, entry.type, concept.relations, entry.node);
    }
  }
  for (const tc of model.types.values()) checkTypeConcept(ctx, tc, matched);
  checkSwitches(ctx, matched);
  for (const view of model.views.values()) checkView(ctx, view, matched);
  return ctx.findings;
};
