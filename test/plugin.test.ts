import * as prettier from "prettier";

import plugin from "../src/index.js";

const format = (src: string, opts: prettier.Options = {}) =>
  prettier.format(src, {
    parser: "angelscript",
    plugins: [plugin as unknown as prettier.Plugin],
    ...opts,
  });

describe("plugin", () => {
  it("registers the angelscript language and parser", () => {
    expect(plugin.languages?.some((l) => l.name === "AngelScript")).toBe(true);
    expect(plugin.parsers?.angelscript).toBeDefined();
    expect(plugin.printers?.["angelscript-ast"]).toBeDefined();
  });

  it("formats a simple class (Allman default)", async () => {
    const out = await format(`class Foo{int x=1;void Bar(){x=2;}}`);
    expect(out).toContain("class Foo");
    expect(out).toContain("int x = 1;");
    expect(out).toMatch(/Bar\(\)\s*\n\s*\{/); // brace on its own line
  });

  it("respects 1tbs braceStyle option", async () => {
    const out = await format(`class Foo{void Bar(){}}`, {
      braceStyle: "1tbs",
    } as any);
    expect(out).toMatch(/Foo \{/);
    expect(out).toMatch(/Bar\(\) \{/);
  });

  it("formats Unreal metadata above a class", async () => {
    const out = await format(
      `UCLASS(BlueprintType) class A:B{UPROPERTY() int X;}`,
    );
    expect(out).toMatch(/UCLASS\(BlueprintType\)\s*\nclass A : B/);
    expect(out).toMatch(/UPROPERTY\(\)\s*\n\s+int X;/);
  });

  it("is idempotent", async () => {
    const src = `class Foo{int x=1;void Bar(int y){x=y;}}`;
    const a = await format(src);
    const b = await format(a);
    expect(b).toBe(a);
  });

  it("preserves comments at file and class scope", async () => {
    const src = `// header
class Foo {
  // about x
  int x;
  /* about y */
  int y;
}`;
    const out = await format(src);
    expect(out).toContain("// header");
    expect(out).toContain("// about x");
    expect(out).toContain("/* about y */");
    // Idempotent — comments do not move on re-format.
    expect(await format(out)).toBe(out);
  });

  it("preserves trailing comments inside a block", async () => {
    const out = await format(`void f() {\n  Init();\n  // last note\n}`);
    expect(out).toContain("// last note");
    expect(out.indexOf("// last note")).toBeLessThan(out.lastIndexOf("}"));
  });

  it("preserves a single blank line between members", async () => {
    const src = `class A {\n  int x;\n\n  int y;\n}`;
    const out = await format(src);
    expect(out).toMatch(/int x;\n\n {2}int y;/);
  });

  it("collapses multiple blank lines to a single one", async () => {
    const src = `class A {\n  int x;\n\n\n\n  int y;\n}`;
    const out = await format(src);
    expect(out).toMatch(/int x;\n\n {2}int y;/);
    expect(out).not.toMatch(/int x;\n\n\n/);
  });

  it("swaps short single-quoted strings under quoteStyle", async () => {
    const out = await format(`void f() { Print('hi'); }`, {
      quoteStyle: "double",
    } as any);
    expect(out).toContain(`Print("hi")`);
  });

  it("leaves true character literals alone under quoteStyle", async () => {
    const out = await format(`void f() { int c = 'a'; }`, {
      quoteStyle: "double",
    } as any);
    expect(out).toContain(`int c = 'a';`);
  });

  it("parses and prints !is", async () => {
    const out = await format(`void f() { if (a !is null) {} }`);
    expect(out).toContain("a !is null");
  });

  it("parses and prints right-shift operators", async () => {
    const out = await format(`void f() { int a = b >> 2; int c = d >>> 3; }`);
    expect(out).toContain("b >> 2");
    expect(out).toContain("d >>> 3");
  });

  it("parses and prints delete statements", async () => {
    const out = await format(`void f() { delete h; }`);
    expect(out).toContain("delete h;");
  });

  it("aligns consecutive property declarations when enabled", async () => {
    const src = `class A {\n  int x;\n  string longName;\n  float yy;\n}`;
    const out = await format(src, {
      alignConsecutiveDeclarations: true,
    } as any);
    // names should column-align: each name starts at the same column.
    const lines = out.split("\n").filter((l) => /\b(x|longName|yy);/.test(l));
    const cols = lines.map((l) =>
      l.indexOf(l.trim().split(/\s+/).slice(-1)[0]!),
    );
    expect(new Set(cols).size).toBe(1);
  });

  it("supports metadataPerLine: fit when the line is short", async () => {
    const out = await format(`UPROPERTY() int X;`, {
      metadataPerLine: "fit",
    } as any);
    expect(out).toMatch(/UPROPERTY\(\) int X;/);
  });

  it("breaks metadataPerLine: fit when the line is too long", async () => {
    const long = `UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Some Long Category Name") int Counter;`;
    const out = await format(long, { metadataPerLine: "fit" } as any);
    expect(out).toMatch(/UPROPERTY\([^)]+\)\nint Counter;/);
  });
});
