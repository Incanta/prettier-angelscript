import { doc } from "prettier";
import type { AstPath, Doc, ParserOptions } from "prettier";

import type * as A from "../parser/ast.js";
import type { CommentAttachment } from "../parser/locations.js";
import type { AngelScriptPluginOptions } from "../options.js";

const {
  builders: {
    group,
    indent,
    join,
    line,
    softline,
    hardline,
    breakParent,
    ifBreak,
    fill,
  },
} = doc;

type PrettierOpts = ParserOptions<A.AnyNode> &
  Partial<AngelScriptPluginOptions>;
type PrintFn = (path: AstPath<any>) => Doc;

interface PrinterContext {
  options: PrettierOpts;
  print: PrintFn;
  /** All comments in the program, sorted by source offset. */
  comments: CommentAttachment[];
  /** Next un-emitted comment index. */
  commentIdx: number;
  /** Per-property pad width for alignConsecutiveDeclarations. */
  declAlign: Map<A.PropertyDecl, number>;
}

// =============================================================================
// Entry point
// =============================================================================

export const print = (
  path: AstPath<A.AnyNode>,
  options: PrettierOpts,
  print: PrintFn,
): Doc => {
  const node = path.node as A.AnyNode | undefined;
  if (!node) return "";
  const programLike = node as A.AnyNode & {
    __comments?: CommentAttachment[];
  };
  const comments =
    node.type === "Program" && Array.isArray(programLike.__comments)
      ? [...programLike.__comments].sort(
          (a, b) => a.loc.start.offset - b.loc.start.offset,
        )
      : [];
  const ctx: PrinterContext = {
    options,
    print,
    comments,
    commentIdx: 0,
    declAlign: new Map(),
  };
  return printNode(node, path, ctx);
};

// =============================================================================
// Comment interleaving + blank-line preservation
// =============================================================================

const printCommentDoc = (c: CommentAttachment): Doc => {
  if (c.type === "Line") return `//${c.value}`;
  return `/*${c.value}*/`;
};

/**
 * Emit any pending comments with start offset strictly less than `offset`,
 * separated by hardlines. Preserves a single blank line where the source had
 * a gap between comments or between the previous emit point and the comment.
 */
const flushCommentsBefore = (
  offset: number,
  ctx: PrinterContext,
  opts: { lastLine?: number } = {},
): Doc => {
  const out: Doc[] = [];
  let lastLine = opts.lastLine ?? -1;
  while (ctx.commentIdx < ctx.comments.length) {
    const c = ctx.comments[ctx.commentIdx]!;
    if (c.loc.start.offset >= offset) break;
    if (lastLine >= 0 && c.loc.start.line > lastLine + 1) {
      out.push(hardline);
    }
    out.push(printCommentDoc(c));
    out.push(hardline);
    lastLine = c.loc.end.line;
    ctx.commentIdx++;
  }
  return out;
};

/** Flush every remaining comment. Used at end-of-program. */
const flushRemainingComments = (ctx: PrinterContext): Doc => {
  const out: Doc[] = [];
  while (ctx.commentIdx < ctx.comments.length) {
    const c = ctx.comments[ctx.commentIdx]!;
    out.push(printCommentDoc(c));
    out.push(hardline);
    ctx.commentIdx++;
  }
  return out;
};

interface LocNode {
  loc: {
    start: { line: number; offset: number };
    end: { line: number; offset: number };
  };
}

const hasNodeLoc = (n: unknown): n is LocNode =>
  typeof n === "object" &&
  n !== null &&
  "loc" in n &&
  typeof (n as { loc?: unknown }).loc === "object";

const startOffset = (n: unknown): number =>
  hasNodeLoc(n) ? n.loc.start.offset : 0;

/** True when source had at least one blank line between `a`'s end and `b`'s start. */
const sourceBlankLineBetween = (a: unknown, b: unknown): boolean =>
  hasNodeLoc(a) && hasNodeLoc(b) && b.loc.start.line > a.loc.end.line + 1;

const printNode = (
  node: A.AnyNode,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  switch (node.type) {
    case "Program":
      return printProgram(node, path, ctx);

    // Top-level
    case "ImportStatement":
      return ["import ", node.path.join("."), ";"];
    case "NamespaceDecl":
      return printNamespace(node, path, ctx);
    case "ClassDecl":
      return printClassLike(node, "class", path, ctx);
    case "StructDecl":
      return printClassLike(node, "struct", path, ctx);
    case "InterfaceDecl":
      return printClassLike(node, "interface", path, ctx);
    case "EnumDecl":
      return printEnum(node, path, ctx);
    case "FuncDef":
      return printFuncDef(node, path, ctx);
    case "TypeDef":
      return ["typedef ", printTypeRef(node.aliasOf, ctx), " ", node.name, ";"];

    // Class members
    case "PropertyDecl":
      return printPropertyDecl(node, path, ctx);
    case "MethodDecl":
    case "FunctionDecl":
      return printFunctionLike(node, path, ctx);
    case "EventDecl":
      return printEventDecl(node, path, ctx);
    case "AccessSpecifier":
      return printAccessSpecifier(node);
    case "DefaultStatement":
      return printDefaultStatement(node, path, ctx);

    // Type
    case "TypeRef":
      return printTypeRef(node, ctx);

    // Statements
    case "BlockStatement":
      return printBlock(node, path, ctx);
    case "IfStatement":
      return printIf(node, path, ctx);
    case "ForStatement":
      return printFor(node, path, ctx);
    case "ForEachStatement":
      return printForEach(node, path, ctx);
    case "WhileStatement":
      return [
        "while (",
        printExpression(node.test, path, ctx),
        ")",
        printBodyAsStatement(node.body, path, ctx),
      ];
    case "DoWhileStatement":
      return [
        "do",
        printBodyAsStatement(node.body, path, ctx),
        " while (",
        printExpression(node.test, path, ctx),
        ");",
      ];
    case "SwitchStatement":
      return printSwitch(node, path, ctx);
    case "ReturnStatement":
      return node.argument
        ? ["return ", printExpression(node.argument, path, ctx), ";"]
        : "return;";
    case "BreakStatement":
      return "break;";
    case "ContinueStatement":
      return "continue;";
    case "ThrowStatement":
      return node.argument
        ? ["throw ", printExpression(node.argument, path, ctx), ";"]
        : "throw;";
    case "TryCatchStatement":
      return [
        "try",
        printBodyAsStatement(node.block, path, ctx),
        node.handler
          ? [
              braceBreak(ctx),
              "catch",
              printBodyAsStatement(node.handler, path, ctx),
            ]
          : "",
      ];
    case "VariableDecl":
      return printVariableDecl(node, path, ctx);
    case "ExpressionStatement":
      return [printExpression(node.expression, path, ctx), ";"];
    case "EmptyStatement":
      return ";";
    case "RawStatement":
      return node.raw;

    // Expressions
    default:
      return printExpression(node as A.Expression, path, ctx);
  }
};

// =============================================================================
// Top-level
// =============================================================================

const printProgram = (
  node: A.Program,
  _path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const parts: Doc[] = [];
  node.body.forEach((stmt, i) => {
    parts.push(flushCommentsBefore(startOffset(stmt), ctx));
    parts.push(printNode(stmt as A.AnyNode, _path, ctx));
    if (i < node.body.length - 1) {
      const next = node.body[i + 1]!;
      parts.push(hardline);
      if (needsBlankLineAfter(stmt) || sourceBlankLineBetween(stmt, next)) {
        parts.push(hardline);
      }
    }
  });
  // End-of-file: any trailing comments after the last statement.
  const trailing = flushRemainingComments(ctx);
  if ((trailing as Doc[]).length) {
    parts.push(hardline);
    parts.push(trailing);
  } else {
    parts.push(hardline);
  }
  return parts;
};

const needsBlankLineAfter = (node: A.TopLevel): boolean => {
  if (
    node.type === "ClassDecl" ||
    node.type === "StructDecl" ||
    node.type === "InterfaceDecl" ||
    node.type === "EnumDecl" ||
    node.type === "NamespaceDecl"
  ) {
    return true;
  }
  if (node.type === "FunctionDecl" && node.body) {
    return true;
  }
  return false;
};

const printNamespace = (
  node: A.NamespaceDecl,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const bodyParts: Doc[] = [];
  node.body.forEach((b, i) => {
    bodyParts.push(flushCommentsBefore(startOffset(b), ctx));
    bodyParts.push(printNode(b as A.AnyNode, path, ctx));
    if (i < node.body.length - 1) {
      const next = node.body[i + 1]!;
      bodyParts.push(hardline);
      if (needsBlankLineAfter(b) || sourceBlankLineBetween(b, next)) {
        bodyParts.push(hardline);
      }
    }
  });
  // Flush any comments that sit between the last body item and the closing
  // brace.
  const trailing = flushCommentsBefore(node.loc.end.offset - 1, ctx);
  if ((trailing as Doc[]).length) {
    bodyParts.push(hardline, trailing);
  }
  return [
    "namespace ",
    node.name.join("::"),
    braceOpen(ctx),
    indent([hardline, bodyParts]),
    hardline,
    "}",
  ];
};

// =============================================================================
// Class / struct / interface
// =============================================================================

const printClassLike = (
  node: A.ClassDecl | A.StructDecl | A.InterfaceDecl,
  keyword: string,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const declParts: Doc[] = [];
  if (node.modifiers.length) declParts.push(node.modifiers.join(" "), " ");
  declParts.push(keyword, " ", node.name);
  if ("bases" in node && node.bases.length) {
    declParts.push(
      " : ",
      join(
        ", ",
        node.bases.map((b) => printTypeRef(b, ctx)),
      ),
    );
  }
  declParts.push(braceOpen(ctx));
  if (node.body.length || hasCommentsInRange(node, ctx)) {
    computePropertyAlignment(node.body, ctx);
    declParts.push(
      indent([hardline, printClassBody(node.body, node, path, ctx)]),
    );
    declParts.push(hardline);
  }
  declParts.push("}");
  return wrapWithMetadata(node.metadata, declParts, ctx);
};

const printClassBody = (
  body: A.ClassMember[],
  container: A.AnyNode,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const out: Doc[] = [];
  body.forEach((m, i) => {
    out.push(flushCommentsBefore(startOffset(m), ctx));
    out.push(printNode(m as A.AnyNode, path, ctx));
    if (i < body.length - 1) {
      const next = body[i + 1]!;
      out.push(hardline);
      if (memberNeedsBlankLine(m, next) || sourceBlankLineBetween(m, next)) {
        out.push(hardline);
      }
    }
  });
  // Comments between the last member and the closing brace.
  if (hasNodeLoc(container)) {
    const trailing = flushCommentsBefore(container.loc.end.offset - 1, ctx);
    if ((trailing as Doc[]).length) {
      out.push(hardline, trailing);
    }
  }
  return out;
};

const hasCommentsInRange = (node: A.AnyNode, ctx: PrinterContext): boolean => {
  if (!hasNodeLoc(node)) return false;
  for (let i = ctx.commentIdx; i < ctx.comments.length; i++) {
    const c = ctx.comments[i]!;
    if (c.loc.start.offset >= node.loc.end.offset) return false;
    if (c.loc.start.offset > node.loc.start.offset) return true;
  }
  return false;
};

const memberNeedsBlankLine = (a: A.ClassMember, b: A.ClassMember): boolean => {
  if (a.type === "AccessSpecifier" || b.type === "AccessSpecifier")
    return false;
  if (
    (a.type === "MethodDecl" || a.type === "EventDecl") &&
    (a.body !== null || b.type === "MethodDecl" || b.type === "EventDecl")
  ) {
    return true;
  }
  return false;
};

const printAccessSpecifier = (node: A.AccessSpecifier): Doc => {
  if (node.kind === "access") {
    return ["access ", node.names.join(", "), ":"];
  }
  return [node.kind, ":"];
};

// =============================================================================
// Enum
// =============================================================================

const printEnum = (
  node: A.EnumDecl,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const declParts: Doc[] = [];
  if (node.modifiers.length) declParts.push(node.modifiers.join(" "), " ");
  declParts.push("enum ", node.name, braceOpen(ctx));
  if (node.members.length) {
    const memberDocs = node.members.map((m) => {
      const inner: Doc[] = [
        printMetadata(m.metadata, ctx, /*inline*/ true),
        m.name,
      ];
      if (m.value) inner.push(" = ", printExpression(m.value, path, ctx));
      return inner;
    });
    declParts.push(indent([hardline, join([",", hardline], memberDocs)]));
    declParts.push(hardline);
  }
  declParts.push("}");
  return wrapWithMetadata(node.metadata, declParts, ctx);
};

// =============================================================================
// Function / method / event / funcdef
// =============================================================================

const printFunctionLike = (
  node: A.FunctionDecl | A.MethodDecl,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const declParts: Doc[] = [];
  if (node.modifiers.length) declParts.push(node.modifiers.join(" "), " ");
  if (node.returnType) declParts.push(printTypeRef(node.returnType, ctx), " ");
  declParts.push(node.name);
  declParts.push(printParameterList(node.params, path, ctx));
  if (node.qualifiers.length) declParts.push(" ", node.qualifiers.join(" "));
  if (node.body) {
    declParts.push(braceOpen(ctx));
    const bodyHasContent =
      node.body.body.length > 0 || hasCommentsInRange(node.body, ctx);
    if (bodyHasContent) {
      const inner: Doc[] = [
        hardline,
        printStatements(node.body.body, path, ctx),
      ];
      const trailing = flushCommentsBefore(node.body.loc.end.offset - 1, ctx);
      if ((trailing as Doc[]).length) inner.push(hardline, trailing);
      declParts.push(indent(inner));
      declParts.push(hardline);
    }
    declParts.push("}");
  } else {
    declParts.push(";");
  }
  return wrapWithMetadata(node.metadata, declParts, ctx);
};

const printEventDecl = (
  node: A.EventDecl,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const declParts: Doc[] = [];
  if (node.modifiers.length) declParts.push(node.modifiers.join(" "), " ");
  declParts.push("event ", printTypeRef(node.returnType, ctx), " ", node.name);
  declParts.push(printParameterList(node.params, path, ctx));
  if (node.body) {
    declParts.push(braceOpen(ctx));
    const bodyHasContent =
      node.body.body.length > 0 || hasCommentsInRange(node.body, ctx);
    if (bodyHasContent) {
      const inner: Doc[] = [
        hardline,
        printStatements(node.body.body, path, ctx),
      ];
      const trailing = flushCommentsBefore(node.body.loc.end.offset - 1, ctx);
      if ((trailing as Doc[]).length) inner.push(hardline, trailing);
      declParts.push(indent(inner));
      declParts.push(hardline);
    }
    declParts.push("}");
  } else {
    declParts.push(";");
  }
  return wrapWithMetadata(node.metadata, declParts, ctx);
};

const printFuncDef = (
  node: A.FuncDef,
  _path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const declParts: Doc[] = [];
  if (node.modifiers.length) declParts.push(node.modifiers.join(" "), " ");
  declParts.push(
    "funcdef ",
    printTypeRef(node.returnType, ctx),
    " ",
    node.name,
  );
  declParts.push(printParameterList(node.params, _path, ctx));
  if (node.qualifiers.length) declParts.push(" ", node.qualifiers.join(" "));
  declParts.push(";");
  return wrapWithMetadata(node.metadata, declParts, ctx);
};

const printPropertyDecl = (
  node: A.PropertyDecl,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const declParts: Doc[] = [];
  const modPart = node.modifiers.length ? node.modifiers.join(" ") + " " : "";
  if (modPart) declParts.push(modPart);
  const typeStr = typeRefToString(node.varType);
  declParts.push(printTypeRef(node.varType, ctx));
  const padTo = ctx.declAlign.get(node);
  if (padTo !== undefined) {
    const currentLen = modPart.length + typeStr.length;
    const pad = Math.max(1, padTo - currentLen + 1);
    declParts.push(" ".repeat(pad));
  } else {
    declParts.push(" ");
  }
  declParts.push(node.name);
  if (node.initializer) {
    declParts.push(" = ", printExpression(node.initializer, path, ctx));
  }
  declParts.push(";");
  return wrapWithMetadata(node.metadata, declParts, ctx);
};

const printDefaultStatement = (
  node: A.DefaultStatement,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => [
  "default ",
  printExpression(node.target, path, ctx),
  " = ",
  printExpression(node.value, path, ctx),
  ";",
];

// =============================================================================
// Parameters & metadata
// =============================================================================

const printParameterList = (
  params: A.Parameter[],
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  if (params.length === 0) return "()";
  const docs = params.map((p) => printParameter(p, path, ctx));
  return group([
    "(",
    indent([softline, join([",", line], docs)]),
    softline,
    ")",
  ]);
};

const printParameter = (
  node: A.Parameter,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const parts: Doc[] = [];
  if (node.metadata.length) {
    parts.push(printMetadata(node.metadata, ctx, /*inline*/ true));
  }
  parts.push(printTypeRef(node.paramType, ctx));
  if (node.name) parts.push(" ", node.name);
  if (node.defaultValue)
    parts.push(" = ", printExpression(node.defaultValue, path, ctx));
  return parts;
};

/**
 * Inline metadata prefix, used by parameter declarations (UPARAM) where the
 * convention is to stay on the same line as the parameter type.
 */
const printMetadata = (
  attrs: A.MetadataAttribute[],
  ctx: PrinterContext,
  inline = false,
): Doc => {
  if (attrs.length === 0) return "";
  const docs = attrs.map((m) => printMetadataAttribute(m, ctx));
  if (inline) return [join(" ", docs), " "];
  // Non-inline call sites should use wrapWithMetadata so the mode is honored
  // in a width-aware group. Fall back to "always" semantics if reached.
  return [join(hardline, docs), hardline];
};

/**
 * Combine metadata attributes with the declaration they decorate, honoring
 * `metadataPerLine`:
 *   - never → single line (`UCLASS() class Foo { ... }`)
 *   - always or auto → each attribute on its own line above the decl
 *   - fit → fit on one line when possible, otherwise break per-line
 *
 * `auto` matches `always` because per-line metadata is the Unreal convention
 * and the safest default; use `fit` to opt into width-sensitive behavior.
 */
const wrapWithMetadata = (
  attrs: A.MetadataAttribute[],
  declDoc: Doc,
  ctx: PrinterContext,
): Doc => {
  if (attrs.length === 0) return declDoc;
  const attrDocs = attrs.map((m) => printMetadataAttribute(m, ctx));
  const mode = ctx.options.metadataPerLine ?? "auto";
  if (mode === "never") return [join(" ", attrDocs), " ", declDoc];
  if (mode === "fit") return group([join(line, attrDocs), line, declDoc]);
  return [join(hardline, attrDocs), hardline, declDoc];
};

// ---------------------------------------------------------------------------
// Decl alignment (alignConsecutiveDeclarations)
// ---------------------------------------------------------------------------

const typeRefToString = (t: A.TypeRef): string => {
  let s = "";
  if (t.isConst) s += "const ";
  s += t.name.join("::");
  if (t.templateArgs.length > 0) {
    s += "<" + t.templateArgs.map((a) => typeRefToString(a)).join(", ") + ">";
  }
  for (let i = 0; i < t.arrayDepth; i++) s += "[]";
  if (t.isHandle) s += "@";
  if (t.refKind) s += t.refKind === "ref" ? "&" : "&" + t.refKind;
  return s;
};

const propertyPrefixLen = (p: A.PropertyDecl): number => {
  const modPart = p.modifiers.length ? p.modifiers.join(" ") + " " : "";
  return modPart.length + typeRefToString(p.varType).length;
};

const computePropertyAlignment = (
  body: A.ClassMember[],
  ctx: PrinterContext,
): void => {
  if (!ctx.options.alignConsecutiveDeclarations) return;
  const isAlignable = (m: A.ClassMember | undefined): m is A.PropertyDecl =>
    !!m && m.type === "PropertyDecl" && m.metadata.length === 0;
  let i = 0;
  while (i < body.length) {
    if (!isAlignable(body[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < body.length && isAlignable(body[j + 1])) j++;
    if (j > i) {
      let max = 0;
      for (let k = i; k <= j; k++) {
        max = Math.max(max, propertyPrefixLen(body[k] as A.PropertyDecl));
      }
      for (let k = i; k <= j; k++) {
        ctx.declAlign.set(body[k] as A.PropertyDecl, max);
      }
    }
    i = j + 1;
  }
};

const printMetadataAttribute = (
  node: A.MetadataAttribute,
  _ctx: PrinterContext,
): Doc => {
  if (node.args.length === 0) return [node.name, "()"];
  const argDocs = node.args.map((a) =>
    a.type === "MetadataFlag" ? a.name : [a.key, " = ", a.valueText],
  );
  return group([
    node.name,
    "(",
    indent([softline, join([",", line], argDocs)]),
    softline,
    ")",
  ]);
};

// =============================================================================
// Statements
// =============================================================================

const printStatements = (
  stmts: A.Statement[],
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const out: Doc[] = [];
  stmts.forEach((s, i) => {
    out.push(flushCommentsBefore(startOffset(s), ctx));
    out.push(printNode(s as A.AnyNode, path, ctx));
    if (i < stmts.length - 1) {
      const next = stmts[i + 1]!;
      out.push(hardline);
      if (sourceBlankLineBetween(s, next)) out.push(hardline);
    }
  });
  return out;
};

const printBlock = (
  node: A.BlockStatement,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const hasComments = hasCommentsInRange(node, ctx);
  if (node.body.length === 0 && !hasComments) return "{}";
  const inner: Doc[] = [hardline, printStatements(node.body, path, ctx)];
  // Trailing comments inside the block, before `}`.
  const trailing = flushCommentsBefore(node.loc.end.offset - 1, ctx);
  if ((trailing as Doc[]).length) {
    inner.push(hardline, trailing);
  }
  return ["{", indent(inner), hardline, "}"];
};

const printBodyAsStatement = (
  node: A.Statement,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  if (node.type === "BlockStatement") {
    return [braceBreak(ctx), printBlock(node, path, ctx)];
  }
  return indent([hardline, printNode(node as A.AnyNode, path, ctx)]);
};

const printIf = (
  node: A.IfStatement,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const parts: Doc[] = [
    "if (",
    printExpression(node.test, path, ctx),
    ")",
    printBodyAsStatement(node.consequent, path, ctx),
  ];
  if (node.alternate) {
    parts.push(braceBreak(ctx));
    if (node.alternate.type === "IfStatement") {
      parts.push("else ", printIf(node.alternate, path, ctx));
    } else {
      parts.push("else", printBodyAsStatement(node.alternate, path, ctx));
    }
  }
  return parts;
};

const printFor = (
  node: A.ForStatement,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const initDoc: Doc = node.init
    ? printNode(node.init as A.AnyNode, path, ctx)
    : ";";
  const initText: Doc =
    node.init && node.init.type !== "EmptyStatement" ? initDoc : ";";
  const testDoc: Doc = node.test ? printExpression(node.test, path, ctx) : "";
  const updateDoc: Doc = node.update
    ? join(
        ", ",
        node.update.map((u) => printExpression(u, path, ctx)),
      )
    : "";
  return [
    "for (",
    initText,
    " ",
    testDoc,
    "; ",
    updateDoc,
    ")",
    printBodyAsStatement(node.body, path, ctx),
  ];
};

const printForEach = (
  node: A.ForEachStatement,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => [
  "for (",
  printTypeRef(node.declType, ctx),
  " ",
  node.declName,
  " : ",
  printExpression(node.iterable, path, ctx),
  ")",
  printBodyAsStatement(node.body, path, ctx),
];

const printSwitch = (
  node: A.SwitchStatement,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const cases = node.cases.map((c) => {
    const head: Doc = c.test
      ? ["case ", printExpression(c.test, path, ctx), ":"]
      : "default:";
    if (c.body.length === 0) return head;
    return [head, indent([hardline, printStatements(c.body, path, ctx)])];
  });
  return [
    "switch (",
    printExpression(node.discriminant, path, ctx),
    ")",
    braceOpen(ctx),
    indent([hardline, join(hardline, cases)]),
    hardline,
    "}",
  ];
};

const printVariableDecl = (
  node: A.VariableDecl,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const declParts: Doc[] = [];
  if (node.modifiers.length) declParts.push(node.modifiers.join(" "), " ");
  declParts.push(printTypeRef(node.varType, ctx), " ");
  declParts.push(
    join(
      ", ",
      node.declarators.map((d) => {
        const dParts: Doc[] = [d.name];
        if (d.ctorArgs) {
          dParts.push(
            "(",
            join(
              ", ",
              d.ctorArgs.map((a) => printExpression(a, path, ctx)),
            ),
            ")",
          );
        } else if (d.initializer) {
          dParts.push(" = ", printExpression(d.initializer, path, ctx));
        }
        return dParts;
      }),
    ),
  );
  declParts.push(";");
  return wrapWithMetadata(node.metadata, declParts, ctx);
};

// =============================================================================
// Expressions
// =============================================================================

const printExpression = (
  node: A.Expression,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  switch (node.type) {
    case "Identifier":
      return node.name;
    case "QualifiedName":
      return node.parts.join("::");
    case "IntegerLiteral":
    case "FloatLiteral":
      return node.raw;
    case "StringLiteral":
      return printStringLiteral(node, ctx);
    case "CharLiteral":
      return node.raw;
    case "BoolLiteral":
      return node.value ? "true" : "false";
    case "NullLiteral":
      return "null";
    case "ThisExpression":
      return "this";
    case "UnaryExpression": {
      const wordOp = node.operator === "not" || node.operator === "delete";
      return [
        node.operator,
        wordOp ? " " : "",
        printExpression(node.argument, path, ctx),
      ];
    }
    case "UpdateExpression":
      return node.prefix
        ? [node.operator, printExpression(node.argument, path, ctx)]
        : [printExpression(node.argument, path, ctx), node.operator];
    case "BinaryExpression":
      return [
        printExpression(node.left, path, ctx),
        " ",
        node.operator,
        " ",
        printExpression(node.right, path, ctx),
      ];
    case "LogicalExpression":
      return [
        printExpression(node.left, path, ctx),
        " ",
        node.operator,
        " ",
        printExpression(node.right, path, ctx),
      ];
    case "AssignmentExpression":
      return [
        printExpression(node.left, path, ctx),
        " ",
        node.operator,
        " ",
        printExpression(node.right, path, ctx),
      ];
    case "ConditionalExpression":
      return group([
        printExpression(node.test, path, ctx),
        indent([
          line,
          "? ",
          printExpression(node.consequent, path, ctx),
          line,
          ": ",
          printExpression(node.alternate, path, ctx),
        ]),
      ]);
    case "CallExpression":
      return printCall(node, path, ctx);
    case "MemberExpression":
      return [printExpression(node.object, path, ctx), ".", node.property];
    case "IndexExpression":
      return [
        printExpression(node.object, path, ctx),
        "[",
        join(
          ", ",
          node.indices.map((i) => printExpression(i, path, ctx)),
        ),
        "]",
      ];
    case "NewExpression":
      return [
        "new ",
        printTypeRef(node.ctorType, ctx),
        node.args.length > 0
          ? [
              "(",
              join(
                ", ",
                node.args.map((a) => printExpression(a, path, ctx)),
              ),
              ")",
            ]
          : "",
      ];
    case "CastExpression":
      return [
        "cast<",
        printTypeRef(node.targetType, ctx),
        ">(",
        printExpression(node.argument, path, ctx),
        ")",
      ];
    case "ParenExpression":
      return ["(", printExpression(node.expression, path, ctx), ")"];
    case "ListExpression":
      return join(
        ", ",
        node.elements.map((e) => printExpression(e, path, ctx)),
      );
    case "InitializerListExpression":
      return group([
        "{",
        indent([
          softline,
          join(
            [",", line],
            node.elements.map((e) => printExpression(e, path, ctx)),
          ),
        ]),
        softline,
        "}",
      ]);
    default: {
      const _exhaustive: never = node;
      void _exhaustive;
      return "";
    }
  }
};

const printCall = (
  node: A.CallExpression,
  path: AstPath<any>,
  ctx: PrinterContext,
): Doc => {
  const args = node.args.map((a) => printExpression(a, path, ctx));
  if (args.length === 0) {
    return [printExpression(node.callee, path, ctx), "()"];
  }
  return group([
    printExpression(node.callee, path, ctx),
    "(",
    indent([softline, join([",", line], args)]),
    softline,
    ")",
  ]);
};

const printStringLiteral = (
  node: A.StringLiteral,
  ctx: PrinterContext,
): Doc => {
  const style = ctx.options.quoteStyle ?? "double";
  if (style === "preserve" || node.raw.length < 2) return node.raw;
  const currentQuote = node.raw[0]!;
  const targetQuote = style === "double" ? '"' : "'";
  if (currentQuote === targetQuote) return node.raw;
  const inner = node.raw.slice(1, -1);
  // Walk character-by-character so escape sequences round-trip correctly:
  // unescape `\<currentQuote>` and escape any raw `<targetQuote>` we hit.
  let swapped = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === "\\" && i + 1 < inner.length) {
      const next = inner[i + 1]!;
      swapped += next === currentQuote ? currentQuote : "\\" + next;
      i++;
    } else if (ch === targetQuote) {
      swapped += "\\" + targetQuote;
    } else {
      swapped += ch;
    }
  }
  return `${targetQuote}${swapped}${targetQuote}`;
};

// =============================================================================
// Type references
// =============================================================================

const printTypeRef = (node: A.TypeRef, ctx: PrinterContext): Doc => {
  const parts: Doc[] = [];
  if (node.isConst) parts.push("const ");
  parts.push(node.name.join("::"));
  if (node.templateArgs.length > 0) {
    const sp = ctx.options.spaceInsideAngleBrackets ? " " : "";
    parts.push(
      "<",
      sp,
      join(
        ", ",
        node.templateArgs.map((t) => printTypeRef(t, ctx)),
      ),
      sp,
      ">",
    );
  }
  for (let i = 0; i < node.arrayDepth; i++) parts.push("[]");
  if (node.isHandle) parts.push("@");
  if (node.refKind) {
    if (node.refKind === "ref") parts.push("&");
    else parts.push("&", node.refKind);
  }
  return parts;
};

// =============================================================================
// Brace style helpers
// =============================================================================

const braceOpen = (ctx: PrinterContext): Doc => {
  const style = ctx.options.braceStyle ?? "allman";
  return style === "allman" ? [hardline, "{"] : " {";
};

const braceBreak = (ctx: PrinterContext): Doc => {
  const style = ctx.options.braceStyle ?? "allman";
  return style === "allman" ? hardline : " ";
};

// Re-exported to silence "unused" warnings on rarely-hit doc helpers.
void breakParent;
void ifBreak;
void fill;
