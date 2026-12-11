import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import knexFactory from 'knex';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(here, 'migrations');
export const SEEDS_DIR = path.join(here, 'seeds');

// PostgreSQL returns BIGINT as string by default; all our timestamps are epoch-ms BIGINTs.
pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));

export function knexConfig(dbCfg) {
  const common = {
    migrations: { directory: MIGRATIONS_DIR, loadExtensions: ['.js'] },
    seeds: { directory: SEEDS_DIR, loadExtensions: ['.js'] },
  };
  if (dbCfg.client === 'sqlite') {
    const filename = dbCfg.filename;
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
    return {
      ...common,
      client: 'better-sqlite3',
      connection: { filename },
      useNullAsDefault: true,
      pool: {
        min: 1,
        max: 1, // SQLite: a single connection serialises transactions
        afterCreate(conn, done) {
          conn.pragma('foreign_keys = ON');
          conn.pragma('journal_mode = WAL');
          conn.pragma('busy_timeout = 5000');
          done(null, conn);
        },
      },
    };
  }
  if (dbCfg.client === 'mysql') {
    return {
      ...common,
      client: 'mysql2',
      connection: {
        host: dbCfg.host,
        port: dbCfg.port ?? 3306,
        user: dbCfg.user,
        password: dbCfg.password,
        database: dbCfg.database,
        charset: 'utf8mb4',
        supportBigNumbers: true,
        ssl: dbCfg.ssl ? { rejectUnauthorized: true } : undefined,
      },
      pool: { min: 0, max: 10 },
    };
  }
  if (dbCfg.client === 'pgsql' || dbCfg.client === 'postgres') {
    return {
      ...common,
      client: 'pg',
      connection: {
        host: dbCfg.host,
        port: dbCfg.port ?? 5432,
        user: dbCfg.user,
        password: dbCfg.password,
        database: dbCfg.database,
        ssl: dbCfg.ssl ? { rejectUnauthorized: true } : false,
      },
      pool: { min: 0, max: 10 },
    };
  }
  throw new Error(`Unsupported DB_CONNECTION "${dbCfg.client}" (use sqlite, mysql or pgsql)`);
}

export function createDb(dbCfg) {
  return knexFactory(knexConfig(dbCfg));
}

/** Booleans come back as 0/1 on SQLite/MySQL and true/false on PostgreSQL. */
export const asBool = (v) => v === true || v === 1 || v === '1';

export const now = () => Date.now();

export const iso = (ms) => (ms === null || ms === undefined ? null : new Date(Number(ms)).toISOString());

/** Inserts and returns the new numeric id, portably across SQLite / MySQL / PostgreSQL. */
export async function insertId(q, table, row) {
  const res = await q(table).insert(row, ['id']);
  const first = res[0];
  return typeof first === 'object' ? first.id : first;
}
