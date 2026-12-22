export type ApiEnvelope<T> = { success: true; data: T } | {
  success: false; error: { code: string; message: string; fields?: Record<string, string[] | undefined> };
};
export class ClientError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Record<string, string[] | undefined>) {
    super(message);
  }
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  const result = await response.json().catch(() => null) as ApiEnvelope<T> | null;
  if (result?.success && response.ok) return result.data;
  const error = result && !result.success ? result.error : null;
  throw new ClientError(response.status, error?.code ?? "REQUEST_FAILED", error?.message ?? "The server returned an unexpected response.", error?.fields);
}
export function post<T>(path: string, body: unknown, extraHeaders?: Record<string, string>) {
  return api<T>(path, {
    method: "POST", headers: { "content-type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}
export function shownError(error: unknown) {
  return error instanceof ClientError ? error.message : "Could not reach the server. Check your connection and try again.";
}
