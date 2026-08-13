import { data, redirect } from "react-router";
import { z } from "zod";
import { safeRedirectTarget } from "./redirects";

export { safeRedirectTarget } from "./redirects";

const authUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  email: z.email(),
  image: z.string().nullable().optional(),
});

const sessionSchema = z.object({
  user: authUserSchema,
  session: z.object({ id: z.string().min(1) }).passthrough(),
});

export type AuthUser = z.infer<typeof authUserSchema>;

function authBaseUrl(): string {
  const raw = process.env.BETTER_AUTH_URL ?? "http://localhost:3005";
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    return url.href.replace(/\/$/, "");
  } catch {
    throw new Error("BETTER_AUTH_URL must be an absolute HTTP(S) URL.");
  }
}

function relayCookies(source: Headers): Headers {
  const headers = new Headers();
  for (const cookie of source.getSetCookie()) headers.append("Set-Cookie", cookie);
  headers.set("Cache-Control", "private, no-store");
  headers.set("Vary", "Cookie");
  return headers;
}

function destinationFor(request: Request): string {
  const url = new URL(request.url);
  return `${url.pathname}${url.search}`;
}

export async function getAuthSession(request: Request): Promise<{
  user: AuthUser | null;
  headers: Headers;
}> {
  let response: Response;
  try {
    response = await fetch(`${authBaseUrl()}/api/auth/get-session`, {
      headers: {
        accept: "application/json",
        cookie: request.headers.get("cookie") ?? "",
      },
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw data(
      { message: "Authentication is temporarily unavailable." },
      { status: 503 },
    );
  }

  const headers = relayCookies(response.headers);
  if (response.status === 401) {
    return { user: null, headers };
  }
  if (!response.ok) {
    throw data(
      { message: "Authentication is temporarily unavailable." },
      { status: 503, headers },
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw data(
      { message: "Authentication is temporarily unavailable." },
      { status: 503, headers },
    );
  }

  if (payload === null) {
    return { user: null, headers };
  }
  const parsed = sessionSchema.safeParse(payload);
  if (!parsed.success) {
    throw data(
      { message: "Authentication is temporarily unavailable." },
      { status: 503, headers },
    );
  }
  return { user: parsed.data.user, headers };
}

export async function getRequiredUser(request: Request): Promise<{
  user: AuthUser;
  headers: Headers;
}> {
  const session = await getAuthSession(request);
  if (!session.user) {
    throw redirect(
      `/auth?next=${encodeURIComponent(safeRedirectTarget(destinationFor(request)))}`,
      { headers: session.headers },
    );
  }
  return { user: session.user, headers: session.headers };
}

export async function requireUser(request: Request): Promise<AuthUser> {
  return (await getRequiredUser(request)).user;
}

export function requireSameOrigin(request: Request): void {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (site === "cross-site" || site === "same-site") {
    throw data({ message: "Cross-origin mutation rejected." }, { status: 403 });
  }
  if (origin && (origin === "null" || origin !== new URL(request.url).origin)) {
    throw data({ message: "Cross-origin mutation rejected." }, { status: 403 });
  }
}
