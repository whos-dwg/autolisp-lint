(defun c:CV2D ()
  (setvar "CMDECHO" 0)
  (entmake '((0 . "LINE") (10 0.0 0.0 0.0) (11 1.0 2.0 0.0)))
  (setvar "CMDECHO" 1))

(defun c:SXX ()
  (setvar "OSMODE" 0)
  (command "_.LINE" "0,0" "2,3" ""))
