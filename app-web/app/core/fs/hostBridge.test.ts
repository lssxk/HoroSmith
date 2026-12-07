/**
 * 新增（HoroSmith 2026-12-08，dev.10）：宿主桥分片传输。
 *
 * 用户反馈「导不出来 / SAF 无法使用」，最可能断在分片协议：片太大、片序错、失败没有重试。
 * 这里用 MessageChannel 模拟 Kotlin 宿主，逐条断言：
 *   - 每片不超过 64 KB，总字节数不变；
 *   - 分片按 index 递增且只发送一次；
 *   - finish 返回 kind/note 原样传给界面；
 *   - 第一次整轮失败会 abort 并自动重试一轮。
 */
import { describe, expect, it } from "vitest";
import { exportBytesToDownloads } from "./hostBridge";

type HostMessage = {
  id: number;
  method: string;
  params: Record<string, unknown>;
};

function connectFakeHost(handler: (message: HostMessage, reply: (payload: unknown) => void) => void): void {
  const channel = new MessageChannel();
  channel.port1.onmessage = (event: MessageEvent) => {
    const message = (typeof event.data === "string" ? JSON.parse(event.data) : event.data) as HostMessage;
    handler(message, (payload) => channel.port1.postMessage(JSON.stringify(payload)));
  };
  channel.port1.start?.();
  window.dispatchEvent(new MessageEvent("message", {
    data: { __horosmith_bridge__: 1 },
    ports: [channel.port2],
  }));
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("宿主桥：分片传输", () => {
  it("每片 ≤ 64 KB，字节总数不变，进度单调递增", async () => {
    const chunkSizes: number[] = [];
    const indexes: number[] = [];
    const progress: number[] = [];
    let finishCount = 0;

    connectFakeHost((message, reply) => {
      if (message.method === "fs.transferBegin") {
        reply({ id: message.id, ok: true, result: { token: `token-${finishCount}` } });
        return;
      }
      if (message.method === "fs.transferChunk") {
        const bytes = message.params.bytes as string;
        chunkSizes.push(atob(bytes).length);
        indexes.push(message.params.index as number);
        reply({ id: message.id, ok: true, result: { index: message.params.index } });
        return;
      }
      if (message.method === "fs.transferFinish") {
        finishCount += 1;
        reply({
          id: message.id,
          ok: true,
          result: { kind: "downloads", path: "下载/制作表盘导出/resource.bin" },
        });
        return;
      }
      reply({ id: message.id, ok: true, result: {} });
    });
    await flush();

    const bytes = new Uint8Array(200 * 1024);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 251;
    const outcome = await exportBytesToDownloads(bytes, "resource.bin", {
      onProgress: (ratio) => progress.push(ratio),
    });

    expect(outcome.kind).toBe("downloads");
    expect(outcome.path).toContain("制作表盘导出");
    expect(finishCount).toBe(1);
    expect(chunkSizes.length).toBeGreaterThan(1);
    expect(Math.max(...chunkSizes)).toBeLessThanOrEqual(64 * 1024);
    expect(chunkSizes.reduce((sum, size) => sum + size, 0)).toBe(bytes.length);
    expect(indexes).toEqual(indexes.map((_value, index) => index));
    expect(progress).toEqual([...progress].sort((left, right) => left - right));
    expect(progress.at(-1)).toBe(1);
  });

  it("第一轮失败会 abort 并自动重试，第二轮成功", async () => {
    let begins = 0;
    let finishes = 0;
    let aborts = 0;

    connectFakeHost((message, reply) => {
      if (message.method === "fs.transferBegin") {
        begins += 1;
        reply({ id: message.id, ok: true, result: { token: `token-${begins}` } });
        return;
      }
      if (message.method === "fs.transferChunk") {
        reply({ id: message.id, ok: true, result: {} });
        return;
      }
      if (message.method === "fs.transferFinish") {
        finishes += 1;
        if (finishes === 1) {
          reply({ id: message.id, ok: false, error: { code: "E_IO", message: "模拟写入失败" } });
          return;
        }
        reply({ id: message.id, ok: true, result: { kind: "document", path: "resource.bin" } });
        return;
      }
      if (message.method === "fs.transferAbort") {
        aborts += 1;
      }
      reply({ id: message.id, ok: true, result: {} });
    });
    await flush();

    const outcome = await exportBytesToDownloads(new Uint8Array(1024), "resource.bin");
    expect(begins).toBe(2);
    expect(finishes).toBe(2);
    expect(aborts).toBeGreaterThanOrEqual(1);
    expect(outcome.kind).toBe("document");
  });

  it("宿主要求落到应用专属目录时，kind=app 与 note 原样返回（界面据此改走系统对话框）", async () => {
    connectFakeHost((message, reply) => {
      if (message.method === "fs.transferBegin") {
        reply({ id: message.id, ok: true, result: { token: "t-app" } });
        return;
      }
      if (message.method === "fs.transferFinish") {
        reply({
          id: message.id,
          ok: true,
          result: {
            kind: "app",
            path: "/storage/emulated/0/Android/data/com.horosmith.app/files/制作表盘导出/resource.bin",
            note: "系统不允许直接写公共下载目录",
          },
        });
        return;
      }
      reply({ id: message.id, ok: true, result: {} });
    });
    await flush();

    const outcome = await exportBytesToDownloads(new Uint8Array(8), "resource.bin");
    expect(outcome.kind).toBe("app");
    expect(outcome.note).toContain("系统不允许直接写公共下载目录");
  });
});
