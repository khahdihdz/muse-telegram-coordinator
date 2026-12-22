import { describe, expect, it } from "vitest";
import { parseAdminIds, parseCommand } from "../src/parse";

describe("parseAdminIds", () => {
  it("tách danh sách ID ngăn cách dấu phẩy, bỏ khoảng trắng và mục rác", () => {
    expect(parseAdminIds("111, 222 ,abc,333")).toEqual([111, 222, 333]);
    expect(parseAdminIds("")).toEqual([]);
    expect(parseAdminIds(undefined)).toEqual([]);
  });
});

describe("parseCommand", () => {
  it("tách lệnh và phần còn lại, bỏ @BotName", () => {
    expect(parseCommand("/online")).toEqual({ command: "online", rest: "" });
    expect(parseCommand("/Online@LauBot abc")).toEqual({ command: "online", rest: "abc" });
    expect(parseCommand("không phải lệnh")).toBeNull();
  });
});
