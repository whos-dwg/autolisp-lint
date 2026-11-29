(defun c:SmartImport (/ ss)
  (setvar "CMDECHO" 0)
  (if (setq ss (ssget '((0 . "HATCH"))))
    (command "_-HATCHEDIT" ss "B" "P" "N")))
