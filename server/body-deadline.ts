// LexeBot: changed from the original.
import { userError } from "./user-errors.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

export const BODY_DEADLINE_MS = 55_000;
/** Cap total body deadline so a huge Content-Length header can never overflow Node's 32-bit timer limit. */
const MAX_BODY_DEADLINE_MS = 30 * 60_000;
/** The slowest upload still let through: past this pace a large body is cut off, never held open. */
const MIN_BODY_BYTES_PER_SECOND = 128 * 1024;
const UNKNOWN_LENGTH_BYTES = 32 * 1024 * 1024;
const TIMED_OUT_BODY = JSON.stringify({ ...userError("serverError.request.bodyTimeout") });
const TIMED_OUT = `HTTP/1.1 408 Request Timeout\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(TIMED_OUT_BODY)}\r\n\r\n${TIMED_OUT_BODY}`;

/** Ends a request whose body has not all arrived in time, as Node's own `requestTimeout` does: a 408 written on the
 * socket, then the connection closed. A request without a body (a stream, a long poll) is never timed. */
export function holdBodyDeadline(req: IncomingMessage, res: ServerResponse, baseMs = BODY_DEADLINE_MS): void {
  const declared = Number(req.headers["content-length"] ?? 0);
  const chunked = req.headers["transfer-encoding"] !== undefined;
  if (req.complete || (!chunked && !(Number.isFinite(declared) && declared > 0))) return;
  const bytes = chunked ? UNKNOWN_LENGTH_BYTES : Math.min(declared, MAX_BODY_DEADLINE_MS * (MIN_BODY_BYTES_PER_SECOND / 1000));
  const waitMs = Math.min(MAX_BODY_DEADLINE_MS, Math.max(baseMs, baseMs + Math.ceil((bytes / MIN_BODY_BYTES_PER_SECOND) * 1000)));
  const timer = setTimeout(() => {
    if (req.complete) return;
    const socket = req.socket;
    if (!res.headersSent && socket.writable) socket.end(TIMED_OUT, () => socket.destroy());
    else socket.destroy();
  }, waitMs);
  timer.unref();
  req.once("end", () => clearTimeout(timer));
  req.once("close", () => clearTimeout(timer));
}
