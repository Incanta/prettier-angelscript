import type { Parser, Plugin, Printer, SupportLanguage } from "prettier";

import { languages as languageList } from "./languages.js";
import {
  defaultOptions as pluginDefaults,
  options as pluginOptions,
  type AngelScriptPluginOptions,
} from "./options.js";
import {
  parse as parseAngelScript,
  locStart,
  locEnd,
  type ParsedProgram,
} from "./parser/index.js";
import { print } from "./printer/index.js";
import type * as A from "./parser/ast.js";

export const languages: SupportLanguage[] = languageList;

const angelscriptParser: Parser<ParsedProgram> = {
  parse: (text) => parseAngelScript(text),
  astFormat: "angelscript-ast",
  locStart,
  locEnd,
};

export const parsers: Record<string, Parser> = {
  angelscript: angelscriptParser as unknown as Parser,
};

const angelscriptPrinter: Printer<A.AnyNode> = {
  print: print as unknown as Printer<A.AnyNode>["print"],
  // Comment plumbing — basic for v0.1; richer attachment is a follow-up.
  canAttachComment: () => true,
  isBlockComment: (comment: any) => comment?.type === "Block",
  printComment: (commentPath: any) => {
    const c = commentPath.getValue();
    if (c.type === "Line") return `//${c.value}`;
    return `/*${c.value}*/`;
  },
};

export const printers: Record<string, Printer> = {
  "angelscript-ast": angelscriptPrinter as unknown as Printer,
};

export const options = pluginOptions;
export const defaultOptions: Partial<AngelScriptPluginOptions> = pluginDefaults;

const plugin: Plugin = {
  languages,
  parsers,
  printers,
  options: options as unknown as Plugin["options"],
  defaultOptions: defaultOptions as unknown as Plugin["defaultOptions"],
};

export default plugin;
