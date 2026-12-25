// Checks what comes out of the database before it is trusted as a port type.
import type { ErrorTag } from "../../ports/error-log";
import type { IsoTime } from "../../ports/clock";

export class MalformedRowError extends Error {
  readonly table: string;

  constructor(table: string, problem: string) {
    super(`Malformed row in table ${table}: ${problem}`);
    this.name = "MalformedRowError";
    this.table = table;
  }
}

/** A record with every value in the union, so that the compiler reports a missing one. */
export const ERROR_TAGS: Record<ErrorTag, true> = {
  case: true,
  gender: true,
  "word-order": true,
  "verb-form": true,
  spelling: true,
  lexical: true,
  punctuation: true,
  style: true,
};

/** Told the table of a stored entry that cannot be read. */
export type OnDamaged = (table: string) => void;

/**
 * With `onDamaged`, a row that cannot be read is left out, and left where it is, so that one bad
 * row does not stop the app. Without it, the first one is an error.
 */
export function readRows<T>(rows: unknown[], read: (row: unknown) => T, onDamaged?: OnDamaged): T[] {
  return rows.flatMap((row) => {
    try {
      return [read(row)];
    } catch (e) {
      if (!onDamaged || !(e instanceof MalformedRowError)) throw e;
      onDamaged(e.table);
      return [];
    }
  });
}

export type Reader = ReturnType<typeof readRow>;

/** Typed access to one row, or to one object parsed from a JSON column. */
export function readRow(table: string, row: unknown) {
  if (typeof row !== "object" || row === null || Array.isArray(row)) {
    throw new MalformedRowError(table, "not an object");
  }
  const values = row as Record<string, unknown>;
  const fail = (column: string, expected: string) =>
    new MalformedRowError(table, `${column} is not ${expected}`);

  const text = (column: string): string => {
    const value = values[column];
    if (typeof value !== "string") throw fail(column, "text");
    return value;
  };
  const number = (column: string): number => {
    const value = values[column];
    if (typeof value !== "number" || !Number.isFinite(value)) throw fail(column, "a number");
    return value;
  };
  const integer = (column: string): number => {
    const value = number(column);
    if (!Number.isInteger(value)) throw fail(column, "a whole number");
    return value;
  };

  return {
    values,
    fail,
    text,
    number,
    integer,
    /** Exactly as Date.toISOString() writes it: queries compare and sort these as text. */
    time(column: string): IsoTime {
      const value = text(column);
      const date = new Date(value);
      if (Number.isNaN(date.getTime()) || date.toISOString() !== value) throw fail(column, "a UTC time");
      return value;
    },
    boolean(column: string): boolean {
      const value = values[column];
      if (typeof value !== "boolean") throw fail(column, "true or false");
      return value;
    },
    /** A boolean as SQLite holds it. */
    flag(column: string): boolean {
      const value = values[column];
      if (value !== 0 && value !== 1) throw fail(column, "0 or 1");
      return value === 1;
    },
    oneOf<T extends string>(column: string, allowed: Record<T, true>): T {
      const value = text(column);
      if (!Object.hasOwn(allowed, value)) throw fail(column, `one of ${Object.keys(allowed).join(", ")}`);
      return value as T;
    },
    list(column: string): unknown[] {
      const value = values[column];
      if (!Array.isArray(value)) throw fail(column, "a list");
      return value;
    },
    /** The parsed content of a JSON column. */
    json(column: string): unknown {
      try {
        return JSON.parse(text(column));
      } catch (error) {
        if (error instanceof MalformedRowError) throw error;
        throw fail(column, "JSON");
      }
    },
  };
}
