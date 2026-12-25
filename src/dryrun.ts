// Slack に接続せず、サンプルの app_mention イベントを整形して出力する。
import { dryRunSender, handleEvent } from "./bridge-core.js";

await handleEvent(
  { channel: "C0123456789", ts: "1700000000.000100", user: "U0123456789", text: "<@UBOT> こんにちは、状況を教えて" },
  {
    botUserId: "UBOT",
    send: dryRunSender("local"),
    slack: {
      userName: async () => "taro",
      permalink: async (c, ts) => `https://example.slack.com/archives/${c}/p${ts.replace(".", "")}`,
    },
  },
);
