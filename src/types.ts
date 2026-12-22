/** Service binding tới worker thống kê (xem wrangler.toml). */
export interface ServiceBinding {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}

/** Namespace của Durable Object StatsUpdater (tin thống kê tự cập nhật). */
export interface StatsUpdaterNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): {
    fetch(input: string | Request, init?: RequestInit): Promise<Response>;
  };
}

export interface Env {
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  ADMIN_TELEGRAM_IDS: string;
  // Tùy chọn: ghi đè URL thống kê cho lệnh /online.
  COTYPHU_STATS_URL?: string;
  LAUGAME_STATS_URL?: string;
  // Service binding nội bộ tới hai worker thống kê.
  SIGNALING?: ServiceBinding;
  LAUGAME_STATS?: ServiceBinding;
  // Durable Object tự sửa tin thống kê ghim mỗi 15 phút.
  STATS_UPDATER?: StatsUpdaterNamespace;
}
