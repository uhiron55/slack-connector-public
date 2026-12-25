import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { checkSize, isSvg, prepareIcon } from "../src/icon.js";
import { parseArgs } from "../src/create-bot-core.js";

const dir = mkdtempSync(join(tmpdir(), "icon-"));
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#08f"/></svg>`;
const write = (n: string, d: string | Buffer) => {
  const p = join(dir, n);
  writeFileSync(p, d);
  return p;
};
const raster = (w: number, h: number, fmt: "png" | "jpeg" = "png") =>
  sharp({ create: { width: w, height: h, channels: 3, background: "#f00" } })[fmt]().toBuffer();

describe("prepareIcon", () => {
  it("SVG は既定 1024px の正方形 PNG に変換", async () => {
    const r = await prepareIcon(write("a.svg", svg));
    assert.equal(r.converted, true);
    assert.equal(r.filename, "a.png");
    const m = await sharp(r.data).metadata();
    assert.deepEqual([m.format, m.width, m.height], ["png", 1024, 1024]);
  });
  it("サイズ指定と、非正方形 SVG の正方形化", async () => {
    const wide = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>`;
    const r = await prepareIcon(write("w.svg", wide), 600);
    const m = await sharp(r.data).metadata();
    assert.deepEqual([m.width, m.height], [600, 600]);
  });
  it("PNG/JPG は変換せずそのまま", async () => {
    const png = await raster(600, 600);
    const r = await prepareIcon(write("b.png", png));
    assert.equal(r.converted, false);
    assert.ok(r.data.equals(png));
    const jpg = await prepareIcon(write("c.jpg", await raster(700, 700, "jpeg")));
    assert.equal(jpg.converted, false);
    assert.equal(jpg.width, 700);
  });
  it("範囲外は分かりやすいエラー、非正方形は警告", async () => {
    await assert.rejects(prepareIcon(write("s.png", await raster(100, 100))), /512x512〜2000x2000px.*100x100/);
    await assert.rejects(prepareIcon(write("l.png", await raster(2001, 600))), /範囲/);
    const r = await prepareIcon(write("r.png", await raster(800, 600)));
    assert.equal(r.warnings.length, 1);
  });
  it("画像でないファイルは拒否", async () => {
    await assert.rejects(prepareIcon(write("x.png", "not an image")), /読み込めません/);
  });
});

describe("size / args", () => {
  it("checkSize は 512〜2000 のみ許可", () => {
    assert.doesNotThrow(() => checkSize(512));
    assert.doesNotThrow(() => checkSize(2000));
    assert.throws(() => checkSize(511));
    assert.throws(() => checkSize(2001));
  });
  it("--icon-size と isSvg", () => {
    assert.equal(parseArgs(["--name", "x", "--icon-size", "800"]).iconSize, 800);
    assert.throws(() => parseArgs(["--icon-size", "abc"]));
    assert.equal(isSvg("A.SVG"), true);
    assert.equal(isSvg("a.png"), false);
  });
});
