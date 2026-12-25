import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, loadEnvFiles } from "./botenv.js";

// リポジトリのルート (src/ または dist/ の1つ上)。bots/ はここを基準にするので、作業ディレクトリに依存しない
const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

// --bot <名前> (または SLACK_BOT_NAME) があれば bots/<名前>.env を共通 .env の上に重ねる。無ければ .env だけ (従来どおり)
export const botName: string | undefined = loadEnvFiles({
  argv: process.argv.slice(2),
  environ: process.env,
  commonEnvFiles: [resolve(process.cwd(), ".env"), resolve(root, ".env")],
  botsDir: resolve(root, "bots"),
}).bot;

export const botsDir = resolve(root, "bots");

export function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export function requireEnv(name: string): string {
  const v = env(name);
  if (!v) {
    throw new ConfigError(
      botName
        ? `${name} が bots/${botName}.env にありません (空か欠けています。共通 .env の値は bot ごとの設定には使いません)`
        : `環境変数 ${name} が設定されていません (.env を確認してください)`,
    );
  }
  return v;
}

export function isDryRun(): boolean {
  const v = env("DRY_RUN");
  return v === "1" || v === "true";
}
