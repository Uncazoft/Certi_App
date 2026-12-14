/**
 * Base de datos en memoria con la misma forma de consulta que supabase-js, para
 * probar los servicios reales sin tocar Supabase. Solo cubre lo que usan los
 * servicios del proceso de certificación.
 */
type Row = Record<string, any>;

/** Relaciones que los servicios piden con select('*, tabla ( ... )'). */
const RELATIONS: Record<string, { name: string; table: string; local: string; remote: string; many?: boolean }[]> = {
  certification_process_stages: [{ name: 'certification_stage_catalog', table: 'certification_stage_catalog', local: 'stage_code', remote: 'code' }],
  evaluation_reactivos: [{ name: 'reactivos', table: 'reactivos', local: 'reactivo_id', remote: 'id' }],
  reactivos: [{ name: 'guias_observacion', table: 'guias_observacion', local: 'guia_id', remote: 'id' }],
  guias_observacion: [{ name: 'reactivos', table: 'reactivos', local: 'id', remote: 'guia_id', many: true }],
  survey_responses: [{ name: 'survey_definitions', table: 'survey_definitions', local: 'survey_definition_id', remote: 'id' }],
  certificates: [{ name: 'certification_processes', table: 'certification_processes', local: 'process_id', remote: 'id' }],
  certification_processes: [
    { name: 'estandares', table: 'estandares', local: 'estandar_id', remote: 'id' },
    { name: 'participants', table: 'participants', local: 'participant_id', remote: 'id' },
    { name: 'users', table: 'users', local: 'evaluator_id', remote: 'id' },
  ],
};

/** Valores DEFAULT de las columnas (ver supabase_formatos_conocer.sql). */
const DEFAULTS: Record<string, Row> = {
  process_dictamenes: { vigente: true },
  certificate_requests: { tramite_estado: 'pendiente' },
  survey_responses: { edit_enabled: false, history: [] },
};

export class FakeSupabase {
  tables: Record<string, Row[]> = {};
  storageFiles = new Set<string>();
  private seq = 0;

  nextId() { return `id-${++this.seq}`; }
  rows(table: string) { return (this.tables[table] ??= []); }
  seed(table: string, row: Row) { const r = { id: this.nextId(), ...row }; this.rows(table).push(r); return r; }
  one(table: string, match: Row): Row | undefined {
    return this.rows(table).find((r) => Object.entries(match).every(([k, v]) => r[k] === v));
  }

  attach(table: string, row: Row, depth = 0): Row {
    if (depth > 2) return row;
    const out = { ...row };
    for (const rel of RELATIONS[table] ?? []) {
      const found = this.rows(rel.table).filter((r) => r[rel.remote] === row[rel.local]);
      out[rel.name] = rel.many ? found.map((f) => this.attach(rel.table, f, depth + 1)) : found[0] ? this.attach(rel.table, found[0], depth + 1) : null;
    }
    return out;
  }

  get admin() {
    const db = this;
    return {
      from: (table: string) => new Query(db, table),
      rpc: async (_fn: string, _args?: any) => ({ data: null, error: { code: '42883', message: 'function does not exist' } }),
      storage: {
        from: () => ({
          upload: async (path: string) => { db.storageFiles.add(path); return { data: { path }, error: null }; },
          remove: async (paths: string[]) => { paths.forEach((p) => db.storageFiles.delete(p)); return { data: null, error: null }; },
          createSignedUrl: async (path: string) => ({ data: { signedUrl: `signed://${path}` }, error: null }),
          createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `signed://${path}`, error: null })), error: null }),
          download: async () => ({ data: null, error: null }),
        }),
      },
    };
  }
}

class Query implements PromiseLike<any> {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: any;
  private conflict?: string;
  private filters: ((r: Row) => boolean)[] = [];
  private sortBy?: { col: string; asc: boolean };
  private max?: number;
  private mode: 'many' | 'single' | 'maybe' = 'many';
  private head = false;
  private rangeFrom?: number;
  private rangeTo?: number;

  constructor(private db: FakeSupabase, private table: string) {}

  select(_cols?: string, opts?: { head?: boolean }) { if (opts?.head) this.head = true; return this; }
  range(from: number, to: number) { this.rangeFrom = from; this.rangeTo = to; return this; }
  insert(payload: any) { this.op = 'insert'; this.payload = payload; return this; }
  update(payload: any) { this.op = 'update'; this.payload = payload; return this; }
  upsert(payload: any, opts?: { onConflict?: string }) { this.op = 'upsert'; this.payload = payload; this.conflict = opts?.onConflict; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v); return this; }
  neq(k: string, v: unknown) { this.filters.push((r) => r[k] !== v); return this; }
  is(k: string, v: unknown) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
  in(k: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[k])); return this; }
  order(col: string, opts?: { ascending?: boolean }) { this.sortBy = { col, asc: opts?.ascending !== false }; return this; }
  limit(n: number) { this.max = n; return this; }
  single() { this.mode = 'single'; return this; }
  maybeSingle() { this.mode = 'maybe'; return this; }

  private matching() { return this.db.rows(this.table).filter((r) => this.filters.every((f) => f(r))); }

  private run(): any {
    const now = new Date().toISOString();
    let result: Row[] = [];
    if (this.op === 'select') {
      result = this.matching();
    } else if (this.op === 'insert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload];
      result = list.map((p: Row) => {
        const row = { id: this.db.nextId(), created_at: now, ...DEFAULTS[this.table], ...p };
        this.db.rows(this.table).push(row);
        return row;
      });
    } else if (this.op === 'update') {
      result = this.matching();
      result.forEach((r) => Object.assign(r, this.payload));
    } else if (this.op === 'upsert') {
      const key = this.conflict ?? 'id';
      const found = this.db.rows(this.table).find((r) => r[key] === this.payload[key]);
      if (found) { Object.assign(found, this.payload); result = [found]; }
      else {
        const row = { id: this.db.nextId(), created_at: now, ...DEFAULTS[this.table], ...this.payload };
        this.db.rows(this.table).push(row);
        result = [row];
      }
    } else {
      result = this.matching();
      this.db.tables[this.table] = this.db.rows(this.table).filter((r) => !result.includes(r));
    }

    if (this.head) return { data: null, count: result.length, error: null };
    if (this.rangeFrom !== undefined && this.rangeTo !== undefined) {
      result = result.slice(this.rangeFrom, this.rangeTo + 1);
    }
    if (this.sortBy) {
      const { col, asc } = this.sortBy;
      result = [...result].sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1));
    }
    if (this.max !== undefined) result = result.slice(0, this.max);
    const data = result.map((r) => this.db.attach(this.table, r));
    if (this.mode === 'many') return { data, error: null, count: data.length };
    if (data.length > 1) return { data: null, error: { message: `Más de una fila en ${this.table}` } };
    if (!data.length) return { data: null, error: this.mode === 'single' ? { message: `Sin filas en ${this.table}` } : null };
    return { data: data[0], error: null };
  }

  then<T1 = any, T2 = never>(ok?: ((v: any) => T1 | PromiseLike<T1>) | null, bad?: ((e: unknown) => T2 | PromiseLike<T2>) | null) {
    return new Promise((resolve) => resolve(this.run())).then(ok, bad);
  }
}
