import type { Expression, StringNode } from "../types.js";
import { string } from "../ast-utils.js";

export function commandName(value: string): string {
  return value.replace(/^[-_.]+/u, "").toLowerCase();
}

const layerOptions: ReadonlyMap<string, number> = new Map([
  ["m", 1], ["make", 1], ["n", 1], ["new", 1], ["s", 1], ["set", 1],
  ["on", 1], ["off", 1], ["f", 1], ["freeze", 1], ["t", 1], ["thaw", 1],
  ["lo", 1], ["lock", 1], ["u", 1], ["unlock", 1], ["r", 2], ["rename", 2],
  ["c", 2], ["color", 2], ["lt", 2], ["ltype", 2], ["lw", 2], ["lweight", 2],
  ["tr", 2], ["transparency", 2], ["d", 2], ["description", 2],
]);
const hatchOptions: ReadonlyMap<string, number> = new Map([
  ["b", 0], ["boundary", 0], ["p", 0], ["properties", 0], ["n", 0], ["normal", 0],
  ["s", 0], ["style", 0], ["i", 0], ["ignore", 0], ["o", 0], ["outer", 0],
  ["d", 0], ["disassociate", 0], ["a", 0], ["associate", 0], ["draworder", 0],
  ["addboundaries", 0], ["removeboundaries", 0], ["recreateboundary", 0],
  ["separatehatches", 0], ["origin", 0], ["annotative", 0],
  ["l", 1], ["layer", 1], ["transparency", 1],
]);

export function undoOption(value: string): "begin" | "end" | undefined {
  const option = value.replace(/^_/u, "").toLowerCase();
  if (["b", "be", "begin", "g", "group"].includes(option)) return "begin";
  if (["e", "end"].includes(option)) return "end";
  return undefined;
}

const pointOptions = new Set(["c", "close", "u", "undo"]);
const undoOptions = new Set(["a", "auto", "c", "control", "m", "mark", "back"]);
const selectionOptions = new Set(["b", "box", "l", "last", "p", "previous"]);

export function* unlocalizedOptions(
  command: string, args: readonly Expression[],
): Generator<StringNode> {
  if (command === "undo") {
    const option = string(args[0]);
    if (option && !option.value.startsWith("_")
      && (undoOption(option.value) || undoOptions.has(option.value.toLowerCase()))) yield option;
    return;
  }
  if (command === "line" || command === "pline") {
    for (const arg of args.slice(1)) {
      const option = string(arg);
      if (option && pointOptions.has(option.value.toLowerCase())) yield option;
    }
    return;
  }
  const options = command === "layer" ? layerOptions : command === "hatchedit" ? hatchOptions : undefined;
  if (!options) return;
  // HATCHEDIT's first operand is a selection. LAYER starts with an option.
  let index = command === "layer" ? 0 : 1;
  if (command === "hatchedit") {
    const selection = string(args[0]);
    if (selection && selectionOptions.has(selection.value.toLowerCase())) yield selection;
    if (string(args[index])?.value === "") index++;
  }
  while (index < args.length) {
    const option = string(args[index]);
    if (!option || option.value === "") return;
    const arity = options.get(option.value.replace(/^_/u, "").toLowerCase());
    if (arity === undefined) {
      if (command === "layer") return;
      index++;
      continue;
    }
    if (!option.value.startsWith("_")) yield option;
    index += arity + 1;
  }
}

const mutatingCommands = new Set((
  "3darray 3dface 3dpoly addselected align append array arrayclassic attdef attedit attredef " +
  "block blockreplace box break breakatpoint change chamfer chprop circle clip closeall " +
  "copy copybase copyclip copytolayer cylinder ddelayer dim dimangular dimbaseline dimcenter " +
  "dimcontinue dimdiameter dimlinear dimradius dimstyle donut draworder dtext ellipse erase explode " +
  "extend extrude fillet gradient group hatch hatchedit hideobjects image imageattach insert " +
  "intersect join layer layerp laycur laydel layfrz layiso laylck laymch laymrg layoff layon " +
  "laythw layulk layuniso lengthen line linetype loft matchprop mleader mline mirror mirror3d " +
  "move mtext offset overkill pageimport pasteblock pasteclip pasteorig pedit pline point " +
  "polygon properties purge qsave rectang rectangle redefine rename revcloud revolve rotate " +
  "rotate3d scale script selectsimilar slice solid spline stretch subtract sweep table text " +
  "torus trim ucs ungroup union unisolateobjects wipeout xbind xclip xline xref"
).split(/\s+/u));

export function mutatesCommand(value: string, args: readonly Expression[]): boolean {
  const name = commandName(value);
  const option = string(args[0])?.value.replace(/^_/u, "").toLowerCase();
  if (name === "layer" && option === "?") return false;
  return mutatingCommands.has(name);
}
