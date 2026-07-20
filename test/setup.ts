/** Global guard: nothing in this suite may reach the network.
 *
 * Every test that needs an HTTP response stubs fetch explicitly (see
 * helpers/http.ts). This replaces the default with a loud failure so a test
 * that forgets — or a code path that grows a new fetch — fails on the spot
 * instead of quietly depending on three unowned third-party endpoints and
 * going red months later for reasons unrelated to the change that broke it.
 *
 * vi.stubGlobal restores to THIS function, not to the real fetch, so the
 * guard survives vi.unstubAllGlobals(). */
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input.toString();
  throw new Error(
    `network access is disabled in tests — something tried to fetch ${url}. ` +
      `Stub it with makeFetchStub() from test/helpers/http.ts.`,
  );
}) as typeof fetch;
