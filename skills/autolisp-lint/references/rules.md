# Rule reference

The table shows default severities. `--strict` also fails on warnings. `--rule`
overrides severity. The fix column describes eligible edits on CLI builds that
advertise `--fix` in `check --help`. Eligibility depends on the source shape.

| ID | Severity | Safe fix | What it catches and how to resolve it |
| --- | --- | --- | --- |
| `AL001` | error | Leading-dot decimals only | Invalid literals, dots, quotes, parentheses, strings, or block comments. Add the leading zero or repair the indicated syntax. |
| `AL002` | warning | BOM removal | An initial UTF-8 BOM. Save the file in UTF-8 without BOM. |
| `AL101` | error | — | Known unsupported spellings and unsupported or likely misspelled function forms. Verify the API, use a native equivalent, or define the intended project helper. Use `defun` for `c:` commands. |
| `AL102` | error | Eligible `car (last …)` | Accessors applied to the value returned by `last`. For the final element, use `last` directly. Verify whether an accessor deliberately selects part of a list-valued final element. |
| `AL103` | warning | Insert `(vl-load-com)` except on LT and Mac targets | ActiveX calls in a file with no `vl-load-com` call. Initialize ActiveX before first use on a supported target. |
| `AL201` | error | — | An unknown literal sysvar with a close known spelling. Confirm the documented name for the target release before changing it. |
| `AL202` | error | Unambiguous literal coercion | A statically identifiable value type incompatible with a known sysvar. Use a string for `CECOLOR` and an integer for `CETRANSPARENCY` in AutoCAD 2026. |
| `AL203` | error | — | `setvar` on a known read-only sysvar. Read it with `getvar` and remove the write. |
| `AL301` | error | — | A native `ObjectID` flowing into a use that can lose precision. Use `GetObjectIdString` for text and preserve the native value for a `Long_PTR` parameter. |
| `AL302` | warning | — | A possibly nil result reaching a consumer that requires a value. Bind and guard the result before use. Use bounded indexes for selection sets. |
| `AL401` | warning | — | An assignment without a recognized local or intentional global binding. Declare a local after `/` or explicitly configure the intended global. |
| `AL402` | error | — | A `*error*` definition that can overwrite the global handler. Declare `*error*` after `/` in the enclosing command. |
| `AL403` | warning | — | An unlocalized helper defined inside a command. Add the helper's name to the command's local list. |
| `AL501` | warning | Eligible literal prefixes | Command names without both international and built-in prefixes, or recognized option keywords without `_`. Use `_.` for native commands and `_` for actual option tokens. |
| `AL502` | warning | — | A `*error*` handler that checks English cancellation text only. Include known cancel messages for supported locales and still report unexpected failures. |
| `AL601` | warning | — | A command changes a sysvar without saving and restoring its prior value on normal and error paths, or restores a constant. Snapshot before writing and use shared cleanup. |
| `AL602` | warning | — | A recognized drawing mutation without a matched Undo group. Pair `StartUndoMark` and `EndUndoMark`, or `_.UNDO` `_Begin` and `_End`, and guard both success and cleanup. |
| `AL701` | warning | — | External COM and VBA calls with `--target lt` (Windows LT 2024+). With `--target mac`, also flags `vl-load-com` and all `vla-*`, `vlax-*`, and `vlr-*` calls. |
| `AL702` | warning | — | High-risk OS or COM operations when `--security` is enabled. Review allowed inputs and side effects. A deletion traced to `vl-filename-mktemp` can carry a temporary-file cleanup note. |

`CECOLOR` uses strings such as `"ByLayer"` and ACI colors `"1"` through
`"255"`. In AutoCAD 2026, `CETRANSPARENCY` uses `-1` for ByLayer,
`-2` for ByBlock, and `0`–`90` for a percentage. Core Console 2026
rejected `-3` in `setvar`. AL202 can fix `"-1"` to `-1` and leaves
`"ByLayer"` for manual review. Older versions may use a different type.
[Autodesk CECOLOR](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Core/files/GUID-703858E3-9038-406A-B499-90A0C05BECBF.htm), [Autodesk CETRANSPARENCY](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-Core/files/GUID-058580C9-43DE-4770-93C4-3DE1AB2F5287.htm).

Windows LT 2024+ supports `vl-load-com`, `vlax-get-acad-object`, and many
AutoCAD object, curve, and reactor APIs. AL701 checks the unsupported
external COM and VBA entry points `vlax-create-object`, `vlax-get-object`,
`vlax-get-or-create-object`, `vlax-import-type-library`,
`vla-GetInterfaceObject`, `vl-vbaload`, `vl-vbarun`, `vla-LoadDVB`,
`vla-RunMacro`, and `vla-UnloadDVB`. Confirm support
for specific AutoCAD methods and object types on the intended LT version.
[Autodesk AutoLISP release changes](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-AutoLISP/files/GUID-037BF4D4-755E-4A5C-8136-80E85CCEDF3E.htm), [Autodesk RunMacro reference](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-ActiveX-Reference/files/GUID-638E14CA-798C-42BC-8F2B-5E9D6952C707.htm).

See [recipes.md](recipes.md) for complete patterns. For the active CLI version,
use `autolisp-lint rules --format json` to inspect IDs and default severities.
