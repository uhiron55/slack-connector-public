import { existsSync, readdirSync } from "node:fs";
import { EXIT_CONFIG, NAME_PATTERN } from "./botenv.js";

// bots/<名前>.env がある bot の一覧。無ければ空 (= 従来どおり .env だけの1本を動かす)
export function discoverBots(botsDir: string): string[] {
  if (!existsSync(botsDir)) return [];
  return readdirSync(botsDir)
    .filter((f) => f.endsWith(".env") && NAME_PATTERN.test(f.slice(0, -4)))
    .map((f) => f.slice(0, -4))
    .sort();
}

export const MIN_DELAY_MS = 1000;
export const MAX_DELAY_MS = 60_000;
export const STABLE_MS = 60_000; // これ以上動いてから落ちたら連続失敗とみなさない

export function nextDelay(failures: number): number {
  return Math.min(MAX_DELAY_MS, MIN_DELAY_MS * 2 ** Math.max(0, failures - 1));
}

export interface ChildLike {
  on(event: "exit", cb: (code: number | null, signal: string | null) => void): unknown;
  kill(): unknown;
}

export interface Target {
  label: string;
  args: string[]; // dist/bridge.js に渡す引数
}

export interface SupervisorDeps {
  spawn: (t: Target) => ChildLike;
  setTimer: (cb: () => void, ms: number) => unknown;
  clearTimer: (h: unknown) => void;
  now: () => number;
  log: (msg: string) => void;
  onAllGaveUp?: () => void;
}

interface State {
  target: Target;
  child?: ChildLike;
  failures: number;
  startedAt: number;
  timer?: unknown;
  gaveUp: boolean;
}

// 落ちた子プロセスを待ち時間を延ばしながら再起動する。設定エラー (EXIT_CONFIG) は再起動しない
export class Supervisor {
  private states: State[];
  private stopping = false;
  constructor(targets: Target[], private d: SupervisorDeps) {
    this.states = targets.map((target) => ({ target, failures: 0, startedAt: 0, gaveUp: false }));
  }
  start(): void {
    for (const s of this.states) this.launch(s);
  }
  private launch(s: State): void {
    s.timer = undefined;
    s.startedAt = this.d.now();
    this.d.log(`[${s.target.label}] 起動`);
    const child = this.d.spawn(s.target);
    s.child = child;
    child.on("exit", (code, signal) => {
      s.child = undefined;
      if (this.stopping) return;
      if (code === EXIT_CONFIG) {
        s.gaveUp = true;
        this.d.log(`[${s.target.label}] 設定エラーで終了 (code ${code})。再起動しません。上のメッセージを確認してください`);
        if (this.allGaveUp()) this.d.onAllGaveUp?.();
        return;
      }
      s.failures = this.d.now() - s.startedAt >= STABLE_MS ? 1 : s.failures + 1;
      const delay = nextDelay(s.failures);
      this.d.log(`[${s.target.label}] 終了 (code ${code ?? signal})。${Math.round(delay / 1000)} 秒後に再起動します`);
      s.timer = this.d.setTimer(() => this.launch(s), delay);
    });
  }
  stop(): void {
    this.stopping = true;
    for (const s of this.states) {
      if (s.timer !== undefined) this.d.clearTimer(s.timer);
      s.child?.kill();
    }
  }
  // 全員が設定エラーで諦めたら true (監視役自体も終了してよい)
  allGaveUp(): boolean {
    return this.states.length > 0 && this.states.every((s) => s.gaveUp);
  }
}
