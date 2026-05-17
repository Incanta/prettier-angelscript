/**
 * Token kinds for the AngelScript / Unreal-AngelScript dialect.
 */

export const enum TokenKind {
  // Literals
  Identifier = "Identifier",
  IntLiteral = "IntLiteral",
  FloatLiteral = "FloatLiteral",
  StringLiteral = "StringLiteral",
  CharLiteral = "CharLiteral",
  BoolLiteral = "BoolLiteral",
  NullLiteral = "NullLiteral",

  // Keywords (kept as a single kind; lookup via `value`).
  Keyword = "Keyword",

  // Punctuation
  LBrace = "LBrace",
  RBrace = "RBrace",
  LParen = "LParen",
  RParen = "RParen",
  LBracket = "LBracket",
  RBracket = "RBracket",
  LAngle = "LAngle",
  RAngle = "RAngle",
  Comma = "Comma",
  Semicolon = "Semicolon",
  Colon = "Colon",
  DoubleColon = "DoubleColon",
  Dot = "Dot",
  Question = "Question",
  At = "At",
  Hash = "Hash",

  // Operators
  Assign = "Assign",
  PlusAssign = "PlusAssign",
  MinusAssign = "MinusAssign",
  StarAssign = "StarAssign",
  SlashAssign = "SlashAssign",
  PercentAssign = "PercentAssign",
  AmpAssign = "AmpAssign",
  PipeAssign = "PipeAssign",
  CaretAssign = "CaretAssign",
  ShlAssign = "ShlAssign",
  ShrAssign = "ShrAssign",
  UShrAssign = "UShrAssign",

  Plus = "Plus",
  Minus = "Minus",
  Star = "Star",
  Slash = "Slash",
  Percent = "Percent",
  Amp = "Amp",
  Pipe = "Pipe",
  Caret = "Caret",
  Tilde = "Tilde",
  Bang = "Bang",
  Shl = "Shl",
  Shr = "Shr",
  UShr = "UShr",

  Eq = "Eq",
  NotEq = "NotEq",
  Lt = "Lt", // alias for LAngle, distinguished by parser context
  Gt = "Gt",
  LtEq = "LtEq",
  GtEq = "GtEq",
  Identical = "Identical", // `is`
  NotIdentical = "NotIdentical", // `!is`

  AndAnd = "AndAnd",
  OrOr = "OrOr",
  XorXor = "XorXor",

  Inc = "Inc",
  Dec = "Dec",

  Arrow = "Arrow", // ->

  // Trivia (not surfaced to the parser; captured separately)
  EndOfFile = "EndOfFile",
}

export interface Token {
  kind: TokenKind;
  value: string;
  start: number;
  end: number;
  line: number;
  column: number;
  /** True if this token was preceded by at least one newline. */
  hasLeadingNewline: boolean;
}

/**
 * Reserved words for AngelScript + Unreal-AS dialect.
 * Some are contextual (e.g., `default`, `property`, `mixin`, `event`, `final`,
 * `override`, `access`, `from`, `external`, `shared`) but we tokenize them
 * uniformly as keywords and let the parser decide.
 */
export const KEYWORDS: ReadonlySet<string> = new Set([
  // Core control flow
  "if",
  "else",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "return",
  "try",
  "catch",
  "throw",

  // Declarations
  "class",
  "struct",
  "enum",
  "interface",
  "namespace",
  "import",
  "funcdef",
  "typedef",
  "mixin",
  "event",
  "access",
  "from",
  "external",
  "shared",

  // Modifiers
  "const",
  "final",
  "override",
  "private",
  "protected",
  "public",
  "abstract",
  "explicit",
  "property",
  "auto",
  "static",
  "in",
  "out",
  "inout",

  // Types & literals
  "void",
  "bool",
  "true",
  "false",
  "null",
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "float",
  "double",

  // Operators-as-keywords
  "is",
  "and",
  "or",
  "xor",
  "not",
  "new",
  "delete",
  "cast",

  // Unreal-AS metadata keywords (treated as identifiers but kept here as
  // contextual keywords so the parser can recognize them syntactically).
  "UCLASS",
  "USTRUCT",
  "UFUNCTION",
  "UPROPERTY",
  "UMETA",
  "UENUM",
  "UINTERFACE",
  "UPARAM",
]);

export const isKeyword = (value: string): boolean => KEYWORDS.has(value);
