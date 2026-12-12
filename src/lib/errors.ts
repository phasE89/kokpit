/** Errors with a Czech message for people and a code for machines (API JSON, server actions). */
import { t } from "./i18n.ts";
export class KokpitError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const bad = (code: string, message: string, details?: unknown) => new KokpitError(400, code, message, details);
export const conflict = (code: string, message: string, details?: unknown) => new KokpitError(409, code, message, details);
export const notFound = (message = t("Taková položka tu není.")) => new KokpitError(404, "not_found", message);
