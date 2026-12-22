/// <reference lib="webworker" />

import type { KmlWorkerRequest, KmlWorkerResponse } from "../lib/kml-client-convert-core";
import { buildClientConvertRequestFromKmlText } from "../lib/kml-client-convert-core";

import type { ClientConvertRequestBody, KmzVisualPayload } from "../lib/convert";
import { extractKmzForConversion } from "../lib/kmz-client-extract";

declare const self: DedicatedWorkerGlobalScope;

function normalizeWorkerError(error: unknown): string {
  if (error instanceof Error) {
    const message = (error.message || "").trim();
    if (message && message !== "[object Object]") {
      return message;
    }
    const cause = (error as Error & { cause?: unknown }).cause;
    const causeMessage = normalizeWorkerError(cause);
    if (causeMessage) {
      return causeMessage;
    }
  }

  if (typeof error === "string") {
    const message = error.trim();
    if (message && message !== "[object Object]") {
      return message;
    }
    return "";
  }

  if (error && typeof error === "object") {
    const obj = error as Record<string, unknown>;
    const nested = normalizeWorkerError(obj.detail ?? obj.message ?? obj.error ?? obj.cause);
    if (nested) {
      return nested;
    }
    try {
      const serialized = JSON.stringify(obj);
      if (serialized && serialized !== "[object Object]") {
        return serialized;
      }
    } catch {
      return "";
    }
  }

  if (typeof error === "number" || typeof error === "boolean") {
    return String(error);
  }
  return "";
}

function hasKmzVisualData(visual: KmzVisualPayload): boolean {
  const overlayCount = Array.isArray(visual.ground_overlays) ? visual.ground_overlays.length : 0;
  const markerCount = Array.isArray(visual.point_markers) ? visual.point_markers.length : 0;
  return overlayCount > 0 || markerCount > 0;
}

function attachSourceMetadata(
  parsed: ClientConvertRequestBody,
  sourceFormat: "kmz" | "kml",
  sourceHash: string,
  visual?: KmzVisualPayload,
): ClientConvertRequestBody {
  const nextPayload = {
    ...(parsed.map_payload || {}),
    source_format: sourceFormat,
  } as ClientConvertRequestBody["map_payload"];

  if (sourceFormat === "kmz" && visual && hasKmzVisualData(visual)) {
    nextPayload.kmz_visual = visual;
  }

  return {
    ...parsed,
    map_payload: nextPayload,
    source_hash: sourceHash,
  };
}

async function computeSha256Hex(text: string): Promise<string> {
  if (!self.crypto?.subtle) {
    return "";
  }
  const encoded = new TextEncoder().encode(text);
  const digest = await self.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

self.onmessage = async (event: MessageEvent<KmlWorkerRequest>) => {
  const message = event.data;
  if (!message || message.type !== "parse") {
    return;
  }

  try {
    const kmz = message.filename.toLowerCase().endsWith(".kmz");
    self.postMessage({ type: "progress", message: kmz ? "KMZ 압축을 푸는 중입니다." : "KML을 읽는 중입니다." });
    const extracted = kmz ? await extractKmzForConversion(message.file) : null;
    const text = extracted?.kmlText ?? await message.file.text();
    const hash = await computeSha256Hex(text);
    self.postMessage({ type: "progress", message: "지도 좌표를 변환하는 중입니다." });
    const parsed = buildClientConvertRequestFromKmlText(text, message.filename);
    const payload = attachSourceMetadata(parsed, kmz ? "kmz" : "kml", hash, extracted?.visual);
    const response: KmlWorkerResponse = {
      type: "success",
      payload,
    };
    self.postMessage(response);
  } catch (error) {
    const response: KmlWorkerResponse = {
      type: "error",
      message: normalizeWorkerError(error) || "KML 변환에 실패했습니다.",
    };
    self.postMessage(response);
  }
};

export {};
