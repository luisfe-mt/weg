import type Database from "@tauri-apps/plugin-sql";

/** The two calls the stores make. Tests hand in a stand-in instead of the plugin. */
export type Db = Pick<Database, "select" | "execute">;

/** The stores ask for the connection on each call, so creating a store opens nothing. */
export type GetDb = () => Promise<Db>;
