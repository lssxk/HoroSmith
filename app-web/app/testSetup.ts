/**
 * 新增文件（HoroSmith 2026-12-04）：vitest 环境补丁。
 * jsdom 的 URL.createObjectURL 只接受 jsdom 自己的 Blob，而 Node 24 的全局 Blob 是 undici 实现，
 * 会抛 "reading '_buffer'". 这里换成内存实现，行为与浏览器一致（生成/回收 object URL）。
 */
const store = new Map<string, Blob>();
let sequence = 0;

if (typeof URL !== "undefined") {
  URL.createObjectURL = (blob: Blob): string => {
    const url = `blob:horosmith-test/${sequence++}`;
    store.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = (url: string): void => {
    store.delete(url);
  };
}
