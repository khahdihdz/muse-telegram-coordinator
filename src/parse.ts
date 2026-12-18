export const SLOT_COUNT = 20;

export const ALL_SLOTS: string[] = Array.from({ length: SLOT_COUNT }, (_, i) =>
  formatSlot(i + 1),
);

export function formatSlot(n: number): string {
  return `muse-${String(n).padStart(2, "0")}`;
}

/** Chấp nhận: 1, 01, muse-1, muse-01 (không phân biệt hoa thường). */
export function parseSlot(input: string): string | null {
  const m = /^(?:muse-)?(\d{1,2})$/i.exec(input.trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 1 || n > SLOT_COUNT) return null;
  return formatSlot(n);
}

export function parseAdminIds(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

export type TaskTarget =
  | { kind: "slot"; slot: string }
  | { kind: "auto" }
  | { kind: "all" };

export interface ParsedTaskCommand {
  target: TaskTarget;
  /** Số mili-giây từ lúc giao việc tới deadline, null nếu không đặt. */
  deadlineMs: number | null;
  title: string;
  prompt: string;
}

export const TASK_USAGE =
  "Cú pháp: /task <muse-01|auto|all> [24h|3d] | <tiêu đề> | <prompt>\n" +
  "Ví dụ:\n/task auto 24h | Dịch chương 1 | Dịch đoạn sau sang tiếng Việt:\n<đoạn văn nhiều dòng>\n" +
  "/task muse-03 | Kiểm tra lỗi | Mở file log và tìm nguyên nhân crash.\n" +
  "/task all 3d | Báo cáo tuần | Gửi tóm tắt công việc tuần này.";

const DEADLINE_RE = /^(\d+)(h|d)$/i;

export function parseDeadlineToken(token: string): number | null {
  const m = DEADLINE_RE.exec(token.trim());
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isInteger(value) || value <= 0) return null;
  const ms = m[2].toLowerCase() === "h" ? value * 3_600_000 : value * 86_400_000;
  if (ms > 365 * 86_400_000) return null;
  return ms;
}

/**
 * Parse phần sau lệnh /task.
 * Định dạng: <target> [deadline] | <tiêu đề> | <prompt nhiều dòng, có thể chứa dấu |>
 */
export function parseTaskCommand(
  rest: string,
): { ok: true; value: ParsedTaskCommand } | { ok: false; error: string } {
  const firstBar = rest.indexOf("|");
  if (firstBar === -1) {
    return { ok: false, error: `Thiếu dấu | ngăn cách.\n${TASK_USAGE}` };
  }
  const head = rest.slice(0, firstBar).trim();
  const afterFirst = rest.slice(firstBar + 1);
  const secondBar = afterFirst.indexOf("|");
  if (secondBar === -1) {
    return {
      ok: false,
      error: `Thiếu dấu | thứ hai giữa tiêu đề và prompt.\n${TASK_USAGE}`,
    };
  }
  const title = afterFirst.slice(0, secondBar).trim();
  const prompt = afterFirst.slice(secondBar + 1).trim();
  if (!title) return { ok: false, error: `Tiêu đề trống.\n${TASK_USAGE}` };
  if (title.length > 200)
    return { ok: false, error: "Tiêu đề quá dài (tối đa 200 ký tự)." };
  if (!prompt) return { ok: false, error: `Prompt trống.\n${TASK_USAGE}` };

  const tokens = head.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 2) {
    return { ok: false, error: `Phần đích/deadline không hợp lệ.\n${TASK_USAGE}` };
  }
  const targetToken = tokens[0].toLowerCase();
  let target: TaskTarget;
  if (targetToken === "auto") target = { kind: "auto" };
  else if (targetToken === "all") target = { kind: "all" };
  else {
    const slot = parseSlot(targetToken);
    if (!slot) {
      return {
        ok: false,
        error: `Đích "${tokens[0]}" không hợp lệ. Dùng muse-01..muse-20, auto hoặc all.\n${TASK_USAGE}`,
      };
    }
    target = { kind: "slot", slot };
  }

  let deadlineMs: number | null = null;
  if (tokens.length === 2) {
    deadlineMs = parseDeadlineToken(tokens[1]);
    if (deadlineMs === null) {
      return {
        ok: false,
        error: `Deadline "${tokens[1]}" không hợp lệ. Dùng dạng 24h (giờ) hoặc 3d (ngày), tối đa 365d.\n${TASK_USAGE}`,
      };
    }
  }

  return { ok: true, value: { target, deadlineMs, title, prompt } };
}

/** Tách lệnh và phần còn lại: "/task@BotName abc" -> {command:"task", rest:"abc"} */
export function parseCommand(
  text: string,
): { command: string; rest: string } | null {
  const m = /^\/([a-zA-Z0-9_]+)(?:@\S+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  return { command: m[1].toLowerCase(), rest: (m[2] ?? "").trim() };
}
