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

describe("bot chỉ thống kê", () => {
  it("admin /online nhận báo cáo cả hai nguồn (chưa có updater)", async () => {
    const h = makeHarness([ADMIN], { statsFetch: fakeStatsFetch("ok") });
    await h.send(ADMIN, "/online");
    const text = h.lastTo(ADMIN)?.text ?? "";
    expect(text).toContain("Cờ Tỷ Phú 3D");
    expect(text).toContain("5</b> người trong <b>2</b> phòng");
    expect(text).toContain("Lẩu Game");
    expect(text).toContain("120 lượt xem");
    expect(text).toContain("1.500");
  });

  it("alias /thongke và /batthongke hoạt động", async () => {
    const h = makeHarness([ADMIN], { statsFetch: fakeStatsFetch("ok") });
    await h.send(ADMIN, "/thongke");
    expect(h.lastTo(ADMIN)?.text).toContain("Thống kê online");
    await h.send(ADMIN, "/batthongke");
    expect(h.lastTo(ADMIN)?.text).toContain("Thống kê online");
  });

  it("người lạ bị bỏ qua im lặng, kể cả /start và /online", async () => {
    const h = makeHarness([ADMIN], { statsFetch: fakeStatsFetch("ok") });
    await h.send(1001, "/start");
    await h.send(1001, "/online");
    await h.send(1001, "/help");
    expect(h.sent).toEqual([]);
  });

  it("/help chỉ còn lệnh thống kê, lệnh cũ báo không tồn tại", async () => {
    const h = makeHarness([ADMIN], { statsFetch: fakeStatsFetch("ok") });
    await h.send(ADMIN, "/help");
    const help = h.lastTo(ADMIN)?.text ?? "";
    expect(help).toContain("/online");
    expect(help).toContain("/tatthongke");
    expect(help).not.toContain("/task");
    expect(help).not.toContain("muse-01");
    await h.send(ADMIN, "/queue");
    expect(h.lastTo(ADMIN)?.text).toContain("chỉ còn thống kê");
    await h.send(ADMIN, "xin chào");
    expect(h.lastTo(ADMIN)?.text).toContain("/help");
  });

  it("server thống kê sập thì báo rõ, không vỡ bot", async () => {
    const report = await buildOnlineReport(fakeStatsFetch("down"));
    expect(report).toContain("Không lấy được số liệu");
  });
});
