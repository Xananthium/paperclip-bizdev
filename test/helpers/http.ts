/** Deterministic replacement for global fetch.
 *
 * Every network call in this suite goes through here. Nothing in `test/`
 * is allowed to touch a live endpoint: the feeds these readers consume are
 * unowned third-party URLs with no SLA, so a test that hit them would fail
 * for reasons that have nothing to do with the code under test — the exact
 * flakiness the readers exist to detect. */
export interface StubResponse {
  status?: number;
  body: string;
  headers?: Record<string, string>;
}

export type StubHandler = (url: string, init?: RequestInit) => StubResponse | undefined;

export interface FetchStub {
  fetch: typeof fetch;
  /** Every URL requested, in order. Lets a test assert a fetch never happened. */
  calls: string[];
}

export function makeFetchStub(handler: StubHandler): FetchStub {
  const calls: string[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push(url);
    const stub = handler(url, init);
    if (!stub) {
      // An unrouted URL is a test bug, not a network condition — say so
      // rather than letting it look like an upstream outage.
      throw new Error(`test fetch stub: no route for ${url}`);
    }
    return new Response(stub.body, {
      status: stub.status ?? 200,
      headers: stub.headers,
    });
  };
  return { fetch: impl as unknown as typeof fetch, calls };
}
