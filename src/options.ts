/**
 * Plugin option definitions for Prettier.
 * Mirrors the descriptors that Prettier expects in `plugin.options`.
 */

export type BraceStyle = "allman" | "1tbs";
export type QuoteStyle = "double" | "single" | "preserve";
export type MetadataPerLine = "auto" | "always" | "never" | "fit";

export interface AngelScriptPluginOptions {
  braceStyle: BraceStyle;
  quoteStyle: QuoteStyle;
  metadataPerLine: MetadataPerLine;
  alignConsecutiveDeclarations: boolean;
  spaceInsideAngleBrackets: boolean;
}

export const defaultOptions: AngelScriptPluginOptions = {
  braceStyle: "allman",
  quoteStyle: "double",
  metadataPerLine: "auto",
  alignConsecutiveDeclarations: false,
  spaceInsideAngleBrackets: false,
};

export const options = {
  braceStyle: {
    type: "choice",
    category: "AngelScript",
    default: "allman",
    description: "Brace placement style for blocks.",
    choices: [
      { value: "allman", description: "Braces on their own line." },
      { value: "1tbs", description: "Braces on the same line (K&R / 1TBS)." },
    ],
  },
  quoteStyle: {
    type: "choice",
    category: "AngelScript",
    default: "double",
    description: "String literal quote style.",
    choices: [
      { value: "double", description: "Use double quotes." },
      { value: "single", description: "Use single quotes." },
      { value: "preserve", description: "Preserve the original quote style." },
    ],
  },
  metadataPerLine: {
    type: "choice",
    category: "AngelScript",
    default: "auto",
    description:
      "How to break Unreal metadata (UCLASS/UFUNCTION/UPROPERTY) onto its own line.",
    choices: [
      {
        value: "auto",
        description:
          "Default — each attribute on its own line (Unreal convention).",
      },
      {
        value: "always",
        description: "Always place metadata on its own line.",
      },
      { value: "never", description: "Always keep metadata on the same line." },
      {
        value: "fit",
        description:
          "Inline when the combined line fits printWidth; break per line otherwise.",
      },
    ],
  },
  alignConsecutiveDeclarations: {
    type: "boolean",
    category: "AngelScript",
    default: false,
    description: "Align names of consecutive property declarations.",
  },
  spaceInsideAngleBrackets: {
    type: "boolean",
    category: "AngelScript",
    default: false,
    description: "Emit `array< T >` instead of `array<T>`.",
  },
} as const;
