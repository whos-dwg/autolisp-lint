export const BUILTINS = new Set((
  "+ - * / = /= < <= > >= ~ 1+ 1- abs acad_colordlg acad_helpdlg acad_strlsort acad_truecolorcli acad_truecolordlg " +
  "acad-pop-dbmod acad-push-dbmod action_tile add_list alert and angle angtof angtos append apply " +
  "arx arxload arxunload ascii assoc atan atof atoi atoms-family " +
  "autoarxload autoload boole boundp caar cadr cdar cddr caaar caadr cadar caddr cdaar cdadr cddar cdddr " +
  "caaaar caaadr caadar caaddr cadaar cadadr caddar cadddr cdaaar cdaadr cdadar cdaddr cddaar cddadr cdddar cddddr " +
  "car cdr chr client_data_tile close command command-s cond cons cos cvunit defun defun-q defun-q-list-ref " +
  "defun-q-list-set dictadd dictnext dictremove dictrename dictsearch dimx_tile dimy_tile distance distof " +
  "done_dialog end_image end_list entdel entget entlast entmake entmakex entmod entnext entsel entupd " +
  "equal eq eval exit exp expand expt fill_image findfile findtrustedfile fix float foreach function " +
  "gc gcd get_attr get_tile getangle getcfg getcname getcorner getdist getenv getfiled getint getkword " +
  "getorient getpoint getreal getstring getvar grclear grdraw grread grtext grvecs handent help if initdia " +
  "initget inters itoa lambda last layoutlist length list listp load load_dialog log logand logior lsh " +
  "mapcar max mem member menucmd menugroup min minusp mode_tile namedobjdict nentsel nentselp new_dialog " +
  "not nth null numberp open or osnap polar prin1 princ print progn prompt quote quit read read-char " +
  "read-line redraw regapp rem repeat reverse rtos set set_tile setcfg setenv setfunhelp setq setvar " +
  "setview sin slide_image snvalid sqrt ssadd ssdel ssget ssgetfirst sslength ssmemb ssname ssnamex " +
  "sssetfirst start_dialog start_image start_list startapp strcase strcat strlen subst substr tablet " +
  "tblnext tblobjname tblsearch term_dialog terpri textbox textpage textscr trace trans type ucsname " +
  "unload_dialog untrace vector_image ver vports wcmatch while write-char write-line xdroom xdsize zerop " +
  "*error* *pop-error-mode* *push-error-using-command* *push-error-using-stack* vl-acad-defun vl-acad-undefun " +
  "vl-arx-import vl-bb-ref vl-bb-set vl-catch-all-apply vl-catch-all-error-message vl-catch-all-error-p vl-cmdf " +
  "vl-consp vl-directory-files vl-doc-export vl-doc-import vl-doc-ref vl-doc-set vl-every vl-exit-with-error " +
  "vl-exit-with-value vl-file-copy vl-file-delete vl-file-directory-p vl-file-rename vl-file-size vl-file-systime " +
  "vl-filename-base vl-filename-directory vl-filename-extension vl-filename-mktemp vl-get-resource vl-list* " +
  "vl-list->string vl-list-exported-functions vl-list-length vl-list-loaded-vlx vl-load-all vl-load-com vl-load-reactors vl-member-if " +
  "vl-member-if-not vl-mkdir vl-position vl-prin1-to-string vl-princ-to-string vl-propagate vl-registry-delete " +
  "vl-registry-descendents vl-registry-read vl-registry-write vl-remove vl-remove-if vl-remove-if-not vl-some " +
  "vl-sort vl-sort-i vl-string->list vl-string-elt vl-string-left-trim vl-string-mismatch vl-string-position " +
  "vl-string-right-trim vl-string-search vl-string-subst vl-string-translate vl-string-trim vl-symbol-name " +
  "vl-symbol-value vl-symbolp vl-unload-vlx vl-vbaload vl-vbarun vl-vlx-loaded-p " +
  "vlax-3d-point vlax-add-cmd vlax-create-object vlax-curve-getarea vlax-curve-getclosestpointto " +
  "vlax-curve-getclosestpointtoprojection vlax-curve-getdistatparam vlax-curve-getdistatpoint " +
  "vlax-curve-getendparam vlax-curve-getendpoint vlax-curve-getfirstderiv vlax-curve-getparamatdist " +
  "vlax-curve-getparamatpoint vlax-curve-getpointatdist vlax-curve-getpointatparam vlax-curve-getsecondderiv " +
  "vlax-curve-getstartparam vlax-curve-getstartpoint vlax-curve-isclosed vlax-curve-isperiodic " +
  "vlax-curve-isplanar vlax-dump-object vlax-ename->vla-object vlax-erased-p vlax-for vlax-get " +
  "vlax-get-acad-object vlax-get-object vlax-get-or-create-object vlax-get-property vlax-import-type-library " +
  "vlax-invoke vlax-invoke-method vlax-ldata-delete vlax-ldata-get vlax-ldata-list vlax-ldata-put " +
  "vlax-ldata-test vlax-make-safearray vlax-make-variant vlax-map-collection vlax-method-applicable-p " +
  "vlax-object-released-p vlax-product-key vlax-machine-product-key vlax-user-product-key " +
  "vlax-property-available-p vlax-put vlax-put-property vlax-read-enabled-p vlax-release-object vlax-remove-cmd " +
  "vlax-safearray->list vlax-safearray-fill vlax-safearray-get-dim vlax-safearray-get-element " +
  "vlax-safearray-get-l-bound vlax-safearray-get-u-bound vlax-safearray-put-element vlax-safearray-type " +
  "vlax-tmatrix vlax-typeinfo-available-p vlax-variant-change-type vlax-variant-type vlax-variant-value " +
  "vlax-vla-object->ename vlax-write-enabled-p " +
  "vlr-acdb-reactor vlr-add vlr-added-p vlr-beep-reaction vlr-command-reactor vlr-current-reaction-name " +
  "vlr-data vlr-data-set vlr-deepclone-reactor vlr-docmanager-reactor vlr-dwg-reactor vlr-dxf-reactor " +
  "vlr-editor-reactor vlr-insert-reactor vlr-linker-reactor vlr-lisp-reactor vlr-miscellaneous-reactor " +
  "vlr-mouse-reactor vlr-notification vlr-object-reactor vlr-owner-add vlr-owner-remove vlr-owners " +
  "vlr-pers vlr-pers-list vlr-pers-p vlr-pers-release vlr-reaction-names vlr-reaction-set vlr-reactions " +
  "vlr-reactors vlr-remove vlr-remove-all vlr-set-notification vlr-sysvar-reactor vlr-toolbar-reactor " +
  "vlr-type vlr-types vlr-undo-reactor vlr-wblock-reactor vlr-window-reactor vlr-xref-reactor"
).split(/\s+/u));

export const HALLUCINATIONS = new Map<string, string | undefined>([
  ["tan", "(/ (sin x) (cos x))"], ["asin", undefined], ["acos", undefined],
  ["first", "car"], ["second", "cadr"], ["third", "caddr"], ["rest", "cdr"],
  ["let", undefined], ["let*", undefined], ["setf", "setq"], ["loop", "while"],
  ["dolist", "foreach"], ["dotimes", "repeat"], ["when", "if"], ["unless", "if"],
  ["case", "cond"], ["format", "strcat"], ["floor", undefined], ["ceil", undefined],
  ["ceiling", undefined], ["round", undefined], ["mod", "rem"], ["pow", "expt"],
  ["substring", "substr"], ["string-split", undefined], ["string-trim", "vl-string-trim"],
  ["string-length", "strlen"], ["string-append", "strcat"], ["concatenate", "append / strcat"],
  ["filter", "vl-remove-if-not"], ["reduce", undefined], ["push", "cons"],
  ["pop", undefined], ["incf", "1+"], ["decf", "1-"], ["defvar", "setq"],
  ["defmacro", undefined], ["funcall", "apply"], ["map", "mapcar"], ["println", "princ"],
  ["define", "defun"], ["begin", "progn"], ["display", "princ"], ["newline", "terpri"],
  ["set!", "setq"], ["call/cc", undefined], ["multiple-value-bind", undefined],
  ["remove-if", "vl-remove-if"], ["remove-if-not", "vl-remove-if-not"],
  ["list-ref", "nth"], ["list-tail", undefined], ["string=?", "="],
]);

export const COMMAND_CALLS = new Set(["command", "command-s", "vl-cmdf"]);
export const NIL_PRODUCERS = new Set([
  "ssget", "ssname", "entsel", "nentsel", "nentselp", "entget", "entlast", "entnext", "handent",
  "tblsearch", "tblobjname",
  "vlax-curve-getclosestpointto", "vlax-curve-getclosestpointtoprojection",
  "vlax-curve-getpointatdist", "vlax-curve-getpointatparam", "vlax-curve-getdistatpoint",
  "vlax-curve-getparamatpoint", "vlax-curve-getparamatdist", "vlax-curve-getdistatparam",
]);

export const NON_NIL_ARGUMENTS = new Set([
  "sslength", "ssname", "ssdel", "ssmemb", "entget", "entmod", "entdel", "entupd",
  "vlax-ename->vla-object", "strcase", "strlen", "substr", "strcat", "vl-string-trim",
  "wcmatch", "tblsearch", "tblobjname", "trans", "angle", "distance", "polar",
  "+", "-", "*", "/", "1+", "1-", "abs", "logand", "logior", "min", "max", "rem",
  "fix", "float", "itoa", "rtos", "<", ">", "<=", ">=",
]);
export const HIGH_RISK = new Set([
  "startapp", "vlax-create-object", "vlax-get-or-create-object",
  "vl-registry-write", "vl-registry-delete", "vl-file-delete",
]);

// Autodesk's Windows LT 2024+ restrictions on external automation and VBA.
export const LT_UNSUPPORTED_AUTOMATION: ReadonlySet<string> = new Set([
  "vlax-create-object", "vlax-get-object", "vlax-get-or-create-object",
  "vlax-import-type-library", "vla-getinterfaceobject",
  "vl-vbaload", "vl-vbarun", "vla-loaddvb", "vla-runmacro", "vla-unloaddvb",
]);

export function isActiveX(name: string): boolean {
  return /^(?:vla|vlax|vlr)-/u.test(name);
}
