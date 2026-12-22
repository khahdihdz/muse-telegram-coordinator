// Durable Object tự cập nhật tin thống kê online đã ghim trong chat admin,
// sửa nội dung mỗi 15 phút bằng alarm (không dùng cron vì tài khoản đã hết
// 5 slot cron của Workers Free). Bật bằng lệnh /online, tắt bằng
// /tatthongke. Số liệu lấy qua service binding SIGNALING/LAUGAME_STATS.

import { parseAdminIds } from "./parse";
import {
  DEFAULT_STATS_URLS,
  appendAutoUpdateFooter,
  buildOnlineReport,
  makeStatsFetch,
  type StatsUrls,
} from "./stats";
import { TelegramClient } from "./telegram";
import type { Env } from "./types";

export const STATS_UPDATE_INTERVAL_MS = 15 * 60_000;
export const STATS_UPDATER_NAME = "stats-updater";

interface UpdaterState {
  chatId: number | null;
  messageId: number | null;
  pinned: boolean;
  enabled: boolean;
  lastUpdatedAt: number | null;
}

const DEFAULT_STATE: UpdaterState = {
  chatId: null,
  messageId: null,
  pinned: false,
  enabled: false,
  lastUpdatedAt: null,
};

export interface StatsUpdaterDeps {
  now?: () => number;
  telegram?: TelegramClient;
  statsFetch?: typeof fetch;
  statsUrls?: StatsUrls;
}

export class StatsUpdater {
  private readonly now: () => number;
  private readonly tg: TelegramClient;
  private readonly statsFetch: typeof fetch;
  private readonly statsUrls: StatsUrls;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
    deps: StatsUpdaterDeps = {},
  ) {
    this.now = deps.now ?? (() => Date.now());
    this.tg = deps.telegram ?? new TelegramClient(env.TELEGRAM_BOT_TOKEN);
    this.statsFetch = deps.statsFetch ?? makeStatsFetch(env);
    this.statsUrls = deps.statsUrls ?? {
      cotyphu: env.COTYPHU_STATS_URL || DEFAULT_STATS_URLS.cotyphu,
      laugame: env.LAUGAME_STATS_URL || DEFAULT_STATS_URLS.laugame,
    };
  }

  private async loadState(): Promise<UpdaterState> {
    const saved = await this.ctx.storage.get<UpdaterState>("state");
    return { ...DEFAULT_STATE, ...(saved ?? {}) };
  }

  private async saveState(state: UpdaterState): Promise<void> {
    await this.ctx.storage.put("state", state);
  }

  /** Chat đích: admin đầu tiên trong ADMIN_TELEGRAM_IDS. */
  private adminChatId(): number | null {
    return parseAdminIds(this.env.ADMIN_TELEGRAM_IDS)[0] ?? null;
  }

  /** Gửi tin mới + ghim; trả messageId hoặc null nếu gửi thất bại. */
  private async sendAndPin(
    state: UpdaterState,
    chatId: number,
    text: string,
  ): Promise<number | null> {
    const messageId = await this.tg.sendMessageWithId(chatId, text);
    if (messageId === null) return null;
    state.messageId = messageId;
    state.pinned = await this.tg.pinChatMessage(chatId, messageId);
    if (!state.pinned) {
      // Không ghim được (quyền) vẫn sửa tin này bình thường các lần sau.
      console.error("StatsUpdater: không ghim được tin thống kê, vẫn tiếp tục sửa tin");
    }
    return messageId;
  }

  /** Cập nhật tin thống kê ngay: sửa tin cũ, mất tin thì gửi + ghim tin mới. */
  async updateNow(): Promise<UpdaterState> {
    const state = await this.loadState();
    const chatId = state.chatId ?? this.adminChatId();
    if (chatId === null) {
      console.error("StatsUpdater: chưa có ADMIN_TELEGRAM_IDS, bỏ qua cập nhật");
      return state;
    }
    state.chatId = chatId;
    const report = appendAutoUpdateFooter(
      await buildOnlineReport(this.statsFetch, this.statsUrls),
      this.now(),
    );
    if (state.messageId !== null) {
      const result = await this.tg.editMessageText(chatId, state.messageId, report);
      if (result === "gone") {
        state.messageId = null;
        state.pinned = false;
        await this.sendAndPin(state, chatId, report);
      } else if (result === "error") {
        // Lỗi tạm thời: giữ messageId, alarm sau thử lại.
        console.error("StatsUpdater: sửa tin thống kê thất bại, sẽ thử lại lần sau");
      }
      // "ok" và "not-modified" đều coi như đã cập nhật.
    } else {
      await this.sendAndPin(state, chatId, report);
    }
    if (state.messageId !== null) state.lastUpdatedAt = this.now();
    await this.saveState(state);
    return state;
  }

  /** Bật tự cập nhật: cập nhật ngay + đặt alarm nếu chưa có. */
  async ensureStarted(): Promise<UpdaterState> {
    const state = await this.loadState();
    state.enabled = true;
    if (state.chatId === null) state.chatId = this.adminChatId();
    await this.saveState(state);
    const updated = await this.updateNow();
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(this.now() + STATS_UPDATE_INTERVAL_MS);
    }
    return updated;
  }

  /** Tắt tự cập nhật: xóa alarm, giữ nguyên tin ghim hiện tại. */
  async stop(): Promise<UpdaterState> {
    const state = await this.loadState();
    state.enabled = false;
    await this.saveState(state);
    await this.ctx.storage.deleteAlarm();
    return state;
  }

  async alarm(): Promise<void> {
    const state = await this.loadState();
    if (!state.enabled) return; // Đã tắt: không cập nhật, không đặt lại alarm.
    try {
      await this.updateNow();
    } catch (err) {
      console.error(
        `StatsUpdater alarm lỗi: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      // Luôn hẹn lần kế tiếp kể cả khi lần này lỗi, trừ khi vừa bị tắt.
      const current = await this.loadState();
      if (current.enabled) {
        await this.ctx.storage.setAlarm(this.now() + STATS_UPDATE_INTERVAL_MS);
      }
    }
  }

  /** RPC nội bộ từ worker chính: POST /ensure, POST /stop, GET /state. */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/ensure") {
      return Response.json({ ok: true, state: await this.ensureStarted() });
    }
    if (request.method === "POST" && url.pathname === "/stop") {
      return Response.json({ ok: true, state: await this.stop() });
    }
    if (request.method === "GET" && url.pathname === "/state") {
      return Response.json({ ok: true, state: await this.loadState() });
    }
    return new Response("Not found", { status: 404 });
  }
}
