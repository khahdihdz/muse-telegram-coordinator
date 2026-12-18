import { describe, expect, it } from "vitest";
import { generateInviteCode, hashInviteCode, normalizeInviteCode, splitText } from "../src/logic";
import { parseAdminIds, parseCommand, parseSlot, parseTaskCommand } from "../src/parse";
import { splitPrompt } from "../src/coordinator";

describe("parseSlot", () => {
  it("chuẩn hóa các dạng hợp lệ", () => {
    expect(parseSlot("1")).toBe("muse-01");
    expect(parseSlot("01")).toBe("muse-01");
    expect(parseSlot("muse-3")).toBe("muse-03");
    expect(parseSlot("MUSE-20")).toBe("muse-20");
  });
  it("từ chối slot ngoài 1-20 và chuỗi lạ", () => {
    expect(parseSlot("0")).toBeNull();
    expect(parseSlot("21")).toBeNull();
    expect(parseSlot("muse-00")).toBeNull();
    expect(parseSlot("abc")).toBeNull();
    expect(parseSlot("")).toBeNull();
  });
});

describe("parseTaskCommand", () => {
  it("parse slot + deadline giờ + prompt nhiều dòng", () => {
    const r = parseTaskCommand("muse-03 24h | Dịch chương 1 | Dòng một\nDòng hai | vẫn thuộc prompt");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.target).toEqual({ kind: "slot", slot: "muse-03" });
      expect(r.value.deadlineMs).toBe(24 * 3_600_000);
      expect(r.value.title).toBe("Dịch chương 1");
      expect(r.value.prompt).toContain("Dòng hai | vẫn thuộc prompt");
    }
  });
  it("parse auto không deadline", () => {
    const r = parseTaskCommand("auto | Kiểm tra lỗi | Tìm nguyên nhân crash");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.target).toEqual({ kind: "auto" });
      expect(r.value.deadlineMs).toBeNull();
    }
  });
  it("parse all + deadline ngày", () => {
    const r = parseTaskCommand("all 3d | Báo cáo | Gửi tóm tắt");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.target).toEqual({ kind: "all" });
      expect(r.value.deadlineMs).toBe(3 * 86_400_000);
    }
  });
  it("báo lỗi cú pháp kèm ví dụ", () => {
    for (const bad of [
      "muse-03 thiếu dấu ngăn",
      "muse-03 | chỉ tiêu đề",
      "muse-99 | Tiêu đề | Prompt",
      "auto 24x | Tiêu đề | Prompt",
      "auto |  | Prompt",
      "auto | Tiêu đề | ",
      "| Tiêu đề | Prompt",
    ]) {
      const r = parseTaskCommand(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });
});

describe("parseCommand / parseAdminIds", () => {
  it("tách lệnh có @botname", () => {
    expect(parseCommand("/task@MyBot auto | A | B")).toEqual({
      command: "task",
      rest: "auto | A | B",
    });
    expect(parseCommand("không phải lệnh")).toBeNull();
  });
  it("parse danh sách admin", () => {
    expect(parseAdminIds("111, 222,abc,,333")).toEqual([111, 222, 333]);
    expect(parseAdminIds("")).toEqual([]);
    expect(parseAdminIds(undefined)).toEqual([]);
  });
});

describe("mã mời", () => {
  it("sinh mã đúng định dạng và hash ổn định, không lộ mã gốc", async () => {
    const code = generateInviteCode(() => 0);
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{2}$/);
    const hash = await hashInviteCode(code);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(normalizeInviteCode(code));
    // Nhập thường / bỏ gạch ngang vẫn khớp hash.
    expect(await hashInviteCode(code.toLowerCase().replace(/-/g, ""))).toBe(hash);
    expect(await hashInviteCode("XXXX-XXXX-XX")).not.toBe(hash);
  });
});

describe("chia nhỏ tin nhắn dài", () => {
  it("splitText không đoạn nào vượt giới hạn", () => {
    const long = Array.from({ length: 500 }, (_, i) => `dòng ${i} nội dung dài vừa phải`).join("\n");
    const chunks = splitText(long, 1000);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(1000);
  });
  it("splitText giữ nguyên văn bản ngắn", () => {
    expect(splitText("ngắn", 100)).toEqual(["ngắn"]);
  });
  it("splitPrompt tôn trọng ngân sách đoạn đầu và các đoạn sau", () => {
    const prompt = "x".repeat(10_000);
    const chunks = splitPrompt(prompt, 3000, 3700);
    expect(chunks[0].length).toBeLessThanOrEqual(3000);
    for (const c of chunks.slice(1)) expect(c.length).toBeLessThanOrEqual(3700);
    expect(chunks.join("").length).toBe(10_000);
  });
});
