import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export class LockError extends Error {}

export function lockDir(): string {
  return join(tmpdir(), "slack-connector-locks");
}

// トークンそのものはファイル名にも中身にも残さず、ハッシュだけを使う
export function lockName(kind: string, key: string): string {
  return `${kind}-${createHash("sha256").update(key).digest("hex").slice(0, 16)}.lock`;
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface LockOptions {
  dir?: string;
  pid?: number;
  isAlive?: (pid: number) => boolean;
}

// 排他ロックを取る。既に生きているプロセスが持っていれば LockError。死んだプロセスのロックは奪う。
// 戻り値の関数でロックを解放する (自分のロックのときだけ消す)
export function acquireLock(kind: string, key: string, label: string, o: LockOptions = {}): () => void {
  const dir = o.dir ?? lockDir();
  const pid = o.pid ?? process.pid;
  const alive = o.isAlive ?? pidAlive;
  const file = join(dir, lockName(kind, key));
  mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync(file, JSON.stringify({ pid, label, at: new Date().toISOString() }), { flag: "wx" });
      return () => {
        try {
          if (JSON.parse(readFileSync(file, "utf8")).pid === pid) rmSync(file, { force: true });
        } catch {
          /* 既に無い */
        }
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    let holder: { pid?: number; label?: string } = {};
    try {
      holder = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      /* 壊れている/消えた → 取り直す */
    }
    if (typeof holder.pid === "number" && holder.pid !== pid && alive(holder.pid)) {
      throw new LockError(`${label} は既に起動しています (pid ${holder.pid}${holder.label ? `, ${holder.label}` : ""})。二重起動は行いません`);
    }
    rmSync(file, { force: true }); // 持ち主が死んでいる (stale)
  }
  throw new LockError(`${label} のロックを取得できませんでした`);
}
