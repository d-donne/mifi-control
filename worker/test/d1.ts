import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";

const MIGRATIONS = `${import.meta.dir}/../migrations`;

export function migrate(db: Database, from = "", before = "~"): void {
  for (const file of readdirSync(MIGRATIONS).sort()) {
    if (file < from || file >= before) continue;
    db.run(readFileSync(`${MIGRATIONS}/${file}`, "utf8"));
  }
}

export function asD1(db: Database): D1Database {
  const prepare = (sql: string, params: (string | number)[] = []) => ({
    bind: (...values: (string | number)[]) => prepare(sql, values),
    first: async (column?: string) => {
      const row = db.query(sql).get(...params) as Record<
        string,
        unknown
      > | null;
      return column ? (row?.[column] ?? null) : row;
    },
    all: async () => ({ results: db.query(sql).all(...params) }),
    run: async () => ({ results: db.query(sql).all(...params) }),
  });
  return {
    prepare,
    batch: async (statements: ReturnType<typeof prepare>[]) =>
      Promise.all(statements.map((statement) => statement.all())),
  } as unknown as D1Database;
}

export function memoryD1(): D1Database {
  const db = new Database(":memory:");
  migrate(db);
  return asD1(db);
}
