import { describe, expect, it } from "vitest";
import { buildOnlineReport, makeStatsFetch } from "../src/stats";
import { STATS_UPDATE_INTERVAL_MS, StatsUpdater } from "../src/stats-updater";
import { TelegramClient } from "../src/telegram";
import type { Env, StatsUpdaterNamespace } from "../src/types";
import { makeHarness } from "./helpers";

const ADMIN = 999;
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0); // 17:00 Asia/Saigon

function statsJson(url: string) {
  if (url.includes("cotyphu-signaling")) {
    return {
      ok: true, rooms: 2, players: 5, peakPlayersToday: 7,
      joinsToday: 12, roomsCreatedToday: 3,
    };
  }
  return {
    ok: true, onlineNow: 4, peakOnlineToday: 9, viewsToday: 120,
    visitorsToday: 80, viewsTotal: 1500,
  };
}

describe("service binding thống kê", () => {
  it("đi qua binding nội bộ, báo cáo có số thật", async () => {
    const seen: string[] = [];
    const binding = {
      fetch: async (input: string | Request) => {
        const url = typeof input === "string" ? input : input.url;
        seen.push(url);
        return new Response(JSON.stringify(statsJson(url)), { status: 200 });
      },
    };
    const publicFetch = (async () => {
      throw new Error("không được fetch công khai khi có binding");
    }) as typeof fetch;
    const report = await buildOnlineReport(
      makeStatsFetch({ SIGNALING: binding, LAUGAME_STATS: binding }, publicFetch),
    );
    expect(seen).toEqual([
      "https://cotyphu-signaling/stats",
      "https://laugame-stats/stats",
    ]);
    expect(report).toContain("5</b> người trong <b>2</b> phòng");
    expect(report).toContain("120 lượt xem");
    expect(report).not.toContain("Không lấy được số liệu");
  });

  it("không có binding thì fetch URL công khai như cũ", async () => {
    const seen: string[] = [];
    const publicFetch = (async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      seen.push(url);
      return new Response(JSON.stringify(statsJson(url)), { status: 200 });
    }) as typeof fetch;
    const report = await buildOnlineReport(makeStatsFetch(undefined, publicFetch));
    expect(seen[0]).toContain("cotyphu-signaling.khahdihdz.workers.dev/stats");
    expect(report).toContain("Thống kê online");
  });
});

// --- Hạ tầng giả cho Durable Object ---

class FakeStorage {
  map = new Map<string, unknown>();
  alarmAt: number | null = null;
  async get<T>(key: string): Promise<T | undefined> {
    return this.map.get(key) as T | undefined;
  }
  async put(key: string, value: unknown): Promise<void> {
    this.map.set(key, value);
  }
  async getAlarm(): Promise<number | null> {
    return this.alarmAt;
  }
  async setAlarm(time: number): Promise<void> {
    this.alarmAt = time;
  }
  async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
  }
}

interface TgCall {
  method: string;
  payload: Record<string, unknown>;
}

function makeUpdater(editBehavior: "ok" | "gone" | "not-modified" = "ok") {
  const storage = new FakeStorage();
  const calls: TgCall[] = [];
  let nextMessageId = 500;
  const tgFetch = async (url: string, init?: RequestInit) => {
    const method = String(url).split("/").pop() ?? "";
    const payload = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ method, payload });
    if (method === "sendMessage") {
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: nextMessageId++ } }),
        { status: 200 },
      );
    }
    if (method === "editMessageText" && editBehavior !== "ok") {
      return new Response(
        JSON.stringify({
          ok: false,
          description:
            editBehavior === "gone"
              ? "Bad Request: message to edit not found"
              : "Bad Request: message is not modified",
        }),
        { status: 400 },
      );
    }
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  const statsFetch = (async (input: string | Request) => {
    const url = typeof input === "string" ? input : input.url;
    return new Response(JSON.stringify(statsJson(url)), { status: 200 });
  }) as typeof fetch;
  const env = {
    TELEGRAM_BOT_TOKEN: "TEST_TOKEN",
    ADMIN_TELEGRAM_IDS: String(ADMIN),
  } as Env;
  const updater = new StatsUpdater(
    { storage } as unknown as DurableObjectState,
    env,
    {
      now: () => NOW,
      telegram: new TelegramClient("TEST_TOKEN", tgFetch as typeof fetch),
      statsFetch,
    },
  );
  return { updater, storage, calls };
}

describe("StatsUpdater (tin ghim tự cập nhật)", () => {
  it("ensure: gửi tin mới, ghim, đặt alarm +15 phút", async () => {
    const { updater, storage, calls } = makeUpdater();
    const state = await updater.ensureStarted();
    expect(state.enabled).toBe(true);
    expect(state.chatId).toBe(ADMIN);
    expect(state.messageId).toBe(500);
    expect(state.pinned).toBe(true);
    expect(storage.alarmAt).toBe(NOW + STATS_UPDATE_INTERVAL_MS);
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "pinChatMessage"]);
    expect(String(calls[0].payload.text)).toContain("Cập nhật lúc 17:00");
    expect(String(calls[0].payload.text)).toContain("5</b> người");
  });

  it("alarm: sửa tin cũ và hẹn lại +15 phút", async () => {
    const { updater, storage, calls } = makeUpdater();
    await updater.ensureStarted();
    calls.length = 0;
    storage.alarmAt = null;
    await updater.alarm();
    expect(calls.map((c) => c.method)).toEqual(["editMessageText"]);
    expect(calls[0].payload.message_id).toBe(500);
    expect(storage.alarmAt).toBe(NOW + STATS_UPDATE_INTERVAL_MS);
  });

  it("tin bị xóa: alarm gửi tin mới + ghim lại, lưu messageId mới", async () => {
    const { updater, calls } = makeUpdater("gone");
    await updater.ensureStarted(); // gửi 500, ghim
    calls.length = 0;
    await updater.alarm(); // sửa 500 -> gone -> gửi 501 + ghim
    expect(calls.map((c) => c.method)).toEqual([
      "editMessageText",
      "sendMessage",
      "pinChatMessage",
    ]);
    const res = await updater.fetch(new Request("https://stats-updater/state"));
    const body = (await res.json()) as { state: { messageId: number } };
    expect(body.state.messageId).toBe(501);
  });

  it("nội dung không đổi (not modified): không gửi tin mới, vẫn hẹn lại", async () => {
    const { updater, storage, calls } = makeUpdater("not-modified");
    await updater.ensureStarted();
    calls.length = 0;
    storage.alarmAt = null;
    await updater.alarm();
    expect(calls.map((c) => c.method)).toEqual(["editMessageText"]);
    expect(storage.alarmAt).toBe(NOW + STATS_UPDATE_INTERVAL_MS);
  });

  it("stop: tắt enabled, xóa alarm; alarm sau đó không làm gì", async () => {
    const { updater, storage, calls } = makeUpdater();
    await updater.ensureStarted();
    const stopped = await updater.stop();
    expect(stopped.enabled).toBe(false);
    expect(storage.alarmAt).toBeNull();
    calls.length = 0;
    await updater.alarm();
    expect(calls).toEqual([]);
    expect(storage.alarmAt).toBeNull();
  });
});

describe("lệnh /online + /tatthongke qua Coordinator", () => {
  function fakeNamespace() {
    const paths: string[] = [];
    const ns: StatsUpdaterNamespace = {
      idFromName: () => ({}) as DurableObjectId,
      get: () => ({
        fetch: async (input: string | Request) => {
          const url = typeof input === "string" ? input : input.url;
          paths.push(new URL(url).pathname);
          return new Response(
            JSON.stringify({
              ok: true,
              state: { messageId: 500, pinned: true, enabled: true },
            }),
            { status: 200 },
          );
        },
      }),
    };
    return { ns, paths };
  }

  it("/online bật updater và xác nhận; /tatthongke tắt", async () => {
    const { ns, paths } = fakeNamespace();
    const h = makeHarness([ADMIN], { statsUpdater: ns });
    await h.send(ADMIN, "/online");
    expect(paths).toEqual(["/ensure"]);
    expect(h.lastTo(ADMIN)?.text).toContain("Đã bật tự động cập nhật thống kê");
    await h.send(ADMIN, "/tatthongke");
    expect(paths).toEqual(["/ensure", "/stop"]);
    expect(h.lastTo(ADMIN)?.text).toContain("Đã tắt tự động cập nhật thống kê");
  });

  it("người thường không dùng được /tatthongke", async () => {
    const { ns, paths } = fakeNamespace();
    const h = makeHarness([ADMIN], { statsUpdater: ns });
    await h.send(1001, "/tatthongke");
    expect(paths).toEqual([]);
    expect(h.lastTo(1001)?.text).toContain("chỉ dành cho admin");
  });
});
