import type { Comment, LexResult, Position, SyntaxIssue, Token } from "./types.js";

const integer = /^[+-]?\d+$/u;
const real = /^[+-]?\d+(?:\.\d*(?:e[+-]?\d+)?|e[+-]?\d+)$/iu;
const leadingDot = /^[+-]?\.\d+(?:e[+-]?\d+)?$/iu;
const delimiter = /[\s();'"]/u;
const escapes = new Map([
  ['"', '"'], ["\\", "\\"], ["n", "\n"], ["r", "\r"], ["t", "\t"], ["e", "\x1b"],
]);

export function lex(input: string): LexResult {
  const hasBom = input.startsWith("\uFEFF");
  const source = hasBom ? input.slice(1) : input;
  const tokens: Token[] = [];
  const comments: Comment[] = [];
  const errors: SyntaxIssue[] = [];
  let offset = 0;
  let line = 1;
  let column = 1;
  const position = (): Position => ({ offset, line, column });
  const peek = () => source.charAt(offset);

  function advance() {
    const char = source.charAt(offset++);
    if (char === "\r") {
      line++;
      column = 1;
    } else if (char === "\n") {
      if (source.charAt(offset - 2) !== "\r") line++;
      column = 1;
    } else {
      column++;
    }
    return char;
  }

  while (offset < source.length) {
    const start = position();
    const char = advance();
    const span = () => ({ start, end: position() });
    const raw = () => source.slice(start.offset, offset);
    if (/\s/u.test(char) && char !== "\uFEFF") continue;

    if (char === ";") {
      const block = peek() === "|";
      if (block) {
        advance();
        while (peek() && !source.startsWith("|;", offset)) advance();
        if (peek()) {
          advance();
          advance();
        } else {
          errors.push({ code: "unterminated-block-comment", span: span() });
        }
      } else {
        while (peek() && peek() !== "\r" && peek() !== "\n") advance();
      }
      comments.push({ kind: block ? "block" : "line", text: raw(), span: span() });
      continue;
    }

    if (char === '"') {
      let value = "";
      while (peek() && peek() !== '"') {
        const next = advance();
        if (next !== "\\" || !peek()) {
          value += next;
          continue;
        }
        const octal = source.slice(offset, offset + 3);
        if (/^[0-7]{3}$/u.test(octal)) {
          value += String.fromCharCode(Number.parseInt(octal, 8));
          for (let digit = 0; digit < 3; digit++) advance();
        } else {
          const escaped = advance();
          value += escapes.get(escaped) ?? escaped;
        }
      }
      if (peek()) {
        advance();
        tokens.push({ kind: "string", raw: raw(), value, span: span() });
      } else {
        errors.push({ code: "unterminated-string", span: span() });
        tokens.push({ kind: "invalid", raw: raw(), span: span() });
      }
      continue;
    }

    if (char === "(" || char === ")" || char === "'") {
      tokens.push({ kind: char, raw: char, span: span() });
      continue;
    }

    while (peek() && (!delimiter.test(peek()) || peek() === "\uFEFF")) advance();
    const word = raw();
    if (word === ".") {
      tokens.push({ kind: ".", raw: word, span: span() });
    } else if (leadingDot.test(word)) {
      errors.push({ code: "leading-dot-float", span: span(), raw: word });
      tokens.push({ kind: "invalid", raw: word, span: span() });
    } else if (integer.test(word) || real.test(word)) {
      tokens.push({
        kind: "number", raw: word, value: Number(word),
        numberType: integer.test(word) ? "int" : "real", span: span(),
      });
    } else {
      tokens.push({ kind: "symbol", raw: word, name: word.toLowerCase(), span: span() });
    }
  }

  return { hasBom, source, tokens, comments, errors, eof: position() };
}
