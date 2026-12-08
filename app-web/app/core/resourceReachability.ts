/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1 修订）：导出前剔除「没放到画布上」的资源。
 *
 * 背景（用户反馈「只添加了一张图片，打出来的 bin 却有 6 MB」的另一半原因）：
 * `resource.bin` 会把工程里**所有** Image / ImageArray / File 资源都编码进去，
 * 而画布只画 Theme/Layout 里引用到的那些。于是「导入素材 → 放到画布 → 又删掉」留下的
 * 资源、以及用户在素材页试过但没摆上画布的图片，全都跟着打进包里 —— 用户看不见，
 * 手表却要占内存。
 *
 * 这里按**引用可达性**做一遍收口（只用于编译输入，不改工程本身，不删用户的素材）：
 *  1. 入口：每个 Topic 面（Theme）的 Layout@ref、预览图 Theme@preview、背景 Theme@bg；
 *  2. 递归：资源的任意属性值 / 子项属性值里出现的 `@资源名`（引用、翻译、微件、args…）；
 *  3. 不在可达集合里的资源不参与编译；画布上真正用到的资源一个都不会少。
 *
 * 未知引用（名字对不上任何资源）不会因此报错 —— 那本来就是校验层的事。
 */
import { getResourceName, refName, type WatchfaceProject, type WatchfaceResource } from "./model";

export interface ReachabilityResult {
  /** 只含可达资源的深拷贝（assets / themes 原样共享引用，不改动）。 */
  project: WatchfaceProject;
  /** 被排除的资源名（按原顺序），用于给用户展示。 */
  removed: string[];
}

function collectReferenceNames(attrs: Record<string, string>, sink: Set<string>): void {
  for (const value of Object.values(attrs)) {
    if (typeof value !== "string" || !value.startsWith("@")) continue;
    const name = refName(value);
    if (name) sink.add(name);
  }
}

export function reachableResourceNames(project: WatchfaceProject): Set<string> {
  const byName = new Map<string, WatchfaceResource>();
  for (const resource of project.resources) {
    const name = getResourceName(resource);
    if (name) byName.set(name, resource);
  }

  const reachable = new Set<string>();
  const pending: string[] = [];

  const visit = (name: string) => {
    if (!name || reachable.has(name)) return;
    const resource = byName.get(name);
    if (!resource) return;
    reachable.add(name);
    pending.push(name);
  };

  for (const theme of project.themes) {
    for (const layout of theme.layouts) visit(refName(layout.attrs.ref));
    for (const key of ["preview", "bg"] as const) {
      const value = theme.attrs[key];
      if (value) visit(refName(value));
    }
  }

  while (pending.length > 0) {
    const name = pending.pop()!;
    const resource = byName.get(name);
    if (!resource) continue;
    const sink = new Set<string>();
    collectReferenceNames(resource.attrs, sink);
    for (const child of resource.children) collectReferenceNames(child.attrs, sink);
    for (const referenced of sink) visit(referenced);
  }

  return reachable;
}

/**
 * 只保留可达资源（编译输入用）。没有 Layout / Theme 引用、也不被任何资源引用的资源会被剔除。
 */
export function pruneUnreachableResources(project: WatchfaceProject): ReachabilityResult {
  const reachable = reachableResourceNames(project);
  const removed: string[] = [];
  const resources: WatchfaceResource[] = [];
  for (const resource of project.resources) {
    const name = getResourceName(resource);
    if (reachable.has(name)) {
      resources.push(resource);
      continue;
    }
    removed.push(name);
  }
  if (removed.length === 0) return { project, removed };
  return { project: { ...project, resources }, removed };
}
