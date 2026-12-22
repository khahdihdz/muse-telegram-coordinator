export interface InlineButton {
  text: string;
  callback_data: string;
}

export interface TelegramUser {
  id: number;
  username?: string;
  first_name?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: TelegramUser;
    chat: { id: number; type: string };
    text?: string;
  };
  callback_query?: {
    id: string;
    from: TelegramUser;
    message?: { message_id: number; chat: { id: number; type: string } };
    data?: string;
  };
}

type FetchFn = typeof fetch;

export class TelegramClient {
  private readonly token: string;

  constructor(
    token: string,
    // Không gán thẳng `fetch` làm giá trị mặc định: trên Cloudflare Workers,
    // gọi fetch qua thuộc tính của object sẽ lỗi "Illegal invocation".
    private readonly fetchFn: FetchFn = (input, init) => fetch(input, init),
  ) {
    // Secret dán từ điện thoại dễ dính khoảng trắng/xuống dòng ở hai đầu,
    // làm URL gọi Telegram API không hợp lệ và fetch lỗi ngay lập tức.
    this.token = (token ?? "").trim();
  }

  private async callRaw(
    method: string,
    payload: Record<string, unknown>,
  ): Promise<{ ok: boolean; result?: unknown; description?: string }> {
    try {
      const res = await this.fetchFn(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        result?: unknown;
        description?: string;
      } | null;
      if (!res.ok || body?.ok !== true) {
        console.error(
          `Telegram ${method} failed`,
          res.status,
          (body?.description ?? "").slice(0, 300),
        );
        return { ok: false, description: body?.description };
      }
      console.log(`Telegram ${method} ok`, res.status);
      return { ok: true, result: body.result };
    } catch (err) {
      // Không để lỗi gửi tin làm sập webhook; Telegram sẽ không retry vô hạn.
      console.error(
        `Telegram ${method} fetch error: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { ok: false, description: err instanceof Error ? err.message : String(err) };
    }
  }

  private async call(method: string, payload: Record<string, unknown>): Promise<void> {
    await this.callRaw(method, payload);
  }

  async sendMessage(
    chatId: number,
    text: string,
    buttons?: InlineButton[][],
  ): Promise<void> {
    const payload: Record<string, unknown> = {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    };
    if (buttons && buttons.length > 0) {
      payload.reply_markup = { inline_keyboard: buttons };
    }
    await this.call("sendMessage", payload);
  }

  /** Gửi tin và trả message_id (null nếu gửi thất bại). */
  async sendMessageWithId(chatId: number, text: string): Promise<number | null> {
    const res = await this.callRaw("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    const id = (res.result as { message_id?: unknown } | undefined)?.message_id;
    return res.ok && typeof id === "number" ? id : null;
  }

  /**
   * Sửa nội dung tin đã gửi.
   * "gone" = tin không còn tồn tại/không sửa được nữa, cần gửi tin mới.
   */
  async editMessageText(
    chatId: number,
    messageId: number,
    text: string,
  ): Promise<"ok" | "not-modified" | "gone" | "error"> {
    const res = await this.callRaw("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    if (res.ok) return "ok";
    const desc = (res.description ?? "").toLowerCase();
    if (desc.includes("message is not modified")) return "not-modified";
    if (
      desc.includes("message to edit not found") ||
      desc.includes("message can't be edited") ||
      desc.includes("message_id_invalid") ||
      desc.includes("message identifier is not specified")
    ) {
      return "gone";
    }
    return "error";
  }

  /** Ghim tin; false nếu không có quyền ghim (vẫn sửa tin bình thường). */
  async pinChatMessage(chatId: number, messageId: number): Promise<boolean> {
    const res = await this.callRaw("pinChatMessage", {
      chat_id: chatId,
      message_id: messageId,
      disable_notification: true,
    });
    return res.ok;
  }

  async answerCallback(callbackQueryId: string, text?: string): Promise<void> {
    await this.call("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
    });
  }
}
