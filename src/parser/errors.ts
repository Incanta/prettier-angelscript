import type { SourceLocation } from "./locations.js";

export class ParseError extends SyntaxError {
  public loc: SourceLocation;

  public constructor(message: string, loc: SourceLocation) {
    // Prettier uses `loc.start.{line,column}` when surfacing parser errors.
    super(message);
    this.name = "AngelScriptParseError";
    this.loc = loc;
  }
}
