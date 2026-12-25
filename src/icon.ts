import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import sharp from "sharp";

export const ICON_MIN = 512;
export const ICON_MAX = 2000;
export const DEFAULT_SVG_SIZE = 1024;

export interface PreparedIcon {
  data: Buffer;
  filename: string;
  width: number;
  height: number;
  converted: boolean;
  warnings: string[];
}

export function checkSize(size: number): void {
  if (!Number.isInteger(size) || size < ICON_MIN || size > ICON_MAX) {
    throw new Error(`アイコンのサイズは ${ICON_MIN}〜${ICON_MAX}px の整数にしてください: ${size}`);
  }
}

export function isSvg(path: string): boolean {
  return extname(path).toLowerCase() === ".svg";
}

// SVG は正方形 PNG に変換、PNG/JPG などはそのまま (サイズ範囲だけ検証)
export async function prepareIcon(path: string, svgSize = DEFAULT_SVG_SIZE): Promise<PreparedIcon> {
  checkSize(svgSize);
  const src = readFileSync(path);
  if (isSvg(path)) {
    // viewBox を保ったまま、出力サイズに合う密度でラスタライズしてから正方形に収める
    const meta = await sharp(src).metadata();
    const longest = Math.max(meta.width ?? 1, meta.height ?? 1);
    const density = Math.min(2400, Math.max(72, Math.ceil((72 * svgSize) / longest)));
    const data = await sharp(src, { density })
      .resize(svgSize, svgSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
    return {
      data,
      filename: basename(path).replace(/\.svg$/i, "") + ".png",
      width: svgSize,
      height: svgSize,
      converted: true,
      warnings: [],
    };
  }
  let meta;
  try {
    meta = await sharp(src).metadata();
  } catch {
    throw new Error(`画像として読み込めません: ${path}`);
  }
  const { width = 0, height = 0 } = meta;
  const inRange = (n: number) => n >= ICON_MIN && n <= ICON_MAX;
  if (!inRange(width) || !inRange(height)) {
    throw new Error(`アイコン画像は ${ICON_MIN}x${ICON_MIN}〜${ICON_MAX}x${ICON_MAX}px の範囲にしてください (実際: ${width}x${height})。SVG なら自動変換されます`);
  }
  const warnings = width !== height ? [`アイコンが正方形ではありません (${width}x${height})`] : [];
  return { data: src, filename: basename(path), width, height, converted: false, warnings };
}
