(defun *error* (msg)
  (if (/= msg "Function cancelled") (princ msg)))

(defun c:IncBlock ()
  (setq original (getvar "ATREQ"))
  (command "-insert" "Tag" '(0 0 0) "1" "1" "0"))
