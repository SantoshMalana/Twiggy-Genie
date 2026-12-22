import { z } from "zod";
import { database, type Db } from "../db/client";
import { logEvent } from "../log";
import { verifyToken, type TokenKind } from "../services/accounts";
import type { Ctx } from "../services/context";
import { Refusal, REFUSAL_STATUS } from "../services/refusal";

export const LOGIN_COOKIE = "twiggy_login";

type Params = Record<string, string>;
type NextArgs = { params: Promise<Params> };

/** Wraps a route that anyone may call, such as sign up. */
export function publicRoute(
  name: string,
  run: (db: Db, request: Request, params: Params) => Promise<unknown>,
) {
  return async (request: Request, args: NextArgs): Promise<Response> => {
    const started = Date.now();
    let response: Response;
    let result = "OK";
    try {
      const output = await run(database(), request, await args.params);
      response = output instanceof Response ? output : Response.json(output);
    } catch (error) {
      const refusal = asRefusal(error);
      result = refusal?.code ?? "CRASH";
      // A crash is our bug. Log the details, but never show them to the client.
      if (!refusal) console.error(error);
      response = refusal
        ? Response.json(refusal.toJSON(), { status: REFUSAL_STATUS[refusal.code] })
        : Response.json(
            { ok: false, code: "SERVER_ERROR", message: "Something went wrong on our side." },
            { status: 500 },
          );
    }
    logEvent({ kind: "http", name, result, ms: Date.now() - started });
    return response;
  };
}

/** Wraps a route that needs a user. The user id comes from the token and nowhere else. */
export function userRoute(
  name: string,
  run: (ctx: Ctx, request: Request, params: Params) => Promise<unknown>,
) {
  return publicRoute(name, async (db, request, params) => {
    const now = new Date();
    const owner = await authenticate(db, request, now);
    if (!owner) {
      throw new Refusal("NOT_LOGGED_IN", "You are not logged in.", "Log in and try again.");
    }
    return run({ db, userId: owner.userId, now }, request, params);
  });
}

/** Accepts the web app's cookie or an "Authorization: Bearer" header. */
async function authenticate(
  db: Db,
  request: Request,
  now: Date,
): Promise<{ userId: string; kind: TokenKind } | undefined> {
  const token = bearerToken(request) ?? loginCookie(request);
  return token ? verifyToken(db, token, now) : undefined;
}

export function bearerToken(request: Request): string | undefined {
  return /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
}

export function loginCookie(request: Request): string | undefined {
  const cookies = (request.headers.get("cookie") ?? "").split("; ");
  return cookies.find((cookie) => cookie.startsWith(`${LOGIN_COOKIE}=`))?.slice(LOGIN_COOKIE.length + 1);
}

/** HttpOnly keeps scripts from reading it. SameSite=Lax stops other sites from using it to post. */
export function setLoginCookie(response: Response, token: string, expires: Date): Response {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.headers.append(
    "set-cookie",
    `${LOGIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}${secure}`,
  );
  return response;
}

/** Reads a JSON body. An empty body counts as {}. */
export async function readJson<T extends z.ZodType>(request: Request, shape: T): Promise<z.output<T>> {
  const text = await request.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Refusal("INVALID_INPUT", "The body is not valid JSON.", "Send a JSON object.");
  }
  return shape.parse(body);
}

/** Reads ?max_price=300&avoid_allergens=milk,egg into the same shape the MCP tool uses. */
export function readQuery<T extends z.ZodType>(request: Request, shape: T): z.output<T> {
  const values: Record<string, unknown> = {};
  for (const [key, value] of new URL(request.url).searchParams) {
    if (value === "") continue;
    if (key === "avoid_allergens") values[key] = value.split(",");
    else if (key !== "query" && key !== "cuisine" && !Number.isNaN(Number(value))) values[key] = Number(value);
    else values[key] = value;
  }
  return shape.parse(values);
}

function asRefusal(error: unknown): Refusal | undefined {
  if (error instanceof Refusal) return error;
  if (error instanceof z.ZodError) {
    const [issue] = error.issues;
    const field = issue!.path.join(".") || "input";
    return new Refusal("INVALID_INPUT", `${field}: ${issue!.message}`, "Fix this field and try again.");
  }
  return undefined;
}
