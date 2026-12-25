import bolt from "@slack/bolt";
import { botName, env, isDryRun, requireEnv } from "./config.js";
import { ConfigError, EXIT_CONFIG, defaultChatMap } from "./botenv.js";
import { LockError, acquireLock } from "./lock.js";
import { ChatMap, localSender, spawnRunner } from "./orca-delivery.js";
import type { BridgePayload } from "./format.js";
import { dryRunSender, handleEvent, webhookSender, type BridgeSlack } from "./bridge-core.js";
import type { SlackMessageEvent } from "./format.js";

async function main() {
  const dry = isDryRun();
  const botToken = requireEnv("SLACK_BOT_TOKEN");
  const appToken = requireEnv("SLACK_APP_TOKEN");
  // 同じ App Token のブリッジを2本立てない (Socket Mode で同じイベントが二重に届くのを防ぐ)
  const release = acquireLock("bridge", appToken, botName ? `bot ${botName}` : "bridge (.env)");
  process.on("exit", release);
  const app = new bolt.App({
    token: botToken,
    appToken,
    socketMode: true,
  });
  const delivery = env("ORCA_DELIVERY") ?? "local";
  if (delivery !== "local" && delivery !== "webhook") {
    throw new Error(`ORCA_DELIVERY は local か webhook にしてください (現在: ${delivery})`);
  }
  let send: (p: BridgePayload) => Promise<void>;
  if (dry) {
    send = dryRunSender(delivery);
  } else if (delivery === "webhook") {
    send = webhookSender(requireEnv("ORCA_WEBHOOK_URL"));
  } else {
    const chats = new ChatMap(env("ORCA_CHAT_MAP") ?? defaultChatMap(botName));
    await chats.load();
    send = localSender({
      run: spawnRunner(env("ORCA_CLI") ?? "orca"),
      chats,
      botName: env("ORCA_BOT_NAME") ?? botName ?? "nagoracl",
      sendType: env("ORCA_SEND_TYPE"),
    });
  }
  const botUserId = (await app.client.auth.test()).user_id;

  const slack: BridgeSlack = {
    async userName(id) {
      const r = await app.client.users.info({ user: id });
      return r.user?.profile?.display_name || r.user?.real_name || r.user?.name || id;
    },
    async permalink(channel, ts) {
      const r = await app.client.chat.getPermalink({ channel, message_ts: ts });
      return r.permalink ?? "";
    },
    async react(channel, ts) {
      await app.client.reactions.add({ channel, timestamp: ts, name: "eyes" });
    },
    async reply(channel, thread_ts, text) {
      await app.client.chat.postMessage({ channel, thread_ts, text });
    },
  };

  const onEvent = async (event: SlackMessageEvent) => {
    try {
      await handleEvent(event, { slack, send, botUserId });
    } catch (err) {
      console.error("イベント処理に失敗:", err);
    }
  };

  app.event("app_mention", async ({ event }) => onEvent(event as SlackMessageEvent));
  // DM (message.im)。ボット自身・編集などサブタイプ付きは無視する
  app.message(async ({ message }) => {
    const m = message as SlackMessageEvent & { channel_type?: string; subtype?: string; bot_id?: string };
    if (m.channel_type !== "im" || m.subtype || m.bot_id) return;
    await onEvent(m);
  });

  await app.start();
  console.error(`Slack bridge started (Socket Mode)${dry ? " [dry-run]" : ""} delivery=${delivery}${botName ? ` bot=${botName}` : ""}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof ConfigError || e instanceof LockError ? EXIT_CONFIG : 1);
});
