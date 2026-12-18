import { ALL_SLOTS } from "./parse";
import { ACTIVE_STATUSES, type Assignment, type Worker } from "./types";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // bỏ ký tự dễ nhầm: I, L, O, 0, 1

export function generateInviteCode(random: () => number = secureRandom): string {
  let raw = "";
  for (let i = 0; i < 10; i++) {
    raw += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

function secureRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 0x1_0000_0000;
}

export function normalizeInviteCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]/g, "");
}

export async function hashInviteCode(code: string): Promise<string> {
  const data = new TextEncoder().encode(normalizeInviteCode(code));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Chọn worker cho /task auto: chỉ xét slot đã đăng ký,
 * ưu tiên ít việc đang hoạt động nhất (rảnh trước), hòa thì slot nhỏ hơn.
 */
export function chooseAutoWorker(
  workers: Worker[],
  assignments: Pick<Assignment, "slot" | "status">[],
): string | null {
  if (workers.length === 0) return null;
  const activeCount = new Map<string, number>();
  for (const a of assignments) {
    if (ACTIVE_STATUSES.includes(a.status)) {
      activeCount.set(a.slot, (activeCount.get(a.slot) ?? 0) + 1);
    }
  }
  const sorted = [...workers].sort((a, b) => {
    const diff =
      (activeCount.get(a.slot) ?? 0) - (activeCount.get(b.slot) ?? 0);
    if (diff !== 0) return diff;
    return ALL_SLOTS.indexOf(a.slot) - ALL_SLOTS.indexOf(b.slot);
  });
  return sorted[0].slot;
}

export function isBusy(
  slot: string,
  assignments: Pick<Assignment, "slot" | "status">[],
): boolean {
  return assignments.some(
    (a) => a.slot === slot && ACTIVE_STATUSES.includes(a.status),
  );
}

/** Chia văn bản dài thành các đoạn không vượt quá maxLen, ưu tiên cắt ở xuống dòng. */
export function splitText(text: string, maxLen: number): string[] {
  if (maxLen <= 0) throw new Error("maxLen phải dương");
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf("\n", maxLen);
    if (cut < maxLen * 0.5) cut = rest.lastIndexOf(" ", maxLen);
    if (cut < maxLen * 0.5) cut = maxLen;
    chunks.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatDeadline(ts: number | null): string {
  if (ts === null) return "không đặt";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Saigon",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

export const STATUS_LABELS: Record<string, string> = {
  pending: "chờ nhận",
  accepted: "đang làm",
  submitted: "chờ duyệt",
  approved: "đã duyệt",
  returned: "bị trả lại",
  error: "báo lỗi",
  cancelled: "đã hủy",
};
