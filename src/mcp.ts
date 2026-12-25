import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebClient } from "@slack/web-api";
import { z } from "zod";
import { isDryRun, requireEnv } from "./config.js";
import { slackFindUser, slackPost, type SlackLike } from "./slack-tools.js";

const dry = isDryRun();
// ドライラン時はトークン不要
const client = new WebClient(dry ? undefined : requireEnv("SLACK_BOT_TOKEN")) as unknown as SlackLike;

const server = new McpServer({ name: "slack-connector", version: "0.1.0" });
const asText = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v) }] });
const asError = (e: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }],
});

server.registerTool(
  "slack_post",
  {
    description: "Slack に投稿する。mention_users は本文先頭に <@ID> として付く。",
    inputSchema: {
      channel: z.string().describe("チャンネル ID"),
      thread_ts: z.string().optional().describe("スレッドの ts (返信する場合)"),
      text: z.string().describe("本文"),
      mention_users: z.array(z.string()).optional().describe("メンションするユーザー ID の配列"),
    },
  },
  async (args) => {
    try {
      return asText(await slackPost(client, args, dry));
    } catch (e) {
      return asError(e);
    }
  },
);

server.registerTool(
  "slack_find_user",
  {
    description: "名前やメールアドレスから Slack ユーザー ID を検索する。",
    inputSchema: { query: z.string().describe("名前 (部分一致) またはメールアドレス") },
  },
  async ({ query }) => {
    try {
      if (dry) return asText({ dry_run: true, query });
      return asText(await slackFindUser(client, query));
    } catch (e) {
      return asError(e);
    }
  },
);

await server.connect(new StdioServerTransport());
