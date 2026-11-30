---
name: autolisp-lint
description: Write, review, debug, refactor, or migrate AutoLISP and Visual LISP .lsp and .mnl scripts for AutoCAD. Apply AutoLISP guardrails, then verify changes with the autolisp-lint CLI.
---

# AutoLISP Lint

Use this skill whenever you generate, edit, review, or debug `.lsp` or `.mnl` files.
In Codex, invoke it explicitly with `$autolisp-lint` or let Codex select it from the task.
The instructions and relative references also work in other Agent Skills hosts.

## Before writing AutoLISP

- Use documented AutoLISP functions. Common Lisp, Scheme, and Python names such
  as `tan`, `let`, `let*`, `first`, `rest`, `setf`, `loop`, `dolist`, `when`,
  `unless`, `format`, `floor`, `ceil`, `round`, `substring`, and `string-split`
  require a project-defined implementation or a native equivalent. Use `/` for
  local bindings, `car`/`cdr` for list access, `foreach` for iteration, and
  `substr` for a 1-based string slice. Check rounding semantics before using `fix`.
- Write decimal literals with a leading zero (`0.5`). Close `;| ... |;` block
  comments at the first `|;` and use UTF-8 without BOM.
- Use `(last lst)` to get the final element directly. Use `car` on that result
  only when the element itself is a list and its first item is the intended value.
- On Windows, call `(vl-load-com)` before using supported `vlax-*`, `vla-*`, or
  `vlr-*` APIs. Use `--target lt` for Windows LT 2024+ to check for unsupported
  external COM and VBA calls. Use `--target mac` to flag Windows ActiveX and VBA.
- Pass strings such as `"ByLayer"` or `"1"`–`"255"` to `CECOLOR`. For AutoCAD
  2026, pass integers to `CETRANSPARENCY`: `-1` (ByLayer), `-2` (ByBlock),
  or `0`–`90`. Check the target release when supporting older versions. Read
  `ACADVER`, `DWGNAME`, and `CMDACTIVE` with `getvar`.
- For 64-bit ObjectID text or fields, call `vla-GetObjectIdString` on the owning
  document's Utility object. Keep native `vla-get-ObjectID` values for ActiveX
  parameters that accept `Long_PTR`.
- Declare command-local variables, nested function names, and `*error*` after
  `/` in `(defun c:cmd (/ *error* ...) ...)`. Handle known cancel messages for
  the supported locales and surface unexpected errors.
- Snapshot modified sysvars before the first write and restore saved values on
  normal and error exits. Wrap drawing mutations in a matched Undo group and
  guard cleanup so it closes only the group the command opened.
- Prefix built-in commands with `_.` (for example `_.-LAYER`) and English
  option keywords with `_`. Keep layer names, other user data, and Enter tokens
  unchanged. Supply the complete prompt sequence to `command-s`.
- Guard nullable selection, entity, and curve results before their first use.

## Codex verification loop

1. **Check the affected files.** Run the command below, substituting a concrete
   file or directory for `<target>`. Read each diagnostic's rule ID, file, span,
   and suggestion. Use the repository's configuration and the intended CAD target.

   ```sh
   autolisp-lint check <target> --format json
   ```

   Use `npx autolisp-lint check <target> --format json` when the CLI is available
   through npm. From this project's checkout, install its locked dependencies
   with `npm ci`, run `npm run build`, then use `node dist/cli.js check <target>
   --format json` for the checkout's version.

2. **Preview optional fixes.** When `autolisp-lint check --help` lists the fix
   flags, run `autolisp-lint check <target> --fix-dry-run --format json`. Inspect
   each file's `edits` for locations and before/after text, and the top-level
   `fixes` for totals. Then use `--fix` in place of `--fix-dry-run` to write
   them if editing is in scope. Review the resulting diff. The six rules with
   eligible edits are `AL001` (leading-dot decimals), `AL002` (BOM), `AL102`
   (`car` applied to `last`), `AL103` (`vl-load-com`), `AL202` (unambiguous
   literal coercion), and `AL501` (literal `_.`/`_` prefixes). Check intent before
   changing list access or adding ActiveX initialization. With a check-only CLI,
   make equivalent edits by hand.

3. **Fix semantic diagnostics.** Use [recipes.md](references/recipes.md) for
   recovery, ObjectIDs, guarded selections, and command calls. Resolve `AL101`,
   `AL201`, `AL203`, `AL301`, `AL302`, `AL401`–`AL403`, `AL502`, `AL601`, and
   `AL602` against the code's intended behavior. Read [rules.md](references/rules.md)
   for the full catalog, including the target and security checks `AL701` and `AL702`.

4. **Recheck the same scope.** Run the strict check until it exits `0`. For an
   intentional exception, put `; autolisp-lint-disable-next-line AL401 -- Required
   global output for legacy callers.` on a single line immediately above the
   diagnostic line, using the actual rule ID and justification. Review the JSON
   summary for residual infos as well as errors and warnings.

   ```sh
   autolisp-lint check <target> --strict --format json
   ```

   Exit `1` means a lint failure. Exit `2` means a CLI, configuration, or file
   error. Verify runtime-sensitive changes such as prompt sequences, cancellation,
   and Undo behavior in the intended CAD product on a test drawing.

## CLI flag cheatsheet

| Flag | Use |
| --- | --- |
| `--format text\|json\|sarif` | Human-readable, structured, or SARIF output. |
| `--fix-dry-run` | Preview eligible edits without writing, on builds that support fixes. |
| `--fix` | Write eligible edits, on builds that support fixes. |
| `--strict` | Fail on warnings as well as errors. |
| `--target autocad\|lt\|mac\|bricscad\|zwcad` | Set the intended CAD product. `lt` means Windows LT 2024+, and `mac` means AutoCAD for Mac. |
| `--security` | Enable review of high-risk OS and COM calls. |
| `--lang en\|zh-TW` | Choose the diagnostic language. |
| `--config <path>` | Use an explicit configuration file. |
| `--rule <ID=severity>` | Override a rule with `error`, `warning`, `info`, or `off`. |
| `--global <name>` | Allow an intentional global variable. |

Run `autolisp-lint rules --format json` to list rule IDs, default severities,
and titles. Add `--lang zh-TW` to list Traditional Chinese titles.
