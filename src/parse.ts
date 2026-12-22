/** Danh sách Telegram ID admin từ secret, ngăn cách bằng dấu phẩy. */
export function parseAdminIds(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

/** Tách lệnh và phần còn lại: "/online@BotName abc" -> {command:"online", rest:"abc"} */
export function parseCommand(
  text: string,
): { command: string; rest: string } | null {
  const m = /^\/([a-zA-Z0-9_]+)(?:@\S+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  return { command: m[1].toLowerCase(), rest: (m[2] ?? "").trim() };
}
