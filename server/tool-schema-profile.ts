// LexeBot: changed from the original.
// A provider's limits on one tool's parameters schema. Fitting keeps the schema the model reads under them; the server
// still validates every call against its own full schema.
type Json = Record<string, unknown>;

export type ToolSchemaProfileId = "moonshot" | "antigravity";

export interface ToolSchemaProfile {
  id: ToolSchemaProfileId;
  /** The provider as the person knows it, for log lines and the note a shortened tool carries. */
  provider: string;
  maxSchemaBytes: number;
  maxDepth: number;
  /** The engine inlines local `$ref`s before it sends, so the inlined form is what the provider measures. */
  measureInlined: boolean;
  /** LexeBot: what one MCP server's whole tool list may measure (toolListBytes), this server's share of what the engine
   * hands its model in all; from OMB_TOOL_LIST_BYTES. */
  listBytes?: number;
}

const PROFILES: Record<ToolSchemaProfileId, ToolSchemaProfile> = {
  // Moonshot refuses the whole request when one tool's `function.parameters`, as Go's encoding/json writes it, passes an
  // undocumented size (about 13.7 KB accepted, 15 KB refused): https://github.com/MoonshotAI/kimi-code/issues/4231,
  // https://github.com/morluto/rea/issues/3654. Depth 30 is walle's default (https://github.com/MoonshotAI/walle/blob/main/conf.go).
  // Kimi Code inlines every local $ref first (normalizeKimiToolSchema in MoonshotAI/kimi-code packages/kosong).
  moonshot: { id: "moonshot", provider: "Kimi", maxSchemaBytes: 12_000, maxDepth: 30, measureInlined: true },
  // LexeBot: the agy CLI (measured on 1.5.16) hands its model the MCP tools of all a session's servers only up to about
  // 60,000 bytes of {name, description, parameters}, each as it saves it under mcp/<server>/<tool>.json. Past that it
  // leaves out the largest tools until the rest fits, and a tool left out does not exist for the model at all: it is
  // neither listed nor callable ("unknown tool"). With this server's own lists (about 101,000 bytes) the twelve largest
  // went, among them the three every connected app but Gmail is reached through, coordinate_bots and trigger; a bot on
  // Gemini said GitHub was not connected. No single tool is too large for it, so nothing is fitted tool by tool: each
  // server's whole list is brought under its share of the budget (listBytes) by shortening words, never by dropping a
  // tool or a field.
  antigravity: { id: "antigravity", provider: "Gemini (Antigravity)", maxSchemaBytes: 1_000_000, maxDepth: 1_000, measureInlined: false },
};

export const TOOL_SCHEMA_PROFILE_ENV = "OMB_TOOL_SCHEMA_PROFILE";
/** One MCP server's share of the bytes its engine hands on, under a profile that limits the whole list. */
export const TOOL_LIST_BYTES_ENV = "OMB_TOOL_LIST_BYTES";

export function toolSchemaProfile(id: unknown): ToolSchemaProfile | undefined {
  return typeof id === "string" && Object.hasOwn(PROFILES, id) ? PROFILES[id as ToolSchemaProfileId] : undefined;
}

export function toolSchemaProfileFromEnv(env: Record<string, string | undefined> = process.env): ToolSchemaProfile | undefined {
  const profile = toolSchemaProfile(env[TOOL_SCHEMA_PROFILE_ENV]);
  const share = env[TOOL_LIST_BYTES_ENV];
  return profile && typeof share === "string" && /^\d{3,7}$/.test(share) ? { ...profile, listBytes: Number(share) } : profile;
}

/** What agy hands its model in all is about 60,000 bytes (59,667 went through, 61,612 did not); this leaves a margin. */
export const ANTIGRAVITY_LIST_BYTES = 56_000;
/** What each of LexeBot's own servers needs of it when its words are shortened with care, measured on their lists; any
 * other server (the person's own MCP servers) gets OTHER. The agents server takes what the others leave. */
const LIST_SHARE: Record<string, number> = { composio: 8_000, browser: 11_000, data: 4_200, email: 2_500, device: 2_500, computer: 7_000 };
const OTHER_LIST_SHARE = 3_000, AGENTS_LEAST = 20_000;

/** Each server's share of the bytes a profile's engine hands on in all, by name; undefined under a profile with no such
 * limit. The agents server, the largest and the one every turn needs, gets what the others leave, never less than
 * AGENTS_LEAST: with many servers every share shrinks alike instead. */
export function toolListByteShares(profile: ToolSchemaProfileId | undefined, servers: readonly string[]): Map<string, number> | undefined {
  if (profile !== "antigravity") return undefined;
  const others = servers.filter((name) => name !== "agents");
  const wanted = new Map(others.map((name) => [name, LIST_SHARE[name] ?? OTHER_LIST_SHARE]));
  const sum = [...wanted.values()].reduce((total, share) => total + share, 0);
  const room = ANTIGRAVITY_LIST_BYTES - (servers.includes("agents") ? AGENTS_LEAST : 0);
  const scale = sum > room ? room / sum : 1;
  const shares = new Map([...wanted].map(([name, share]) => [name, Math.floor(share * scale)]));
  if (servers.includes("agents")) shares.set("agents", ANTIGRAVITY_LIST_BYTES - [...shares.values()].reduce((total, share) => total + share, 0));
  return shares;
}

function hostOf(url: string | undefined): string {
  try { return url ? new URL(url).hostname.toLowerCase() : ""; } catch { return ""; }
}

const MOONSHOT_HOST = /(?:^|\.)(?:moonshot\.ai|moonshot\.cn|kimi\.com|kimi\.ai)$/;
const OPENROUTER_HOST = /(?:^|\.)openrouter\.ai$/;

/** Kimi Code always reaches Moonshot. Any other engine does when its endpoint is Moonshot's own, or when OpenRouter may
 * route one of Moonshot's models to Moonshot's endpoint. */
export function toolSchemaProfileFor(target: { engine?: string; url?: string; model?: string }): ToolSchemaProfile | undefined {
  const host = hostOf(target.url);
  if (target.engine === "antigravityAgent") return PROFILES.antigravity;
  if (target.engine === "kimiAgent" || MOONSHOT_HOST.test(host)) return PROFILES.moonshot;
  if (OPENROUTER_HOST.test(host) && /^moonshotai\//i.test(target.model ?? "")) return PROFILES.moonshot;
  return undefined;
}

function isObject(value: unknown): value is Json {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** The length Go's encoding/json gives: compact, with `<`, `>` and `&` written as six-byte escapes, as are U+2028/U+2029. */
export function schemaBytes(value: unknown): number {
  const text = JSON.stringify(value) ?? "";
  return Buffer.byteLength(text) + 5 * (text.match(/[<>&]/g)?.length ?? 0) + 3 * (text.match(/[\u2028\u2029]/g)?.length ?? 0);
}

const MAP_SLOTS = ["properties", "patternProperties", "dependencies", "dependentSchemas", "$defs", "definitions"] as const;
const NESTED_SLOTS = ["additionalProperties", "items", "additionalItems", "contains", "propertyNames", "contentSchema", "unevaluatedProperties", "unevaluatedItems"] as const;
const NESTED_LISTS = ["prefixItems", "items"] as const;
/** Alternatives describe the same value, so they sit at its depth. */
const ALTERNATIVE_LISTS = ["anyOf", "oneOf", "allOf"] as const;
const ALTERNATIVES = ["not", "if", "then", "else"] as const;

/** Every subschema with its depth: a property, item or definition is one deeper than its parent. */
function walk(node: unknown, depth: number, visit: (node: Json, depth: number) => void): void {
  if (!isObject(node)) return;
  visit(node, depth);
  for (const slot of MAP_SLOTS) if (isObject(node[slot])) for (const child of Object.values(node[slot])) walk(child, depth + 1, visit);
  for (const slot of NESTED_SLOTS) walk(node[slot], depth + 1, visit);
  for (const slot of NESTED_LISTS) if (Array.isArray(node[slot])) for (const item of node[slot]) walk(item, depth + 1, visit);
  for (const slot of ALTERNATIVE_LISTS) if (Array.isArray(node[slot])) for (const item of node[slot]) walk(item, depth, visit);
  for (const slot of ALTERNATIVES) walk(node[slot], depth, visit);
}

function schemaDepth(schema: Json): number {
  let deepest = 0;
  walk(schema, 0, (_node, depth) => { deepest = Math.max(deepest, depth); });
  return deepest;
}

function pointer(root: Json, ref: string): unknown {
  if (ref === "#") return root;
  if (!ref.startsWith("#/")) return undefined;
  let current: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    const part = raw.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(current) && /^(?:0|[1-9]\d*)$/.test(part)) current = current[Number(part)];
    else if (isObject(current) && Object.hasOwn(current, part)) current = current[part];
    else return undefined;
  }
  return current;
}

function dropUnusedDefinitions(schema: Json): void {
  const rest = JSON.stringify(Object.fromEntries(Object.entries(schema).filter(([key]) => key !== "$defs" && key !== "definitions")));
  for (const bucket of ["$defs", "definitions"]) if (!rest.includes(`"#/${bucket}/`)) delete schema[bucket];
}

const INLINE_NODE_BUDGET = 200_000;

/** Local refs inlined the way Kimi Code inlines them, siblings winning; a cyclic ref stays a ref beside the definitions
 * it needs. Undefined when inlining would build more than INLINE_NODE_BUDGET nodes. */
function inlineRefs(schema: Json): Json | undefined {
  let nodes = 0;
  const resolve = (node: unknown, stack: Set<string>): unknown => {
    if (++nodes > INLINE_NODE_BUDGET) throw new RangeError("inline budget");
    if (Array.isArray(node)) return node.map((item) => resolve(item, stack));
    if (!isObject(node)) return node;
    const ref = node.$ref;
    const target = typeof ref === "string" && !stack.has(ref) ? pointer(schema, ref) : undefined;
    if (typeof ref === "string" && target !== undefined) {
      stack.add(ref);
      const resolved = resolve(target, stack);
      stack.delete(ref);
      if (!isObject(resolved)) return resolved;
      const merged: Json = { ...resolved };
      for (const [key, value] of Object.entries(node)) if (key !== "$ref") merged[key] = resolve(value, stack);
      return merged;
    }
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value, stack)]));
  };
  try {
    const inlined = resolve(schema, new Set()) as Json;
    dropUnusedDefinitions(inlined);
    return inlined;
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function fits(schema: Json, profile: ToolSchemaProfile): boolean {
  return schemaBytes(schema) <= profile.maxSchemaBytes && schemaDepth(schema) <= profile.maxDepth;
}

/** Words for people and tooling: none of them constrains a value. */
const ANNOTATIONS = new Set(["examples", "example", "$comment", "title", "deprecated", "readOnly", "writeOnly", "$schema", "$id"]);

function stripAnnotations(schema: Json): void {
  walk(schema, 0, (node) => {
    for (const key of Object.keys(node)) if (ANNOTATIONS.has(key) || key.startsWith("x-")) delete node[key];
  });
}

function shortened(text: unknown, chars: number): string | undefined {
  if (typeof text !== "string" || !text.trim() || chars <= 0) return undefined;
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= chars ? flat : `${flat.slice(0, chars - 1).replace(/\s+\S*$/, "")}…`;
}

function shortenDescriptions(schema: Json, fromDepth: number, chars: number): void {
  walk(schema, 0, (node, depth) => {
    if (depth < fromDepth) return;
    const description = shortened(node.description, chars);
    if (description) node.description = description;
    else delete node.description;
  });
}

const JSON_TYPES = ["string", "number", "integer", "boolean", "object", "array", "null"];

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value === "object" ? "object" : typeof value;
}

function hasReferencedType(node: Json, root: Json): boolean {
  const seen = new Set<Json>();
  let current = node;
  while (typeof current.$ref === "string" && !seen.has(current)) {
    seen.add(current);
    const target = pointer(root, current.$ref);
    if (!isObject(target)) return false;
    if ("type" in target) return true;
    current = target;
  }
  return false;
}

/** Kimi Code 2.7.2 tries to infer a single type from each untyped enum, even for a nullable field. */
function withTypedMixedEnums(schema: Json): Json {
  const copy = structuredClone(schema);
  let changed = false;
  walk(copy, 0, (node) => {
    if ("type" in node || !Array.isArray(node.enum) || hasReferencedType(node, copy)) return;
    const types = new Set(node.enum.map(valueType));
    if (types.has("number")) types.delete("integer");
    if (types.size < 2) return;
    node.type = [...types];
    changed = true;
  });
  return changed ? copy : schema;
}

function typesOf(node: Json, root: Json, hops = 0): string[] {
  if (hops > 16) return [];
  if (typeof node.type === "string") return [node.type];
  if (Array.isArray(node.type)) return node.type.filter((type): type is string => typeof type === "string");
  const target = typeof node.$ref === "string" ? pointer(root, node.$ref) : undefined;
  if (isObject(target)) return typesOf(target, root, hops + 1);
  const branches = ALTERNATIVE_LISTS.flatMap((slot) => Array.isArray(node[slot]) ? node[slot].filter(isObject) : []);
  if (branches.length) return [...new Set(branches.flatMap((branch) => typesOf(branch, root, hops + 1)))];
  if (Array.isArray(node.enum) && node.enum.length) return [...new Set(node.enum.map(valueType))];
  if ("const" in node) return [valueType(node.const)];
  if (isObject(node.properties) || "additionalProperties" in node || Array.isArray(node.required)) return ["object"];
  if ("items" in node || "prefixItems" in node) return ["array"];
  return [];
}

/** A subschema's type and nothing inside it, valid where Moonshot wants every subschema typed; a free-form object names
 * additionalProperties because a bare `{"type":"object"}` reads there as recursion without end. */
function placeholder(node: Json, root: Json): Json {
  const types = typesOf(node, root).filter((type) => JSON_TYPES.includes(type));
  const unique = [...new Set(types.map((type) => (type === "integer" && types.includes("number") ? "number" : type)))];
  if (unique.length !== 1) return { type: unique.length ? unique : JSON_TYPES };
  const type = unique[0]!;
  if (type === "object") return { type, additionalProperties: true };
  const choices = Array.isArray(node.enum) ? node.enum : "const" in node ? [node.const] : undefined;
  const sameType = (value: unknown) => valueType(value) === type || (type === "number" && valueType(value) === "integer");
  const keep = type !== "array" && choices && choices.length <= 64 && choices.every(sameType) && schemaBytes(choices) <= 1_024;
  return keep ? { type, enum: choices } : { type };
}

/** Each subschema at `depth` becomes its placeholder; its parent keeps every field name and `required`. */
function collapseAt(schema: Json, depth: number): void {
  walk(schema, 0, (node, at) => {
    if (at !== depth - 1) return;
    for (const slot of MAP_SLOTS) {
      const map = node[slot];
      if (isObject(map)) for (const [key, child] of Object.entries(map)) if (isObject(child)) map[key] = placeholder(child, schema);
    }
    for (const slot of NESTED_SLOTS) if (isObject(node[slot])) node[slot] = placeholder(node[slot], schema);
    for (const slot of NESTED_LISTS) {
      const list = node[slot];
      if (Array.isArray(list)) list.forEach((item, index) => { if (isObject(item)) list[index] = placeholder(item, schema); });
    }
  });
  dropUnusedDefinitions(schema);
}

function topLevelOnly(schema: Json, descriptionChars: number): Json {
  const declared = isObject(schema.properties) ? schema.properties : {};
  const properties: Json = {};
  for (const [key, child] of Object.entries(declared)) {
    const flat = isObject(child) ? placeholder(child, schema) : { type: JSON_TYPES };
    const description = isObject(child) ? shortened(child.description, descriptionChars) : undefined;
    properties[key] = description ? { ...flat, description } : flat;
  }
  const required = Array.isArray(schema.required) ? schema.required.filter((key) => typeof key === "string" && Object.hasOwn(properties, key)) : [];
  return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: true };
}

/** kept: every field, constraint and annotation kept. trimmed: every field and constraint kept, fewer words. loosened: fields deeper in are
 * left to the tool's description. minimal: only the top-level fields. dropped: not even those fit. */
export type SchemaFit =
  | { outcome: "kept"; schema: Json; bytes: number }
  | { outcome: "trimmed" | "loosened" | "minimal"; schema: Json; bytes: number; from: number }
  | { outcome: "dropped"; bytes: number; from: number };

/** Least loss first, stopping at the first form that fits. */
export function fitToolSchema(schema: Json, profile: ToolSchemaProfile): SchemaFit {
  const typed = profile.id === "moonshot" ? withTypedMixedEnums(schema) : schema;
  const measured = profile.measureInlined ? inlineRefs(typed) : typed;
  const from = schemaBytes(measured ?? typed);
  if (measured && fits(measured, profile)) return { outcome: "kept", schema: typed, bytes: from };
  const fitted = (outcome: "trimmed" | "loosened" | "minimal", form: Json): SchemaFit => ({ outcome, schema: form, bytes: schemaBytes(form), from });

  const working = structuredClone(measured ?? typed);
  if (measured) {
    stripAnnotations(working);
    if (fits(working, profile)) return fitted("trimmed", working);
    for (let depth = schemaDepth(working); depth >= 2; depth -= 1) {
      shortenDescriptions(working, depth, 0);
      if (fits(working, profile)) return fitted("trimmed", working);
    }
    shortenDescriptions(working, 0, 300);
    if (fits(working, profile)) return fitted("trimmed", working);
    for (let depth = schemaDepth(working); depth >= 2; depth -= 1) {
      collapseAt(working, depth);
      if (fits(working, profile)) return fitted("loosened", working);
    }
  }
  for (const chars of [120, 0]) {
    const top = topLevelOnly(working, chars);
    if (fits(top, profile)) return fitted("minimal", top);
  }
  return { outcome: "dropped", bytes: schemaBytes(topLevelOnly(working, 0)), from };
}

/** One tool as agy measures it: the file it saves for it, {name, description, parameters}. */
const toolBytes = (tool: Json): number => Buffer.byteLength(JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.inputSchema }) ?? "");

/** A whole tool list as an engine that limits all its tools together measures it. */
export function toolListBytes(tools: readonly unknown[]): number {
  return tools.reduce<number>((total, tool) => total + (isObject(tool) ? toolBytes(tool) : 0), 0);
}

/** A tool's own description cut to `chars`, at the end of a sentence when one ends in its last third; one that fits is the
 * same text, line breaks and all. */
function cutDescription(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= chars) return flat;
  const head = flat.slice(0, chars - 1);
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf(": "), head.lastIndexOf("; "));
  return sentence >= chars * 0.66 ? head.slice(0, sentence + 1) : `${head.replace(/\s+\S*$/, "")}…`;
}

/** Fewer words at each step, least loss first: what a field is for deep inside a schema goes before what the tool is
 * for. `tool`: the most characters of a tool's own description; `nested`: of a description two levels down or deeper in
 * its parameters; `fields`: of any description in its parameters. No step drops a tool, a field, a type or a constraint. */
const LIST_STEPS: ReadonlyArray<{ tool?: number; nested?: number; fields?: number }> = [
  { nested: 160 }, { tool: 1_500 }, { fields: 200 }, { tool: 1_200 }, { nested: 80 }, { tool: 1_000 }, { fields: 140 }, { tool: 850 }, { tool: 700 },
  { nested: 0 }, { fields: 100 }, { tool: 600 }, { tool: 500 }, { fields: 70 }, { tool: 430 }, { tool: 370 }, { fields: 45 }, { tool: 320 }, { fields: 25 },
  { tool: 280 }, { fields: 0 }, { tool: 250 }, { tool: 220 }, { tool: 190 }, { tool: 160 }, { tool: 130 }, { tool: 100 }, { tool: 70 },
];

/**
 * LexeBot: a tool list brought under `budget` bytes for an engine that hands its model all its tools only up to a size
 * and silently leaves out the largest past it. Every tool stays, with every field, type and constraint; words go, in
 * LIST_STEPS' order, and only from descriptions longer than the step allows. A tool that needed nothing is the same
 * object. A list that does not fit even with the fewest words is returned at its shortest, and `log` says so.
 */
export function fitToolListBytes(tools: readonly unknown[], budget: number, provider: string, log: (line: string) => void = () => {}): unknown[] {
  const from = toolListBytes(tools);
  if (from <= budget) return [...tools];
  const working = tools.map((tool) => {
    if (!isObject(tool)) return tool;
    const inputSchema = isObject(tool.inputSchema) ? structuredClone(tool.inputSchema) : tool.inputSchema;
    if (isObject(inputSchema)) stripAnnotations(inputSchema);
    return { ...tool, inputSchema };
  });
  let bytes = toolListBytes(working);
  for (const step of LIST_STEPS) {
    if (bytes <= budget) break;
    for (const tool of working) {
      if (!isObject(tool)) continue;
      if (step.tool !== undefined && typeof tool.description === "string") tool.description = cutDescription(tool.description, step.tool);
      if (isObject(tool.inputSchema)) {
        if (step.nested !== undefined) shortenDescriptions(tool.inputSchema, 2, step.nested);
        if (step.fields !== undefined) shortenDescriptions(tool.inputSchema, 1, step.fields);
      }
    }
    bytes = toolListBytes(working);
  }
  // A step shortens every tool at once and so goes past the budget by up to a few thousand bytes: what is left goes back to
  // the tools' own descriptions, the longest cap at which the list still fits.
  if (bytes <= budget) {
    const original = (index: number) => { const tool = tools[index]; return isObject(tool) && typeof tool.description === "string" ? tool.description : undefined; };
    const withCap = (cap: number) => working.map((tool, index) => (isObject(tool) && original(index) !== undefined ? { ...tool, description: cutDescription(original(index)!, cap) } : tool));
    const longest = Math.max(0, ...working.map((tool) => (isObject(tool) && typeof tool.description === "string" ? tool.description.length : 0)));
    let low = longest, high = 4_000;
    while (low < high) {
      const cap = Math.ceil((low + high) / 2);
      if (toolListBytes(withCap(cap)) <= budget) low = cap; else high = cap - 1;
    }
    if (low > longest) { working.splice(0, working.length, ...withCap(low)); bytes = toolListBytes(working); }
  }
  const fitted = working.map((tool, index) => (isObject(tool) && isObject(tools[index]) && toolBytes(tool) === toolBytes(tools[index] as Json) ? tools[index] : tool));
  const changed = fitted.filter((tool, index) => tool !== tools[index]).length;
  log(bytes <= budget
    ? `shortened the descriptions of ${changed} of ${tools.length} tools (${from} to ${bytes} bytes) to fit ${provider}'s limit for all tools together`
    : `the ${tools.length} tools are ${bytes} bytes at their shortest, over this server's ${budget}-byte share of ${provider}'s limit for all tools together: it may leave some out`);
  return fitted;
}
