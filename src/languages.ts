import type { SupportLanguage } from "prettier";

export const languages: SupportLanguage[] = [
  {
    name: "AngelScript",
    parsers: ["angelscript"],
    extensions: [".as"],
    aliases: ["angelscript", "unreal-angelscript"],
    vscodeLanguageIds: ["angelscript"],
    linguistLanguageId: 0,
  },
];
