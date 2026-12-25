import { statSync } from "node:fs";

export interface ManifestOptions {
  name: string;
  description?: string;
}

export const BOT_SCOPES = [
  "app_mentions:read",
  "chat:write",
  "reactions:write",
  "users:read",
  "users:read.email",
  "channels:history",
] as const;

export const BOT_EVENTS = ["app_mention"] as const;

// Slack の表示名上限は 35 文字、説明は 140 文字
export function buildManifest(opts: ManifestOptions): Record<string, unknown> {
  const name = opts.name.trim();
  if (!name) throw new Error("--name は必須です");
  if (name.length > 35) throw new Error("--name は35文字以内にしてください");
  const description = opts.description?.trim();
  if (description && description.length > 140) {
    throw new Error("--description は140文字以内にしてください");
  }
  return {
    display_information: { name, ...(description ? { description } : {}) },
    features: {
      bot_user: { display_name: name, always_online: false },
    },
    oauth_config: { scopes: { bot: [...BOT_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: [...BOT_EVENTS] },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

export function buildUrls(appId: string): { appToken: string; install: string } {
  if (!/^[A-Z0-9]+$/.test(appId)) throw new Error(`app_id の形式が不正です: ${appId}`);
  return {
    appToken: `https://api.slack.com/apps/${appId}/general`,
    install: `https://api.slack.com/apps/${appId}/install-on-team`,
  };
}

export interface CliArgs {
  name?: string;
  description?: string;
  dryRun: boolean;
  rotate: boolean;
  icon?: string;
  iconSize?: number;
  bot?: string;
  help: boolean;
}

export function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { dryRun: false, rotate: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = (): string => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${a} に値が必要です`);
      return v;
    };
    if (a === "--name") out.name = val();
    else if (a === "--description") out.description = val();
    else if (a === "--icon") out.icon = val();
    else if (a === "--env-name") out.bot = val();
    else if (a === "--icon-size") {
      const n = Number(val());
      if (!Number.isInteger(n)) throw new Error("--icon-size は整数で指定してください");
      out.iconSize = n;
    } else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--rotate") out.rotate = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`不明な引数: ${a} (トークンは環境変数 / .env で渡してください)`);
  }
  return out;
}

export interface BotRecord {
  app_id: string;
  name: string;
  created_at: string;
}

export function addRecord(list: unknown, rec: BotRecord): BotRecord[] {
  const arr = Array.isArray(list) ? (list as BotRecord[]) : [];
  return [...arr, rec];
}

export function renderDryRun(opts: ManifestOptions, icon?: string, iconInfo?: string): string {
  const urls = buildUrls("A0XXXXXXXXX");
  return [
    "[dry-run] API は呼びません。送信する manifest:",
    JSON.stringify(buildManifest(opts), null, 2),
    "",
    "[dry-run] 作成成功後に表示される URL の形式 (<app_id> は応答から取得):",
    `  App-Level Token 発行: ${urls.appToken.replace("A0XXXXXXXXX", "<app_id>")}`,
    `  ワークスペースへインストール: ${urls.install.replace("A0XXXXXXXXX", "<app_id>")}`,
    ...(icon ? ["", `[dry-run] アイコン画像を確認しました (API は呼びません): ${icon}${iconInfo ? ` → ${iconInfo}` : ""}`] : []),
  ].join("\n");
}

// .env の KEY=VALUE を置換 (無ければ追記)
export function updateEnvText(text: string, updates: Record<string, string>): string {
  let out = text;
  for (const [k, v] of Object.entries(updates)) {
    const re = new RegExp(`^${k}=.*$`, "m");
    if (re.test(out)) {
      out = out.replace(re, () => `${k}=${v}`);
    } else {
      out = `${out}${out && !out.endsWith("\n") ? "\n" : ""}${k}=${v}\n`;
    }
  }
  return out;
}

// --icon が優先、無ければ SLACK_BOT_ICON。どちらも無ければ undefined
export function resolveIcon(arg: string | undefined, envValue: string | undefined): string | undefined {
  return arg?.trim() || envValue?.trim() || undefined;
}

// 画像ファイルが存在する通常ファイルか確認する。問題があれば Error
export function assertIconFile(path: string): void {
  let st;
  try {
    st = statSync(path);
  } catch {
    throw new Error(`アイコン画像が見つかりません: ${path}`);
  }
  if (!st.isFile()) throw new Error(`アイコン画像がファイルではありません: ${path}`);
}
