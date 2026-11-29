(vl-load-com)

(defun cll:last-point (pts)
  (car (last pts)))

(defun cln:id (obj)
  (itoa (vla-get-ObjectID obj)))
