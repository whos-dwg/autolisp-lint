# AutoLISP recipes

Each block can be loaded as its own `.lsp` file. Save it as UTF-8 without BOM.
The first three examples use Windows ActiveX. For LT 2024+, confirm support
for the specific methods in the intended release. For AutoCAD for Mac, use
native AutoLISP and command calls as in the final recipe.

## Command with sysvar recovery and an Undo mark

Run `LINTDEMOLAYER` to create a sample layer. `CMDECHO` and `CECOLOR` are
temporarily changed to show how to snapshot settings. Add each sysvar you
change to the snapshot list and perform drawing edits only after the mark
opens. Cleanup attempts each restore independently, reports failures, and
leaves the edits grouped for the user's Undo. Include the exact cancel
messages used by the locales you support.

```autolisp
(vl-load-com)

(defun c:LintDemoLayer (/ *error* doc snapshot undo-open started changed)
  (defun *error* (message / entry result)
    (if changed
      (progn
        (setq changed nil)
        (foreach entry snapshot
          (setq result
            (vl-catch-all-apply 'setvar (list (car entry) (cdr entry))))
          (if (vl-catch-all-error-p result)
            (princ (strcat "\nCould not restore " (car entry) ": "
                           (vl-catch-all-error-message result)))))))
    (if undo-open
      (progn
        (setq undo-open nil
              result (vl-catch-all-apply 'vla-EndUndoMark (list doc)))
        (if (vl-catch-all-error-p result)
          (princ (strcat "\nCould not close Undo group: "
                         (vl-catch-all-error-message result))))))
    (if (and message
             (not (member message '("Function cancelled" "quit / exit abort"
                                    "console break" "函數被取消" "函數已取消"
                                    "函式已取消" "Funktion abgebrochen"))))
      (princ (strcat "\n" message)))
    (princ))

  (if (/= 1 (logand 11 (getvar "UNDOCTL")))
    (princ "\nEnable full Undo and close any active Undo group first.")
    (progn
      (setq doc (vla-get-ActiveDocument (vlax-get-acad-object))
            snapshot (mapcar '(lambda (name) (cons name (getvar name)))
                             '("CMDECHO" "CECOLOR"))
            started (vl-catch-all-apply 'vla-StartUndoMark (list doc)))
      (if (vl-catch-all-error-p started)
        (princ (strcat "\nCould not open Undo group: "
                       (vl-catch-all-error-message started)))
        (progn
          (setq undo-open T changed T)
          (setvar "CMDECHO" 0)
          (setvar "CECOLOR" "ByLayer")
          (command-s "_.-LAYER" "_New" "Lint-Demo" "")
          (*error* nil)))))
  (princ))
```

## 64-bit ObjectID as text

Pass a live VLA object from `doc`. The helper returns a decimal ObjectID
string for a field or `nil` when the method cannot provide one. If the caller
needs a persistent drawing identifier and can accept a handle, change that
caller's contract and use the object's `Handle` property. A handle cannot
substitute for `_ObjId` in a field. See [Autodesk's object reference guide](https://help.autodesk.com/cloudhelp/2026/ENU/AutoCAD-AutoLISP/files/GUID-007074DE-ED62-4891-9CD3-9B7B3B9C9638.htm).

```lisp
(vl-load-com)

(defun lint-demo:object-id-string (doc obj / utility result)
  (if (and doc obj)
    (progn
      (setq result
        (vl-catch-all-apply
          '(lambda ()
             (setq utility (vla-get-Utility doc))
             (if (vlax-method-applicable-p utility 'GetObjectIdString)
               (vla-GetObjectIdString utility obj :vlax-false)))
          nil))
      (if (and (not (vl-catch-all-error-p result))
               (eq (type result) 'STR)
               (/= result ""))
        result))))
```

## Bounded selection and closest points

Run `LINTDEMOPOINTS`, select lines or lightweight polylines, and pick a point
for projection. Use a real selection index above 32,767. `entsel` returns
the pick point in the current UCS and the curve function expects WCS. Keep
the selection set unchanged during the loop.

```lisp
(vl-load-com)

(defun c:LintDemoPoints (/ ss pick witness wcs-point index entity data closest)
  (if (and (setq ss (ssget '((0 . "LINE,LWPOLYLINE"))))
           (setq pick (entsel "\nPick a reference point on an object: "))
           (setq witness (cadr pick)))
    (progn
      (setq index 0 wcs-point (trans witness 1 0))
      (repeat (sslength ss)
        (if (and (setq entity (ssname ss (if (> index 32767) (float index) index)))
                 (setq data (entget entity))
                 (setq closest
                   (vl-catch-all-apply 'vlax-curve-getClosestPointTo
                                       (list entity wcs-point)))
                 (not (vl-catch-all-error-p closest)))
          (princ (strcat "\nClosest WCS point: " (vl-princ-to-string closest))))
        (setq index (1+ index)))))
  (princ))
```

## Internationalized command calls

Run `LINTDEMOEDIT` in a test drawing and choose one edit. Layer creates a sample
layer, Polyline converts eligible legacy 2D polylines to lightweight ones, and
Hatch removes associativity from the selected hatches. The command gathers
selection before opening Undo. When adapting the example, check the prompts
in the target release and supply each response to `command-s` in a single call.
See [command-s](https://help.autodesk.com/cloudhelp/2023/ENU/AutoCAD-AutoLISP-Reference/files/GUID-5C9DC003-3DD2-4770-95E7-7E19A4EE19A1.htm), [CONVERTPOLY](https://help.autodesk.com/cloudhelp/2025/ENU/AutoCAD-Core/files/GUID-F3FAA27B-A9E9-46C9-BBED-857A8DCF8409.htm), and [-HATCHEDIT](https://help.autodesk.com/cloudhelp/2021/ENU/AutoCAD-LT-MAC/files/GUID-B2F5A812-81A8-48C2-83E1-C21708732CD5.htm).

```lisp
(defun c:LintDemoEdit (/ *error* action ss undo-open started)
  (defun *error* (message / result)
    (if undo-open
      (progn
        (setq undo-open nil
              result (vl-catch-all-apply 'command-s '("_.UNDO" "_End")))
        (if (vl-catch-all-error-p result)
          (princ (strcat "\nCould not close Undo group: "
                         (vl-catch-all-error-message result))))))
    (if (and message
             (not (member message '("Function cancelled" "quit / exit abort"
                                    "console break" "函數被取消" "函數已取消"
                                    "函式已取消" "Funktion abgebrochen"))))
      (princ (strcat "\n" message)))
    (princ))

  (initget "Layer Polyline Hatch")
  (setq action (getkword "\nChoose edit [Layer/Polyline/Hatch]: "))
  (if (cond
        ((equal action "Layer") T)
        ((equal action "Polyline")
          (setq ss (ssget '((0 . "POLYLINE")
                            (-4 . "<NOT") (-4 . "&") (70 . 126) (-4 . "NOT>")))))
        ((equal action "Hatch")
          (setq ss (ssget '((0 . "HATCH") (71 . 1))))))
    (if (/= 1 (logand 11 (getvar "UNDOCTL")))
      (princ "\nEnable full Undo and close any active Undo group first.")
      (progn
        (setq started (vl-catch-all-apply 'command-s '("_.UNDO" "_Begin")))
        (if (vl-catch-all-error-p started)
          (princ (strcat "\nCould not open Undo group: "
                         (vl-catch-all-error-message started)))
          (progn
            (setq undo-open T)
            (cond
              ((equal action "Layer") (command-s "_.-LAYER" "_New" "Lint-Demo" ""))
              ((and (equal action "Polyline") ss) (command-s "_.CONVERTPOLY" "_Light" ss ""))
              ((and (equal action "Hatch") ss) (command-s "_.-HATCHEDIT" ss "_Disassociate")))
            (*error* nil))))))
  (princ))
```
