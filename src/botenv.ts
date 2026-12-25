import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "dotenv";

// bot 名はファイル名になるので、パス区切りや先頭ドットを禁止する
export const NAME_PATTERN = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;

export function validateBotName(name: string): string {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`bot 名 "${name}" は使えません (英数字・日本語・_ . - のみ、先頭は . や - 不可)`);
  }
  return name;
}

// --bot <名前> / --bot=<名前>、無ければ環境変数 SLACK_BOT_NAME。どちらも無ければ undefined (従来動作)
export function parseBotName(argv: string[], environ: NodeJS.ProcessEnv = process.env): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--bot") {
      const v = argv[i + 1];
      if (!v || v.startsWith("--")) throw new Error("--bot に bot 名が必要です");
      return validateBotName(v);
    }
    if (a.startsWith("--bot=")) return validateBotName(a.slice("--bot=".length));
  }
  const e = environ.SLACK_BOT_NAME?.trim();
  return e ? validateBotName(e) : undefined;
}

export function botEnvPath(botsDir: string, name: string): string {
  return join(botsDir, `${validateBotName(name)}.env`);
}

export function defaultChatMap(bot: string | undefined): string {
  return bot ? `orca-chats.${bot}.json` : "orca-chats.json";
}

export interface LoadOptions {
  argv: string[];
  environ: NodeJS.ProcessEnv;
  commonEnvFiles: string[]; // 先に見つかったものを使う
  botsDir: string;
}

// 設定エラー (再起動しても直らないので、監視役は再起動しない)
export const EXIT_CONFIG = 78;
export class ConfigError extends Error {}

// bot ごとに別の値を持つ設定。--bot のときは bots/<名前>.env か起動時の環境変数からだけ読み、共通 .env の値は使わない
// (空・欠けのときに、共通 .env にある別の bot のトークンで起動してしまうのを防ぐ)
export const BOT_SCOPED_KEYS = ["SLACK_BOT_TOKEN", "SLACK_APP_TOKEN", "ORCA_BOT_NAME", "ORCA_CHAT_MAP"] as const;

// 優先順位: 起動時の環境変数 > bots/<名前>.env > 共通 .env
// --bot が無ければ共通 .env だけ読む (従来どおり)
export function loadEnvFiles(o: LoadOptions): { bot?: string } {
  const bot = parseBotName(o.argv, o.environ);
  const merged: Record<string, string> = {};
  const common = o.commonEnvFiles.find((f) => existsSync(f));
  if (common) Object.assign(merged, parse(readFileSync(common)));
  if (bot) {
    for (const k of BOT_SCOPED_KEYS) delete merged[k];
    const file = botEnvPath(o.botsDir, bot);
    if (!existsSync(file)) {
      throw new ConfigError(`bot "${bot}" の設定ファイル ${file} がありません (create-bot で作成するか、手で作ってください)`);
    }
    Object.assign(merged, parse(readFileSync(file)));
  }
  for (const [k, v] of Object.entries(merged)) {
    if (o.environ[k] === undefined) o.environ[k] = v;
  }
  return { bot };
}

// トークンの値は書かない雛形
export function envTemplate(bot: string): string {
  return `# bot "${bot}" 用の設定。値を埋めてください (コミットされません)
# Bot User OAuth Token (xoxb-...)
SLACK_BOT_TOKEN=
# App-Level Token with connections:write (xapp-...)
SLACK_APP_TOKEN=
# 依頼先の Orca の bot 名 (空なら "${bot}")
ORCA_BOT_NAME=
# 会話の対応表 (空なら orca-chats.${bot}.json)
ORCA_CHAT_MAP=
`;
}

// 既存ファイルは上書きしない
export function writeEnvTemplate(botsDir: string, bot: string): { path: string; created: boolean } {
  const path = botEnvPath(botsDir, bot);
  if (existsSync(path)) return { path, created: false };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, envTemplate(bot), { flag: "wx" });
  return { path, created: true };
}
