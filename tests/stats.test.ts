import { describe, expect, it } from "vitest";
import { buildOnlineReport } from "../src/stats";
import { makeHarness } from "./helpers";

const ADMIN = 999;

function fakeStatsFetch(behavior: "ok" | "down") {
  return (async (url: string) => {
    if (behavior === "down") throw new Error("network down");
    if (String(url).includes("cotyphu-signaling")) {
      return new Response(JSON.stringify({
        ok: true, rooms: 2, players: 5, peakPlayersToday: 7,
        joinsToday: 12, roomsCreatedToday: 3,
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      ok: true, onlineNow: 4, peakOnlineToday: 9, viewsToday: 120,
      visitorsToday: 80, viewsTotal: 1500,
    }), { status: 200 });
  }) as typeof fetch;
}

describe("lệnh /online", () => {
  it("admin nhận báo cáo cả hai nguồn", async () => {
    const h = makeHarness([ADMIN], { statsFetch: fakeStatsFetch("ok") });
    await h.send(ADMIN, "/online");
    const text = h.lastTo(ADMIN)?.text ?? "";
    expect(text).toContain("Cờ Tỷ Phú 3D");
    expect(text).toContain("5</b> người trong <b>2</b> phòng");
    expect(text).toContain("Lẩu Game");
    expect(text).toContain("120 lượt xem");
    expect(text).toContain("1.500");
  });

  it("alias /thongke hoạt động, người thường bị chặn", async () => {
    const h = makeHarness([ADMIN], { statsFetch: fakeStatsFetch("ok") });
    await h.send(ADMIN, "/thongke");
    expect(h.lastTo(ADMIN)?.text).toContain("Thống kê online");
    await h.send(1001, "/online");
    expect(h.lastTo(1001)?.text).toContain("chỉ dành cho admin");
  });

  it("server thống kê sập thì báo rõ, không vỡ bot", async () => {
    const report = await buildOnlineReport(fakeStatsFetch("down"));
    expect(report).toContain("Không lấy được số liệu");
  });
});
