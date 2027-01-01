import { approxTextWidth } from "./layout";

export type TextMeasurer = (text: string, fontSize: number, fontWeight?: number) => number;

/** Deterministic fallback used before the browser can measure real glyph widths. */
export const approxTextMeasurer: TextMeasurer = (text, fontSize) =>
  approxTextWidth(text, fontSize);

/** Measures rendered text with a canvas using the page's actual font stack. */
export function createCanvasTextMeasurer(): TextMeasurer | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return null;
  let family = "system-ui, sans-serif";
  try {
    const computed = getComputedStyle(document.body).fontFamily;
    if (computed) family = computed;
  } catch {
    // keep the default stack
  }
  const cache = new Map<string, number>();
  return (text, fontSize, fontWeight = 400) => {
    const key = `${fontWeight}|${fontSize}|${text}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    context.font = `${fontWeight} ${fontSize}px ${family}`;
    const width = context.measureText(text).width;
    cache.set(key, width);
    return width;
  };
}
