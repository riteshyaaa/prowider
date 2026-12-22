import { z } from "zod";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Record<string, string[] | undefined>) {
    super(message);
  }
}
const headers = { "Cache-Control": "private, no-store, max-age=0" };
export function ok<T>(data: T, status = 200) {
  return Response.json({ success: true, data }, { status, headers });
}
export function fail(error: unknown) {
  if (error instanceof ApiError) return Response.json({
    success: false, error: { code: error.code, message: error.message, fields: error.fields },
  }, { status: error.status, headers });
  console.error("Request failed", error instanceof Error ? error.name : "Unknown error");
  return fail(new ApiError(500, "INTERNAL_ERROR", "Something went wrong. Try again."));
}

export function endpoint(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    try { return await handler(request); }
    catch (error) { return fail(error); }
  };
}

export async function readBody(request: Request, maxBytes = 8192): Promise<Uint8Array<ArrayBuffer>> {
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new ApiError(415, "UNSUPPORTED_TYPE", "Use application/json.");
  if (Number(request.headers.get("content-length")) > maxBytes) throw new ApiError(413, "BODY_TOO_LARGE", "Request body is too large.");
  const reader = request.body?.getReader();
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  if (reader) {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (offset + value.length > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new ApiError(413, "BODY_TOO_LARGE", "Request body is too large.");
        }
        bytes.set(value, offset);
        offset += value.length;
      }
    } finally { reader.releaseLock(); }
  }
  return bytes.subarray(0, offset);
}

export function parseBody<T>(bytes: Uint8Array, schema: z.ZodType<T>): T {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new ApiError(400, "INVALID_JSON", "Send a valid JSON body."); }
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, "VALIDATION_ERROR", "Check the submitted fields.", z.flattenError(result.error).fieldErrors);
  return result.data;
}
export async function json<T>(request: Request, schema: z.ZodType<T>) {
  return parseBody(await readBody(request), schema);
}
