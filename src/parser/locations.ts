/**
 * Source location helpers.
 *
 * Every AST node carries a `loc` with start/end byte offsets. Prettier expects
 * `locStart` / `locEnd` to return *byte/char offsets* (numbers), not line/col.
 */

export interface Position {
  offset: number;
  line: number;
  column: number;
}

export interface SourceLocation {
  start: Position;
  end: Position;
}

export interface NodeBase {
  type: string;
  loc: SourceLocation;
  /**
   * Comments attached to this node. Populated by the parser/comment-attacher
   * and consumed by Prettier's printer machinery.
   */
  comments?: CommentAttachment[];
  /**
   * Range used by Prettier for some legacy code paths. We mirror loc offsets.
   */
  range?: [number, number];
}

export interface CommentAttachment {
  type: "Line" | "Block";
  value: string;
  loc: SourceLocation;
  leading?: boolean;
  trailing?: boolean;
  printed?: boolean;
}

export const locStart = (node: { loc: SourceLocation }): number =>
  node.loc.start.offset;

export const locEnd = (node: { loc: SourceLocation }): number =>
  node.loc.end.offset;
