import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dirname, "..", "scripts", "start-at-logon.ps1");
const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const powershell = join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "logon-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run() {
  return spawnSync(
    powershell,
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-NoPathRefresh", "-TimeoutMinutes", "1"],
    {
      // Task Scheduler 相当の縮小 PATH。orca は含まれない
      env: {
        SystemRoot: process.env.SystemRoot,
        ComSpec: process.env.ComSpec,
        PATHEXT: ".COM;.EXE;.BAT;.CMD",
        PATH: system32,
        LOCALAPPDATA: dir,
        ProgramFiles: join(dir, "pf"),
      },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
    },
  );
}

const log = () => readFileSync(join(dir, "slack-connector", "logon.log"), "latin1");

describe("start-at-logon.ps1 (orca が PATH に無い場合)", { skip: process.platform !== "win32" }, () => {
  it("orca が見つからなければ待たずに actionable なエラーで終了する", () => {
    const started = Date.now();
    const r = run();
    assert.equal(r.status, 2);
    assert.ok(Date.now() - started < 30_000);
    assert.match(log(), /ORCA_CLI/);
  });

  it("縮小 PATH でも既知のインストール先の orca を見つけ、接続済みの端末があれば二重起動しない", () => {
    const bin = join(dir, "Programs", "orca", "resources", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "orca.cmd"),
      [
        "@echo off",
        'echo %* >> "%~dp0calls.txt"',
        'if "%1"=="status" echo {"ok":true,"result":{"runtime":{"state":"ready","reachable":true}}}',
        'if "%1"=="terminal" if "%2"=="list" echo {"ok":true,"result":{"terminals":[{"title":"slack-bridge","connected":true}]}}',
        "exit /b 0",
      ].join("\r\n"),
    );
    const r = run();
    assert.equal(r.status, 0);
    assert.match(log(), /orca\.cmd/);
    const calls = readFileSync(join(bin, "calls.txt"), "latin1");
    assert.match(calls, /terminal list/);
    assert.doesNotMatch(calls, /terminal create/);
  });
});
