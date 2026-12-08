/**
 * 新增测试（HoroSmith 2026-12-07，2.1.1 修订）：没放到画布上的资源不参与编译。
 *
 * 用户反馈「只添加了一张图片，打出来的 bin 却有 6 MB」的另一半原因就是
 * 工程里所有 Image / ImageArray / File 都会被编码进 bin，而画布只画 Layout 引用到的。
 */
import { describe, expect, it } from "vitest";
import { createBlankProject, createId, type WatchfaceProject, type WatchfaceResource } from "./model";
import { pruneUnreachableResources, reachableResourceNames } from "./resourceReachability";

function resource(type: WatchfaceResource["type"], name: string, attrs: Record<string, string> = {}, children: Array<Record<string, string>> = []): WatchfaceResource {
  return {
    id: createId("resource"),
    type,
    attrs: { name, ...attrs },
    children: children.map((childAttrs) => ({ id: createId("child"), attrs: childAttrs })),
  };
}

function projectWith(resources: WatchfaceResource[], refs: string[]): WatchfaceProject {
  const project = createBlankProject("O62");
  project.resources = resources;
  project.themes[0]!.layouts = refs.map((ref) => ({ id: createId("layout"), attrs: { ref: `@${ref}`, x: "0", y: "0" } }));
  return project;
}

describe("reachableResourceNames 引用可达性", () => {
  it("Layout 引用的资源可达，没被引用的图片不可达", () => {
    const project = projectWith(
      [
        resource("Image", "onCanvas", { src: "a.png" }),
        resource("Image", "notOnCanvas", { src: "b.png" }),
      ],
      ["onCanvas"],
    );
    const reachable = reachableResourceNames(project);
    expect(reachable.has("onCanvas")).toBe(true);
    expect(reachable.has("notOnCanvas")).toBe(false);
  });

  it("组合组件引用的子资源、图集帧、翻译都算可达", () => {
    const project = projectWith(
      [
        resource("Image", "icon", { src: "icon.png" }),
        resource("DataItemImageValues", "values", { ref: "@frames" }),
        resource("ImageArray", "frames", { format: "indexed8" }, [{ src: "f0.png" }, { src: "f1.png" }]),
        resource("Widget", "combo", { ref: "" }, [{ ref: "@icon" }]),
        resource("Translation", "title", {}, [{ language: "zh_CN", str: "标题" }]),
        resource("DataItemText", "label", { name: "label", string: "@title" }, [{ source: "timeHour" }]),
        resource("Image", "orphan", { src: "orphan.png" }),
      ],
      ["combo", "label", "values"],
    );
    const reachable = reachableResourceNames(project);
    expect([...reachable].sort()).toEqual(["combo", "frames", "icon", "label", "title", "values"].sort());
  });

  it("主题预览图与背景图算入口", () => {
    const project = projectWith([resource("Image", "preview", { src: "p.png" }), resource("Image", "bg", { src: "bg.png" })], []);
    project.themes[0]!.attrs.preview = "@preview";
    project.themes[0]!.attrs.bg = "@bg";
    const reachable = reachableResourceNames(project);
    expect(reachable.has("preview")).toBe(true);
    expect(reachable.has("bg")).toBe(true);
  });
});

describe("pruneUnreachableResources 只保留可达资源", () => {
  it("剔除未上画布的图片并列出名字，工程里其它资源原样保留", () => {
    const project = projectWith(
      [
        resource("Image", "onCanvas", { src: "a.png" }),
        resource("Image", "leftover", { src: "b.png" }),
        resource("ImageArray", "unusedAtlas", { format: "indexed8" }, [{ src: "c.png" }]),
      ],
      ["onCanvas"],
    );
    const result = pruneUnreachableResources(project);
    expect(result.removed.sort()).toEqual(["leftover", "unusedAtlas"].sort());
    expect(result.project.resources.map((entry) => entry.attrs.name)).toEqual(["onCanvas"]);
    // 不修改入参
    expect(project.resources).toHaveLength(3);
  });

  it("没有要剔除的资源时原样返回同一个对象", () => {
    const project = projectWith([resource("Image", "onCanvas", { src: "a.png" })], ["onCanvas"]);
    const result = pruneUnreachableResources(project);
    expect(result.project).toBe(project);
    expect(result.removed).toEqual([]);
  });
});
