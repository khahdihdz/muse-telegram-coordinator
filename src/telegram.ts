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

  private async call(method: string, payload: Record<string, unknown>): Promise<void> {
    try {
      const res = await this.fetchFn(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        console.error(`Telegram ${method} failed`, res.status, body.slice(0, 300));
      } else {
        console.log(`Telegram ${method} ok`, res.status);
      }
    } catch (err) {
      // Không để lỗi gửi tin làm sập webhook; Telegram sẽ không retry vô hạn.
      console.error(
        `Telegram ${method} fetch error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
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

  async answerCallback(callbackQueryId: string, text?: string): Promise<void> {
    await this.call("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
    });
  }
}
