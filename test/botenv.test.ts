import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultChatMap, envTemplate, loadEnvFiles, parseBotName, validateBotName, writeEnvTemplate } from "../src/botenv.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "botenv-"));
  mkdirSync(join(dir, "bots"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const load = (argv: string[], environ: NodeJS.ProcessEnv = {}) => {
  const r = loadEnvFiles({ argv, environ, commonEnvFiles: [join(dir, ".env")], botsDir: join(dir, "bots") });
  return { ...r, environ };
};

describe("parseBotName", () => {
  it("--bot / --bot= / SLACK_BOT_NAME / なし", () => {
    assert.equal(parseBotName(["--bot", "qwe"], {}), "qwe");
    assert.equal(parseBotName(["--bot=qwe"], {}), "qwe");
    assert.equal(parseBotName([], { SLACK_BOT_NAME: "env" }), "env");
    assert.equal(parseBotName(["--bot", "arg"], { SLACK_BOT_NAME: "env" }), "arg");
    assert.equal(parseBotName([], {}), undefined);
  });
  it("不正な名前・値なしはエラー", () => {
    assert.throws(() => parseBotName(["--bot"], {}));
    assert.throws(() => validateBotName("../x"));
    assert.throws(() => validateBotName("a/b"));
    assert.throws(() => validateBotName(".hidden"));
    assert.equal(validateBotName("テスト-1"), "テスト-1");
  });
});

describe("loadEnvFiles", () => {
  it("bot ファイルが共通 .env を上書きし、共通のみの値は残る", () => {
    writeFileSync(join(dir, ".env"), "A=common\nB=common\n");
    writeFileSync(join(dir, "bots", "qwe.env"), "B=bot\nC=bot\n");
    const { environ, bot } = load(["--bot", "qwe"]);
    assert.equal(bot, "qwe");
    assert.deepEqual({ A: environ.A, B: environ.B, C: environ.C }, { A: "common", B: "bot", C: "bot" });
  });
  it("起動時の環境変数が最優先", () => {
    writeFileSync(join(dir, ".env"), "A=common\n");
    writeFileSync(join(dir, "bots", "qwe.env"), "A=bot\n");
    assert.equal(load(["--bot", "qwe"], { A: "proc" }).environ.A, "proc");
  });
  it("--bot なしは従来どおり .env だけ (bots/ は読まない)", () => {
    writeFileSync(join(dir, ".env"), "A=common\n");
    writeFileSync(join(dir, "bots", "qwe.env"), "A=bot\n");
    const { environ, bot } = load([]);
    assert.equal(bot, undefined);
    assert.equal(environ.A, "common");
  });
  it(".env が無くても動く / bot ファイルが無ければエラー", () => {
    writeFileSync(join(dir, "bots", "qwe.env"), "C=bot\n");
    assert.equal(load(["--bot", "qwe"]).environ.C, "bot");
    assert.throws(() => load(["--bot", "nothing"]), /nothing\.env/);
  });
  it("SLACK_BOT_NAME でも読み分けられる", () => {
    writeFileSync(join(dir, "bots", "qwe.env"), "C=bot\n");
    assert.equal(load([], { SLACK_BOT_NAME: "qwe" }).environ.C, "bot");
  });
});

describe("雛形", () => {
  it("値は空で、トークンらしい値を含まない", () => {
    const t = envTemplate("qwe");
    assert.match(t, /^SLACK_BOT_TOKEN=$/m);
    assert.match(t, /^SLACK_APP_TOKEN=$/m);
    assert.doesNotMatch(t, /xox[bp]-[A-Za-z0-9]|xapp-[A-Za-z0-9]/);
  });
  it("作成し、既存ファイルは上書きしない", () => {
    const r1 = writeEnvTemplate(join(dir, "bots"), "qwe");
    assert.equal(r1.created, true);
    writeFileSync(r1.path, "SLACK_BOT_TOKEN=keep\n");
    const r2 = writeEnvTemplate(join(dir, "bots"), "qwe");
    assert.equal(r2.created, false);
    assert.equal(readFileSync(r2.path, "utf8"), "SLACK_BOT_TOKEN=keep\n");
  });
  it("bots ディレクトリが無くても作る", () => {
    assert.equal(writeEnvTemplate(join(dir, "new", "bots"), "x").created, true);
  });
});

describe("既定の対応表", () => {
  it("bot ごとに分かれる", () => {
    assert.equal(defaultChatMap("qwe"), "orca-chats.qwe.json");
    assert.equal(defaultChatMap(undefined), "orca-chats.json");
  });
});

describe("create-bot の引数", () => {
  it("--env-name で設定ファイル名を指定できる (--bot はブリッジ用なので使わない)", async () => {
    const { parseArgs } = await import("../src/create-bot-core.js");
    assert.equal(parseArgs(["--name", "表示名", "--env-name", "qwe"]).bot, "qwe");
    assert.throws(() => parseArgs(["--name", "x", "--bot", "qwe"]));
  });
});
