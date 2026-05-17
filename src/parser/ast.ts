/**
 * AST node definitions for AngelScript / Unreal-AngelScript.
 *
 * All nodes extend `NodeBase`. The `type` discriminator is a string literal
 * so TypeScript narrowing works in the printer's switch.
 */

import type { NodeBase } from "./locations.js";

// ---------------------------------------------------------------------------
// Program / file structure
// ---------------------------------------------------------------------------

export interface Program extends NodeBase {
  type: "Program";
  body: TopLevel[];
}

export type TopLevel =
  | ImportStatement
  | NamespaceDecl
  | ClassDecl
  | StructDecl
  | EnumDecl
  | InterfaceDecl
  | FuncDef
  | TypeDef
  | FunctionDecl
  | VariableDecl
  | DefaultStatement
  | RawStatement;

export interface ImportStatement extends NodeBase {
  type: "ImportStatement";
  /** Dotted module path: `Foo.Bar.Baz`. */
  path: string[];
}

export interface NamespaceDecl extends NodeBase {
  type: "NamespaceDecl";
  name: string[]; // supports `namespace A::B`
  body: TopLevel[];
}

// ---------------------------------------------------------------------------
// Metadata (UCLASS / UFUNCTION / UPROPERTY / UMETA / UENUM)
// ---------------------------------------------------------------------------

export interface MetadataAttribute extends NodeBase {
  type: "MetadataAttribute";
  /** e.g. "UCLASS", "UFUNCTION", "UPROPERTY", "UMETA", "UENUM". */
  name: string;
  args: MetadataArg[];
}

export type MetadataArg = MetadataFlag | MetadataKeyValue;

export interface MetadataFlag extends NodeBase {
  type: "MetadataFlag";
  name: string;
}

export interface MetadataKeyValue extends NodeBase {
  type: "MetadataKeyValue";
  key: string;
  /** Stored verbatim including quotes / parentheses — printer re-emits as-is. */
  valueText: string;
}

// ---------------------------------------------------------------------------
// Type declarations
// ---------------------------------------------------------------------------

export interface ClassDecl extends NodeBase {
  type: "ClassDecl";
  metadata: MetadataAttribute[];
  modifiers: string[]; // mixin, shared, abstract, final, external
  name: string;
  bases: TypeRef[];
  body: ClassMember[];
}

export interface StructDecl extends NodeBase {
  type: "StructDecl";
  metadata: MetadataAttribute[];
  modifiers: string[];
  name: string;
  body: ClassMember[];
}

export interface EnumDecl extends NodeBase {
  type: "EnumDecl";
  metadata: MetadataAttribute[];
  modifiers: string[];
  name: string;
  members: EnumMember[];
}

export interface EnumMember extends NodeBase {
  type: "EnumMember";
  metadata: MetadataAttribute[];
  name: string;
  value: Expression | null;
}

export interface InterfaceDecl extends NodeBase {
  type: "InterfaceDecl";
  metadata: MetadataAttribute[];
  modifiers: string[];
  name: string;
  bases: TypeRef[];
  body: ClassMember[];
}

export interface FuncDef extends NodeBase {
  type: "FuncDef";
  metadata: MetadataAttribute[];
  modifiers: string[];
  returnType: TypeRef;
  name: string;
  params: Parameter[];
  qualifiers: string[]; // const, etc.
}

export interface TypeDef extends NodeBase {
  type: "TypeDef";
  aliasOf: TypeRef;
  name: string;
}

// ---------------------------------------------------------------------------
// Class members
// ---------------------------------------------------------------------------

export type ClassMember =
  | PropertyDecl
  | MethodDecl
  | EventDecl
  | AccessSpecifier
  | DefaultStatement
  | RawStatement;

export interface PropertyDecl extends NodeBase {
  type: "PropertyDecl";
  metadata: MetadataAttribute[];
  modifiers: string[]; // private/protected/const/static
  varType: TypeRef;
  name: string;
  initializer: Expression | null;
}

export interface MethodDecl extends NodeBase {
  type: "MethodDecl";
  metadata: MetadataAttribute[];
  modifiers: string[]; // private/protected/static/final/override/property/explicit
  returnType: TypeRef | null; // null for ctor/dtor
  name: string;
  params: Parameter[];
  qualifiers: string[]; // const, override, final, property (post-signature)
  body: BlockStatement | null; // null = abstract / pure declaration
  isConstructor: boolean;
  isDestructor: boolean;
}

export interface EventDecl extends NodeBase {
  type: "EventDecl";
  metadata: MetadataAttribute[];
  modifiers: string[];
  returnType: TypeRef;
  name: string;
  params: Parameter[];
  body: BlockStatement | null;
}

export interface AccessSpecifier extends NodeBase {
  type: "AccessSpecifier";
  /** `private`, `protected`, `public`, or `access` (Unreal-AS extension). */
  kind: string;
  /** Optional list of names for `access` blocks. */
  names: string[];
}

// ---------------------------------------------------------------------------
// Type references
// ---------------------------------------------------------------------------

export interface TypeRef extends NodeBase {
  type: "TypeRef";
  /** Qualified name parts: `MyNs::Foo` -> ["MyNs", "Foo"]. */
  name: string[];
  templateArgs: TypeRef[];
  isConst: boolean;
  /** `@` (handle) suffix. */
  isHandle: boolean;
  /** Reference modifier: undefined | "ref" | "in" | "out" | "inout". */
  refKind: "ref" | "in" | "out" | "inout" | null;
  /** Trailing `[]` array suffix count (e.g., `int[][]`). */
  arrayDepth: number;
}

// ---------------------------------------------------------------------------
// Functions / parameters
// ---------------------------------------------------------------------------

export interface FunctionDecl extends NodeBase {
  type: "FunctionDecl";
  metadata: MetadataAttribute[];
  modifiers: string[];
  returnType: TypeRef;
  name: string;
  params: Parameter[];
  qualifiers: string[];
  body: BlockStatement | null;
}

export interface Parameter extends NodeBase {
  type: "Parameter";
  metadata: MetadataAttribute[]; // for UPARAM(...)
  paramType: TypeRef;
  name: string | null;
  defaultValue: Expression | null;
}

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

export type Statement =
  | BlockStatement
  | IfStatement
  | ForStatement
  | ForEachStatement
  | WhileStatement
  | DoWhileStatement
  | SwitchStatement
  | ReturnStatement
  | BreakStatement
  | ContinueStatement
  | ThrowStatement
  | TryCatchStatement
  | VariableDecl
  | ExpressionStatement
  | EmptyStatement
  | DefaultStatement
  | RawStatement;

export interface BlockStatement extends NodeBase {
  type: "BlockStatement";
  body: Statement[];
}

export interface IfStatement extends NodeBase {
  type: "IfStatement";
  test: Expression;
  consequent: Statement;
  alternate: Statement | null;
}

export interface ForStatement extends NodeBase {
  type: "ForStatement";
  init: VariableDecl | ExpressionStatement | EmptyStatement | null;
  test: Expression | null;
  update: Expression[] | null;
  body: Statement;
}

export interface ForEachStatement extends NodeBase {
  type: "ForEachStatement";
  /** `for (auto Item : Collection)` form. */
  declType: TypeRef;
  declName: string;
  iterable: Expression;
  body: Statement;
}

export interface WhileStatement extends NodeBase {
  type: "WhileStatement";
  test: Expression;
  body: Statement;
}

export interface DoWhileStatement extends NodeBase {
  type: "DoWhileStatement";
  body: Statement;
  test: Expression;
}

export interface SwitchStatement extends NodeBase {
  type: "SwitchStatement";
  discriminant: Expression;
  cases: SwitchCase[];
}

export interface SwitchCase extends NodeBase {
  type: "SwitchCase";
  /** null = default. */
  test: Expression | null;
  body: Statement[];
}

export interface ReturnStatement extends NodeBase {
  type: "ReturnStatement";
  argument: Expression | null;
}

export interface BreakStatement extends NodeBase {
  type: "BreakStatement";
}

export interface ContinueStatement extends NodeBase {
  type: "ContinueStatement";
}

export interface ThrowStatement extends NodeBase {
  type: "ThrowStatement";
  argument: Expression | null;
}

export interface TryCatchStatement extends NodeBase {
  type: "TryCatchStatement";
  block: BlockStatement;
  handler: BlockStatement | null;
}

export interface VariableDecl extends NodeBase {
  type: "VariableDecl";
  metadata: MetadataAttribute[];
  modifiers: string[];
  varType: TypeRef;
  declarators: VariableDeclarator[];
}

export interface VariableDeclarator extends NodeBase {
  type: "VariableDeclarator";
  name: string;
  /** Constructor-style init: `Foo bar(1, 2)`. */
  ctorArgs: Expression[] | null;
  /** `=` initializer. */
  initializer: Expression | null;
}

export interface ExpressionStatement extends NodeBase {
  type: "ExpressionStatement";
  expression: Expression;
}

export interface EmptyStatement extends NodeBase {
  type: "EmptyStatement";
}

export interface DefaultStatement extends NodeBase {
  type: "DefaultStatement";
  /** `default Foo.Bar = ...;`  target is the LHS expression. */
  target: Expression;
  value: Expression;
}

/**
 * Fallback node used when the parser cannot fully recognize a construct.
 * The printer emits the source slice verbatim.
 */
export interface RawStatement extends NodeBase {
  type: "RawStatement";
  raw: string;
}

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

export type Expression =
  | Identifier
  | QualifiedName
  | IntegerLiteral
  | FloatLiteral
  | StringLiteral
  | CharLiteral
  | BoolLiteral
  | NullLiteral
  | ThisExpression
  | UnaryExpression
  | UpdateExpression
  | BinaryExpression
  | LogicalExpression
  | AssignmentExpression
  | ConditionalExpression
  | CallExpression
  | MemberExpression
  | IndexExpression
  | NewExpression
  | CastExpression
  | ParenExpression
  | ListExpression
  | InitializerListExpression;

export interface Identifier extends NodeBase {
  type: "Identifier";
  name: string;
}

export interface QualifiedName extends NodeBase {
  type: "QualifiedName";
  parts: string[]; // e.g. ["Foo", "Bar", "Baz"]
}

export interface IntegerLiteral extends NodeBase {
  type: "IntegerLiteral";
  raw: string;
}

export interface FloatLiteral extends NodeBase {
  type: "FloatLiteral";
  raw: string;
}

export interface StringLiteral extends NodeBase {
  type: "StringLiteral";
  /** Raw source including quotes, so we can preserve quote style on demand. */
  raw: string;
}

export interface CharLiteral extends NodeBase {
  type: "CharLiteral";
  raw: string;
}

export interface BoolLiteral extends NodeBase {
  type: "BoolLiteral";
  value: boolean;
}

export interface NullLiteral extends NodeBase {
  type: "NullLiteral";
}

export interface ThisExpression extends NodeBase {
  type: "ThisExpression";
}

export interface UnaryExpression extends NodeBase {
  type: "UnaryExpression";
  operator: string;
  argument: Expression;
  prefix: true;
}

export interface UpdateExpression extends NodeBase {
  type: "UpdateExpression";
  operator: "++" | "--";
  argument: Expression;
  prefix: boolean;
}

export interface BinaryExpression extends NodeBase {
  type: "BinaryExpression";
  operator: string;
  left: Expression;
  right: Expression;
}

export interface LogicalExpression extends NodeBase {
  type: "LogicalExpression";
  operator: "&&" | "||" | "^^" | "and" | "or" | "xor";
  left: Expression;
  right: Expression;
}

export interface AssignmentExpression extends NodeBase {
  type: "AssignmentExpression";
  operator: string;
  left: Expression;
  right: Expression;
}

export interface ConditionalExpression extends NodeBase {
  type: "ConditionalExpression";
  test: Expression;
  consequent: Expression;
  alternate: Expression;
}

export interface CallExpression extends NodeBase {
  type: "CallExpression";
  callee: Expression;
  /** Optional template/specialization args for `Foo<Bar>(...)`. */
  templateArgs: TypeRef[];
  args: Expression[];
}

export interface MemberExpression extends NodeBase {
  type: "MemberExpression";
  object: Expression;
  property: string;
}

export interface IndexExpression extends NodeBase {
  type: "IndexExpression";
  object: Expression;
  indices: Expression[];
}

export interface NewExpression extends NodeBase {
  type: "NewExpression";
  ctorType: TypeRef;
  args: Expression[];
}

export interface CastExpression extends NodeBase {
  type: "CastExpression";
  targetType: TypeRef;
  argument: Expression;
}

export interface ParenExpression extends NodeBase {
  type: "ParenExpression";
  expression: Expression;
}

export interface ListExpression extends NodeBase {
  type: "ListExpression";
  /** Comma operator: `(a, b, c)`. */
  elements: Expression[];
}

export interface InitializerListExpression extends NodeBase {
  type: "InitializerListExpression";
  /** `{1, 2, 3}` initializer. */
  elements: Expression[];
}

// ---------------------------------------------------------------------------
// Type union (for printer dispatch convenience)
// ---------------------------------------------------------------------------

export type AnyNode =
  | Program
  | TopLevel
  | ClassMember
  | Statement
  | Expression
  | TypeRef
  | Parameter
  | EnumMember
  | SwitchCase
  | VariableDeclarator
  | MetadataAttribute
  | MetadataArg;
