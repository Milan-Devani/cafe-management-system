import 'dotenv/config';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Transaction } from '@electric-sql/pglite';
import type { Pool, PoolClient } from 'pg';

interface QueryResult<Row> {
  rows: Row[];
  rowCount: number;
}

export interface QueryRunner {
  query<Row extends object = Record<string, unknown>>(
    statement: string,
    parameters?: readonly unknown[],
  ): Promise<QueryResult<Row>>;
}

export interface Database extends QueryRunner {
  transaction<Result>(work: (tx: QueryRunner) => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
}

function postgresRunner(client: Pool | PoolClient): QueryRunner {
  return {
    async query<Row extends object>(statement: string, parameters: readonly unknown[] = []) {
      const result = await client.query<Row>(statement, [...parameters]);
      return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
    },
  };
}

function embeddedRunner(client: Pick<Transaction, 'query'>): QueryRunner {
  return {
    async query<Row extends object>(statement: string, parameters: readonly unknown[] = []) {
      const result = await client.query<Row>(statement, [...parameters]);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
  };
}

async function openHostedDatabase(connectionString: string): Promise<Database> {
  const { Pool: PostgresPool } = await import('pg');
  const requireTls = process.env.NODE_ENV === 'production';
  const endpoint = new URL(connectionString);
  const sslMode = endpoint.searchParams.get('sslmode');
  if (requireTls && sslMode && sslMode !== 'verify-full') {
    throw new Error('Use sslmode=verify-full in DATABASE_URL to verify the production database host.');
  }
  const pool = new PostgresPool({
    connectionString,
    ...(requireTls && !sslMode ? { ssl: { rejectUnauthorized: true } } : {}),
    max: 8,
    connectionTimeoutMillis: 5000,
    statement_timeout: 12000,
  });
  pool.on('error', (error: NodeJS.ErrnoException) => {
    console.error('Idle PostgreSQL connection failed', { code: error.code });
  });
  return {
    ...postgresRunner(pool),
    async transaction(work) {
      const client = await pool.connect();
      let discardClient = false;
      try {
        await client.query('begin');
        const result = await work(postgresRunner(client));
        await client.query('commit');
        return result;
      } catch (error) {
        try {
          await client.query('rollback');
        } catch {
          discardClient = true;
        }
        throw error;
      } finally {
        client.release(discardClient);
      }
    },
    close: () => pool.end(),
  };
}

async function openEmbeddedDatabase(): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite');
  const legacyPath = fileURLToPath(new URL('../.local-data/postgres', import.meta.url));
  const configuredPath = process.env.DEMO_DATABASE_PATH
    ?? (existsSync(legacyPath) ? legacyPath : '.local-data/postgres');
  const dataPath = [':memory:', 'memory://'].includes(configuredPath) ? 'memory://' : resolve(configuredPath);
  if (dataPath !== 'memory://') await mkdir(dataPath, { recursive: true });
  const postgres = await PGlite.create(dataPath);
  const directory = new URL('./supabase/migrations/', import.meta.url);
  try {
    await postgres.exec('create table if not exists app_schema_migrations (name text primary key)');
    const applied = await postgres.query<{ name: string }>('select name from app_schema_migrations');
    const appliedNames = new Set(applied.rows.map(({ name }) => name));
    const migrations = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
    for (const name of migrations) {
      if (appliedNames.has(name)) continue;
      const sql = await readFile(new URL(name, directory), 'utf8');
      await postgres.transaction(async (tx) => {
        await tx.exec(sql);
        await tx.query('insert into app_schema_migrations(name) values ($1)', [name]);
      });
    }
    const seedMarker = 'local-demo-fixtures';
    if (process.env.CAFE_DEMO_SEED !== 'false' && !appliedNames.has(seedMarker)) {
      const seed = await readFile(new URL('./supabase/demo.sql', import.meta.url), 'utf8');
      await postgres.transaction(async (tx) => {
        await tx.exec(seed);
        await tx.query('insert into app_schema_migrations(name) values ($1)', [seedMarker]);
      });
    }
    return {
      ...embeddedRunner(postgres),
      transaction: (work) => postgres.transaction((tx) => work(embeddedRunner(tx))),
      close: () => postgres.close(),
    };
  } catch (error) {
    await postgres.close();
    throw error;
  }
}

export async function openDatabase(): Promise<Database> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) return openHostedDatabase(url);
  if (process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is required in production.');
  }
  return openEmbeddedDatabase();
}

export const db = await openDatabase();
