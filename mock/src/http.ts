/** Minimal router and response helpers for the mock's request handler. */
import type { ApiError } from '@embarjo/contracts';
import { ORIGIN } from '@embarjo/contracts';

export type Params = Record<string, string>;
export type RouteHandler = (req: Request, params: Params, url: URL) => Promise<Response> | Response;

interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: RouteHandler;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    description: string,
  ) {
    super(description);
  }
}

export const JSON_HEADERS = { 'content-type': 'application/json' };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function errorResponse(status: number, code: string, description: string): Response {
  const body: ApiError = { code, description };
  return json(body, status);
}

export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, handler: RouteHandler): void {
    const keys: string[] = [];
    const pattern = new RegExp(
      '^' +
        path.replace(/\{(\w+)\}/g, (_m, k: string) => {
          keys.push(k);
          return '([^/]+)';
        }) +
        '/?$',
    );
    this.routes.push({ method, pattern, keys, handler });
  }

  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // Local-request guard (NFR-11, contract §1), emulated so the contract tests hold on both.
    if (url.host !== new URL(ORIGIN).host) {
      return errorResponse(
        421,
        'MisdirectedRequest',
        `Host ${url.host} is not ${new URL(ORIGIN).host}`,
      );
    }
    // The browser drops a script-set Origin header, so the analyst client's mock transport
    // marks its requests with x-mock-origin instead (mock-only; see the mock README).
    const origin = req.headers.get('origin') ?? req.headers.get('x-mock-origin');
    if (req.method !== 'GET' && req.method !== 'HEAD' && origin !== null && origin !== ORIGIN) {
      return errorResponse(403, 'ForbiddenOrigin', `Origin ${origin} may not change state`);
    }
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.pattern.exec(url.pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      const params: Params = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)));
      try {
        return await r.handler(req, params, url);
      } catch (e) {
        if (e instanceof HttpError) return errorResponse(e.status, e.code, e.message);
        const msg = e instanceof Error ? e.message : String(e);
        return errorResponse(500, 'InternalError', msg);
      }
    }
    return pathMatched
      ? errorResponse(405, 'MethodNotAllowed', `${req.method} not allowed on ${url.pathname}`)
      : errorResponse(404, 'NotFound', `No resource at ${url.pathname}`);
  }
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, 'InvalidBody', 'Request body is not valid JSON');
  }
}
