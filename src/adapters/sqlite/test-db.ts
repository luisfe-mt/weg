/// <reference types="node" />
// A stand-in for the SQL plugin in tests: node:sqlite with the real migrations applied, so
// the SQL runs against the real tables. It records every call.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type * as Sqlite from "node:sqlite";
import type { Db } from "./database";

// Asked of Node at run time: under jsdom an import is bundled as browser code, and on Node 22 that
// fails for "node:sqlite".
// eslint-disable-next-line no-restricted-globals -- only tests load this file, and they run under Node.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof Sqlite;

export interface Call {
  method: "select" | "execute";
  /** With runs of white space collapsed, so tests can write it on one line. */
  sql: string;
  params: unknown[];
}

const migrations = path.resolve(import.meta.dirname, "../../../src-tauri/migrations");

/** The plugin binds $1 to the first value; node:sqlite calls that a parameter named "$1". */
function bind(params: unknown[]) {
  const named: Record<string, string | number | null> = {};
  params.forEach((value, i) => {
    // The plugin would store a boolean or an object as JSON text, which is never meant.
    if (value !== null && typeof value !== "string" && typeof value !== "number") {
      throw new Error(`$${i + 1} is a ${typeof value}: bind text, a number or null`);
    }
    named[`$${i + 1}`] = value;
  });
  return named;
}

export function createTestDb() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(path.join(migrations, file), "utf8"));
  }
  const calls: Call[] = [];
  const record = (method: Call["method"], sql: string, params: unknown[]) =>
    calls.push({ method, sql: sql.replace(/\s+/g, " ").trim(), params });

  const db: Db = {
    select: async <T>(sql: string, params: unknown[] = []) => {
      record("select", sql, params);
      return sqlite.prepare(sql).all(bind(params)) as T;
    },
    execute: async (sql: string, params: unknown[] = []) => {
      record("execute", sql, params);
      const result = sqlite.prepare(sql).run(bind(params));
      return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
    },
  };
  return { db: async () => db, sqlite, calls };
}

/** For rows the real tables would refuse: every select returns `rows`. */
export function createRowsDb(rows: unknown[]) {
  const db: Db = {
    select: async <T>() => rows as T,
    execute: async () => ({ rowsAffected: 0 }),
  };
  return async () => db;
}
