// Thống kê online cho lệnh /online: Cờ Tỷ Phú 3D (phòng/người chơi) và
// Lẩu Game (lượt xem/người đang online). Trên production đọc qua service
// binding nội bộ (Cloudflare chặn worker gọi workers.dev của worker khác
// cùng tài khoản); không có binding thì fetch URL công khai như cũ.
// Lỗi mạng thì báo rõ phần nào không lấy được, không làm sập bot.

export interface StatsUrls {
  cotyphu: string;
  laugame: string;
}

export const DEFAULT_STATS_URLS: StatsUrls = {
  cotyphu: "https://cotyphu-signaling.khahdihdz.workers.dev/stats",
  laugame: "https://laugame-stats.khahdihdz.workers.dev/stats",
};

export interface CotyphuStats {
  rooms: number;
  players: number;
  peakPlayersToday: number;
  joinsToday: number;
  roomsCreatedToday: number;
}

export interface LaugameStats {
  onlineNow: number;
  peakOnlineToday: number;
  viewsToday: number;
  visitorsToday: number;
  viewsTotal: number;
}

type FetchFn = typeof fetch;

/** Service binding tới worker khác (chỉ cần fetch). */
export interface StatsServiceBinding {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}

export interface StatsBindings {
  SIGNALING?: StatsServiceBinding;
  LAUGAME_STATS?: StatsServiceBinding;
}

/**
 * Tạo fetch cho thống kê: URL của cotyphu-signaling/laugame-stats đi qua
 * service binding nếu có, còn lại (URL ghi đè khác, test local) dùng fetch
 * công khai. Host nội bộ khi qua binding không quan trọng, worker đích chỉ
 * nhìn pathname.
 */
export function makeStatsFetch(
  bindings?: StatsBindings,
  publicFetch: FetchFn = (input, init) => fetch(input, init),
): FetchFn {
  return async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const headers = { Accept: "application/json" };
    if (bindings?.SIGNALING && url.hostname.startsWith("cotyphu-signaling")) {
      return bindings.SIGNALING.fetch(new Request("https://cotyphu-signaling/stats", { headers }));
    }
    if (bindings?.LAUGAME_STATS && url.hostname.startsWith("laugame-stats")) {
      return bindings.LAUGAME_STATS.fetch(new Request("https://laugame-stats/stats", { headers }));
    }
    return publicFetch(input, init);
  };
}

/** Thêm dòng giờ cập nhật (Asia/Saigon) cho tin thống kê tự động. */
export function appendAutoUpdateFooter(report: string, nowMs: number): string {
  const hhmm = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Saigon",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(nowMs));
  return `${report}\n\n🕐 Cập nhật lúc ${hhmm} (tự động 15 phút/lần)`;
}

async function fetchJson<T>(fetchFn: FetchFn, url: string): Promise<T | null> {
  try {
    const res = await fetchFn(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

function fmt(n: number): string {
  return n.toLocaleString("vi-VN");
}

export async function buildOnlineReport(
  fetchFn: FetchFn,
  urls: StatsUrls = DEFAULT_STATS_URLS,
): Promise<string> {
  const [cotyphuRaw, laugameRaw] = await Promise.all([
    fetchJson<Record<string, unknown>>(fetchFn, urls.cotyphu),
    fetchJson<Record<string, unknown>>(fetchFn, urls.laugame),
  ]);

  const lines = ["<b>🍲 Lẩu Online — Thống kê online</b>", ""];

  lines.push("<b>🎲 Cờ Tỷ Phú 3D</b>");
  if (cotyphuRaw && cotyphuRaw.ok) {
    const s: CotyphuStats = {
      rooms: num(cotyphuRaw.rooms),
      players: num(cotyphuRaw.players),
      peakPlayersToday: num(cotyphuRaw.peakPlayersToday),
      joinsToday: num(cotyphuRaw.joinsToday),
      roomsCreatedToday: num(cotyphuRaw.roomsCreatedToday),
    };
    lines.push(
      `Đang chơi: <b>${fmt(s.players)}</b> người trong <b>${fmt(s.rooms)}</b> phòng`,
      `Đỉnh hôm nay: ${fmt(s.peakPlayersToday)} người cùng lúc`,
      `Hôm nay: ${fmt(s.roomsCreatedToday)} phòng được tạo, ${fmt(s.joinsToday)} lượt vào phòng`,
    );
  } else {
    lines.push("⚠️ Không lấy được số liệu (server signaling không phản hồi).");
  }

  lines.push("", "<b>🍲 Lẩu Game</b>");
  if (laugameRaw && laugameRaw.ok) {
    const s: LaugameStats = {
      onlineNow: num(laugameRaw.onlineNow),
      peakOnlineToday: num(laugameRaw.peakOnlineToday),
      viewsToday: num(laugameRaw.viewsToday),
      visitorsToday: num(laugameRaw.visitorsToday),
      viewsTotal: num(laugameRaw.viewsTotal),
    };
    lines.push(
      `Đang online: <b>${fmt(s.onlineNow)}</b> người (đỉnh hôm nay: ${fmt(s.peakOnlineToday)})`,
      `Hôm nay: ${fmt(s.viewsToday)} lượt xem, ${fmt(s.visitorsToday)} khách`,
      `Tổng lượt xem từ khi bật đếm: ${fmt(s.viewsTotal)}`,
    );
  } else {
    lines.push("⚠️ Không lấy được số liệu (server thống kê không phản hồi).");
  }

  return lines.join("\n");
}
