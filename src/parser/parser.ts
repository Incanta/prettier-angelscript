import * as A from "./ast.js";
import { ParseError } from "./errors.js";
import { lex } from "./lexer.js";
import type { CommentAttachment, NodeBase, Position } from "./locations.js";
import { TokenKind, type Token } from "./tokens.js";

export interface ParseOptions {
  /** Enables permissive mode: unrecognized constructs become RawStatement. */
  permissive?: boolean;
}

export interface ParsedProgram extends A.Program {
  /** Source text (used by printer for verbatim spans). */
  __source: string;
  /**
   * All comments, sorted by source offset. Stored under a plugin-private key
   * so Prettier's built-in comment attachment (which expects fully populated
   * `loc`s on every child node it walks) doesn't run — our printer
   * interleaves them itself.
   */
  __comments: CommentAttachment[];
}

const ASSIGN_OPS = new Set([
  TokenKind.Assign,
  TokenKind.PlusAssign,
  TokenKind.MinusAssign,
  TokenKind.StarAssign,
  TokenKind.SlashAssign,
  TokenKind.PercentAssign,
  TokenKind.AmpAssign,
  TokenKind.PipeAssign,
  TokenKind.CaretAssign,
  TokenKind.ShlAssign,
  TokenKind.ShrAssign,
  TokenKind.UShrAssign,
]);

/**
 * Operator precedence for the Pratt expression parser. Higher = tighter.
 * Range matches AngelScript reference. We collapse `>>` from two `>` tokens
 * during parsing where applicable (outside of template-arg contexts).
 */
const PRECEDENCE: Partial<Record<TokenKind, number>> = {
  [TokenKind.OrOr]: 2,
  [TokenKind.AndAnd]: 3,
  [TokenKind.XorXor]: 4,
  [TokenKind.Pipe]: 5,
  [TokenKind.Caret]: 6,
  [TokenKind.Amp]: 7,
  [TokenKind.Eq]: 8,
  [TokenKind.NotEq]: 8,
  [TokenKind.Identical]: 8,
  [TokenKind.NotIdentical]: 8,
  [TokenKind.LAngle]: 9,
  [TokenKind.RAngle]: 9,
  [TokenKind.LtEq]: 9,
  [TokenKind.GtEq]: 9,
  [TokenKind.Shl]: 10,
  [TokenKind.Shr]: 10,
  [TokenKind.UShr]: 10,
  [TokenKind.Plus]: 11,
  [TokenKind.Minus]: 11,
  [TokenKind.Star]: 12,
  [TokenKind.Slash]: 12,
  [TokenKind.Percent]: 12,
};

const SHIFT_RESULT_NONE = 0;
const SHIFT_RESULT_SHR = 1;
const SHIFT_RESULT_USHR = 2;

const LOGICAL_KINDS = new Set<TokenKind>([
  TokenKind.AndAnd,
  TokenKind.OrOr,
  TokenKind.XorXor,
]);

const MODIFIER_KEYWORDS = new Set([
  "private",
  "protected",
  "public",
  "shared",
  "external",
  "abstract",
  "final",
  "override",
  "static",
  "explicit",
  "property",
  "mixin",
  "const",
]);

const TYPE_KEYWORDS = new Set([
  "void",
  "bool",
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
  "auto",
]);

class Parser {
  private readonly source: string;
  private readonly tokens: Token[];
  private readonly comments: CommentAttachment[];
  private pos = 0;

  public constructor(source: string) {
    this.source = source;
    const result = lex(source);
    this.tokens = result.tokens;
    this.comments = result.comments;
  }

  // ---------------------------------------------------------------------------
  // Token helpers
  // ---------------------------------------------------------------------------

  private peek(offset = 0): Token {
    return (
      this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1]!
    );
  }

  private check(kind: TokenKind, value?: string): boolean {
    const t = this.peek();
    if (t.kind !== kind) return false;
    if (value !== undefined && t.value !== value) return false;
    return true;
  }

  private checkKeyword(value: string): boolean {
    return this.check(TokenKind.Keyword, value);
  }

  private match(kind: TokenKind, value?: string): boolean {
    if (this.check(kind, value)) {
      this.pos++;
      return true;
    }
    return false;
  }

  private matchKeyword(value: string): boolean {
    return this.match(TokenKind.Keyword, value);
  }

  private expect(kind: TokenKind, value?: string): Token {
    const t = this.peek();
    if (t.kind !== kind || (value !== undefined && t.value !== value)) {
      throw this.error(
        `Expected ${value ?? kind} but got '${t.value}' (${t.kind})`,
        t,
      );
    }
    this.pos++;
    return t;
  }

  private expectKeyword(value: string): Token {
    return this.expect(TokenKind.Keyword, value);
  }

  private isAtEnd(): boolean {
    return this.peek().kind === TokenKind.EndOfFile;
  }

  private posOf(t: Token): Position {
    return { offset: t.start, line: t.line, column: t.column };
  }

  private endPosOf(t: Token): Position {
    return {
      offset: t.end,
      line: t.line,
      column: t.column + (t.end - t.start),
    };
  }

  private finish<T extends NodeBase>(
    node: T,
    startTok: Token,
    endTok: Token,
  ): T {
    node.loc = {
      start: this.posOf(startTok),
      end: this.endPosOf(endTok),
    };
    node.range = [startTok.start, endTok.end];
    return node;
  }

  private error(msg: string, t: Token = this.peek()): ParseError {
    return new ParseError(msg, {
      start: this.posOf(t),
      end: this.endPosOf(t),
    });
  }

  // ---------------------------------------------------------------------------
  // Entry point
  // ---------------------------------------------------------------------------

  public parseProgram(): ParsedProgram {
    const start = this.peek();
    const body: A.TopLevel[] = [];
    while (!this.isAtEnd()) {
      const item = this.parseTopLevel();
      if (item) body.push(item);
    }
    const end = this.tokens[this.tokens.length - 1]!;
    const program: A.Program = {
      type: "Program",
      body,
      loc: { start: this.posOf(start), end: this.endPosOf(end) },
      range: [0, this.source.length],
    };
    return Object.assign(program, {
      __source: this.source,
      __comments: this.comments,
    });
  }

  // ---------------------------------------------------------------------------
  // Top-level / declarations
  // ---------------------------------------------------------------------------

  private parseTopLevel(): A.TopLevel | null {
    const start = this.peek();

    // import Foo.Bar.Baz;
    if (this.checkKeyword("import")) {
      return this.parseImportStatement();
    }

    // namespace Foo { ... }
    if (this.checkKeyword("namespace")) {
      return this.parseNamespaceDecl();
    }

    // default Foo.Bar = ...;
    if (this.checkKeyword("default") && this.peek(1).kind !== TokenKind.Colon) {
      return this.parseDefaultStatement();
    }

    // Collect leading metadata + modifiers, then dispatch by following keyword.
    const metadata = this.parseMetadataList();
    const modifiers = this.parseModifiers();

    if (this.checkKeyword("class")) {
      return this.parseClassDecl(start, metadata, modifiers);
    }
    if (this.checkKeyword("struct")) {
      return this.parseStructDecl(start, metadata, modifiers);
    }
    if (this.checkKeyword("enum")) {
      return this.parseEnumDecl(start, metadata, modifiers);
    }
    if (this.checkKeyword("interface")) {
      return this.parseInterfaceDecl(start, metadata, modifiers);
    }
    if (this.checkKeyword("funcdef")) {
      return this.parseFuncDef(start, metadata, modifiers);
    }
    if (this.checkKeyword("typedef")) {
      return this.parseTypeDef(start);
    }

    // Otherwise: free function or top-level variable.
    const result = this.parseFunctionOrVariable(
      start,
      metadata,
      modifiers,
      /*allowMethod*/ false,
    );
    if (result.type === "PropertyDecl" || result.type === "MethodDecl") {
      // Should not happen with allowMethod=false, but narrow defensively.
      throw this.error("Internal: unexpected member node at top level");
    }
    return result;
  }

  private parseImportStatement(): A.ImportStatement {
    const start = this.expectKeyword("import");
    const path: string[] = [this.expect(TokenKind.Identifier).value];
    while (this.match(TokenKind.Dot)) {
      path.push(this.expect(TokenKind.Identifier).value);
    }
    const semi = this.expect(TokenKind.Semicolon);
    return this.finish<A.ImportStatement>(
      { type: "ImportStatement", path, loc: null! },
      start,
      semi,
    );
  }

  private parseNamespaceDecl(): A.NamespaceDecl {
    const start = this.expectKeyword("namespace");
    const name: string[] = [this.expect(TokenKind.Identifier).value];
    while (this.match(TokenKind.DoubleColon)) {
      name.push(this.expect(TokenKind.Identifier).value);
    }
    this.expect(TokenKind.LBrace);
    const body: A.TopLevel[] = [];
    while (!this.check(TokenKind.RBrace) && !this.isAtEnd()) {
      const item = this.parseTopLevel();
      if (item) body.push(item);
    }
    const end = this.expect(TokenKind.RBrace);
    return this.finish<A.NamespaceDecl>(
      { type: "NamespaceDecl", name, body, loc: null! },
      start,
      end,
    );
  }

  private parseDefaultStatement(): A.DefaultStatement {
    const start = this.expectKeyword("default");
    const target = this.parseTernary();
    this.expect(TokenKind.Assign);
    const value = this.parseExpression();
    const end = this.expect(TokenKind.Semicolon);
    return this.finish<A.DefaultStatement>(
      { type: "DefaultStatement", target, value, loc: null! },
      start,
      end,
    );
  }

  // ---------------------------------------------------------------------------
  // Metadata + modifiers
  // ---------------------------------------------------------------------------

  private parseMetadataList(): A.MetadataAttribute[] {
    const out: A.MetadataAttribute[] = [];
    while (this.check(TokenKind.Keyword) && /^U[A-Z]/.test(this.peek().value)) {
      out.push(this.parseMetadata());
    }
    return out;
  }

  private parseMetadata(): A.MetadataAttribute {
    const start = this.peek();
    const name = start.value;
    this.pos++;
    const args: A.MetadataArg[] = [];
    if (this.match(TokenKind.LParen)) {
      while (!this.check(TokenKind.RParen) && !this.isAtEnd()) {
        args.push(this.parseMetadataArg());
        if (!this.match(TokenKind.Comma)) break;
      }
      this.expect(TokenKind.RParen);
    }
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.MetadataAttribute>(
      { type: "MetadataAttribute", name, args, loc: null! },
      start,
      end,
    );
  }

  private parseMetadataArg(): A.MetadataArg {
    const start = this.peek();
    const nameTok = this.peek();
    const name =
      nameTok.kind === TokenKind.Identifier ||
      nameTok.kind === TokenKind.Keyword
        ? nameTok.value
        : null;

    if (name && this.peek(1).kind === TokenKind.Assign) {
      this.pos++; // name
      this.pos++; // =
      const valStart = this.peek().start;
      // Collect raw value text up to comma / close paren, balancing parens.
      let depth = 0;
      let valEnd = valStart;
      while (!this.isAtEnd()) {
        const t = this.peek();
        if (
          depth === 0 &&
          (t.kind === TokenKind.Comma || t.kind === TokenKind.RParen)
        )
          break;
        if (
          t.kind === TokenKind.LParen ||
          t.kind === TokenKind.LBracket ||
          t.kind === TokenKind.LBrace
        )
          depth++;
        if (
          t.kind === TokenKind.RParen ||
          t.kind === TokenKind.RBracket ||
          t.kind === TokenKind.RBrace
        )
          depth--;
        valEnd = t.end;
        this.pos++;
      }
      const valueText = this.source.slice(valStart, valEnd).trim();
      const endTok = this.tokens[this.pos - 1]!;
      return this.finish<A.MetadataKeyValue>(
        { type: "MetadataKeyValue", key: name, valueText, loc: null! },
        start,
        endTok,
      );
    }

    if (!name) {
      throw this.error("Expected metadata flag or key=value pair");
    }
    this.pos++;
    return this.finish<A.MetadataFlag>(
      { type: "MetadataFlag", name, loc: null! },
      start,
      start,
    );
  }

  private parseModifiers(): string[] {
    const out: string[] = [];
    while (
      this.check(TokenKind.Keyword) &&
      MODIFIER_KEYWORDS.has(this.peek().value)
    ) {
      out.push(this.peek().value);
      this.pos++;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Class / struct / enum / interface / funcdef / typedef
  // ---------------------------------------------------------------------------

  private parseClassDecl(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
  ): A.ClassDecl {
    this.expectKeyword("class");
    const name = this.expect(TokenKind.Identifier).value;
    const bases: A.TypeRef[] = [];
    if (this.match(TokenKind.Colon)) {
      bases.push(this.parseTypeRef());
      while (this.match(TokenKind.Comma)) bases.push(this.parseTypeRef());
    }
    this.expect(TokenKind.LBrace);
    const body: A.ClassMember[] = [];
    while (!this.check(TokenKind.RBrace) && !this.isAtEnd()) {
      const m = this.parseClassMember(name);
      if (m) body.push(m);
    }
    const end = this.expect(TokenKind.RBrace);
    return this.finish<A.ClassDecl>(
      { type: "ClassDecl", metadata, modifiers, name, bases, body, loc: null! },
      start,
      end,
    );
  }

  private parseStructDecl(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
  ): A.StructDecl {
    this.expectKeyword("struct");
    const name = this.expect(TokenKind.Identifier).value;
    this.expect(TokenKind.LBrace);
    const body: A.ClassMember[] = [];
    while (!this.check(TokenKind.RBrace) && !this.isAtEnd()) {
      const m = this.parseClassMember(name);
      if (m) body.push(m);
    }
    const end = this.expect(TokenKind.RBrace);
    return this.finish<A.StructDecl>(
      { type: "StructDecl", metadata, modifiers, name, body, loc: null! },
      start,
      end,
    );
  }

  private parseEnumDecl(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
  ): A.EnumDecl {
    this.expectKeyword("enum");
    const name = this.expect(TokenKind.Identifier).value;
    this.expect(TokenKind.LBrace);
    const members: A.EnumMember[] = [];
    while (!this.check(TokenKind.RBrace) && !this.isAtEnd()) {
      const memStart = this.peek();
      const memMeta = this.parseMetadataList();
      const memName = this.expect(TokenKind.Identifier).value;
      let value: A.Expression | null = null;
      if (this.match(TokenKind.Assign)) value = this.parseAssignment();
      const memEnd = this.tokens[this.pos - 1]!;
      members.push(
        this.finish<A.EnumMember>(
          {
            type: "EnumMember",
            metadata: memMeta,
            name: memName,
            value,
            loc: null!,
          },
          memStart,
          memEnd,
        ),
      );
      if (!this.match(TokenKind.Comma)) break;
    }
    const end = this.expect(TokenKind.RBrace);
    return this.finish<A.EnumDecl>(
      { type: "EnumDecl", metadata, modifiers, name, members, loc: null! },
      start,
      end,
    );
  }

  private parseInterfaceDecl(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
  ): A.InterfaceDecl {
    this.expectKeyword("interface");
    const name = this.expect(TokenKind.Identifier).value;
    const bases: A.TypeRef[] = [];
    if (this.match(TokenKind.Colon)) {
      bases.push(this.parseTypeRef());
      while (this.match(TokenKind.Comma)) bases.push(this.parseTypeRef());
    }
    this.expect(TokenKind.LBrace);
    const body: A.ClassMember[] = [];
    while (!this.check(TokenKind.RBrace) && !this.isAtEnd()) {
      const m = this.parseClassMember(name);
      if (m) body.push(m);
    }
    const end = this.expect(TokenKind.RBrace);
    return this.finish<A.InterfaceDecl>(
      {
        type: "InterfaceDecl",
        metadata,
        modifiers,
        name,
        bases,
        body,
        loc: null!,
      },
      start,
      end,
    );
  }

  private parseFuncDef(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
  ): A.FuncDef {
    this.expectKeyword("funcdef");
    const returnType = this.parseTypeRef();
    const name = this.expect(TokenKind.Identifier).value;
    const params = this.parseParameterList();
    const qualifiers = this.parsePostQualifiers();
    const end = this.expect(TokenKind.Semicolon);
    return this.finish<A.FuncDef>(
      {
        type: "FuncDef",
        metadata,
        modifiers,
        returnType,
        name,
        params,
        qualifiers,
        loc: null!,
      },
      start,
      end,
    );
  }

  private parseTypeDef(start: Token): A.TypeDef {
    this.expectKeyword("typedef");
    const aliasOf = this.parseTypeRef();
    const name = this.expect(TokenKind.Identifier).value;
    const end = this.expect(TokenKind.Semicolon);
    return this.finish<A.TypeDef>(
      { type: "TypeDef", aliasOf, name, loc: null! },
      start,
      end,
    );
  }

  // ---------------------------------------------------------------------------
  // Class members
  // ---------------------------------------------------------------------------

  private parseClassMember(className: string): A.ClassMember | null {
    const start = this.peek();

    // access specifier blocks: `private:`, `access Foo, Bar:`
    if (this.checkAccessSpecifier()) {
      return this.parseAccessSpecifier();
    }

    // default Foo = ...; (rare but legal inside class scope)
    if (this.checkKeyword("default") && this.peek(1).kind !== TokenKind.Colon) {
      return this.parseDefaultStatement();
    }

    const metadata = this.parseMetadataList();
    const modifiers = this.parseModifiers();

    // event handler
    if (this.checkKeyword("event")) {
      return this.parseEventDecl(start, metadata, modifiers);
    }

    // Constructor / destructor: name == className, optional `~` prefix.
    if (
      this.check(TokenKind.Tilde) &&
      this.peek(1).kind === TokenKind.Identifier
    ) {
      return this.parseConstructorOrDestructor(
        start,
        metadata,
        modifiers,
        className,
        true,
      );
    }
    if (
      this.check(TokenKind.Identifier) &&
      this.peek().value === className &&
      this.peek(1).kind === TokenKind.LParen
    ) {
      return this.parseConstructorOrDestructor(
        start,
        metadata,
        modifiers,
        className,
        false,
      );
    }

    const member = this.parseFunctionOrVariable(
      start,
      metadata,
      modifiers,
      true,
    );
    if (member.type === "FunctionDecl" || member.type === "VariableDecl") {
      // allowMethod=true should always produce member-form nodes; if not,
      // fall through and treat as raw to be safe.
      return this.consumeRawStatement(start);
    }
    return member;
  }

  private checkAccessSpecifier(): boolean {
    if (
      (this.checkKeyword("private") ||
        this.checkKeyword("protected") ||
        this.checkKeyword("public")) &&
      this.peek(1).kind === TokenKind.Colon
    ) {
      return true;
    }
    if (this.checkKeyword("access") && this.peek(1).kind !== TokenKind.LParen) {
      return true;
    }
    return false;
  }

  private parseAccessSpecifier(): A.AccessSpecifier {
    const start = this.peek();
    const kind = start.value;
    this.pos++;
    const names: string[] = [];
    if (kind === "access") {
      while (this.check(TokenKind.Identifier)) {
        names.push(this.peek().value);
        this.pos++;
        if (!this.match(TokenKind.Comma)) break;
      }
    }
    const end = this.expect(TokenKind.Colon);
    return this.finish<A.AccessSpecifier>(
      { type: "AccessSpecifier", kind, names, loc: null! },
      start,
      end,
    );
  }

  private parseEventDecl(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
  ): A.EventDecl {
    this.expectKeyword("event");
    const returnType = this.parseTypeRef();
    const name = this.expect(TokenKind.Identifier).value;
    const params = this.parseParameterList();
    let body: A.BlockStatement | null = null;
    let end: Token;
    if (this.check(TokenKind.LBrace)) {
      body = this.parseBlockStatement();
      end = this.tokens[this.pos - 1]!;
    } else {
      end = this.expect(TokenKind.Semicolon);
    }
    return this.finish<A.EventDecl>(
      {
        type: "EventDecl",
        metadata,
        modifiers,
        returnType,
        name,
        params,
        body,
        loc: null!,
      },
      start,
      end,
    );
  }

  private parseConstructorOrDestructor(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
    className: string,
    isDtor: boolean,
  ): A.MethodDecl {
    if (isDtor) this.expect(TokenKind.Tilde);
    const nameTok = this.expect(TokenKind.Identifier);
    if (nameTok.value !== className) {
      throw this.error(
        `Expected constructor/destructor name '${className}', got '${nameTok.value}'`,
        nameTok,
      );
    }
    const params = this.parseParameterList();
    const qualifiers = this.parsePostQualifiers();
    let body: A.BlockStatement | null = null;
    let end: Token;
    if (this.check(TokenKind.LBrace)) {
      body = this.parseBlockStatement();
      end = this.tokens[this.pos - 1]!;
    } else {
      end = this.expect(TokenKind.Semicolon);
    }
    return this.finish<A.MethodDecl>(
      {
        type: "MethodDecl",
        metadata,
        modifiers,
        returnType: null,
        name: nameTok.value,
        params,
        qualifiers,
        body,
        isConstructor: !isDtor,
        isDestructor: isDtor,
        loc: null!,
      },
      start,
      end,
    );
  }

  /**
   * Parses either a function/method declaration or a variable/property
   * declaration. The two share a common prefix (type name) so we lookahead.
   */
  private parseFunctionOrVariable(
    start: Token,
    metadata: A.MetadataAttribute[],
    modifiers: string[],
    allowMethod: boolean,
  ):
    | A.FunctionDecl
    | A.MethodDecl
    | A.VariableDecl
    | A.PropertyDecl
    | A.RawStatement {
    const checkpoint = this.pos;
    let varType: A.TypeRef;
    try {
      varType = this.parseTypeRef();
    } catch {
      // If type parsing fails, fall back to raw statement to keep the parser
      // resilient on unusual constructs.
      this.pos = checkpoint;
      return this.consumeRawStatement(start);
    }

    if (!this.check(TokenKind.Identifier)) {
      this.pos = checkpoint;
      return this.consumeRawStatement(start);
    }
    const nameTok = this.expect(TokenKind.Identifier);

    if (this.check(TokenKind.LParen)) {
      // Function-like declaration.
      const params = this.parseParameterList();
      const qualifiers = this.parsePostQualifiers();
      let body: A.BlockStatement | null = null;
      let end: Token;
      if (this.check(TokenKind.LBrace)) {
        body = this.parseBlockStatement();
        end = this.tokens[this.pos - 1]!;
      } else {
        end = this.expect(TokenKind.Semicolon);
      }
      if (allowMethod) {
        return this.finish<A.MethodDecl>(
          {
            type: "MethodDecl",
            metadata,
            modifiers,
            returnType: varType,
            name: nameTok.value,
            params,
            qualifiers,
            body,
            isConstructor: false,
            isDestructor: false,
            loc: null!,
          },
          start,
          end,
        );
      }
      return this.finish<A.FunctionDecl>(
        {
          type: "FunctionDecl",
          metadata,
          modifiers,
          returnType: varType,
          name: nameTok.value,
          params,
          qualifiers,
          body,
          loc: null!,
        },
        start,
        end,
      );
    }

    // Variable/property declaration with optional initializer.
    const declarators: A.VariableDeclarator[] = [];
    declarators.push(this.parseVariableDeclarator(nameTok));
    while (this.match(TokenKind.Comma)) {
      const next = this.expect(TokenKind.Identifier);
      declarators.push(this.parseVariableDeclarator(next));
    }
    const end = this.expect(TokenKind.Semicolon);

    if (allowMethod && declarators.length === 1) {
      const d = declarators[0]!;
      return this.finish<A.PropertyDecl>(
        {
          type: "PropertyDecl",
          metadata,
          modifiers,
          varType,
          name: d.name,
          initializer: d.initializer,
          loc: null!,
        },
        start,
        end,
      );
    }
    return this.finish<A.VariableDecl>(
      {
        type: "VariableDecl",
        metadata,
        modifiers,
        varType,
        declarators,
        loc: null!,
      },
      start,
      end,
    );
  }

  private parseVariableDeclarator(nameTok: Token): A.VariableDeclarator {
    const start = nameTok;
    let ctorArgs: A.Expression[] | null = null;
    let initializer: A.Expression | null = null;
    if (this.match(TokenKind.LParen)) {
      ctorArgs = [];
      if (!this.check(TokenKind.RParen)) {
        ctorArgs.push(this.parseAssignment());
        while (this.match(TokenKind.Comma))
          ctorArgs.push(this.parseAssignment());
      }
      this.expect(TokenKind.RParen);
    } else if (this.match(TokenKind.Assign)) {
      initializer = this.parseAssignment();
    }
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.VariableDeclarator>(
      {
        type: "VariableDeclarator",
        name: nameTok.value,
        ctorArgs,
        initializer,
        loc: null!,
      },
      start,
      end,
    );
  }

  private parsePostQualifiers(): string[] {
    const out: string[] = [];
    while (
      this.checkKeyword("const") ||
      this.checkKeyword("override") ||
      this.checkKeyword("final") ||
      this.checkKeyword("property")
    ) {
      out.push(this.peek().value);
      this.pos++;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Type references
  // ---------------------------------------------------------------------------

  private parseTypeRef(): A.TypeRef {
    const start = this.peek();
    let isConst = this.matchKeyword("const");
    const name: string[] = [];
    name.push(this.parseTypeName());
    while (this.match(TokenKind.DoubleColon)) {
      name.push(this.parseTypeName());
    }

    let templateArgs: A.TypeRef[] = [];
    if (this.check(TokenKind.LAngle)) {
      // Speculative parse template args. AngelScript syntax disambiguates by
      // requiring a known template type, so we just attempt.
      const checkpoint = this.pos;
      try {
        templateArgs = this.parseTemplateArgs();
      } catch {
        this.pos = checkpoint;
        templateArgs = [];
      }
    }

    let isHandle = false;
    if (this.match(TokenKind.At)) isHandle = true;

    let arrayDepth = 0;
    while (
      this.check(TokenKind.LBracket) &&
      this.peek(1).kind === TokenKind.RBracket
    ) {
      this.pos += 2;
      arrayDepth++;
    }

    let refKind: A.TypeRef["refKind"] = null;
    if (this.match(TokenKind.Amp)) {
      if (this.checkKeyword("in")) {
        this.pos++;
        refKind = "in";
      } else if (this.checkKeyword("out")) {
        this.pos++;
        refKind = "out";
      } else if (this.checkKeyword("inout")) {
        this.pos++;
        refKind = "inout";
      } else {
        refKind = "ref";
      }
    }

    if (!isConst && this.matchKeyword("const")) isConst = true;

    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.TypeRef>(
      {
        type: "TypeRef",
        name,
        templateArgs,
        isConst,
        isHandle,
        refKind,
        arrayDepth,
        loc: null!,
      },
      start,
      end,
    );
  }

  private parseTypeName(): string {
    const t = this.peek();
    if (t.kind === TokenKind.Identifier) {
      this.pos++;
      return t.value;
    }
    if (t.kind === TokenKind.Keyword && TYPE_KEYWORDS.has(t.value)) {
      this.pos++;
      return t.value;
    }
    throw this.error("Expected type name", t);
  }

  private parseTemplateArgs(): A.TypeRef[] {
    this.expect(TokenKind.LAngle);
    const out: A.TypeRef[] = [];
    out.push(this.parseTypeRef());
    while (this.match(TokenKind.Comma)) out.push(this.parseTypeRef());
    this.expect(TokenKind.RAngle);
    return out;
  }

  // ---------------------------------------------------------------------------
  // Parameters
  // ---------------------------------------------------------------------------

  private parseParameterList(): A.Parameter[] {
    this.expect(TokenKind.LParen);
    const params: A.Parameter[] = [];
    if (!this.check(TokenKind.RParen)) {
      params.push(this.parseParameter());
      while (this.match(TokenKind.Comma)) params.push(this.parseParameter());
    }
    this.expect(TokenKind.RParen);
    return params;
  }

  private parseParameter(): A.Parameter {
    const start = this.peek();
    const metadata = this.parseMetadataList();
    const paramType = this.parseTypeRef();
    let name: string | null = null;
    if (this.check(TokenKind.Identifier)) {
      name = this.expect(TokenKind.Identifier).value;
    }
    let defaultValue: A.Expression | null = null;
    if (this.match(TokenKind.Assign)) {
      defaultValue = this.parseAssignment();
    }
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.Parameter>(
      {
        type: "Parameter",
        metadata,
        paramType,
        name,
        defaultValue,
        loc: null!,
      },
      start,
      end,
    );
  }

  // ---------------------------------------------------------------------------
  // Statements
  // ---------------------------------------------------------------------------

  private parseBlockStatement(): A.BlockStatement {
    const start = this.expect(TokenKind.LBrace);
    const body: A.Statement[] = [];
    while (!this.check(TokenKind.RBrace) && !this.isAtEnd()) {
      body.push(this.parseStatement());
    }
    const end = this.expect(TokenKind.RBrace);
    return this.finish<A.BlockStatement>(
      { type: "BlockStatement", body, loc: null! },
      start,
      end,
    );
  }

  private parseStatement(): A.Statement {
    const start = this.peek();

    if (this.check(TokenKind.LBrace)) return this.parseBlockStatement();
    if (this.match(TokenKind.Semicolon)) {
      return this.finish<A.EmptyStatement>(
        { type: "EmptyStatement", loc: null! },
        start,
        start,
      );
    }

    if (this.check(TokenKind.Keyword)) {
      const kw = this.peek().value;
      switch (kw) {
        case "if":
          return this.parseIfStatement();
        case "for":
          return this.parseForStatement();
        case "while":
          return this.parseWhileStatement();
        case "do":
          return this.parseDoWhileStatement();
        case "switch":
          return this.parseSwitchStatement();
        case "return":
          return this.parseReturnStatement();
        case "break": {
          this.pos++;
          const end = this.expect(TokenKind.Semicolon);
          return this.finish<A.BreakStatement>(
            { type: "BreakStatement", loc: null! },
            start,
            end,
          );
        }
        case "continue": {
          this.pos++;
          const end = this.expect(TokenKind.Semicolon);
          return this.finish<A.ContinueStatement>(
            { type: "ContinueStatement", loc: null! },
            start,
            end,
          );
        }
        case "throw":
          return this.parseThrowStatement();
        case "try":
          return this.parseTryCatch();
        case "default":
          // `default Foo = ...;` (Unreal-AS default-statement)
          if (this.peek(1).kind !== TokenKind.Colon) {
            return this.parseDefaultStatement();
          }
          break;
      }
    }

    // Try variable decl: `[const] Type[<...>] [@] [&] name [= ... | (...)] ;`
    const checkpoint = this.pos;
    try {
      const stmt = this.tryParseVariableDecl(start);
      if (stmt) return stmt;
    } catch {
      this.pos = checkpoint;
    }
    this.pos = checkpoint;

    // Expression statement.
    const expr = this.parseExpression();
    if (this.check(TokenKind.Semicolon)) {
      const end = this.expect(TokenKind.Semicolon);
      return this.finish<A.ExpressionStatement>(
        { type: "ExpressionStatement", expression: expr, loc: null! },
        start,
        end,
      );
    }
    // Missing semicolon — recover and keep going.
    const last = this.tokens[this.pos - 1] ?? start;
    return this.finish<A.ExpressionStatement>(
      { type: "ExpressionStatement", expression: expr, loc: null! },
      start,
      last,
    );
  }

  private tryParseVariableDecl(start: Token): A.VariableDecl | null {
    // Heuristic: if the next tokens look like a type followed by an identifier
    // followed by `=`, `;`, `,`, or `(`, treat as variable decl.
    const checkpoint = this.pos;
    const modifiers = this.parseModifiers();
    let varType: A.TypeRef;
    try {
      varType = this.parseTypeRef();
    } catch {
      this.pos = checkpoint;
      return null;
    }
    if (!this.check(TokenKind.Identifier)) {
      this.pos = checkpoint;
      return null;
    }
    const nameTok = this.expect(TokenKind.Identifier);
    const next = this.peek().kind;
    if (
      next !== TokenKind.Assign &&
      next !== TokenKind.Semicolon &&
      next !== TokenKind.Comma &&
      next !== TokenKind.LParen
    ) {
      this.pos = checkpoint;
      return null;
    }
    const declarators: A.VariableDeclarator[] = [];
    declarators.push(this.parseVariableDeclarator(nameTok));
    while (this.match(TokenKind.Comma)) {
      const n = this.expect(TokenKind.Identifier);
      declarators.push(this.parseVariableDeclarator(n));
    }
    const end = this.expect(TokenKind.Semicolon);
    return this.finish<A.VariableDecl>(
      {
        type: "VariableDecl",
        metadata: [],
        modifiers,
        varType,
        declarators,
        loc: null!,
      },
      start,
      end,
    );
  }

  private parseIfStatement(): A.IfStatement {
    const start = this.expectKeyword("if");
    this.expect(TokenKind.LParen);
    const test = this.parseExpression();
    this.expect(TokenKind.RParen);
    const consequent = this.parseStatement();
    let alternate: A.Statement | null = null;
    if (this.matchKeyword("else")) alternate = this.parseStatement();
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.IfStatement>(
      { type: "IfStatement", test, consequent, alternate, loc: null! },
      start,
      end,
    );
  }

  private parseForStatement(): A.ForStatement | A.ForEachStatement {
    const start = this.expectKeyword("for");
    this.expect(TokenKind.LParen);

    // Try foreach: `Type Name : Iter`
    const checkpoint = this.pos;
    try {
      const declType = this.parseTypeRef();
      if (this.check(TokenKind.Identifier)) {
        const declName = this.expect(TokenKind.Identifier).value;
        if (this.match(TokenKind.Colon)) {
          const iterable = this.parseExpression();
          this.expect(TokenKind.RParen);
          const body = this.parseStatement();
          const end = this.tokens[this.pos - 1]!;
          return this.finish<A.ForEachStatement>(
            {
              type: "ForEachStatement",
              declType,
              declName,
              iterable,
              body,
              loc: null!,
            },
            start,
            end,
          );
        }
      }
    } catch {
      // fall through
    }
    this.pos = checkpoint;

    let init: A.ForStatement["init"] = null;
    if (this.match(TokenKind.Semicolon)) {
      init = null;
    } else {
      const initStart = this.peek();
      const stmt = this.parseStatement();
      if (
        stmt.type === "VariableDecl" ||
        stmt.type === "ExpressionStatement" ||
        stmt.type === "EmptyStatement"
      ) {
        init = stmt;
      } else {
        throw this.error("Invalid for-init", initStart);
      }
    }
    let test: A.Expression | null = null;
    if (!this.check(TokenKind.Semicolon)) test = this.parseExpression();
    this.expect(TokenKind.Semicolon);
    let update: A.Expression[] | null = null;
    if (!this.check(TokenKind.RParen)) {
      update = [this.parseExpression()];
      while (this.match(TokenKind.Comma)) update.push(this.parseExpression());
    }
    this.expect(TokenKind.RParen);
    const body = this.parseStatement();
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.ForStatement>(
      { type: "ForStatement", init, test, update, body, loc: null! },
      start,
      end,
    );
  }

  private parseWhileStatement(): A.WhileStatement {
    const start = this.expectKeyword("while");
    this.expect(TokenKind.LParen);
    const test = this.parseExpression();
    this.expect(TokenKind.RParen);
    const body = this.parseStatement();
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.WhileStatement>(
      { type: "WhileStatement", test, body, loc: null! },
      start,
      end,
    );
  }

  private parseDoWhileStatement(): A.DoWhileStatement {
    const start = this.expectKeyword("do");
    const body = this.parseStatement();
    this.expectKeyword("while");
    this.expect(TokenKind.LParen);
    const test = this.parseExpression();
    this.expect(TokenKind.RParen);
    const end = this.expect(TokenKind.Semicolon);
    return this.finish<A.DoWhileStatement>(
      { type: "DoWhileStatement", body, test, loc: null! },
      start,
      end,
    );
  }

  private parseSwitchStatement(): A.SwitchStatement {
    const start = this.expectKeyword("switch");
    this.expect(TokenKind.LParen);
    const discriminant = this.parseExpression();
    this.expect(TokenKind.RParen);
    this.expect(TokenKind.LBrace);
    const cases: A.SwitchCase[] = [];
    while (!this.check(TokenKind.RBrace) && !this.isAtEnd()) {
      const cstart = this.peek();
      let test: A.Expression | null = null;
      if (this.matchKeyword("case")) {
        test = this.parseExpression();
      } else {
        this.expectKeyword("default");
      }
      this.expect(TokenKind.Colon);
      const body: A.Statement[] = [];
      while (
        !this.check(TokenKind.RBrace) &&
        !this.checkKeyword("case") &&
        !this.checkKeyword("default") &&
        !this.isAtEnd()
      ) {
        body.push(this.parseStatement());
      }
      const cend = this.tokens[this.pos - 1] ?? cstart;
      cases.push(
        this.finish<A.SwitchCase>(
          { type: "SwitchCase", test, body, loc: null! },
          cstart,
          cend,
        ),
      );
    }
    const end = this.expect(TokenKind.RBrace);
    return this.finish<A.SwitchStatement>(
      { type: "SwitchStatement", discriminant, cases, loc: null! },
      start,
      end,
    );
  }

  private parseReturnStatement(): A.ReturnStatement {
    const start = this.expectKeyword("return");
    let argument: A.Expression | null = null;
    if (!this.check(TokenKind.Semicolon)) {
      argument = this.parseExpression();
    }
    const end = this.expect(TokenKind.Semicolon);
    return this.finish<A.ReturnStatement>(
      { type: "ReturnStatement", argument, loc: null! },
      start,
      end,
    );
  }

  private parseThrowStatement(): A.ThrowStatement {
    const start = this.expectKeyword("throw");
    let argument: A.Expression | null = null;
    if (!this.check(TokenKind.Semicolon)) {
      argument = this.parseExpression();
    }
    const end = this.expect(TokenKind.Semicolon);
    return this.finish<A.ThrowStatement>(
      { type: "ThrowStatement", argument, loc: null! },
      start,
      end,
    );
  }

  private parseTryCatch(): A.TryCatchStatement {
    const start = this.expectKeyword("try");
    const block = this.parseBlockStatement();
    let handler: A.BlockStatement | null = null;
    if (this.matchKeyword("catch")) {
      handler = this.parseBlockStatement();
    }
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.TryCatchStatement>(
      { type: "TryCatchStatement", block, handler, loc: null! },
      start,
      end,
    );
  }

  // ---------------------------------------------------------------------------
  // Expressions (Pratt)
  // ---------------------------------------------------------------------------

  public parseExpression(): A.Expression {
    let expr = this.parseAssignment();
    if (this.check(TokenKind.Comma)) {
      const start = this.tokens[this.pos - 1] ?? this.peek();
      const elements = [expr];
      while (this.match(TokenKind.Comma)) {
        elements.push(this.parseAssignment());
      }
      const end = this.tokens[this.pos - 1]!;
      expr = this.finish<A.ListExpression>(
        { type: "ListExpression", elements, loc: null! },
        start,
        end,
      );
    }
    return expr;
  }

  private parseAssignment(): A.Expression {
    const left = this.parseTernary();
    if (ASSIGN_OPS.has(this.peek().kind)) {
      const opTok = this.peek();
      this.pos++;
      const right = this.parseAssignment();
      return this.finish<A.AssignmentExpression>(
        {
          type: "AssignmentExpression",
          operator: opTok.value,
          left,
          right,
          loc: null!,
        },
        this.tokenAt(left),
        this.tokens[this.pos - 1]!,
      );
    }
    return left;
  }

  private parseTernary(): A.Expression {
    const test = this.parseBinary(0);
    if (this.match(TokenKind.Question)) {
      const consequent = this.parseAssignment();
      this.expect(TokenKind.Colon);
      const alternate = this.parseAssignment();
      return this.finish<A.ConditionalExpression>(
        {
          type: "ConditionalExpression",
          test,
          consequent,
          alternate,
          loc: null!,
        },
        this.tokenAt(test),
        this.tokens[this.pos - 1]!,
      );
    }
    return test;
  }

  private parseBinary(minPrec: number): A.Expression {
    let left = this.parseUnary();
    while (true) {
      const t = this.peek();

      // Combine adjacent `>` tokens into `>>` / `>>>` for right-shift in
      // expression context. Lexer always emits single `>` so nested
      // templates round-trip; here we re-glue them.
      const shift = this.detectAdjacentShiftRight();
      if (shift !== SHIFT_RESULT_NONE) {
        if (10 < minPrec) break;
        const opTok = this.peek();
        const op = shift === SHIFT_RESULT_USHR ? ">>>" : ">>";
        const consumed = shift === SHIFT_RESULT_USHR ? 3 : 2;
        this.pos += consumed;
        const right = this.parseBinary(11);
        left = this.finish<A.BinaryExpression>(
          {
            type: "BinaryExpression",
            operator: op,
            left,
            right,
            loc: null!,
          },
          this.tokenAt(left),
          this.tokens[this.pos - 1] ?? opTok,
        );
        continue;
      }

      const prec = PRECEDENCE[t.kind];
      // Word-keyword logical operators
      let logicalKw: A.LogicalExpression["operator"] | null = null;
      if (t.kind === TokenKind.Keyword) {
        if (t.value === "and") logicalKw = "and";
        else if (t.value === "or") logicalKw = "or";
        else if (t.value === "xor") logicalKw = "xor";
        else if (t.value === "is") {
          if (minPrec > 8) break;
          this.pos++;
          const right = this.parseBinary(9);
          left = this.finish<A.BinaryExpression>(
            {
              type: "BinaryExpression",
              operator: "is",
              left,
              right,
              loc: null!,
            },
            this.tokenAt(left),
            this.tokens[this.pos - 1]!,
          );
          continue;
        }
      }
      // `!is` lexed as NotIdentical, handle alongside `is`.
      if (t.kind === TokenKind.NotIdentical) {
        if (minPrec > 8) break;
        this.pos++;
        const right = this.parseBinary(9);
        left = this.finish<A.BinaryExpression>(
          {
            type: "BinaryExpression",
            operator: "!is",
            left,
            right,
            loc: null!,
          },
          this.tokenAt(left),
          this.tokens[this.pos - 1]!,
        );
        continue;
      }
      if (logicalKw) {
        const kwPrec = logicalKw === "and" ? 3 : logicalKw === "or" ? 2 : 4;
        if (kwPrec < minPrec) break;
        this.pos++;
        const right = this.parseBinary(kwPrec + 1);
        left = this.finish<A.LogicalExpression>(
          {
            type: "LogicalExpression",
            operator: logicalKw,
            left,
            right,
            loc: null!,
          },
          this.tokenAt(left),
          this.tokens[this.pos - 1]!,
        );
        continue;
      }
      if (prec === undefined || prec < minPrec) break;
      this.pos++;
      const right = this.parseBinary(prec + 1);
      if (LOGICAL_KINDS.has(t.kind)) {
        left = this.finish<A.LogicalExpression>(
          {
            type: "LogicalExpression",
            operator: t.value as A.LogicalExpression["operator"],
            left,
            right,
            loc: null!,
          },
          this.tokenAt(left),
          this.tokens[this.pos - 1]!,
        );
      } else {
        left = this.finish<A.BinaryExpression>(
          {
            type: "BinaryExpression",
            operator: t.value,
            left,
            right,
            loc: null!,
          },
          this.tokenAt(left),
          this.tokens[this.pos - 1]!,
        );
      }
    }
    return left;
  }

  /**
   * Detects adjacent `>` tokens forming `>>` (Shr) or `>>>` (UShr) in
   * non-template context. Adjacency is determined by source offsets so that
   * template closers like `array<array<int>>` (with whitespace handling
   * upstream) are never accidentally merged.
   */
  private detectAdjacentShiftRight(): number {
    const t0 = this.peek();
    if (t0.kind !== TokenKind.RAngle) return SHIFT_RESULT_NONE;
    const t1 = this.peek(1);
    if (t1.kind !== TokenKind.RAngle) return SHIFT_RESULT_NONE;
    if (t1.start !== t0.end) return SHIFT_RESULT_NONE;
    const t2 = this.peek(2);
    if (t2.kind === TokenKind.RAngle && t2.start === t1.end) {
      return SHIFT_RESULT_USHR;
    }
    return SHIFT_RESULT_SHR;
  }

  private parseUnary(): A.Expression {
    const t = this.peek();
    if (
      t.kind === TokenKind.Plus ||
      t.kind === TokenKind.Minus ||
      t.kind === TokenKind.Bang ||
      t.kind === TokenKind.Tilde
    ) {
      const start = t;
      this.pos++;
      const argument = this.parseUnary();
      return this.finish<A.UnaryExpression>(
        {
          type: "UnaryExpression",
          operator: t.value,
          argument,
          prefix: true,
          loc: null!,
        },
        start,
        this.tokens[this.pos - 1]!,
      );
    }
    if (t.kind === TokenKind.Inc || t.kind === TokenKind.Dec) {
      const start = t;
      this.pos++;
      const argument = this.parseUnary();
      return this.finish<A.UpdateExpression>(
        {
          type: "UpdateExpression",
          operator: t.value as "++" | "--",
          argument,
          prefix: true,
          loc: null!,
        },
        start,
        this.tokens[this.pos - 1]!,
      );
    }
    if (this.checkKeyword("not")) {
      const start = t;
      this.pos++;
      const argument = this.parseUnary();
      return this.finish<A.UnaryExpression>(
        {
          type: "UnaryExpression",
          operator: "not",
          argument,
          prefix: true,
          loc: null!,
        },
        start,
        this.tokens[this.pos - 1]!,
      );
    }
    if (this.checkKeyword("cast")) {
      return this.parseCastExpression();
    }
    if (this.checkKeyword("new")) {
      return this.parseNewExpression();
    }
    if (this.checkKeyword("delete")) {
      const start = this.peek();
      this.pos++;
      const argument = this.parseUnary();
      return this.finish<A.UnaryExpression>(
        {
          type: "UnaryExpression",
          operator: "delete",
          argument,
          prefix: true,
          loc: null!,
        },
        start,
        this.tokens[this.pos - 1]!,
      );
    }
    return this.parsePostfix();
  }

  private parseCastExpression(): A.CastExpression {
    const start = this.expectKeyword("cast");
    this.expect(TokenKind.LAngle);
    const targetType = this.parseTypeRef();
    this.expect(TokenKind.RAngle);
    this.expect(TokenKind.LParen);
    const argument = this.parseExpression();
    this.expect(TokenKind.RParen);
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.CastExpression>(
      { type: "CastExpression", targetType, argument, loc: null! },
      start,
      end,
    );
  }

  private parseNewExpression(): A.NewExpression {
    const start = this.expectKeyword("new");
    const ctorType = this.parseTypeRef();
    const args: A.Expression[] = [];
    if (this.match(TokenKind.LParen)) {
      if (!this.check(TokenKind.RParen)) {
        args.push(this.parseAssignment());
        while (this.match(TokenKind.Comma)) args.push(this.parseAssignment());
      }
      this.expect(TokenKind.RParen);
    }
    const end = this.tokens[this.pos - 1]!;
    return this.finish<A.NewExpression>(
      { type: "NewExpression", ctorType, args, loc: null! },
      start,
      end,
    );
  }

  private parsePostfix(): A.Expression {
    let expr = this.parsePrimary();
    while (true) {
      const t = this.peek();
      if (t.kind === TokenKind.Dot) {
        this.pos++;
        const prop = this.expect(TokenKind.Identifier);
        expr = this.finish<A.MemberExpression>(
          {
            type: "MemberExpression",
            object: expr,
            property: prop.value,
            loc: null!,
          },
          this.tokenAt(expr),
          prop,
        );
      } else if (t.kind === TokenKind.LBracket) {
        this.pos++;
        const indices: A.Expression[] = [this.parseAssignment()];
        while (this.match(TokenKind.Comma))
          indices.push(this.parseAssignment());
        const end = this.expect(TokenKind.RBracket);
        expr = this.finish<A.IndexExpression>(
          { type: "IndexExpression", object: expr, indices, loc: null! },
          this.tokenAt(expr),
          end,
        );
      } else if (t.kind === TokenKind.LParen) {
        this.pos++;
        const args: A.Expression[] = [];
        if (!this.check(TokenKind.RParen)) {
          args.push(this.parseAssignment());
          while (this.match(TokenKind.Comma)) args.push(this.parseAssignment());
        }
        const end = this.expect(TokenKind.RParen);
        expr = this.finish<A.CallExpression>(
          {
            type: "CallExpression",
            callee: expr,
            templateArgs: [],
            args,
            loc: null!,
          },
          this.tokenAt(expr),
          end,
        );
      } else if (t.kind === TokenKind.Inc || t.kind === TokenKind.Dec) {
        this.pos++;
        expr = this.finish<A.UpdateExpression>(
          {
            type: "UpdateExpression",
            operator: t.value as "++" | "--",
            argument: expr,
            prefix: false,
            loc: null!,
          },
          this.tokenAt(expr),
          t,
        );
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): A.Expression {
    const t = this.peek();
    const start = t;
    switch (t.kind) {
      case TokenKind.IntLiteral:
        this.pos++;
        return this.finish<A.IntegerLiteral>(
          { type: "IntegerLiteral", raw: t.value, loc: null! },
          start,
          start,
        );
      case TokenKind.FloatLiteral:
        this.pos++;
        return this.finish<A.FloatLiteral>(
          { type: "FloatLiteral", raw: t.value, loc: null! },
          start,
          start,
        );
      case TokenKind.StringLiteral:
        this.pos++;
        return this.finish<A.StringLiteral>(
          { type: "StringLiteral", raw: t.value, loc: null! },
          start,
          start,
        );
      case TokenKind.CharLiteral:
        this.pos++;
        return this.finish<A.CharLiteral>(
          { type: "CharLiteral", raw: t.value, loc: null! },
          start,
          start,
        );
      case TokenKind.BoolLiteral:
        this.pos++;
        return this.finish<A.BoolLiteral>(
          { type: "BoolLiteral", value: t.value === "true", loc: null! },
          start,
          start,
        );
      case TokenKind.NullLiteral:
        this.pos++;
        return this.finish<A.NullLiteral>(
          { type: "NullLiteral", loc: null! },
          start,
          start,
        );
      case TokenKind.LParen: {
        this.pos++;
        const expr = this.parseExpression();
        const end = this.expect(TokenKind.RParen);
        return this.finish<A.ParenExpression>(
          { type: "ParenExpression", expression: expr, loc: null! },
          start,
          end,
        );
      }
      case TokenKind.LBrace: {
        this.pos++;
        const elements: A.Expression[] = [];
        if (!this.check(TokenKind.RBrace)) {
          elements.push(this.parseAssignment());
          while (this.match(TokenKind.Comma) && !this.check(TokenKind.RBrace)) {
            elements.push(this.parseAssignment());
          }
        }
        const end = this.expect(TokenKind.RBrace);
        return this.finish<A.InitializerListExpression>(
          { type: "InitializerListExpression", elements, loc: null! },
          start,
          end,
        );
      }
      case TokenKind.Identifier: {
        this.pos++;
        // Qualified name: A::B::C
        if (this.check(TokenKind.DoubleColon)) {
          const parts = [t.value];
          while (this.match(TokenKind.DoubleColon)) {
            parts.push(this.expect(TokenKind.Identifier).value);
          }
          return this.finish<A.QualifiedName>(
            { type: "QualifiedName", parts, loc: null! },
            start,
            this.tokens[this.pos - 1]!,
          );
        }
        return this.finish<A.Identifier>(
          { type: "Identifier", name: t.value, loc: null! },
          start,
          start,
        );
      }
      case TokenKind.Keyword: {
        if (t.value === "this") {
          this.pos++;
          return this.finish<A.ThisExpression>(
            { type: "ThisExpression", loc: null! },
            start,
            start,
          );
        }
        // Type-name primary used in casts/calls e.g. `int(x)` — treat as identifier.
        if (TYPE_KEYWORDS.has(t.value)) {
          this.pos++;
          return this.finish<A.Identifier>(
            { type: "Identifier", name: t.value, loc: null! },
            start,
            start,
          );
        }
        throw this.error(`Unexpected keyword '${t.value}' in expression`, t);
      }
      default:
        throw this.error(`Unexpected token '${t.value}' in expression`, t);
    }
  }

  // ---------------------------------------------------------------------------
  // Misc helpers
  // ---------------------------------------------------------------------------

  /** Returns a synthetic token covering an existing node's start position. */
  private tokenAt(node: NodeBase): Token {
    return {
      kind: TokenKind.Identifier,
      value: "",
      start: node.loc.start.offset,
      end: node.loc.end.offset,
      line: node.loc.start.line,
      column: node.loc.start.column,
      hasLeadingNewline: false,
    };
  }

  /**
   * Recovery helper: consume tokens up to the next top-level boundary and
   * emit a RawStatement so the printer can echo the source verbatim.
   */
  private consumeRawStatement(start: Token): A.RawStatement {
    let depth = 0;
    let endTok = start;
    while (!this.isAtEnd()) {
      const t = this.peek();
      if (t.kind === TokenKind.LBrace) depth++;
      if (t.kind === TokenKind.RBrace) {
        if (depth === 0) break;
        depth--;
      }
      endTok = t;
      this.pos++;
      if (depth === 0 && t.kind === TokenKind.Semicolon) break;
    }
    const raw = this.source.slice(start.start, endTok.end);
    return this.finish<A.RawStatement>(
      { type: "RawStatement", raw, loc: null! },
      start,
      endTok,
    );
  }
}

export const parse = (
  source: string,
  _options: ParseOptions = {},
): ParsedProgram => {
  const parser = new Parser(source);
  return parser.parseProgram();
};
