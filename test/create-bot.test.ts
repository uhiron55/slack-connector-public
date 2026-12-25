import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addRecord, assertIconFile, resolveIcon, buildManifest, buildUrls, parseArgs, renderDryRun, updateEnvText } from "../src/create-bot-core.js";

describe("buildManifest", () => {
  it("Socket Mode・スコープ・イベントを含む", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m: any = buildManifest({ name: "テスト", description: "d" });
    assert.equal(m.display_information.name, "テスト");
    assert.equal(m.display_information.description, "d");
    assert.equal(m.features.bot_user.display_name, "テスト");
    assert.equal(m.settings.socket_mode_enabled, true);
    assert.deepEqual(m.settings.event_subscriptions.bot_events, ["app_mention"]);
    assert.ok(m.oauth_config.scopes.bot.includes("chat:write"));
  });
  it("名前が空・長すぎるとエラー", () => {
    assert.throws(() => buildManifest({ name: " " }));
    assert.throws(() => buildManifest({ name: "x".repeat(36) }));
  });
});

describe("buildUrls", () => {
  it("app_id から URL を組み立てる", () => {
    const u = buildUrls("A012ABCD0A0");
    assert.equal(u.appToken, "https://api.slack.com/apps/A012ABCD0A0/general");
    assert.equal(u.install, "https://api.slack.com/apps/A012ABCD0A0/install-on-team");
  });
  it("不正な app_id は拒否", () => assert.throws(() => buildUrls("../x")));
});

describe("parseArgs / dry-run", () => {
  it("引数を解釈し、トークン引数は拒否する", () => {
    const a = parseArgs(["--name", "bot", "--dry-run"]);
    assert.equal(a.name, "bot");
    assert.equal(a.dryRun, true);
    assert.throws(() => parseArgs(["--token", "xoxe"]));
    assert.throws(() => parseArgs(["--name"]));
  });
  it("dry-run は manifest と URL 形式を出す", () => {
    const s = renderDryRun({ name: "bot" });
    assert.match(s, /socket_mode_enabled/);
    assert.match(s, /apps\/<app_id>\/general/);
    assert.match(s, /apps\/<app_id>\/install-on-team/);
  });
});

describe("records / env", () => {
  it("bots.json に追記する", () => {
    const r = addRecord([{ app_id: "A1", name: "a", created_at: "t" }], { app_id: "A2", name: "b", created_at: "t" });
    assert.equal(r.length, 2);
    assert.equal(addRecord(undefined, { app_id: "A", name: "n", created_at: "t" }).length, 1);
  });
  it("updateEnvText は置換と追記を行う", () => {
    assert.equal(updateEnvText("A=1\nB=2\n", { A: "x", C: "3" }), "A=x\nB=2\nC=3\n");
  });
});

describe("icon", () => {
  it("--icon が SLACK_BOT_ICON より優先される", () => {
    assert.equal(resolveIcon("a.png", "b.png"), "a.png");
    assert.equal(resolveIcon(undefined, "b.png"), "b.png");
    assert.equal(resolveIcon(" ", ""), undefined);
    assert.equal(parseArgs(["--name", "x", "--icon", "i.png"]).icon, "i.png");
  });
  it("存在しない/ディレクトリは拒否、存在するファイルは通る", () => {
    assert.throws(() => assertIconFile("no-such-file.png"), /見つかりません/);
    assert.throws(() => assertIconFile("test"), /ファイルではありません/);
    assert.doesNotThrow(() => assertIconFile("package.json"));
  });
  it("dry-run にアイコン確認が表示される", () => {
    assert.match(renderDryRun({ name: "b" }, "i.png"), /アイコン画像を確認しました.*i\.png/);
    assert.doesNotMatch(renderDryRun({ name: "b" }), /アイコン/);
  });
});
