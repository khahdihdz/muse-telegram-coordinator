import { Coordinator } from "./coordinator";
import { D1Store } from "./d1-store";
import { TelegramClient, type TelegramUpdate } from "./telegram";
import type { Env } from "./types";

// Durable Object tự sửa tin thống kê ghim mỗi 15 phút (xem stats-updater.ts).
export { StatsUpdater } from "./stats-updater";

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function handleFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
    return Response.json({ ok: true, service: "muse-telegram-coordinator" });
  }

  if (url.pathname !== "/webhook") {
    return new Response("Not found", { status: 404 });
  }
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Fail closed: chưa đặt secret thì không nhận webhook.
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  const expectedSecret = (env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();
  if (!expectedSecret || !timingSafeEqual(secret, expectedSecret)) {
    return new Response("Unauthorized", { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  console.log(
    "webhook update",
    JSON.stringify({
      update_id: update.update_id,
      kind: update.callback_query ? "callback_query" : update.message ? "message" : "other",
      text: update.message?.text?.slice(0, 40) ?? null,
      has_from: Boolean(update.message?.from ?? update.callback_query?.from),
    }),
  );
  const coordinator = Coordinator.fromEnv(
    new D1Store(env.DB),
    new TelegramClient(env.TELEGRAM_BOT_TOKEN),
    env.ADMIN_TELEGRAM_IDS,
    env,
  );
  try {
    await coordinator.handleUpdate(update);
  } catch (err) {
    console.error("handleUpdate failed", err);
    // Vẫn trả 200 để Telegram không gửi lại update gây lỗi lặp vô hạn.
  }
  return Response.json({ ok: true });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleFetch(request, env);
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    const coordinator = Coordinator.fromEnv(
      new D1Store(env.DB),
      new TelegramClient(env.TELEGRAM_BOT_TOKEN),
      env.ADMIN_TELEGRAM_IDS,
      env,
    );
    await coordinator.runCron();
  },
};
