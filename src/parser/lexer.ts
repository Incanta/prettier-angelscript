import { ParseError } from "./errors.js";
import type { CommentAttachment } from "./locations.js";
import { TokenKind, type Token, isKeyword } from "./tokens.js";

export interface LexResult {
  tokens: Token[];
  comments: CommentAttachment[];
}

const isDigit = (c: string): boolean => c >= "0" && c <= "9";
const isHexDigit = (c: string): boolean =>
  isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
const isIdentStart = (c: string): boolean =>
  (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
const isIdentPart = (c: string): boolean => isIdentStart(c) || isDigit(c);

export class Lexer {
  private readonly source: string;
  private pos = 0;
  private line = 1;
  private column = 1;
  private readonly tokens: Token[] = [];
  private readonly comments: CommentAttachment[] = [];
  private hadNewlineSinceLastToken = false;

  public constructor(source: string) {
    this.source = source;
  }

  public lex(): LexResult {
    while (this.pos < this.source.length) {
      this.skipTriviaAndComments();
      if (this.pos >= this.source.length) break;
      this.lexToken();
    }
    this.pushSimple(TokenKind.EndOfFile, "", this.pos, this.pos);
    return { tokens: this.tokens, comments: this.comments };
  }

  // ---------------------------------------------------------------------------
  // Trivia / comments
  // ---------------------------------------------------------------------------

  private skipTriviaAndComments(): void {
    while (this.pos < this.source.length) {
      const c = this.source[this.pos]!;
      if (c === " " || c === "\t" || c === "\r") {
        this.advance();
      } else if (c === "\n") {
        this.hadNewlineSinceLastToken = true;
        this.advance();
      } else if (c === "/" && this.source[this.pos + 1] === "/") {
        this.lexLineComment();
      } else if (c === "/" && this.source[this.pos + 1] === "*") {
        this.lexBlockComment();
      } else {
        return;
      }
    }
  }

  private lexLineComment(): void {
    const start = this.pos;
    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // /
    this.advance(); // /
    while (this.pos < this.source.length && this.source[this.pos] !== "\n") {
      this.advance();
    }
    this.comments.push({
      type: "Line",
      value: this.source.slice(start + 2, this.pos),
      loc: {
        start: { offset: start, line: startLine, column: startCol },
        end: { offset: this.pos, line: this.line, column: this.column },
      },
    });
  }

  private lexBlockComment(): void {
    const start = this.pos;
    const startLine = this.line;
    const startCol = this.column;
    this.advance(); // /
    this.advance(); // *
    while (this.pos < this.source.length) {
      if (this.source[this.pos] === "*" && this.source[this.pos + 1] === "/") {
        this.advance();
        this.advance();
        break;
      }
      if (this.source[this.pos] === "\n") this.hadNewlineSinceLastToken = true;
      this.advance();
    }
    this.comments.push({
      type: "Block",
      value: this.source.slice(start + 2, this.pos - 2),
      loc: {
        start: { offset: start, line: startLine, column: startCol },
        end: { offset: this.pos, line: this.line, column: this.column },
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Token dispatch
  // ---------------------------------------------------------------------------

  private lexToken(): void {
    const start = this.pos;
    const startLine = this.line;
    const startCol = this.column;
    const c = this.source[this.pos]!;

    if (isIdentStart(c))
      return this.lexIdentifierOrKeyword(start, startLine, startCol);
    if (isDigit(c)) return this.lexNumber(start, startLine, startCol);
    if (c === '"' || c === "'") {
      // Single-quote strings are valid in AngelScript; chars typically use ''
      // but we treat both as string-or-char and let the parser distinguish.
      return this.lexString(c, start, startLine, startCol);
    }
    return this.lexPunctuation(start, startLine, startCol);
  }

  // ---------------------------------------------------------------------------
  // Identifiers & keywords
  // ---------------------------------------------------------------------------

  private lexIdentifierOrKeyword(
    start: number,
    line: number,
    column: number,
  ): void {
    while (
      this.pos < this.source.length &&
      isIdentPart(this.source[this.pos]!)
    ) {
      this.advance();
    }
    const value = this.source.slice(start, this.pos);
    let kind: TokenKind;
    if (value === "true" || value === "false") kind = TokenKind.BoolLiteral;
    else if (value === "null") kind = TokenKind.NullLiteral;
    else if (isKeyword(value)) kind = TokenKind.Keyword;
    else kind = TokenKind.Identifier;
    this.push(kind, value, start, this.pos, line, column);
  }

  // ---------------------------------------------------------------------------
  // Numeric literals
  // ---------------------------------------------------------------------------

  private lexNumber(start: number, line: number, column: number): void {
    let isFloat = false;
    if (
      this.source[this.pos] === "0" &&
      (this.source[this.pos + 1] === "x" || this.source[this.pos + 1] === "X")
    ) {
      this.advance();
      this.advance();
      while (
        this.pos < this.source.length &&
        (isHexDigit(this.source[this.pos]!) || this.source[this.pos] === "_")
      ) {
        this.advance();
      }
    } else {
      while (
        this.pos < this.source.length &&
        (isDigit(this.source[this.pos]!) || this.source[this.pos] === "_")
      ) {
        this.advance();
      }
      if (
        this.source[this.pos] === "." &&
        isDigit(this.source[this.pos + 1] ?? "")
      ) {
        isFloat = true;
        this.advance();
        while (
          this.pos < this.source.length &&
          isDigit(this.source[this.pos]!)
        ) {
          this.advance();
        }
      }
      if (this.source[this.pos] === "e" || this.source[this.pos] === "E") {
        isFloat = true;
        this.advance();
        if (this.source[this.pos] === "+" || this.source[this.pos] === "-")
          this.advance();
        while (
          this.pos < this.source.length &&
          isDigit(this.source[this.pos]!)
        ) {
          this.advance();
        }
      }
      // Float type suffix `f` / `F` / `d` / `D`
      if (
        this.source[this.pos] === "f" ||
        this.source[this.pos] === "F" ||
        this.source[this.pos] === "d" ||
        this.source[this.pos] === "D"
      ) {
        isFloat = true;
        this.advance();
      }
    }
    const value = this.source.slice(start, this.pos);
    this.push(
      isFloat ? TokenKind.FloatLiteral : TokenKind.IntLiteral,
      value,
      start,
      this.pos,
      line,
      column,
    );
  }

  // ---------------------------------------------------------------------------
  // Strings
  // ---------------------------------------------------------------------------

  private lexString(
    quote: string,
    start: number,
    line: number,
    column: number,
  ): void {
    this.advance(); // opening quote
    while (this.pos < this.source.length) {
      const c = this.source[this.pos]!;
      if (c === "\\") {
        this.advance();
        if (this.pos < this.source.length) this.advance();
        continue;
      }
      if (c === quote) {
        this.advance();
        const value = this.source.slice(start, this.pos);
        // AngelScript character literals are single-quoted single characters
        // (or a single escape sequence). Anything longer is a string — both
        // quote styles are valid string delimiters in AngelScript.
        const inner = value.slice(1, -1);
        const isChar =
          quote === "'" &&
          (inner.length === 1 || (inner.length >= 2 && inner.startsWith("\\")));
        const kind = isChar ? TokenKind.CharLiteral : TokenKind.StringLiteral;
        this.push(kind, value, start, this.pos, line, column);
        return;
      }
      if (c === "\n") {
        // AngelScript allows multi-line strings only with """ — for now we
        // accept them but track newlines.
        this.hadNewlineSinceLastToken = true;
      }
      this.advance();
    }
    throw new ParseError("Unterminated string literal", {
      start: { offset: start, line, column },
      end: { offset: this.pos, line: this.line, column: this.column },
    });
  }

  // ---------------------------------------------------------------------------
  // Punctuation & operators
  // ---------------------------------------------------------------------------

  private lexPunctuation(start: number, line: number, column: number): void {
    const c = this.source[this.pos]!;
    const c1 = this.source[this.pos + 1] ?? "";
    const c2 = this.source[this.pos + 2] ?? "";

    const emit = (kind: TokenKind, len: number): void => {
      for (let i = 0; i < len; i++) this.advance();
      this.push(
        kind,
        this.source.slice(start, this.pos),
        start,
        this.pos,
        line,
        column,
      );
    };

    switch (c) {
      case "{":
        return emit(TokenKind.LBrace, 1);
      case "}":
        return emit(TokenKind.RBrace, 1);
      case "(":
        return emit(TokenKind.LParen, 1);
      case ")":
        return emit(TokenKind.RParen, 1);
      case "[":
        return emit(TokenKind.LBracket, 1);
      case "]":
        return emit(TokenKind.RBracket, 1);
      case ",":
        return emit(TokenKind.Comma, 1);
      case ";":
        return emit(TokenKind.Semicolon, 1);
      case "?":
        return emit(TokenKind.Question, 1);
      case "@":
        return emit(TokenKind.At, 1);
      case "#":
        return emit(TokenKind.Hash, 1);
      case "~":
        return emit(TokenKind.Tilde, 1);
      case ".":
        return emit(TokenKind.Dot, 1);
      case ":":
        if (c1 === ":") return emit(TokenKind.DoubleColon, 2);
        return emit(TokenKind.Colon, 1);
      case "+":
        if (c1 === "+") return emit(TokenKind.Inc, 2);
        if (c1 === "=") return emit(TokenKind.PlusAssign, 2);
        return emit(TokenKind.Plus, 1);
      case "-":
        if (c1 === "-") return emit(TokenKind.Dec, 2);
        if (c1 === "=") return emit(TokenKind.MinusAssign, 2);
        if (c1 === ">") return emit(TokenKind.Arrow, 2);
        return emit(TokenKind.Minus, 1);
      case "*":
        if (c1 === "=") return emit(TokenKind.StarAssign, 2);
        return emit(TokenKind.Star, 1);
      case "/":
        if (c1 === "=") return emit(TokenKind.SlashAssign, 2);
        return emit(TokenKind.Slash, 1);
      case "%":
        if (c1 === "=") return emit(TokenKind.PercentAssign, 2);
        return emit(TokenKind.Percent, 1);
      case "&":
        if (c1 === "&") return emit(TokenKind.AndAnd, 2);
        if (c1 === "=") return emit(TokenKind.AmpAssign, 2);
        return emit(TokenKind.Amp, 1);
      case "|":
        if (c1 === "|") return emit(TokenKind.OrOr, 2);
        if (c1 === "=") return emit(TokenKind.PipeAssign, 2);
        return emit(TokenKind.Pipe, 1);
      case "^":
        if (c1 === "^") return emit(TokenKind.XorXor, 2);
        if (c1 === "=") return emit(TokenKind.CaretAssign, 2);
        return emit(TokenKind.Caret, 1);
      case "=":
        if (c1 === "=") return emit(TokenKind.Eq, 2);
        return emit(TokenKind.Assign, 1);
      case "!":
        if (c1 === "=") return emit(TokenKind.NotEq, 2);
        if (
          c1 === "i" &&
          c2 === "s" &&
          !isIdentPart(this.source[this.pos + 3] ?? "")
        ) {
          return emit(TokenKind.NotIdentical, 3);
        }
        return emit(TokenKind.Bang, 1);
      case "<":
        if (c1 === "<" && c2 === "=") return emit(TokenKind.ShlAssign, 3);
        if (c1 === "<") return emit(TokenKind.Shl, 2);
        if (c1 === "=") return emit(TokenKind.LtEq, 2);
        // Emit a plain "<" — disambiguation between Lt and template open angle
        // is performed by the parser based on context.
        return emit(TokenKind.LAngle, 1);
      case ">":
        // We always emit `>` as a single token. Compound `>>` and `>>>` are
        // assembled by the parser when not in a template-arg context, and
        // split apart when nested templates close (`array<array<int>>`).
        if (c1 === "=") return emit(TokenKind.GtEq, 2);
        return emit(TokenKind.RAngle, 1);
      default:
        throw new ParseError(`Unexpected character '${c}'`, {
          start: { offset: this.pos, line: this.line, column: this.column },
          end: {
            offset: this.pos + 1,
            line: this.line,
            column: this.column + 1,
          },
        });
    }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private advance(): void {
    if (this.source[this.pos] === "\n") {
      this.line++;
      this.column = 1;
    } else {
      this.column++;
    }
    this.pos++;
  }

  private push(
    kind: TokenKind,
    value: string,
    start: number,
    end: number,
    line: number,
    column: number,
  ): void {
    this.tokens.push({
      kind,
      value,
      start,
      end,
      line,
      column,
      hasLeadingNewline: this.hadNewlineSinceLastToken,
    });
    this.hadNewlineSinceLastToken = false;
  }

  private pushSimple(
    kind: TokenKind,
    value: string,
    start: number,
    end: number,
  ): void {
    this.tokens.push({
      kind,
      value,
      start,
      end,
      line: this.line,
      column: this.column,
      hasLeadingNewline: this.hadNewlineSinceLastToken,
    });
    this.hadNewlineSinceLastToken = false;
  }
}

export const lex = (source: string): LexResult => new Lexer(source).lex();
