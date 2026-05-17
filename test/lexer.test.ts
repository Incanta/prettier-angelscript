import { lex } from "../src/parser/lexer.js";
import { TokenKind } from "../src/parser/tokens.js";

describe("lexer", () => {
  it("tokenizes identifiers and keywords", () => {
    const { tokens } = lex("class Foo { void Bar() {} }");
    const kinds = tokens.map((t) => t.kind);
    expect(kinds).toContain(TokenKind.Keyword);
    expect(kinds).toContain(TokenKind.Identifier);
    expect(kinds).toContain(TokenKind.LBrace);
    expect(kinds).toContain(TokenKind.RBrace);
    expect(tokens[0]!.value).toBe("class");
    expect(tokens[1]!.value).toBe("Foo");
  });

  it("tokenizes operators and punctuation", () => {
    const { tokens } = lex("a += 1 << 2; b == c && d != e");
    const values = tokens.map((t) => t.value);
    expect(values).toEqual(
      expect.arrayContaining(["+=", "<<", "==", "&&", "!="]),
    );
  });

  it("tokenizes numbers (int / float / hex)", () => {
    const { tokens } = lex("0xFF 12 3.14 1e5 1.0f");
    expect(tokens[0]!.kind).toBe(TokenKind.IntLiteral);
    expect(tokens[1]!.kind).toBe(TokenKind.IntLiteral);
    expect(tokens[2]!.kind).toBe(TokenKind.FloatLiteral);
    expect(tokens[3]!.kind).toBe(TokenKind.FloatLiteral);
    expect(tokens[4]!.kind).toBe(TokenKind.FloatLiteral);
  });

  it("collects line and block comments separately", () => {
    const src = `// hi\nint x = 1; /* block */ int y = 2;`;
    const { tokens, comments } = lex(src);
    expect(comments).toHaveLength(2);
    expect(comments[0]!.type).toBe("Line");
    expect(comments[1]!.type).toBe("Block");
    // Comments are not in the token stream.
    expect(tokens.find((t) => t.value.includes("//"))).toBeUndefined();
  });

  it("tokenizes string literals with escapes", () => {
    const { tokens } = lex(`"hello \\"world\\""`);
    expect(tokens[0]!.kind).toBe(TokenKind.StringLiteral);
    expect(tokens[0]!.value).toBe(`"hello \\"world\\""`);
  });

  it("emits >> as two RAngle tokens for template disambiguation", () => {
    const { tokens } = lex("array<array<int>>");
    const angles = tokens.filter((t) => t.kind === TokenKind.RAngle);
    expect(angles).toHaveLength(2);
  });
});
