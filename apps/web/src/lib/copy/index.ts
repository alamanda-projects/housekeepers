import id from "./id";
import en from "./en";

export type Locale = "id" | "en";

export const copy = { id, en } as const;

export function getCopy(locale: Locale) {
  return copy[locale];
}
