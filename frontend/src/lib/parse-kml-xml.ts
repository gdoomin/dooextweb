import { DOMParser } from "@xmldom/xmldom";

// Web Workers do not provide the browser DOMParser.
export function parseKmlXml(text: string): XMLDocument {
  if (/<!DOCTYPE/i.test(text)) throw new Error("DOCTYPE이 포함된 KML은 지원하지 않습니다.");
  try {
    const parser = new DOMParser({ onError(level) {
      if (level !== "warning") throw new Error("Invalid XML");
    } });
    return parser.parseFromString(text, "application/xml") as unknown as XMLDocument;
  } catch {
    throw new Error("KML XML 형식이 올바르지 않습니다.");
  }
}
