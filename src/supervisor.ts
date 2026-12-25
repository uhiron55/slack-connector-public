// 複数 bot のブリッジをまとめて起動し、落ちたら再起動する監視役。
// config.js は読み込まない (共通 .env の値が子プロセスの環境に漏れないようにするため)。
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BOT_SCOPED_KEYS, EXIT_CONFIG } from "./botenv.js";
import { LockError, acquireLock } from "./lock.js";
import { Supervisor, discoverBots, type Target } from "./supervisor-core.js";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const bridgeJs = resolve(root, "dist", "bridge.js");

function main(): void {
  const bots = discoverBots(resolve(root, "bots"));
  // bots/<名前>.env が無ければ、従来どおり .env だけの1本 (--bot なし)
  const targets: Target[] = bots.length
    ? bots.map((b) => ({ label: b, args: ["--bot", b] }))
    : [{ label: ".env", args: [] }];

  // 監視役自体の二重起動も防ぐ
  const release = acquireLock("supervisor", root, "start:all");
  process.on("exit", release);

  // bot ごとの値は子に引き継がない (起動時の環境にあっても、bot の設定ファイルだけから読ませる)
  const childEnv = { ...process.env };
  for (const k of [...BOT_SCOPED_KEYS, "SLACK_BOT_NAME"]) delete childEnv[k];

  console.error(`監視を開始します: ${targets.map((t) => t.label).join(", ")}`);
  const sup = new Supervisor(targets, {
    spawn: (t) => {
      const child = spawn(process.execPath, [bridgeJs, ...t.args], { env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
      for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
        createInterface({ input: stream }).on("line", (l) => out.write(`[${t.label}] ${l}\n`));
      }
      return child;
    },
    setTimer: (cb, ms) => setTimeout(cb, ms),
    clearTimer: (h) => clearTimeout(h as NodeJS.Timeout),
    now: () => Date.now(),
    log: (m) => console.error(m),
    onAllGaveUp: () => process.exit(EXIT_CONFIG),
  });
  const shutdown = () => {
    sup.stop();
    setTimeout(() => process.exit(0), 500);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  sup.start();
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof LockError ? EXIT_CONFIG : 1);
}
