import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { MemoryRepository, emptyData, type StoreData } from "./memory-store";

/**
 * Local JSON-file repository for simulation / local development.
 * Re-reads the file on every operation and writes atomically (temp file + rename),
 * with a process-wide lock so concurrent requests never interleave.
 * Survives app restarts. (On Vercel use Supabase instead — the filesystem there is temporary.)
 */
const LOCK_KEY = Symbol.for("glowleaf.fileStoreLock");
type G = typeof globalThis & { [LOCK_KEY]?: Promise<unknown> };

export class FileRepository extends MemoryRepository {
  constructor(private readonly file: string) {
    super();
  }

  protected override async tx<T>(fn: (d: StoreData) => T, mutates: boolean): Promise<T> {
    const g = globalThis as G;
    const prev = g[LOCK_KEY] ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((res) => (release = res));
    g[LOCK_KEY] = prev.then(() => mine);
    await prev.catch(() => undefined);
    try {
      this.data = this.load();
      const out = fn(this.data);
      if (mutates) this.persist();
      return out;
    } finally {
      release();
    }
  }

  override async healthCheck() {
    try {
      await this.tx(() => undefined, false);
      return { ok: true, detail: `local file (${path.basename(this.file)})` };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  }

  private load(): StoreData {
    if (!existsSync(this.file)) return emptyData();
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as Partial<StoreData>;
      return { ...emptyData(), ...parsed };
    } catch {
      // Corrupted file: keep a copy for inspection and start clean rather than crash.
      renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      return emptyData();
    }
  }

  private persist() {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    renameSync(tmp, this.file);
  }
}
