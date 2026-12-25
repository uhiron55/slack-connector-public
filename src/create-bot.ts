import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { prepareIcon, type PreparedIcon } from "./icon.js";
import { botsDir, env, requireEnv } from "./config.js";
import { botEnvPath, validateBotName, writeEnvTemplate } from "./botenv.js";
import {
  addRecord,
  assertIconFile,
  buildManifest,
  buildUrls,
  parseArgs,
  renderDryRun,
  resolveIcon,
  updateEnvText,
} from "./create-bot-core.js";

const API = "https://slack.com/api/";
const USAGE = `使い方: npm run create-bot -- --name <表示名> [--description <説明>] [--icon <画像|SVG>] [--env-name <設定ファイル名>] [--icon-size <px>] [--dry-run] [--rotate]
トークンは環境変数 SLACK_CONFIG_TOKEN (任意で SLACK_CONFIG_REFRESH_TOKEN) か .env から読みます。
--env-name は bots/<名前>.env のファイル名 (既定は --name と同じ)。
--icon の既定値は環境変数 SLACK_BOT_ICON でも指定できます。`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(method: string, params: Record<string, string>): Promise<any> {
  const res = await fetch(API + method, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  return res.json();
}

async function setIcon(token: string, appId: string, icon: PreparedIcon): Promise<void> {
  const form = new FormData();
  form.set("token", token);
  form.set("app_id", appId);
  form.set("file", new Blob([new Uint8Array(icon.data)]), icon.filename);
  const res = await fetch(API + "apps.icon.set", { method: "POST", body: form });
  const r = (await res.json()) as { ok: boolean; error?: string };
  if (!r.ok) throw new Error(r.error ?? "unknown_error");
}

async function rotate(): Promise<string> {
  const r = await call("tooling.tokens.rotate", { refresh_token: requireEnv("SLACK_CONFIG_REFRESH_TOKEN") });
  if (!r.ok) throw new Error(`tooling.tokens.rotate 失敗: ${r.error}`);
  // 新しい refresh_token が発行され古いものは使えなくなるため、.env に書き戻す
  const file = ".env";
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  writeFileSync(file, updateEnvText(text, { SLACK_CONFIG_TOKEN: r.token, SLACK_CONFIG_REFRESH_TOKEN: r.refresh_token }));
  console.log("設定トークンを更新し .env に保存しました");
  return r.token as string;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return void console.log(USAGE);
  if (!args.name) throw new Error(`--name は必須です\n${USAGE}`);
  const botKey = validateBotName(args.bot ?? args.name); // API を呼ぶ前に検証
  const opts = { name: args.name, description: args.description };
  const icon = resolveIcon(args.icon, env("SLACK_BOT_ICON"));
  let prepared: PreparedIcon | undefined;
  if (icon) {
    assertIconFile(icon);
    prepared = await prepareIcon(icon, args.iconSize); // 範囲外は API 呼び出し前にエラー
    for (const w of prepared.warnings) console.warn(`警告: ${w}`);
  }
  if (args.dryRun) {
    const info = prepared && `${prepared.width}x${prepared.height}px${prepared.converted ? " PNG (SVG から変換)" : ""}`;
    return void console.log(renderDryRun(opts, icon, info));
  }

  const manifest = JSON.stringify(buildManifest(opts));
  let token = args.rotate ? await rotate() : requireEnv("SLACK_CONFIG_TOKEN");
  let r = await call("apps.manifest.create", { token, manifest });
  if (!r.ok && !args.rotate && ["token_expired", "invalid_auth"].includes(r.error) && env("SLACK_CONFIG_REFRESH_TOKEN")) {
    token = await rotate();
    r = await call("apps.manifest.create", { token, manifest });
  }
  if (!r.ok) throw new Error(`apps.manifest.create 失敗: ${r.error}${r.errors ? " " + JSON.stringify(r.errors) : ""}`);

  const appId = r.app_id as string;
  const file = "bots.json";
  const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const rec = { app_id: appId, name: args.name, created_at: new Date().toISOString(), env_file: `bots/${botKey}.env` };
  writeFileSync(file, JSON.stringify(addRecord(prev, rec), null, 2) + "\n");

  const urls = buildUrls(appId);
  console.log(`作成しました: ${args.name} (app_id: ${appId})`);
  console.log(`1. App-Level Token 発行 (connections:write): ${urls.appToken}`);
  if (prepared) {
    try {
      await setIcon(token, appId, prepared);
      console.log(`アイコンを設定しました: ${icon}`);
    } catch (e) {
      console.warn(`警告: アイコン設定に失敗しました (App 作成は成功): ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`2. ワークスペースへインストール (Bot Token 取得): ${urls.install}`);
  const tpl = writeEnvTemplate(botsDir, botKey);
  console.log(`トークンを入れるファイルは ${botEnvPath("bots", botKey)} です。`);
  console.log(tpl.created ? `中身の雛形 (値は空) を作りました: ${tpl.path}` : `既に存在するため上書きしませんでした: ${tpl.path}`);
  console.log(`起動: npm start -- --bot ${botKey}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
