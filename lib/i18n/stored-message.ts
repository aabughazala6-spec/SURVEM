/**
 * Stored display messages — SURVEM-PS-11 P-07 m2.
 *
 * A form error/notice held in component state must re-render in
 * the new language when the user switches locale with the form
 * open. Storing the already-translated string froze it in the old
 * language. Instead state holds a StoredMessage: a dictionary key
 * + params (params may themselves be dictionary keys, e.g. a field
 * label), a raw data-layer message (localized at render through
 * localizeMessage), or a list of those. Rendering always goes
 * through the current translator.
 */

import type { MessageKey } from "./en";
import { localizeMessage } from "./errors";
import type { TranslateFn } from "./index";

export type StoredParam =
  | string
  | number
  | { readonly messageKey: MessageKey };

export type StoredMessage =
  | {
      readonly kind: "key";
      readonly key: MessageKey;
      readonly params?: Record<string, StoredParam>;
    }
  | { readonly kind: "raw"; readonly text: string }
  | {
      readonly kind: "list";
      readonly items: readonly StoredMessage[];
      readonly joiner: string;
    };

/** Dictionary message, re-translated on every render/switch. */
export function keyMessage(
  key: MessageKey,
  params?: Record<string, StoredParam>,
): StoredMessage {
  return params === undefined
    ? { kind: "key", key }
    : { kind: "key", key, params };
}

/** Raw data-layer message, localized at render. */
export function rawMessage(text: string): StoredMessage {
  return { kind: "raw", text };
}

/** Several stored messages joined for display. */
export function listMessage(
  items: readonly StoredMessage[],
  joiner: string,
): StoredMessage {
  return { kind: "list", items, joiner };
}

/** Render through the current translator. */
export function renderStoredMessage(
  t: TranslateFn,
  message: StoredMessage,
): string {
  switch (message.kind) {
    case "key": {
      if (message.params === undefined) {
        return t(message.key);
      }
      const params: Record<string, string | number> = {};
      for (const [name, value] of Object.entries(message.params)) {
        params[name] =
          typeof value === "object" ? t(value.messageKey) : value;
      }
      return t(message.key, params);
    }
    case "raw":
      return localizeMessage(t, message.text);
    case "list":
      return message.items
        .map((item) => renderStoredMessage(t, item))
        .join(message.joiner);
  }
}
