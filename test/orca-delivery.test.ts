import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatMap, buildBody, chatSubject, localSender, type Runner } from "../src/orca-delivery.js";
import { handleEvent, UNDELIVERABLE_TEXT } from "../src/bridge-core.js";
import type { BridgePayload } from "../src/format.js";

const payload = (over: Partial<BridgePayload> = {}): BridgePayload => ({
  channel: "C1",
  thread_ts: "1.1",
  ts: "1.1",
  user: "U1",
  user_name: "taro",
  text: "hi",
  permalink: "http://p",
  ...over,
});

/** orca CLI のモック。send のたびに新しい chat を作り、bot chats で返す。 */
function mockOrca(opts: { failSend?: (args: string[]) => boolean; closed?: Set<string> } = {}) {
  const calls: string[][] = [];
  const bodies: string[] = [];
  const chats: { id: string; title: string }[] = [{ id: "home", title: "Home" }];
  let n = 0;
  const run: Runner = async (args) => {
    calls.push(args);
    if (args[0] === "bot") {
      return { code: 0, stdout: JSON.stringify({ ok: true, result: { chats } }), stderr: "" };
    }
    const get = (f: string) => args[args.indexOf(f) + 1];
    bodies.push(readFileSync(get("--body-file"), "utf8")); // 一時ファイルは呼び出し中だけ存在する
    if (opts.failSend?.(args)) return { code: 1, stdout: "", stderr: "boom" };
    const chat = get("--chat");
    if (chat !== "new" && (opts.closed?.has(chat) || !chats.some((c) => c.id === chat))) {
      return { code: 1, stdout: "", stderr: "no chat" };
    }
    if (chat === "new") chats.push({ id: `chat-${++n}`, title: get("--subject") });
    return { code: 0, stdout: '{"ok":true,"result":{"messageId":"m"}}', stderr: "" };
  };
  return { run, calls, bodies, chats };
}
const sends = (calls: string[][]) => calls.filter((c) => c[0] === "orchestration");
const chatArg = (c: string[]) => c[c.indexOf("--chat") + 1];

describe("localSender", () => {
  it("新規スレッドは --chat new、同じスレッドの続きは --chat <id>", async () => {
    const m = mockOrca();
    const chats = new ChatMap();
    const send = localSender({ run: m.run, chats, botName: "bot1" });
    await send(payload());
    await send(payload({ ts: "2.2", text: "続き" }));
    await send(payload({ thread_ts: "9.9", ts: "9.9" })); // 別スレッド
    const s = sends(m.calls);
    assert.deepEqual(s.map(chatArg), ["new", "chat-1", "new"]);
    assert.ok(s[0].includes("bot:bot1"));
    assert.ok(s[0].includes("--body-file"));
  });

  it("対応表はファイルに保存され、再起動後も使える", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "sc-test-")), "chats.json");
    const m = mockOrca();
    await localSender({ run: m.run, chats: new ChatMap(path) })(payload());
    const reloaded = new ChatMap(path);
    await reloaded.load();
    await localSender({ run: m.run, chats: reloaded })(payload({ ts: "2.2" }));
    assert.deepEqual(sends(m.calls).map(chatArg), ["new", "chat-1"]);
  });

  it("会話が閉じていて失敗したら --chat new で作り直す", async () => {
    const m = mockOrca({ closed: new Set(["chat-1"]) });
    const chats = new ChatMap();
    const send = localSender({ run: m.run, chats });
    await send(payload());
    await send(payload({ ts: "2.2" }));
    await send(payload({ ts: "3.3" }));
    assert.deepEqual(sends(m.calls).map(chatArg), ["new", "chat-1", "new", "chat-2"]);
  });

  it("本文にシェルの特殊文字があっても引数に入らず、ファイル経由で安全に渡る", async () => {
    const evil = '"; rm -rf / ; $(whoami) `id` && echo pwned | cat > x\n<@U1> %PATH% \'';
    const m = mockOrca();
    await localSender({ run: m.run, chats: new ChatMap() })(payload({ text: evil, user_name: "a;b$(c)" }));
    const s = sends(m.calls)[0];
    assert.ok(!s.some((a) => a.includes("whoami")), "本文は引数に含まれない");
    assert.ok(m.bodies[0].includes(JSON.stringify(evil).slice(1, -1)));
    // 引数はすべて配列の要素であり、件名もそのまま 1 要素
    assert.equal(s[s.indexOf("--subject") + 1], 'Slack: a;b$(c) (C1 1.1)');
  });

  it("一時ファイルは終了後に削除される", async () => {
    const m = mockOrca();
    await localSender({ run: m.run, chats: new ChatMap() })(payload());
    const f = sends(m.calls)[0];
    assert.equal(existsSync(f[f.indexOf("--body-file") + 1]), false);
  });

  it("orca が失敗したらエラーを投げる / CLI が無ければ分かるメッセージ", async () => {
    const m = mockOrca({ failSend: () => true });
    await assert.rejects(localSender({ run: m.run, chats: new ChatMap() })(payload()), /boom/);
    const enoent: Runner = async () => {
      throw Object.assign(new Error("spawn orca ENOENT"), { code: "ENOENT" });
    };
    await assert.rejects(localSender({ run: enoent, chats: new ChatMap() })(payload()), /orca CLI が見つかりません/);
  });
});

describe("buildBody", () => {
  it("返事の指示・注意・JSON を含む", () => {
    const b = buildBody(payload());
    for (const s of ["slack_post", "mention_users", "U1", "C1", "他人の発言", "トークン", '"text": "hi"']) {
      assert.ok(b.includes(s), s);
    }
    assert.equal(chatSubject(payload()), "Slack: taro (C1 1.1)");
  });
});

describe("handleEvent", () => {
  const event = { channel: "C1", ts: "1.1", user: "U1", text: "<@B> hi" };
  const slack = (log: string[], over = {}) => ({
    userName: async () => "taro",
    permalink: async () => "http://p",
    react: async (c: string, t: string) => void log.push(`react ${c} ${t}`),
    reply: async (c: string, t: string, text: string) => void log.push(`reply ${c} ${t} ${text}`),
    ...over,
  });

  it("👀 を付けて配送する", async () => {
    const log: string[] = [];
    await handleEvent(event, { slack: slack(log), send: async () => void log.push("send"), botUserId: "B" });
    assert.ok(log.includes("react C1 1.1"));
    assert.ok(log.includes("send"));
  });

  it("リアクションに失敗しても配送は続く", async () => {
    const log: string[] = [];
    const s = slack(log, { react: async () => { throw new Error("missing_scope"); } });
    await handleEvent(event, { slack: s, send: async () => void log.push("send") });
    assert.deepEqual(log, ["send"]);
  });

  it("配送に失敗したらスレッドに「届けられません」と返す", async () => {
    const log: string[] = [];
    await handleEvent(event, {
      slack: slack(log),
      send: async () => { throw new Error("orca down"); },
    });
    assert.ok(log.includes(`reply C1 1.1 ${UNDELIVERABLE_TEXT}`));
  });
});
