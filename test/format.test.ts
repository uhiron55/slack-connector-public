import { describe, it } from "node:test";
import assert from "node:assert/strict";
const expect = (v: unknown) => ({
  toBe: (x: unknown) => assert.equal(v, x),
  toEqual: (x: unknown) => assert.deepEqual(v, x),
  toHaveLength: (n: number) => assert.equal((v as unknown[]).length, n),
});
import { applyMentions, buildPayload, cleanText } from "../src/format.js";
import { slackFindUser, slackPost, type SlackLike } from "../src/slack-tools.js";

describe("cleanText", () => {
  it("ボットへのメンションを除去して整形する", () => {
    expect(cleanText("<@UBOT>  hello   world ", "UBOT")).toBe("hello world");
    expect(cleanText("<@UBOT|bot> hi <@U2>", "UBOT")).toBe("hi <@U2>");
  });
  it("undefined は空文字", () => expect(cleanText(undefined)).toBe(""));
});

describe("buildPayload", () => {
  const base = { channel: "C1", ts: "1.1", user: "U1", text: "<@UBOT> hi" };
  it("thread_ts が無ければ ts を使う", () => {
    const p = buildPayload(base, { userName: "taro", permalink: "http://p", botUserId: "UBOT" });
    expect(p).toEqual({
      channel: "C1",
      thread_ts: "1.1",
      ts: "1.1",
      user: "U1",
      user_name: "taro",
      text: "hi",
      permalink: "http://p",
    });
  });
  it("thread_ts があればそれを使う", () => {
    const p = buildPayload({ ...base, thread_ts: "0.5" }, { userName: "t", permalink: "" });
    expect(p.thread_ts).toBe("0.5");
  });
});

describe("applyMentions", () => {
  it("先頭に <@ID> を付ける", () => {
    expect(applyMentions("確認お願いします", ["U1", "U2"])).toBe("<@U1> <@U2> 確認お願いします");
  });
  it("重複・不正 ID は除く", () => {
    expect(applyMentions("x", ["U1", "U1", "bad", "<@U3>"])).toBe("<@U1> x");
  });
  it("未指定ならそのまま", () => {
    expect(applyMentions("x")).toBe("x");
    expect(applyMentions("x", [])).toBe("x");
  });
});

describe("slack tools", () => {
  const mk = () => {
    const posted: Record<string, unknown>[] = [];
    const client: SlackLike = {
      chat: {
        postMessage: async (a) => {
          posted.push(a);
          return { ts: "9.9", channel: "C1" };
        },
      },
      users: {
        list: async () => ({
          members: [
            { id: "U1", name: "taro", profile: { real_name: "Taro Yamada" } },
            { id: "U2", name: "yamada2", deleted: true },
          ],
        }),
        lookupByEmail: async () => ({ user: { id: "U7", name: "hanako" } }),
      },
    };
    return { client, posted };
  };
  it("slack_post はメンション付き本文を投稿する", async () => {
    const { client, posted } = mk();
    await slackPost(client, { channel: "C1", thread_ts: "1.2", text: "hi", mention_users: ["U1"] });
    expect(posted[0]).toEqual({ channel: "C1", text: "<@U1> hi", thread_ts: "1.2" });
  });
  it("dry-run では投稿しない", async () => {
    const { client, posted } = mk();
    const r = await slackPost(client, { channel: "C1", text: "hi" }, true);
    expect(posted).toHaveLength(0);
  });
  it("find_user は名前・メールで引ける (削除済みは除外)", async () => {
    const { client } = mk();
    const r = await slackFindUser(client, "yamada");
    expect(r.map((u) => u.id)).toEqual(["U1"]);
    expect((await slackFindUser(client, "h@example.com"))[0].id).toBe("U7");
  });
});
