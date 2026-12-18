import { describe, expect, it } from "vitest";
import { handleFetch } from "../src/index";
import type { Env } from "../src/types";

const env = {
  DB: {} as D1Database,
  TELEGRAM_BOT_TOKEN: "TEST_TOKEN",
  TELEGRAM_WEBHOOK_SECRET: "webhook-secret-test",
  ADMIN_TELEGRAM_IDS: "999",
} satisfies Env;

describe("webhook", () => {
  it("health endpoint không lộ secret", async () => {
    for (const path of ["/", "/health"]) {
      const res = await handleFetch(new Request(`https://worker.example${path}`), env);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain('"ok":true');
      expect(body).not.toContain("webhook-secret-test");
      expect(body).not.toContain("TEST_TOKEN");
    }
  });

  it("secret sai hoặc thiếu bị chặn 401", async () => {
    const wrong = await handleFetch(
      new Request("https://worker.example/webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "sai-secret" },
        body: JSON.stringify({ update_id: 1 }),
      }),
      env,
    );
    expect(wrong.status).toBe(401);

    const missing = await handleFetch(
      new Request("https://worker.example/webhook", {
        method: "POST",
        body: JSON.stringify({ update_id: 1 }),
      }),
      env,
    );
    expect(missing.status).toBe(401);
  });

  it("chưa đặt secret trong env thì fail closed", async () => {
    const res = await handleFetch(
      new Request("https://worker.example/webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "" },
        body: JSON.stringify({ update_id: 1 }),
      }),
      { ...env, TELEGRAM_WEBHOOK_SECRET: "" },
    );
    expect(res.status).toBe(401);
  });

  it("đường dẫn lạ 404, GET webhook 405", async () => {
    expect((await handleFetch(new Request("https://worker.example/abc"), env)).status).toBe(404);
    expect(
      (await handleFetch(new Request("https://worker.example/webhook"), env)).status,
    ).toBe(405);
  });
});
