/** Route-handler wrapper: resolves auth, catches thrown Responses (e.g. the
 * 401 from requireAuth) and unexpected errors. */
import { NextResponse } from "next/server";
import { requireAuth, type AuthContext } from "./session";

type Handler = (
  req: Request,
  auth: AuthContext,
  params: Record<string, string>,
) => Promise<Response>;

/** Like withAuth, but only the tenant owner may proceed. Members get 403.
 * Use on every mutation that changes tenant-wide state: outbound approval,
 * email connections, settings, integrations, OAuth flows. */
export function withOwner(handler: Handler) {
  return withAuth(async (req, auth, params) => {
    if (auth.role !== "owner") {
      return NextResponse.json({ error: "owner_required" }, { status: 403 });
    }
    return handler(req, auth, params);
  });
}

export function withAuth(handler: Handler) {
  return async (
    req: Request,
    ctx: { params: Promise<Record<string, string>> },
  ): Promise<Response> => {
    try {
      const auth = await requireAuth();
      const params = ctx?.params ? await ctx.params : {};
      return await handler(req, auth, params);
    } catch (err) {
      if (err instanceof Response) return err;
      console.error("[api] error:", err);
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
  };
}
