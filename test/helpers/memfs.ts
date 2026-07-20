/** A node:fs replacement scoped to one directory prefix.
 *
 * The feed readers write their raw-response cache under `.data/` next to
 * the repo. A test that let those writes through would either clobber the
 * real cache or leave fixtures behind for the next run to "fall back" to —
 * which is precisely the cache-fallback path several of these tests are
 * trying to exercise deliberately. So reads and writes under the scope go
 * to an in-memory map and everything else (cheerio, vitest itself) hits the
 * real filesystem untouched. */
type Fs = typeof import("node:fs");

export function scopedFsMock(actual: Fs, files: Map<string, string>, scope = ".data") {
  const inScope = (p: unknown): boolean => String(p).includes(scope);

  const existsSync: Fs["existsSync"] = (p) =>
    inScope(p) ? files.has(String(p)) : actual.existsSync(p);

  const mkdirSync = ((p: never, o: never) =>
    inScope(p) ? undefined : actual.mkdirSync(p, o)) as Fs["mkdirSync"];

  const readFileSync = ((p: never, o: never) => {
    if (!inScope(p)) return actual.readFileSync(p, o);
    const body = files.get(String(p));
    if (body === undefined) {
      throw Object.assign(new Error(`ENOENT: ${String(p)}`), { code: "ENOENT" });
    }
    return body;
  }) as Fs["readFileSync"];

  const writeFileSync = ((p: never, data: never, o: never) => {
    if (inScope(p)) files.set(String(p), String(data));
    else actual.writeFileSync(p, data, o);
  }) as Fs["writeFileSync"];

  const overrides = { existsSync, mkdirSync, readFileSync, writeFileSync };
  return { ...actual, ...overrides, default: { ...actual, ...overrides } };
}
