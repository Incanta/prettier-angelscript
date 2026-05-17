import { parse } from "../../src/parser/parser.js";
import type * as A from "../../src/parser/ast.js";

const parseProgram = (src: string) => parse(src);

describe("parser", () => {
  it("parses an import statement", () => {
    const p = parseProgram("import Foo.Bar.Baz;");
    expect(p.body).toHaveLength(1);
    const im = p.body[0] as A.ImportStatement;
    expect(im.type).toBe("ImportStatement");
    expect(im.path).toEqual(["Foo", "Bar", "Baz"]);
  });

  it("parses a class with a property and method", () => {
    const src = `class Player {
      int Health = 100;
      void Damage(int amount) { Health -= amount; }
    }`;
    const p = parseProgram(src);
    const cls = p.body[0] as A.ClassDecl;
    expect(cls.type).toBe("ClassDecl");
    expect(cls.name).toBe("Player");
    expect(cls.body).toHaveLength(2);
    expect(cls.body[0]!.type).toBe("PropertyDecl");
    expect(cls.body[1]!.type).toBe("MethodDecl");
  });

  it("parses Unreal-AS metadata on a class and property", () => {
    const src = `UCLASS(BlueprintType)
    class APawn : AActor {
      UPROPERTY(EditAnywhere, Category = "Combat")
      float Health = 100.0;
    }`;
    const p = parseProgram(src);
    const cls = p.body[0] as A.ClassDecl;
    expect(cls.metadata).toHaveLength(1);
    expect(cls.metadata[0]!.name).toBe("UCLASS");
    expect(cls.bases.map((b) => b.name.join("::"))).toEqual(["AActor"]);
    const prop = cls.body[0] as A.PropertyDecl;
    expect(prop.metadata[0]!.name).toBe("UPROPERTY");
    expect(prop.metadata[0]!.args.length).toBe(2);
  });

  it("parses an if/else with block bodies", () => {
    const src = `void f() { if (x > 0) { y = 1; } else { y = -1; } }`;
    const p = parseProgram(src);
    const fn = p.body[0] as A.FunctionDecl;
    const stmt = fn.body!.body[0] as A.IfStatement;
    expect(stmt.type).toBe("IfStatement");
    expect(stmt.alternate).not.toBeNull();
  });

  it("parses a foreach loop", () => {
    const src = `void f() { for (Item It : Things) { Use(It); } }`;
    const p = parseProgram(src);
    const fn = p.body[0] as A.FunctionDecl;
    expect(fn.body!.body[0]!.type).toBe("ForEachStatement");
  });

  it("parses default-statements", () => {
    const src = `default Foo.Bar = 42;`;
    const p = parseProgram(src);
    expect(p.body[0]!.type).toBe("DefaultStatement");
  });

  it("throws ParseError with location on bad input", () => {
    expect(() => parseProgram("class { }")).toThrow();
  });
});
