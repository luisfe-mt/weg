import type { Sublevel, SublevelId } from "./types.ts";

/** A content file does not match its schema. `path` points at the first thing wrong. */
export class ContentError extends Error {
  override name = "ContentError";
  readonly file: string;
  readonly path: string;

  constructor(file: string, path: string, reason: string) {
    super(`${file}: ${path} ${reason}`);
    this.file = file;
    this.path = path;
  }
}

interface Validator {
  (data: unknown): data is Sublevel;
  errors?:
    | { instancePath: string; message?: string; params: { missingProperty?: string } }[]
    | null;
}

// `?validator` is not a real file: the plugin in vite.config.ts answers it with
// code generated from the schema, because ajv cannot compile under our CSP.
const validators = import.meta.glob<Validator>("../../schemas/sublevel.schema.json", {
  query: "?validator",
  import: "default",
  eager: true,
});

// Bundled into the app by Vite, so nothing is read from disk at run time.
const files = import.meta.glob<unknown>("../../curriculum/*.json", {
  import: "default",
  eager: true,
});

export function parseSublevel(file: string, data: unknown): Sublevel {
  const validate = Object.values(validators)[0];
  if (!validate) throw new ContentError(file, "/", "cannot be checked: no validator");
  if (validate(data)) return data;

  const error = validate.errors?.[0];
  // For a missing field ajv reports the parent; add the field's own name.
  const missing = error?.params.missingProperty;
  const path = (error?.instancePath ?? "") + (missing ? `/${missing}` : "");
  throw new ContentError(file, path || "/", error?.message ?? "is invalid");
}

function load(key: string): Sublevel {
  return parseSublevel(key.replace("../../", ""), files[key]);
}

let all: Sublevel[] | undefined;

/** All sublevels in path order. Throws ContentError if any file is invalid. */
export function listSublevels(): Sublevel[] {
  // Checked once: checking all the files takes long enough to notice.
  all ??= Object.keys(files)
    .map(load)
    .sort((a, b) => a.order - b.order);
  return [...all];
}

/** One sublevel. Throws ContentError if its file is missing or invalid. */
export function getSublevel(id: SublevelId): Sublevel {
  const key = `../../curriculum/${id}.json`;
  if (!(key in files)) throw new ContentError(`curriculum/${id}.json`, "/", "is missing");
  return load(key);
}
