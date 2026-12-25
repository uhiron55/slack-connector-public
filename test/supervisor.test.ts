import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT_CONFIG, loadEnvFiles } from "../src/botenv.js";
import { LockError, acquireLock } from "../src/lock.js";
import { MAX_DELAY_MS, STABLE_MS, Supervisor, discoverBots, nextDelay, type ChildLike, type Target } from "../src/supervisor-core.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sup-"));
  mkdirSync(join(dir, "bots"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("設定の混ざり防止", () => {
  const load = (argv: string[]) => {
    const environ: NodeJS.ProcessEnv = {};
    loadEnvFiles({ argv, environ, commonEnvFiles: [join(dir, ".env")], botsDir: join(dir, "bots") });
    return environ;
  };
  it("--bot では共通 .env の bot 固有キーを使わない (トークンが空/欠けでも他 bot の値で起動しない)", () => {
    writeFileSync(join(dir, ".env"), "SLACK_BOT_TOKEN=common-bot\nSLACK_APP_TOKEN=common-app\nORCA_BOT_NAME=common\nORCA_CHAT_MAP=c.json\nSHARED=ok\n");
    writeFileSync(join(dir, "bots", "a.env"), "SLACK_BOT_TOKEN=\n");
    const e = load(["--bot", "a"]);
    assert.equal(e.SLACK_BOT_TOKEN, "");
    assert.equal(e.SLACK_APP_TOKEN, undefined);
    assert.equal(e.ORCA_BOT_NAME, undefined);
    assert.equal(e.ORCA_CHAT_MAP, undefined);
    assert.equal(e.SHARED, "ok");
  });
  it("--bot なし (従来) は .env の bot 固有キーをそのまま使う", () => {
    writeFileSync(join(dir, ".env"), "SLACK_BOT_TOKEN=common-bot\n");
    assert.equal(load([]).SLACK_BOT_TOKEN, "common-bot");
  });
});

describe("二重起動の防止", () => {
  const opts = (pid: number, alive: number[]) => ({ dir: join(dir, "locks"), pid, isAlive: (p: number) => alive.includes(p) });
  it("同じキーは2本目が LockError、別キーは通る", () => {
    acquireLock("bridge", "same", "a", opts(1, [1]));
    assert.throws(() => acquireLock("bridge", "same", "b", opts(2, [1, 2])), LockError);
    acquireLock("bridge", "other", "c", opts(2, [1, 2]));
  });
  it("持ち主が死んでいれば奪える / 解放後は取れる", () => {
    acquireLock("bridge", "k", "a", opts(1, []));
    const rel = acquireLock("bridge", "k", "b", opts(2, [2]));
    rel();
    acquireLock("bridge", "k", "c", opts(3, [3]));
  });
  it("ロックにトークンの値を残さない", () => {
    acquireLock("bridge", "xapp-SECRET-VALUE", "a", opts(1, [1]));
    const f = join(dir, "locks", readdirSync(join(dir, "locks"))[0]);
    assert.doesNotMatch(f + readFileSync(f, "utf8"), /SECRET/);
  });
});

describe("discoverBots", () => {
  it("bots/*.env だけ拾う。無ければ空", () => {
    writeFileSync(join(dir, "bots", "b.env"), "");
    writeFileSync(join(dir, "bots", "a.env"), "");
    writeFileSync(join(dir, "bots", ".gitkeep"), "");
    writeFileSync(join(dir, "bots", "x.env.example"), "");
    assert.deepEqual(discoverBots(join(dir, "bots")), ["a", "b"]);
    assert.deepEqual(discoverBots(join(dir, "nothing")), []);
    rmSync(join(dir, "bots", "a.env"));
    rmSync(join(dir, "bots", "b.env"));
    assert.deepEqual(discoverBots(join(dir, "bots")), []);
  });
});

describe("Supervisor", () => {
  function setup(targets: Target[]) {
    let t = 0;
    const timers: { cb: () => void; ms: number }[] = [];
    const exits: Record<string, ((c: number | null) => void)[]> = {};
    const spawned: string[] = [];
    const killed: string[] = [];
    const sup = new Supervisor(targets, {
      spawn: (tg) => {
        spawned.push(tg.label);
        const child: ChildLike = {
          on: (_e, cb) => void (exits[tg.label] ??= []).push((c) => cb(c, null)),
          kill: () => void killed.push(tg.label),
        };
        return child;
      },
      setTimer: (cb, ms) => timers.push({ cb, ms }) - 1,
      clearTimer: () => {},
      now: () => t,
      log: () => {},
    });
    return { sup, timers, spawned, killed, exit: (l: string, c: number | null) => exits[l].at(-1)!(c), advance: (ms: number) => (t += ms) };
  }
  it("落ちたら待ってから再起動し、待ち時間は延びる", () => {
    const s = setup([{ label: "a", args: [] }]);
    s.sup.start();
    s.exit("a", 1);
    assert.equal(s.timers[0].ms, 1000);
    s.timers[0].cb();
    s.exit("a", 1);
    assert.equal(s.timers[1].ms, 2000);
    s.timers[1].cb();
    assert.deepEqual(s.spawned, ["a", "a", "a"]);
  });
  it("長く動いた後の失敗は連続失敗に数えない", () => {
    const s = setup([{ label: "a", args: [] }]);
    s.sup.start();
    s.exit("a", 1);
    s.timers[0].cb();
    s.advance(STABLE_MS);
    s.exit("a", 1);
    assert.equal(s.timers[1].ms, 1000);
  });
  it("設定エラー (78) は再起動しない。他の bot は動き続ける", () => {
    const s = setup([{ label: "a", args: [] }, { label: "b", args: [] }]);
    s.sup.start();
    s.exit("a", EXIT_CONFIG);
    assert.equal(s.timers.length, 0);
    assert.equal(s.sup.allGaveUp(), false);
    s.exit("b", EXIT_CONFIG);
    assert.equal(s.sup.allGaveUp(), true);
  });
  it("stop は子を止め、その後は再起動しない", () => {
    const s = setup([{ label: "a", args: [] }]);
    s.sup.start();
    s.sup.stop();
    s.exit("a", 0);
    assert.deepEqual(s.killed, ["a"]);
    assert.equal(s.timers.length, 0);
  });
  it("待ち時間には上限がある", () => {
    assert.equal(nextDelay(30), MAX_DELAY_MS);
  });
});

describe("Supervisor 終了通知", () => {
  it("全員が設定エラーなら onAllGaveUp を呼ぶ", () => {
    let called = 0;
    const cbs: ((c: number | null, s: string | null) => void)[] = [];
    const sup = new Supervisor([{ label: "a", args: [] }], {
      spawn: () => ({ on: (_e, cb) => void cbs.push(cb), kill: () => {} }),
      setTimer: () => 0,
      clearTimer: () => {},
      now: () => 0,
      log: () => {},
      onAllGaveUp: () => void called++,
    });
    sup.start();
    cbs[0](EXIT_CONFIG, null);
    assert.equal(called, 1);
  });
});
