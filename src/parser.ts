import type { Expression, LexResult, ListNode, ParseResult, Position, SourceSpan, SyntaxIssue } from "./types.js";

interface Sequence {
  items: Expression[];
  quotes: SourceSpan[];
  tail?: Expression;
  dot?: SourceSpan;
  invalidTail?: boolean;
}

interface ListFrame extends Sequence {
  open: SourceSpan;
  parent: Sequence;
}

export function parse(lexed: LexResult): ParseResult {
  const root: Sequence = { items: [], quotes: [] };
  const stack: ListFrame[] = [];
  const errors: SyntaxIssue[] = [];
  const current = () => stack.at(-1) ?? root;

  function add(target: Sequence, expression: Expression) {
    for (let quote = target.quotes.pop(); quote; quote = target.quotes.pop()) {
      expression = { kind: "quote", expression, span: { start: quote.start, end: expression.span.end } };
    }
    if (target.dot === undefined) {
      target.items.push(expression);
    } else if (target.tail === undefined && !target.invalidTail) {
      target.tail = expression;
    } else {
      errors.push({ code: "malformed-dotted-pair", span: expression.span });
    }
  }

  function finishQuotes(sequence: Sequence) {
    for (const span of sequence.quotes) errors.push({ code: "dangling-quote", span });
    sequence.quotes.length = 0;
  }

  function finishList(frame: ListFrame, end: Position) {
    finishQuotes(frame);
    if (frame.dot && !frame.tail && !frame.invalidTail) {
      errors.push({ code: "malformed-dotted-pair", span: frame.dot });
    }
    const list: ListNode = { kind: "list", items: frame.items, span: { start: frame.open.start, end } };
    if (frame.tail) list.tail = frame.tail;
    add(frame.parent, list);
  }

  for (const token of lexed.tokens) {
    const sequence = current();
    switch (token.kind) {
      case "(":
        stack.push({ items: [], quotes: [], open: token.span, parent: sequence });
        break;
      case ")": {
        const frame = stack.pop();
        if (frame) finishList(frame, token.span.end);
        else {
          finishQuotes(root);
          errors.push({ code: "unmatched-close", span: token.span });
        }
        break;
      }
      case "'":
        sequence.quotes.push(token.span);
        break;
      case ".":
        if (!stack.length || !sequence.items.length || sequence.dot || sequence.quotes.length) {
          errors.push({ code: "misplaced-dot", span: token.span });
          finishQuotes(sequence);
        } else {
          sequence.dot = token.span;
        }
        break;
      case "invalid":
        sequence.quotes.length = 0;
        if (sequence.dot && !sequence.tail) sequence.invalidTail = true;
        break;
      case "symbol":
      case "string":
      case "number":
        add(sequence, token);
        break;
    }
  }

  for (let frame = stack.pop(); frame; frame = stack.pop()) {
    errors.push({ code: "unclosed-list", span: frame.open });
    finishList(frame, lexed.eof);
  }
  finishQuotes(root);
  return { forms: root.items, errors };
}
