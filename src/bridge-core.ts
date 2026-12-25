import { buildPayload, type BridgePayload, type SlackMessageEvent } from "./format.js";
import { buildBody, chatSubject } from "./orca-delivery.js";

/** Slack API のうちブリッジが使う部分 (テスト・ドライラン用に差し替え可能)。 */
export interface BridgeSlack {
  userName(userId: string): Promise<string>;
  permalink(channel: string, ts: string): Promise<string>;
  /** 受信の合図 (👀) を付ける */
  react?(channel: string, ts: string): Promise<void>;
  /** スレッドへ短い返信を投稿する */
  reply?(channel: string, thread_ts: string, text: string): Promise<void>;
}

export const UNDELIVERABLE_TEXT = "いま Orca に届けられません。しばらくしてからもう一度お試しください。";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function handleEvent(
  event: SlackMessageEvent,
  deps: {
    slack: BridgeSlack;
    send: (p: BridgePayload) => Promise<void>;
    botUserId?: string;
  },
): Promise<BridgePayload> {
  const uid = event.user;
  // 受信したらすぐ 👀。失敗しても処理は続ける
  const reacted = deps.slack.react?.(event.channel, event.ts).catch((e) => {
    console.error("リアクションに失敗:", errMsg(e));
  });
  const [userName, permalink] = await Promise.all([
    uid ? deps.slack.userName(uid).catch(() => uid) : Promise.resolve(""),
    deps.slack.permalink(event.channel, event.ts).catch(() => ""),
  ]);
  const payload = buildPayload(event, { userName, permalink, botUserId: deps.botUserId });
  try {
    await deps.send(payload);
  } catch (err) {
    console.error("Orca への配送に失敗:", errMsg(err));
    await deps.slack.reply?.(payload.channel, payload.thread_ts, UNDELIVERABLE_TEXT).catch((e) => {
      console.error("エラー返信に失敗:", errMsg(e));
    });
  }
  await reacted;
  return payload;
}

export function webhookSender(url: string): (p: BridgePayload) => Promise<void> {
  return async (p) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(p),
    });
    if (!res.ok) throw new Error(`Orca webhook が ${res.status} を返しました`);
  };
}

export function dryRunSender(delivery: "local" | "webhook" = "webhook"): (p: BridgePayload) => Promise<void> {
  return async (p) => {
    if (delivery === "local") {
      console.error(`[dry-run] orca orchestration send --chat new|<id> --subject "${chatSubject(p)}"\n${buildBody(p)}`);
    } else {
      console.error("[dry-run] POST ORCA_WEBHOOK_URL", JSON.stringify(p, null, 2));
    }
  };
}
