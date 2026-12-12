/** English texts under their Czech originals (i18n.ts). One file per part of the app in i18n/en/. */
import { CORE } from "./en/core.ts";
import { DETAIL } from "./en/detail.ts";
import { IDEAS } from "./en/ideas.ts";
import { MESSAGES } from "./en/messages.ts";
import { NUMBERS } from "./en/numbers.ts";
import { PERMITS } from "./en/permits.ts";
import { SERVER } from "./en/server.ts";
import { SHELL } from "./en/shell.ts";

export const PARTS = { SERVER, NUMBERS, IDEAS, MESSAGES, DETAIL, SHELL, CORE, PERMITS };
export const EN: Record<string, string> = Object.assign({}, ...Object.values(PARTS));
