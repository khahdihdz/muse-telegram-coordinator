import { StatsBot } from "../src/bot";
import { TelegramClient, type TelegramUpdate } from "../src/telegram";
import type { StatsUpdaterNamespace } from "../src/types";

export interface SentMessage {
  chatId: number;
  text: string;
}

export function makeHarness(
  adminIds = [999],
  options?: {
    statsFetch?: typeof fetch;
    statsUpdater?: StatsUpdaterNamespace;
  },
) {
  const sent: SentMessage[] = [];

  const fakeFetch = async (_url: string, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}"));
    if (payload.chat_id !== undefined) {
      sent.push({ chatId: payload.chat_id, text: payload.text });
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
    });
  };

  const tg = new TelegramClient("TEST_TOKEN", fakeFetch as typeof fetch);
  const bot = new StatsBot(tg, {
    adminIds,
    statsFetch: options?.statsFetch,
    statsUpdater: options?.statsUpdater,
  });

  let updateId = 1;
  const send = (userId: number, text: string, username?: string) =>
    bot.handleUpdate({
      update_id: updateId++,
      message: {
        message_id: updateId,
        from: { id: userId, username },
        chat: { id: userId, type: "private" },
        text,
      },
    } satisfies TelegramUpdate);

  return {
    sent,
    bot,
    send,
    lastTo: (chatId: number) => [...sent].reverse().find((m) => m.chatId === chatId),
  };
}
