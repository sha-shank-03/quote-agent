import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export type RequestRow = {
  id: number; hash: string; name: string; opened: string; received: string; added_at: string; error: string | null; tries: number;
  reading: string | null; read_by: string; confirmed: string; disagreements: string; choices: string; message: string | null;
};
export type DecisionRow = { id: number; request_id: number; decision: "approve" | "decline" | "reopen"; person: string; reason: string; review_hash: string; seq: number | null; number: string | null; issued: string | null; decided_at: string };
export type LogRow = { id: number; at: string; request_id: number | null; event: string; detail: string };

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, opened TEXT NOT NULL, received TEXT NOT NULL,
  added_at TEXT NOT NULL, error TEXT, tries INTEGER NOT NULL DEFAULT 0,
  reading TEXT, read_by TEXT NOT NULL DEFAULT '', confirmed TEXT NOT NULL DEFAULT 'no', disagreements TEXT NOT NULL DEFAULT '[]',
  choices TEXT NOT NULL DEFAULT '', message TEXT
);
-- Decisions are kept for ever, with the exact quote and reply that were approved. The newest one counts.
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL REFERENCES requests(id),
  decision TEXT NOT NULL CHECK (decision IN ('approve','decline','reopen')), person TEXT NOT NULL CHECK (length(trim(person)) > 0),
  reason TEXT NOT NULL, review_hash TEXT NOT NULL, seq INTEGER, number TEXT UNIQUE, issued TEXT, decided_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS decisions_keep BEFORE UPDATE ON decisions BEGIN SELECT RAISE(ABORT, 'decisions cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS decisions_stay BEFORE DELETE ON decisions BEGIN SELECT RAISE(ABORT, 'decisions cannot be deleted'); END;
CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, request_id INTEGER, event TEXT NOT NULL, detail TEXT NOT NULL);
`;

export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
  }
  all<T>(sql: string, ...values: SQLInputValue[]): T[] { return this.db.prepare(sql).all(...values) as T[]; }
  one<T>(sql: string, ...values: SQLInputValue[]): T | undefined { return this.db.prepare(sql).get(...values) as T | undefined; }
  run(sql: string, ...values: SQLInputValue[]) { return this.db.prepare(sql).run(...values); }
  /** All or nothing. */
  together<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = work(); this.db.exec("COMMIT"); return result; } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  log(at: string, id: number | null, event: string, detail = "") { this.run("INSERT INTO log (at, request_id, event, detail) VALUES (?, ?, ?, ?)", at, id, event, detail); }
  close() { this.db.close(); }
}
