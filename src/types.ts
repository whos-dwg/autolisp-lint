export interface Position {
  /** Zero-based UTF-16 offset from the start of the BOM-stripped source. */
  offset: number;
  line: number;
  column: number;
}

/** The end position is exclusive. */
export interface SourceSpan {
  start: Position;
  end: Position;
}

export interface SymbolNode {
  kind: "symbol";
  raw: string;
  name: string;
  span: SourceSpan;
}

export interface StringNode {
  kind: "string";
  raw: string;
  value: string;
  span: SourceSpan;
}

export interface NumberNode {
  kind: "number";
  raw: string;
  value: number;
  numberType: "int" | "real";
  span: SourceSpan;
}

export interface ListNode {
  kind: "list";
  items: Expression[];
  tail?: Expression;
  span: SourceSpan;
}

export interface QuoteNode {
  kind: "quote";
  expression: Expression;
  span: SourceSpan;
}

export type Atom = SymbolNode | StringNode | NumberNode;
export type Expression = Atom | ListNode | QuoteNode;
export type Token = Atom | { kind: "(" | ")" | "'" | "." | "invalid"; raw: string; span: SourceSpan };
export interface Comment {
  kind: "line" | "block";
  text: string;
  span: SourceSpan;
}

export type SyntaxCode =
  | "unterminated-block-comment" | "unterminated-string" | "leading-dot-float"
  | "unmatched-close" | "unclosed-list" | "dangling-quote"
  | "misplaced-dot" | "malformed-dotted-pair";

export interface SyntaxIssue {
  code: SyntaxCode;
  span: SourceSpan;
  raw?: string;
}

export interface LexResult {
  source: string;
  hasBom: boolean;
  tokens: Token[];
  comments: Comment[];
  errors: SyntaxIssue[];
  eof: Position;
}

export interface ParseResult {
  forms: Expression[];
  errors: SyntaxIssue[];
}

export const RULE_IDS = [
  "AL001", "AL002", "AL101", "AL102", "AL103", "AL201", "AL202", "AL203",
  "AL301", "AL302", "AL401", "AL402", "AL403", "AL501", "AL502",
  "AL601", "AL602", "AL701", "AL702",
] as const;

export type RuleId = (typeof RULE_IDS)[number];
export type Severity = "error" | "warning" | "info";
export type RuleSetting = Severity | "off";
export type Language = "en" | "zh-TW";
export type Target = "autocad" | "lt" | "mac" | "bricscad" | "zwcad";

export interface LintOptions {
  target?: Target;
  security?: boolean;
  strict?: boolean;
  lang?: Language;
  rules?: Partial<Record<RuleId, RuleSetting>>;
  globals?: readonly string[];
  ignorePatterns?: readonly string[];
}

/** A replacement in the BOM-stripped source, with an exclusive end offset. */
export interface TextEdit {
  start: number;
  end: number;
  replacement: string;
}

export interface Fix {
  edits: readonly TextEdit[];
  stripBom?: boolean;
  description?: string;
}

export interface Diagnostic {
  id: RuleId;
  severity: Severity;
  file: string;
  span: SourceSpan;
  message: string;
  suggestion: string;
  fix?: Fix;
}

export interface LintResult {
  file: string;
  source: string;
  diagnostics: Diagnostic[];
}

export interface AppliedEdit {
  id: RuleId;
  /** One-based UTF-16 coordinates in the source immediately before this edit, excluding a leading BOM. */
  line: number;
  column: number;
  before: string;
  after: string;
}

export interface FixResult {
  file: string;
  output: string;
  changed: boolean;
  appliedFixes: number;
  appliedRules: RuleId[];
  /** Concrete edits in application order. A single fix can contain multiple edits. */
  edits: AppliedEdit[];
  result: LintResult;
}

export type FixMode = "write" | "dry-run";
export type FileFixes = Pick<FixResult, "file" | "changed" | "appliedFixes" | "edits">;

export interface FixReport {
  mode: FixMode;
  filesChanged: number;
  appliedFixes: number;
  files: readonly FileFixes[];
}
