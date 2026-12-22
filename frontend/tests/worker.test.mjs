import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { buildSync } from "esbuild";
import JSZip from "jszip";

const xml = '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>한글 경로</name><LineString><coordinates>127,37 128,38</coordinates></LineString></Placemark></Document></kml>';
const bundle = buildSync({
  entryPoints: ["src/workers/kml-parse.worker.ts"], bundle: true, write: false, platform: "browser",
}).outputFiles[0].text;

async function parse(file) {
  const messages = [];
  const self = { setImmediate, clearImmediate, importScripts() {}, crypto, postMessage: msg => messages.push(msg) };
  vm.runInNewContext(bundle, { self, crypto, setImmediate, clearImmediate, setTimeout, clearTimeout, TextEncoder, TextDecoder, btoa, Uint8Array, ArrayBuffer, console });
  await self.onmessage({ data: { type: "parse", file, filename: file.name } });
  return messages.at(-1);
}

for (const ext of ["kml", "kmz"]) {
  test("worker converts Korean " + ext + " without browser DOM", async () => {
    const data = ext === "kml" ? xml : await new JSZip().file("doc.kml", xml).generateAsync({ type: "uint8array", compression: "DEFLATE" });
    const result = await parse(new File([data], "한글." + ext));
    assert.equal(result.type, "success", result.message);
    assert.equal(result.payload.results.length, 1);
    assert.equal(result.payload.project_name, "한글");
    assert.equal(result.payload.map_payload.source_format, ext);
  });
}

test("worker rejects malformed XML", async () => {
  const result = await parse(new File(["<kml><Document></kml>"], "bad.kml"));
  assert.equal(result.type, "error");
});

test("KMZ extraction enforces a cumulative byte budget", async () => {
  const archive = new JSZip().file("a", "abc").file("b", "1234");
  const code = buildSync({
    entryPoints: ["src/lib/kmz-client-extract.ts"], bundle: true, write: false, platform: "browser", globalName: "kmz",
  }).outputFiles[0].text;
  const context = { self: { setImmediate, clearImmediate }, setImmediate, clearImmediate, Uint8Array, ArrayBuffer };
  vm.runInNewContext(code, context);
  const budget = { remaining: 5 };
  await context.kmz.readEntry(archive.file("a"), budget);
  assert.equal(budget.remaining, 2);
  await assert.rejects(context.kmz.readEntry(archive.file("b"), budget), /압축 해제 용량/);
});
