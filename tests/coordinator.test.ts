import { describe, expect, it } from "vitest";
import { chooseAutoWorker } from "../src/logic";
import { makeHarness } from "./helpers";

const ADMIN = 999;

async function registerWorker(
  h: ReturnType<typeof makeHarness>,
  slotNumber: number,
  userId: number,
) {
  await h.send(ADMIN, `/invite ${slotNumber}`);
  const inviteMsg = h.lastTo(ADMIN)?.text ?? "";
  const code = /<code>([A-Z2-9-]+)<\/code>/.exec(inviteMsg)?.[1];
  expect(code).toBeTruthy();
  await h.send(userId, `/register ${code}`);
  return code!;
}

describe("đăng ký worker bằng mã mời", () => {
  it("gắn đúng slot, mã dùng một lần, chống trùng Telegram ID", async () => {
    const h = makeHarness();
    const code = await registerWorker(h, 3, 1001);
    expect(h.store.workers.get("muse-03")?.telegramId).toBe(1001);
    // Chỉ lưu hash, không lưu mã gốc.
    expect(h.store.invites[0].codeHash).not.toContain(code.replace(/-/g, ""));

    // Người khác dùng lại mã cũ -> bị chặn.
    await h.send(1002, `/register ${code}`);
    expect(h.lastTo(1002)?.text).toContain("đã được dùng");
    expect(h.store.workers.size).toBe(1);

    // Người đã đăng ký không đăng ký thêm slot khác.
    await h.send(ADMIN, "/invite 4");
    const code4 = /<code>([A-Z2-9-]+)<\/code>/.exec(h.lastTo(ADMIN)?.text ?? "")?.[1];
    await h.send(1001, `/register ${code4}`);
    expect(h.lastTo(1001)?.text).toContain("đã gắn với slot");
    expect(h.store.workers.has("muse-04")).toBe(false);
  });

  it("mã hết hạn sau 24 giờ bị chặn", async () => {
    const h = makeHarness();
    await h.send(ADMIN, "/invite 1");
    const code = /<code>([A-Z2-9-]+)<\/code>/.exec(h.lastTo(ADMIN)?.text ?? "")?.[1];
    h.setNow(h.getNow() + 24 * 3_600_000 + 1);
    await h.send(1001, `/register ${code}`);
    expect(h.lastTo(1001)?.text).toContain("hết hạn");
    expect(h.store.workers.size).toBe(0);
  });

  it("không mời slot đã có người; unlink rồi mời lại được", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await h.send(ADMIN, "/invite 1");
    expect(h.lastTo(ADMIN)?.text).toContain("đã có người đăng ký");
    await h.send(ADMIN, "/unlink muse-01");
    expect(h.store.workers.size).toBe(0);
    await registerWorker(h, 1, 1002);
    expect(h.store.workers.get("muse-01")?.telegramId).toBe(1002);
  });
});

describe("giao việc", () => {
  it("giao cho slot cụ thể: worker nhận prompt + nút Nhận việc/Báo lỗi", async () => {
    const h = makeHarness();
    await registerWorker(h, 2, 1002);
    await h.send(ADMIN, "/task muse-02 24h | Dịch chương 1 | Dịch đoạn sau:\nHello world");
    const msg = h.lastTo(1002);
    expect(msg?.text).toContain("Việc mới #1");
    expect(msg?.text).toContain("Dịch chương 1");
    expect(msg?.text).toContain("Hello world");
    expect(msg?.buttons?.[0].map((b) => b.callback_data)).toEqual(["accept:1", "error:1"]);
    expect(h.lastTo(ADMIN)?.text).toContain("Đã giao việc #1");
  });

  it("auto chọn worker rảnh / ít việc nhất", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await registerWorker(h, 2, 1002);
    await h.send(ADMIN, "/task muse-01 | Việc A | Prompt A");
    await h.send(ADMIN, "/task auto | Việc B | Prompt B");
    const assignments = [...h.store.assignments.values()];
    expect(assignments.find((a) => a.id === 2)?.slot).toBe("muse-02");
  });

  it("auto khi chưa ai đăng ký thì báo lỗi rõ ràng", async () => {
    const h = makeHarness();
    await h.send(ADMIN, "/task auto | Việc | Prompt");
    expect(h.lastTo(ADMIN)?.text).toContain("Chưa có worker nào đăng ký");
    expect(h.store.tasks.size).toBe(0);
  });

  it("all tạo đủ 20 assignment; slot đăng ký sau nhận việc đang chờ", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await h.send(ADMIN, "/task all 3d | Báo cáo tuần | Gửi tóm tắt");
    expect(h.store.assignments.size).toBe(20);
    expect(h.lastTo(ADMIN)?.text).toContain("cả 20 slot");

    await registerWorker(h, 5, 1005);
    const delivered = h.sent.filter((m) => m.chatId === 1005 && m.text.includes("Việc mới"));
    expect(delivered.length).toBe(1);
    expect(delivered[0].text).toContain("Báo cáo tuần");
  });

  it("prompt dài được chia nhiều tin, mỗi tin dưới giới hạn Telegram", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    const longPrompt = "Nội dung prompt rất dài. ".repeat(600); // ~15.000 ký tự
    await h.send(ADMIN, `/task muse-01 | Việc dài | ${longPrompt}`);
    const toWorker = h.sent.filter((m) => m.chatId === 1001);
    expect(toWorker.length).toBeGreaterThan(2);
    for (const m of toWorker) expect(m.text.length).toBeLessThanOrEqual(4096);
  });
});

describe("quyền thao tác", () => {
  it("worker thường không dùng được lệnh admin", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await h.send(1001, "/task all | X | Y");
    expect(h.lastTo(1001)?.text).toContain("chỉ dành cho admin");
    expect(h.store.tasks.size).toBe(0);
  });

  it("worker chỉ submit việc của slot mình", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await registerWorker(h, 2, 1002);
    await h.send(ADMIN, "/task muse-01 | Việc A | Prompt");
    await h.send(1002, "/submit 1 https://example.com/ket-qua");
    expect(h.lastTo(1002)?.text).toContain("không phải muse-02");
    expect(h.store.assignments.get(1)?.status).toBe("pending");
  });

  it("chỉ admin duyệt/trả qua callback; worker bấm bị chặn", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await h.send(ADMIN, "/task muse-01 | Việc A | Prompt");
    await h.send(1001, "/submit 1 https://example.com/ket-qua");
    expect(h.store.assignments.get(1)?.status).toBe("submitted");
    // Admin nhận thông báo kèm nút Duyệt/Trả lại.
    const adminMsg = h.lastTo(ADMIN);
    expect(adminMsg?.buttons?.[0].map((b) => b.callback_data)).toEqual(["approve:1", "return:1"]);

    await h.callback(1001, "approve:1");
    expect(h.store.assignments.get(1)?.status).toBe("submitted");
    expect(h.callbackAnswers.at(-1)).toContain("Chỉ admin");

    // Admin trả lại -> worker submit lại được -> admin duyệt.
    await h.callback(ADMIN, "return:1");
    expect(h.store.assignments.get(1)?.status).toBe("returned");
    await h.send(1001, "/submit 1 https://example.com/ket-qua-v2");
    expect(h.store.assignments.get(1)?.status).toBe("submitted");
    await h.callback(ADMIN, "approve:1");
    expect(h.store.assignments.get(1)?.status).toBe("approved");
  });

  it("nút Nhận việc/Báo lỗi chỉ worker của slot bấm được", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await registerWorker(h, 2, 1002);
    await h.send(ADMIN, "/task muse-01 | Việc A | Prompt");
    await h.callback(1002, "accept:1");
    expect(h.store.assignments.get(1)?.status).toBe("pending");
    await h.callback(1001, "accept:1");
    expect(h.store.assignments.get(1)?.status).toBe("accepted");
    await h.callback(1001, "error:1");
    expect(h.store.assignments.get(1)?.status).toBe("error");
    expect(h.lastTo(ADMIN)?.text).toContain("báo lỗi");
  });
});

describe("admin: status/queue/cancel/remind/workers", () => {
  it("báo cáo và hủy task đúng", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await h.send(ADMIN, "/task all | Việc chung | Prompt");
    await h.send(ADMIN, "/workers");
    const workersText = h.lastTo(ADMIN)?.text ?? "";
    expect(workersText).toContain("muse-01");
    expect(workersText).toContain("muse-20");
    expect(workersText).toContain("chưa đăng ký");

    await h.send(ADMIN, "/status");
    expect(h.lastTo(ADMIN)?.text).toContain("Worker đã đăng ký: 1/20");
    expect(h.lastTo(ADMIN)?.text).toContain("chờ nhận: 20");

    await h.send(ADMIN, "/queue");
    expect(h.lastTo(ADMIN)?.text).toContain("Việc đang mở");

    await h.send(ADMIN, "/remind 1");
    expect(h.lastTo(1001)?.text).toContain("Nhắc việc #1");

    await h.send(ADMIN, "/cancel 1");
    expect([...h.store.assignments.values()].every((a) => a.status === "cancelled")).toBe(true);
    expect(h.lastTo(1001)?.text).toContain("đã bị admin hủy");
  });
});

describe("cron nhắc quá deadline", () => {
  it("nhắc worker + admin, chống spam 6 giờ", async () => {
    const h = makeHarness();
    await registerWorker(h, 1, 1001);
    await h.send(ADMIN, "/task muse-01 1h | Việc gấp | Prompt");
    const sentBefore = h.sent.length;

    // Chưa quá deadline: cron không nhắc.
    await h.coordinator.runCron();
    expect(h.sent.length).toBe(sentBefore);

    // Quá deadline 1 giờ: nhắc cả worker và admin.
    h.setNow(h.getNow() + 2 * 3_600_000);
    await h.coordinator.runCron();
    expect(h.lastTo(1001)?.text).toContain("quá deadline");
    expect(h.lastTo(ADMIN)?.text).toContain("quá deadline");
    const afterFirstRemind = h.sent.length;

    // Cron chạy lại ngay sau đó: không spam.
    await h.coordinator.runCron();
    expect(h.sent.length).toBe(afterFirstRemind);

    // Sau 6 giờ: nhắc lại.
    h.setNow(h.getNow() + 6 * 3_600_000 + 1);
    await h.coordinator.runCron();
    expect(h.sent.length).toBeGreaterThan(afterFirstRemind);
  });
});

describe("chooseAutoWorker", () => {
  it("ưu tiên rảnh, hòa thì slot nhỏ hơn, bỏ qua slot chưa đăng ký", () => {
    const workers = [
      { slot: "muse-05", telegramId: 5, username: null, registeredAt: 0 },
      { slot: "muse-02", telegramId: 2, username: null, registeredAt: 0 },
    ];
    expect(chooseAutoWorker(workers, [])).toBe("muse-02");
    expect(
      chooseAutoWorker(workers, [{ slot: "muse-02", status: "accepted" }]),
    ).toBe("muse-05");
    // Việc đã nộp chờ duyệt không tính là bận.
    expect(
      chooseAutoWorker(workers, [{ slot: "muse-02", status: "submitted" }]),
    ).toBe("muse-02");
    expect(chooseAutoWorker([], [])).toBeNull();
  });
});
