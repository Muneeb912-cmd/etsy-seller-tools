/** Parse a response body as JSON without throwing on empty / non-JSON bodies. */
export async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 300) };
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
}

/** Pull the most useful message out of an eBay- or Etsy-shaped error body. */
export function extractApiMessage(body: unknown): string {
  const b = asRecord(body);
  if (!b) return "";
  const errors = b.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = asRecord(errors[0]);
    const msg = first?.longMessage ?? first?.message;
    if (typeof msg === "string") return msg;
  }
  for (const key of ["error_description", "error", "message", "raw"]) {
    const v = b[key];
    if (typeof v === "string" && v) return v;
  }
  return "";
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function toNumber(v: unknown): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
