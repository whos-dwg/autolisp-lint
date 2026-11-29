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
const convertPolyOptions = new Set(["h", "heavy", "l", "light"]);
const splineOptions = new Set([
  "c", "close", "o", "open", "j", "join", "f", "fit", "fit data", "v", "vertex", "edit vertex",
  "p", "polyline", "r", "reverse", "u", "undo", "x", "exit",
]);
const pdfRegionOptions = new Set(["a", "all", "p", "polygonal", "s", "settings"]);
const pdfDisposition = new Set(["k", "keep", "d", "detach", "u", "unload"]);
const pdfPointOverride = new Set(["non", "none"]);
const yesNo = new Set(["y", "yes", "n", "no"]);
const attsyncOptions = new Set(["n", "name", "s", "select"]);
const selectionArity = new Map([
  ["w", 2], ["window", 2], ["b", 2], ["box", 2], ["c", 2], ["crossing", 2],
  ["l", 0], ["last", 0], ["p", 0], ["previous", 0], ["all", 0], ["a", 0], ["add", 0],
  ["r", 0], ["remove", 0], ["u", 0], ["undo", 0], ["m", 0], ["multiple", 0],
  ["si", 0], ["single", 0], ["g", 1], ["group", 1],
]);
const polygonSelection = new Set(["f", "fence", "wp", "wpolygon", "cp", "cpolygon"]);
const overkillSettings = new Set([
  "i", "ignore", "o", "tolerance", "p", "optimize plines", "optimize polylines",
  "t", "combine partial overlap", "e", "combine endtoend", "combine end to end", "a", "associativity",
]);
const overkillProperties = new Set([
  "none", "all", "color", "la", "layer", "lt", "ltype", "ls", "ltscale", "lw", "lweight",
  "thickness", "tr", "transparency", "s", "plotstyle", "material",
]);

function keyword(value: Expression | undefined): string | undefined {
  return string(value)?.value.replace(/^_/u, "").toLowerCase();
}

function* optionAt(value: Expression | undefined, choices: ReadonlySet<string>): Generator<StringNode> {
  const option = string(value);
  if (option && !option.value.startsWith("_") && choices.has(option.value.toLowerCase())) yield option;
}

function* selectionPrompt(args: readonly Expression[], start: number): Generator<StringNode, number> {
  for (let index = start; index < args.length; index++) {
    const option = keyword(args[index]);
    if (option === "") return index + 1;
    const arity = option === undefined ? undefined : selectionArity.get(option);
    if (arity !== undefined || (option && polygonSelection.has(option))) {
      const literal = string(args[index]);
      if (literal && !literal.value.startsWith("_")) yield literal;
      if (arity !== undefined) index += arity;
      else while (index + 1 < args.length && keyword(args[++index]) !== "") { /* polygon points */ }
    } else if (option !== undefined && !/^[+-]?[.\d]/u.test(option)) {
      return args.length;
    }
  }
  return args.length;
}

export function* unlocalizedOptions(
  commandValue: string, args: readonly Expression[],
): Generator<StringNode> {
  const command = commandName(commandValue);
  const commandLine = /^[_.]*-/u.test(commandValue);
  switch (command) {
    case "convertpoly":
      yield* optionAt(args[0], convertPolyOptions);
      if (convertPolyOptions.has(keyword(args[0]) ?? "")) yield* selectionPrompt(args, 1);
      return;
    case "splinedit":
      yield* optionAt(args[1], splineOptions);
      return;
    case "pdfattach":
      if (commandLine) {
        const point = keyword(args[1]) === "?" ? 4 : 2;
        yield* optionAt(args[point], pdfPointOverride);
        const scale = point + (pdfPointOverride.has(keyword(args[point]) ?? "") ? 2 : 1);
        yield* optionAt(args[scale], new Set(["u", "unit"]));
      }
      return;
    case "pdfimport": {
      if (!commandLine) return;
      const first = keyword(args[0]);
      if (first === "f" || first === "file") {
        yield* optionAt(args[0], new Set(["f", "file"]));
        return;
      }
      // An underlay is supplied as an entity or point, followed by an import region.
      if (first !== undefined) return;
      yield* optionAt(args[1], pdfRegionOptions);
      const region = keyword(args[1]);
      if (region === "all" || region === "a") yield* optionAt(args[2], pdfDisposition);
      else if (region === "polygonal" || region === "p") {
        const end = args.findIndex((arg, index) => index > 1 && keyword(arg) === "");
        if (end >= 0) yield* optionAt(args[end + 1], pdfDisposition);
      } else if (region === undefined && args[1] && args[2]) yield* optionAt(args[3], pdfDisposition);
      return;
    }
    case "hatchgenerateboundary":
      yield* selectionPrompt(args, 0);
      return;
    case "attsync": {
      yield* optionAt(args[0], attsyncOptions);
      const explicitMode = attsyncOptions.has(keyword(args[0]) ?? "");
      if (args[0]) yield* optionAt(args[explicitMode ? 2 : 1], yesNo);
      return;
    }
    case "overkill": {
      let index = yield* selectionPrompt(args, 0);
      if (!commandLine) return;
      for (; index < args.length; index++) {
        const option = keyword(args[index]);
        if (!option || !overkillSettings.has(option)) return;
        yield* optionAt(args[index], overkillSettings);
        if (option === "i" || option === "ignore") {
          yield* optionAt(args[++index], overkillProperties);
        } else if (option === "p" || option.startsWith("optimize")) {
          yield* optionAt(args[++index], new Set([...yesNo, "d", "segment width", "b", "break polyline"]));
        } else if (option === "o" || option === "tolerance") {
          index++;
        } else yield* optionAt(args[++index], yesNo);
      }
      return;
    }
  }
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
