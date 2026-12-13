import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer, type Server } from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { installAuth } from "./auth";
import { base32Decode, generateTotpSecret, hotp } from "./totp";

describe("persisted sessions and administrator TOTP", () => {
  let directory: string;
  let server: Server;
  let base: string;
  let setupCode = "";
  const secret = generateTotpSecret();

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "skyguard-session-"));
    process.env.SKYGUARD_USERS_FILE = path.join(directory, "users.json");
    process.env.SKYGUARD_PERSIST_SESSIONS = "1";
    process.env.SKYGUARD_TOTP_SECRET = secret;
    const app = express();
    app.use(express.json());
    const log = vi.spyOn(console, "log").mockImplementation((value: unknown) => {
      const match = String(value).match(/setup code: ([a-f0-9]{36})/);
      if (match) setupCode = match[1];
    });
    await installAuth(app, path.join(directory, "users.json"));
    log.mockRestore();
    app.get("/api/realtime", (_req, res) => res.json({ ok: true }));
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    delete process.env.SKYGUARD_USERS_FILE;
    delete process.env.SKYGUARD_PERSIST_SESSIONS;
    delete process.env.SKYGUARD_TOTP_SECRET;
    await fs.rm(directory, { recursive: true, force: true });
  });

  const post = (url: string, body: unknown) => fetch(`${base}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  it("requires a TOTP code for administrators and keeps the session across a restart", async () => {
    const setup = await post("/api/auth/setup", { username: "admin", password: "correct-horse-battery", code: setupCode });
    expect(setup.status).toBe(201);
    const noCode = await post("/api/auth/login", { username: "admin", password: "correct-horse-battery", role: "administrator" });
    expect(noCode.status).toBe(401);
    const code = hotp(base32Decode(secret), Math.floor(Date.now() / 30000));
    const login = await post("/api/auth/login", { username: "admin", password: "correct-horse-battery", role: "administrator", totp: code });
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    expect((await fetch(`${base}/api/realtime`, { headers: { Cookie: cookie } })).status).toBe(200);

    const app = express();
    app.use(express.json());
    await installAuth(app, path.join(directory, "users.json"));
    app.get("/api/realtime", (_req, res) => res.json({ ok: true }));
    const restarted = createServer(app);
    await new Promise<void>((resolve) => restarted.listen(0, "127.0.0.1", resolve));
    const restartedBase = `http://127.0.0.1:${(restarted.address() as import("node:net").AddressInfo).port}`;
    expect((await fetch(`${restartedBase}/api/realtime`, { headers: { Cookie: cookie } })).status).toBe(200);
    await new Promise<void>((resolve, reject) => restarted.close((error) => (error ? reject(error) : resolve())));
  });
});
