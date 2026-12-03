import { ONLINE_LOGIN_METHODS, OnlineError, type OnlineLoginMethod } from "./OnlineProvider";

/** Renderer input for the source:* channels. Anything else is INVALID_INPUT before a provider sees it. */
export const MAX_QUERY_LENGTH = 200;
export const MAX_PAGE_LIMIT = 50;
export const MAX_PAGE_OFFSET = 5000;

const invalid = (what: string) => new OnlineError("INVALID_INPUT", `invalid ${what}`);

export function parseQuery(value: unknown): string {
  if (typeof value !== "string") throw invalid("query");
  const query = value.trim();
  const control = [...query].some(character => character.charCodeAt(0) < 0x20 || character.charCodeAt(0) === 0x7f);
  if (!query || query.length > MAX_QUERY_LENGTH || control) throw invalid("query");
  return query;
}

const clampInteger = (value: unknown, minimum: number, maximum: number, fallback: number) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, Math.floor(number))) : fallback;
};

/** limit 1..50 (default 30), offset 0..5000 (default 0); out-of-range values are clamped. */
export function parsePage(value: unknown, defaultLimit = 30): { limit: number; offset: number } {
  const page = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return {
    limit: clampInteger(page.limit, 1, MAX_PAGE_LIMIT, Math.min(MAX_PAGE_LIMIT, defaultLimit)),
    offset: clampInteger(page.offset, 0, MAX_PAGE_OFFSET, 0)
  };
}

/** Registry tickets are 32 hex characters. */
export function parseTicket(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/.test(value)) throw invalid("ticket");
  return value;
}

export function parseLoginMethod(value: unknown): OnlineLoginMethod {
  if (!(ONLINE_LOGIN_METHODS as readonly unknown[]).includes(value)) throw invalid("login method");
  return value as OnlineLoginMethod;
}

export function parseBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw invalid("switch");
  return value;
}
