// Bot Telegram chỉ còn thống kê online: Cờ Tỷ Phú 3D (phòng/người chơi)
// và Lẩu Game (lượt xem/người đang online). Tin thống kê được ghim trong
// chat admin và tự sửa số liệu mỗi 15 phút (StatsUpdater DO alarm).
// Chỉ admin (ADMIN_TELEGRAM_IDS) dùng được; người lạ bị bỏ qua im lặng.

import { parseAdminIds, parseCommand } from "./parse";
import {
  DEFAULT_STATS_URLS,
  buildOnlineReport,
  makeStatsFetch,
  type StatsBindings,
  type StatsUrls,
} from "./stats";
import { STATS_UPDATER_NAME } from "./stats-updater";
import type { TelegramClient, TelegramUpdate } from "./telegram";
import type { StatsUpdaterNamespace } from "./types";

export const HELP_TEXT = [
  "<b>🍲 Lẩu Online — Thống kê online</b>",
  "",
  "Lẩu Online chỉ theo dõi thống kê <b>Cờ Tỷ Phú 3D</b> + <b>Lẩu Game</b>. Tin thống kê được ghim trong chat này và tự sửa số liệu mỗi 15 phút.",
  "",
  "/online — xem thống kê + bật tự cập nhật tin ghim (alias /thongke, /batthongke)",
  "/tatthongke — tắt tự động cập nhật",
  "/help — xem hướng dẫn này",
].join("\n");

export interface StatsBotOptions {
  adminIds: number[];
  statsFetch?: typeof fetch;
  statsUrls?: StatsUrls;
  statsUpdater?: StatsUpdaterNamespace;
}

export class StatsBot {
  private readonly adminIds: number[];
  private readonly statsFetch: typeof fetch;
  private readonly statsUrls: StatsUrls;
  private readonly statsUpdater?: StatsUpdaterNamespace;

  constructor(
    private readonly tg: TelegramClient,
    options: StatsBotOptions,
  ) {
    this.adminIds = options.adminIds;
    // Không gán thẳng `fetch`: gọi qua thuộc tính object trên Workers dễ
    // lỗi "Illegal invocation" (xem telegram.ts).
    this.statsFetch = options.statsFetch ?? ((input, init) => fetch(input, init));
    this.statsUrls = options.statsUrls ?? DEFAULT_STATS_URLS;
    this.statsUpdater = options.statsUpdater;
  }

  static fromEnv(
    tg: TelegramClient,
    adminIdsRaw: string | undefined,
    env?: {
      COTYPHU_STATS_URL?: string;
      LAUGAME_STATS_URL?: string;
      STATS_UPDATER?: StatsUpdaterNamespace;
    } & StatsBindings,
  ): StatsBot {
    return new StatsBot(tg, {
      adminIds: parseAdminIds(adminIdsRaw),
      // Ưu tiên service binding nội bộ; không có thì fetch URL công khai.
      statsFetch: makeStatsFetch(env),
      statsUrls: {
        cotyphu: env?.COTYPHU_STATS_URL || DEFAULT_STATS_URLS.cotyphu,
        laugame: env?.LAUGAME_STATS_URL || DEFAULT_STATS_URLS.laugame,
      },
      statsUpdater: env?.STATS_UPDATER,
    });
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    const message = update.message;
    if (!message?.from || !message.text) return;
    // Chỉ admin: người lạ nhắn gì cũng bỏ qua, không trả lời tránh spam.
    if (!this.adminIds.includes(message.from.id)) return;
    const chatId = message.chat.id;
    const parsed = parseCommand(message.text);
    if (!parsed) {
      await this.tg.sendMessage(chatId, "Bot chỉ nhận lệnh thống kê. Gửi /help để xem lệnh.");
      return;
    }
    switch (parsed.command) {
      case "start":
      case "help":
        await this.tg.sendMessage(chatId, HELP_TEXT);
        return;
      case "online":
      case "thongke":
      case "batthongke":
        return this.cmdOnline(chatId);
      case "tatthongke":
        return this.cmdStopStats(chatId);
      default:
        await this.tg.sendMessage(
          chatId,
          "Lệnh không tồn tại. Bot giờ chỉ còn thống kê — gửi /help để xem lệnh.",
        );
    }
  }

  private statsUpdaterStub() {
    if (!this.statsUpdater) return null;
    return this.statsUpdater.get(this.statsUpdater.idFromName(STATS_UPDATER_NAME));
  }

  private async cmdOnline(chatId: number): Promise<void> {
    const stub = this.statsUpdaterStub();
    if (stub) {
      try {
        // Bật tự cập nhật: tạo/sửa tin ghim ngay + hẹn alarm 15 phút/lần.
        const res = await stub.fetch("https://stats-updater/ensure", { method: "POST" });
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean;
          state?: { messageId?: number | null; pinned?: boolean };
        } | null;
        if (res.ok && body?.ok && body.state?.messageId) {
          await this.tg.sendMessage(
            chatId,
            body.state.pinned
              ? "📊 Đã bật tự động cập nhật thống kê: tin ghim ở trên sẽ tự sửa số liệu mỗi 15 phút. Gửi /tatthongke để tắt."
              : "📊 Đã bật tự động cập nhật thống kê mỗi 15 phút (bot chưa ghim được tin, anh ghim tay giúp em tin thống kê mới nhất nhé). Gửi /tatthongke để tắt.",
          );
          return;
        }
        console.error("cmdOnline: StatsUpdater ensure không tạo được tin", res.status);
      } catch (err) {
        console.error(
          `cmdOnline: StatsUpdater ensure lỗi: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Updater lỗi: vẫn trả báo cáo trực tiếp.
    }
    const report = await buildOnlineReport(this.statsFetch, this.statsUrls);
    await this.tg.sendMessage(chatId, report);
  }

  private async cmdStopStats(chatId: number): Promise<void> {
    const stub = this.statsUpdaterStub();
    if (!stub) {
      await this.tg.sendMessage(chatId, "⚠️ Tự động cập nhật thống kê chưa được cấu hình.");
      return;
    }
    try {
      const res = await stub.fetch("https://stats-updater/stop", { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await this.tg.sendMessage(
        chatId,
        "🛑 Đã tắt tự động cập nhật thống kê. Tin ghim giữ nguyên số liệu lần cuối; gửi /online để bật lại.",
      );
    } catch (err) {
      console.error(`cmdStopStats lỗi: ${err instanceof Error ? err.message : String(err)}`);
      await this.tg.sendMessage(chatId, "⚠️ Tắt tự động cập nhật thất bại, anh thử lại sau nhé.");
    }
  }
}
