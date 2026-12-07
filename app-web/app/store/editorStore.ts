/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-09：
 * addLayout 按实测尺寸居中、addResourceToCanvas/applyScaledResource、setChildSources 一次提交图集帧序、pruneNoopAttributes / seedRequiredChildren
 * 上游：vendor/VelaWatchFaceEditor/src/store/editorStore.ts；改动明细见 app-web/MODIFICATIONS.md。
 */

import { create } from "zustand";
import {
  cloneProject,
  createBlankProject,
  createId,
  DEVICE_SIZES,
  getResourceName,
  isReservedAssetFolder,
  watchfaceDisplayName,
  type Attributes,
  type DeviceType,
  type Diagnostic,
  type ProjectAsset,
  type ResourceType,
  type WatchfaceProject,
  type WatchfaceResource,
  type WatchfaceTheme,
} from "../core/model";
import { RESOURCE_DEFINITION_MAP, VISUAL_RESOURCE_TYPES } from "../editor/manifestEditorSchema";
import { placementForResource } from "../core/layoutPlacement";
import {
  isDeviceAttributeEditable,
  isDeviceResourceEditable,
} from "../editor/deviceEditorCapabilities";
import {
  applyHistoryPatch,
  type HistoryPatch,
  type LayoutAttrPatch,
  type ResourceAttrPatch,
  type ThemeAttrPatch,
  type ChildAttrPatch,
} from "./patchHistory";

export type Selection =
  | { kind: "project" }
  | { kind: "theme"; themeId: string }
  | { kind: "layout"; themeId: string; layoutId: string }
  | { kind: "resource"; resourceId: string }
  | { kind: "asset"; path: string };

export type GridMode = "none" | "corner" | "center";

export type PreviewBackground = "light-checker" | "dark-checker" | "black" | "white";

export interface EditorState {
  project: WatchfaceProject;
  selectedThemeId: string;
  selection: Selection;
  navigationBack: Selection[];
  navigationForward: Selection[];
  parseDiagnostics: Diagnostic[];
  history: WatchfaceProject[];
  future: WatchfaceProject[];
  historyPatches: HistoryPatch[];
  futurePatches: HistoryPatch[];
  contentRevision: number;
  savedRevision: number;
  savedSnapshot: string | null;
  savedSummary: SavedSnapshotSummary | null;
  zoom: number;
  gridMode: GridMode;
  showGrid: boolean;
  previewColor: string;
  previewTemperatureUnit: "celsius" | "fahrenheit";
  previewMetrics: Record<string, number | string>;
  previewBackground: PreviewBackground;
  setPreviewBackground: (bg: PreviewBackground) => void;
  loadProject: (project: WatchfaceProject, diagnostics?: Diagnostic[], saved?: boolean) => void;
  resetProject: (device?: DeviceType) => void;
  markSaved: () => void;
  setParseDiagnostics: (diagnostics: Diagnostic[]) => void;
  setSelection: (selection: Selection) => void;
  navigateTo: (selection: Selection) => void;
  navigateBack: () => void;
  navigateForward: () => void;
  setSelectedTheme: (themeId: string) => void;
  setZoom: (zoom: number) => void;
  setGridMode: (mode: GridMode) => void;
  setShowGrid: (show: boolean) => void;
  setPreviewColor: (color: string) => void;
  setPreviewTemperatureUnit: (unit: "celsius" | "fahrenheit") => void;
  setPreviewMetric: (source: string, value: number | string | undefined) => void;
  setPreviewMetrics: (metrics: Record<string, number | string>) => void;
  resetPreviewMetrics: () => void;
  updateWatchface: (key: string, value: string) => void;
  updateDescription: (key: string, value: string) => void;
  updateCanvas: (width: number, height: number, radius: number) => void;
  updateDevice: (device: DeviceType) => void;
  addResource: (type: ResourceType, attrs?: Attributes) => string;
  updateResource: (resourceId: string, key: string, value: string) => void;
  removeResource: (resourceId: string) => void;
  reorderResource: (resourceId: string, targetIndex: number) => void;
  duplicateResource: (resourceId: string) => void;
  addChild: (resourceId: string, attrs: Attributes) => void;
  updateChild: (resourceId: string, childId: string, key: string, value: string) => void;
  removeChild: (resourceId: string, childId: string) => void;
  reorderChild: (resourceId: string, childId: string, targetIndex: number) => void;
  /**
   * 新增（HoroSmith 2026-12-09，dev.11）：一次写定同类型子项顺序（图集帧序）。
   * 数字图集要按「帧 0..9 = 0..9、帧 10 = 负号、帧 11 = 小数点」重排；
   * 逐个 add/remove 会产生 12 条历史和 12 次重渲染，这里合并成一次提交。
   */
  setChildSources: (resourceId: string, sources: string[]) => void;
  replaceAssets: (assets: WatchfaceProject["assets"]) => void;
  replaceAssetLibrary: (assets: WatchfaceProject["assets"], folders: string[]) => void;
  syncAssetLibrary: (assets: WatchfaceProject["assets"], folders: string[]) => void;
  renameAsset: (path: string, newName: string) => "moved" | "same" | "missing" | "conflict";
  addAsset: (asset: ProjectAsset) => void;
  updateAssetContent: (path: string, content: string) => boolean;
  removeAsset: (path: string) => boolean;
  addAssetFolder: (path: string) => boolean;
  removeAssetFolder: (path: string) => boolean;
  moveAssets: (sourcePaths: string[], targetFolder: string) => "moved" | "same" | "missing" | "conflict";
  moveAssetFolder: (sourcePath: string, targetFolder: string) => "moved" | "same" | "missing" | "conflict" | "invalid";
  renameAssetFolder: (sourcePath: string, newName: string) => "moved" | "same" | "missing" | "conflict";
  addTheme: (type?: "normal" | "AOD") => void;
  duplicateTheme: (themeId: string) => void;
  updateTheme: (themeId: string, key: string, value: string) => void;
  removeTheme: (themeId: string) => void;
  addLayout: (resourceId: string) => void;
  /** 新建资源并直接放到当前样式画布中心（一步完成，供手机端「添加组件」使用）。 */
  addResourceToCanvas: (type: ResourceType, attrs?: Attributes) => string;
  /** 新建资源并一次写入全部子项（图集一键生成，避免十几次 undo）。 */
  addResourceWithChildren: (type: ResourceType, attrs: Attributes, children: Attributes[]) => string;
  /** 缩放后落地：替换素材字节 + 更新资源属性，一次 commit 保证可撤销。 */
  applyScaledResource: (resourceId: string, attrs: Attributes, assets: Record<string, ProjectAsset>) => void;
  updateLayout: (themeId: string, layoutId: string, attrs: Partial<Attributes>) => void;
  removeLayout: (themeId: string, layoutId: string) => void;
  duplicateLayout: (themeId: string, layoutId: string) => void;
  moveLayout: (themeId: string, layoutId: string, direction: -1 | 1) => void;
  reorderLayout: (themeId: string, layoutId: string, targetIndex: number) => void;
  undo: () => void;
  redo: () => void;
  applyHistoryPatchAction: (patch: HistoryPatch, reverse?: boolean) => void;
}

function uniqueName(project: WatchfaceProject, base: string): string {
  const names = new Set(project.resources.map(getResourceName));
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base}_${index}`)) index += 1;
  return `${base}_${index}`;
}

/**
 * 修复（HoroSmith 2026-12-06，dev.7）：新建资源时不要再把「设备不支持、值又等于格式默认值」的属性写进去。
 *
 * 这类属性等价于没写，但 dev.6 及更早版本会把 defaults 原样落进 manifest.xml，
 * 校验时又按「属性存在就是要用」来检查设备能力，于是 O62 上凭空多出 7 个
 * `设备 O62 不支持 DataItem*.supportRecolor`。非默认值仍然保留 —— 那是真实设计意图。
 */
function pruneNoopAttributes(
  device: DeviceType,
  target: string,
  attrs: Attributes,
  defaults: Attributes,
): Attributes {
  return Object.fromEntries(
    Object.entries(attrs).filter(([key, value]) => {
      if (value === "" || value === undefined) return false;
      if (isDeviceAttributeEditable(device, target, key)) return true;
      return defaults[key] !== value;
    }),
  );
}

/** 子属性只保留设备支持的、非空的键。 */
function deviceChildAttributes(device: DeviceType, target: string, attrs: Attributes): Attributes {
  return Object.fromEntries(
    Object.entries(attrs).filter(([key, value]) => value !== "" && value !== undefined && isDeviceAttributeEditable(device, target, key)),
  );
}

/**
 * 修复（HoroSmith 2026-12-06，dev.7）：Translation 与 Slot 在格式里都要求至少一个子项，
 * 而 dev.6 的「添加资源」只建空壳，于是导出被
 * `Translation 至少需要一个 Item` / `Slot 槽位至少需要包含微件` 拦住。
 * 现在创建时就补齐：翻译给一条中文条目；槽位连带建一个空微件并引用它。
 */
function seedRequiredChildren(project: WatchfaceProject, resource: WatchfaceResource): void {
  const childTag = RESOURCE_DEFINITION_MAP[resource.type].child?.tag;
  if (!childTag) return;
  const childTarget = `${resource.type}/${childTag}`;

  if (resource.type === "Translation" && resource.children.length === 0) {
    resource.children.push({
      id: createId("child"),
      attrs: deviceChildAttributes(project.device, childTarget, { language: "zh_CN", str: "表盘名称" }),
    });
    return;
  }

  if (resource.type === "Slot" && resource.children.length === 0 && isDeviceResourceEditable(project.device, "Widget")) {
    const widgetDefaults = pruneNoopAttributes(
      project.device,
      "Widget",
      { ...RESOURCE_DEFINITION_MAP.Widget.defaults },
      RESOURCE_DEFINITION_MAP.Widget.defaults,
    );
    const widgetName = uniqueName(project, widgetDefaults.name || "Widget1");
    project.resources.push({
      id: createId("resource"),
      type: "Widget",
      attrs: { ...widgetDefaults, name: widgetName },
      children: [],
    });
    resource.children.push({
      id: createId("child"),
      attrs: deviceChildAttributes(project.device, childTarget, { ref: `@${widgetName}` }),
    });
  }
}

function replaceResourceReferences(project: WatchfaceProject, previousName: string, nextName: string): void {
  const previousRef = `@${previousName}`;
  const nextRef = `@${nextName}`;
  const replaceIn = (attrs: Attributes) => {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === previousRef) attrs[key] = nextRef;
    }
  };
  replaceIn(project.watchface);
  for (const resource of project.resources) {
    replaceIn(resource.attrs);
    for (const child of resource.children) replaceIn(child.attrs);
  }
  for (const theme of project.themes) {
    replaceIn(theme.attrs);
    for (const layout of theme.layouts) replaceIn(layout.attrs);
  }
}

function normalizeAttributes(attrs: Attributes | undefined): Record<string, string> {
  if (!attrs) return {};
  const normalized: Record<string, string> = {};
  const keys = Object.keys(attrs).filter((key) => attrs[key] !== undefined && attrs[key] !== "").sort();
  for (const key of keys) {
    normalized[key] = attrs[key];
  }
  return normalized;
}

function normalizeDescription(project: WatchfaceProject): Record<string, string> {
  const isRound = project.canvas.radius >= Math.min(project.canvas.width, project.canvas.height) / 2 && project.canvas.width === project.canvas.height;
  const desc = {
    ...project.description,
    name: watchfaceDisplayName(project),
    deviceType: project.device,
    size: `${project.canvas.width}x${project.canvas.height}`,
    pkgName: project.watchface.id ?? project.description.pkgName ?? "",
    shape: project.description.shape || (isRound ? "round" : "square"),
    watchOS: project.description.watchOS || "vela",
  };
  return normalizeAttributes(desc);
}

export interface SavedSnapshotSummary {
  resourceCount: number;
  childCount: number;
  themeCount: number;
  layoutCount: number;
  checksum?: number;
}

export function calculateProjectChecksum(project: WatchfaceProject): number {
  let hash = 0x811c9dc5;
  const updateStr = (str: string | undefined) => {
    if (!str) return;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  };

  updateStr(project.device);
  updateStr(String(project.canvas.width));
  updateStr(String(project.canvas.height));

  for (const res of project.resources) {
    updateStr(res.id);
    updateStr(res.type);
    for (const key of Object.keys(res.attrs).sort()) {
      updateStr(key);
      updateStr(res.attrs[key]);
    }
    for (const child of res.children) {
      updateStr(child.id);
      for (const key of Object.keys(child.attrs).sort()) {
        updateStr(key);
        updateStr(child.attrs[key]);
      }
    }
  }

  for (const theme of project.themes) {
    updateStr(theme.id);
    for (const key of Object.keys(theme.attrs).sort()) {
      updateStr(key);
      updateStr(theme.attrs[key]);
    }
    for (const layout of theme.layouts) {
      updateStr(layout.id);
      for (const key of Object.keys(layout.attrs).sort()) {
        updateStr(key);
        updateStr(layout.attrs[key]);
      }
    }
  }

  return hash >>> 0;
}

export function getProjectSummary(project: WatchfaceProject): SavedSnapshotSummary {
  let childCount = 0;
  for (const res of project.resources) childCount += res.children.length;
  let layoutCount = 0;
  for (const th of project.themes) layoutCount += th.layouts.length;
  return {
    resourceCount: project.resources.length,
    childCount,
    themeCount: project.themes.length,
    layoutCount,
    checksum: calculateProjectChecksum(project),
  };
}

const snapshotCache = new WeakMap<WatchfaceProject, string>();

export function serializeProjectSnapshot(project: WatchfaceProject | null | undefined): string {
  if (!project) return "";
  const cached = snapshotCache.get(project);
  if (cached !== undefined) return cached;
  const normalized = {
    device: project.device,
    canvas: {
      width: project.canvas.width,
      height: project.canvas.height,
      radius: project.canvas.radius,
    },
    description: normalizeDescription(project),
    watchface: normalizeAttributes(project.watchface),
    resources: project.resources.map((resource) => ({
      id: resource.id,
      type: resource.type,
      attrs: normalizeAttributes(resource.attrs),
      children: resource.children.map((child) => ({
        id: child.id,
        attrs: normalizeAttributes(child.attrs),
      })),
    })),
    themes: project.themes.map((theme) => ({
      id: theme.id,
      attrs: normalizeAttributes(theme.attrs),
      layouts: theme.layouts.map((layout) => ({
        id: layout.id,
        attrs: normalizeAttributes(layout.attrs),
      })),
    })),
    manifestExtensions: project.manifestExtensions.map((ext) => ({
      id: ext.id,
      parent: ext.parent,
      parentId: ext.parentId,
      index: ext.index,
      xml: ext.xml,
    })),
  };
  const result = JSON.stringify(normalized);
  snapshotCache.set(project, result);
  return result;
}

function commit(
  state: EditorState,
  mutate: (project: WatchfaceProject) => void,
): Pick<EditorState, "project" | "history" | "future" | "contentRevision" | "savedRevision"> {
  const next = cloneProject(state.project);
  mutate(next);
  const nextRevision = state.contentRevision + 1;
  const isMatchingSaved = (() => {
    if (state.savedSnapshot === null) return false;
    if (state.savedSummary) {
      if (next.resources.length !== state.savedSummary.resourceCount) return false;
      let childCount = 0;
      for (const res of next.resources) childCount += res.children.length;
      if (childCount !== state.savedSummary.childCount) return false;
      if (next.themes.length !== state.savedSummary.themeCount) return false;
      let layoutCount = 0;
      for (const th of next.themes) layoutCount += th.layouts.length;
      if (layoutCount !== state.savedSummary.layoutCount) return false;
      if (state.savedSummary.checksum !== undefined && calculateProjectChecksum(next) !== state.savedSummary.checksum) {
        return false;
      }
    }
    return serializeProjectSnapshot(next) === state.savedSnapshot;
  })();
  return {
    project: next,
    history: [...state.history.slice(-49), state.project],
    future: [],
    contentRevision: nextRevision,
    savedRevision: isMatchingSaved ? nextRevision : state.savedRevision,
  };
}

function isSameSelection(a: Selection, b: Selection): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "project":
      return true;
    case "theme":
      return a.themeId === (b as typeof a).themeId;
    case "layout":
      return a.themeId === (b as typeof a).themeId && a.layoutId === (b as typeof a).layoutId;
    case "resource":
      return a.resourceId === (b as typeof a).resourceId;
    case "asset":
      return a.path === (b as typeof a).path;
  }
}

function selectionState(state: EditorState, selection: Selection): Partial<EditorState> {
  if (isSameSelection(state.selection, selection)) return {};
  return {
    selection,
    selectedThemeId: selection.kind === "theme" || selection.kind === "layout" ? selection.themeId : state.selectedThemeId,
    navigationBack: [...state.navigationBack.slice(-29), state.selection],
    navigationForward: [],
  };
}

const INITIAL_PREVIEW_BG: PreviewBackground =
  typeof window !== "undefined" && typeof localStorage !== "undefined"
    ? ((localStorage.getItem("vela_preview_bg") as PreviewBackground) || "light-checker")
    : "light-checker";

if (typeof document !== "undefined") {
  document.documentElement.setAttribute("data-preview-bg", INITIAL_PREVIEW_BG);
}

const initialProject = createBlankProject();

export const useEditorStore = create<EditorState>((set, get) => ({
  project: initialProject,
  selectedThemeId: initialProject.themes[0].id,
  selection: { kind: "project" },
  navigationBack: [],
  navigationForward: [],
  parseDiagnostics: [],
  history: [],
  future: [],
  historyPatches: [],
  futurePatches: [],
  contentRevision: 1,
  savedRevision: 0,
  savedSnapshot: null,
  savedSummary: null,
  zoom: 1,
  gridMode: "corner",
  showGrid: true,
  previewColor: "",
  previewTemperatureUnit: "celsius",
  previewMetrics: {},
  previewBackground: INITIAL_PREVIEW_BG,

  loadProject: (project, diagnostics = [], saved = true) =>
    set((state) => {
      const nextRevision = state.contentRevision + 1;
      const snapshot = saved ? serializeProjectSnapshot(project) : null;
      return {
        project,
        selectedThemeId: project.themes[0]?.id ?? "",
        selection: { kind: "project" },
        navigationBack: [],
        navigationForward: [],
        parseDiagnostics: diagnostics,
        history: [],
        future: [],
        historyPatches: [],
        futurePatches: [],
        previewColor: "",
        previewMetrics: {},
        contentRevision: nextRevision,
        savedRevision: saved ? nextRevision : state.savedRevision,
        savedSnapshot: snapshot,
        savedSummary: saved ? getProjectSummary(project) : null,
      };
    }),

  resetProject: (device = "O66") => {
    const project = createBlankProject(device);
    set({
      project,
      selectedThemeId: project.themes[0].id,
      selection: { kind: "project" },
      navigationBack: [],
      navigationForward: [],
      parseDiagnostics: [],
      history: [],
      future: [],
      historyPatches: [],
      futurePatches: [],
      previewColor: "",
      previewMetrics: {},
      contentRevision: 1,
      savedRevision: 0,
      savedSnapshot: null,
      savedSummary: null,
    });
  },

  markSaved: () => set((state) => ({
    savedRevision: state.contentRevision,
    savedSnapshot: serializeProjectSnapshot(state.project),
    savedSummary: getProjectSummary(state.project),
  })),

  setParseDiagnostics: (parseDiagnostics) => set({ parseDiagnostics }),
  setSelection: (selection) => set((state) => selectionState(state, selection)),
  navigateTo: (selection) => set((state) => selectionState(state, selection)),
  navigateBack: () => set((state) => {
    const previous = state.navigationBack.at(-1);
    if (!previous) return {};
    return {
      selection: previous,
      selectedThemeId: previous.kind === "theme" || previous.kind === "layout" ? previous.themeId : state.selectedThemeId,
      navigationBack: state.navigationBack.slice(0, -1),
      navigationForward: [state.selection, ...state.navigationForward].slice(0, 30),
    };
  }),
  navigateForward: () => set((state) => {
    const next = state.navigationForward[0];
    if (!next) return {};
    return {
      selection: next,
      selectedThemeId: next.kind === "theme" || next.kind === "layout" ? next.themeId : state.selectedThemeId,
      navigationBack: [...state.navigationBack.slice(-29), state.selection],
      navigationForward: state.navigationForward.slice(1),
    };
  }),
  setSelectedTheme: (selectedThemeId) => set((state) => selectionState(state, { kind: "theme", themeId: selectedThemeId })),
  setZoom: (zoom) => set({ zoom: Math.min(2, Math.max(0.4, zoom)) }),
  setGridMode: (gridMode) => set({ gridMode, showGrid: gridMode !== "none" }),
  setShowGrid: (showGrid) => set((state) => ({
    showGrid,
    gridMode: showGrid ? (state.gridMode === "none" ? "corner" : state.gridMode) : "none",
  })),
  setPreviewColor: (previewColor) => set({ previewColor }),
  setPreviewTemperatureUnit: (previewTemperatureUnit) => set({ previewTemperatureUnit }),
  setPreviewBackground: (previewBackground) => {
    try {
      localStorage.setItem("vela_preview_bg", previewBackground);
    } catch {}
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-preview-bg", previewBackground);
    }
    set({ previewBackground });
  },
  setPreviewMetric: (source, value) => set((state) => {
    const previewMetrics = { ...state.previewMetrics };
    if (value === undefined || value === "") delete previewMetrics[source];
    else previewMetrics[source] = value;
    return { previewMetrics };
  }),
  setPreviewMetrics: (previewMetrics) => set({ previewMetrics }),
  resetPreviewMetrics: () => set({ previewMetrics: {} }),

  updateWatchface: (key, value) => set((state) => commit(state, (project) => {
    if (!isDeviceAttributeEditable(project.device, "Watchface", key)) return;
    if (value === "") delete project.watchface[key];
    else project.watchface[key] = value;
    if (key === "name") project.description.name = watchfaceDisplayName(project);
    if (key === "id") project.description.pkgName = value;
    if (key === "recolorTable" || key === "colorGroupTable") {
      for (const t of project.themes) {
        if (t.attrs.recolorTable !== undefined) {
          if (value === "") delete t.attrs.recolorTable;
          else t.attrs.recolorTable = value;
        }
        if (t.attrs.colorGroupTable !== undefined) {
          if (value === "") delete t.attrs.colorGroupTable;
          else t.attrs.colorGroupTable = value;
        }
      }
    }
  })),

  updateDescription: (key, value) => set((state) => commit(state, (project) => {
    if (value === "") delete project.description[key];
    else project.description[key] = value;
  })),

  updateCanvas: (width, height, radius) => set((state) => commit(state, (project) => {
    const nextWidth = Math.max(1, width);
    const nextHeight = Math.max(1, height);
    project.canvas = {
      width: nextWidth,
      height: nextHeight,
      radius: Math.min(Math.max(0, radius), Math.min(nextWidth, nextHeight) / 2),
    };
    project.description.size = `${nextWidth}x${nextHeight}`;
  })),

  updateDevice: (device) => set((state) => commit(state, (project) => {
    project.device = device;
    project.canvas = { ...DEVICE_SIZES[device] };
    project.description.deviceType = device;
    project.description.size = `${project.canvas.width}x${project.canvas.height}`;
    const isRound = project.canvas.radius >= Math.min(project.canvas.width, project.canvas.height) / 2 && project.canvas.width === project.canvas.height;
    project.description.shape = isRound ? "round" : "square";
    project.description.watchOS = "vela";
  })),

  addResource: (type, attrs = {}) => {
    if (!isDeviceResourceEditable(get().project.device, type)) {
      throw new Error(`当前设备不支持资源类型 ${type}`);
    }
    const id = createId("resource");
    set((state) => commit(state, (project) => {
      const defaults = pruneNoopAttributes(
        project.device,
        type,
        { ...RESOURCE_DEFINITION_MAP[type].defaults, ...attrs },
        RESOURCE_DEFINITION_MAP[type].defaults,
      );
      defaults.name = uniqueName(project, defaults.name || type);
      const children: { id: string; attrs: Attributes }[] = [];
      if (type === "DataItemText") {
        const childTag = RESOURCE_DEFINITION_MAP[type].child?.tag;
        if (childTag) {
          const target = `${type}/${childTag}`;
          children.push({ id: createId("child"), attrs: deviceChildAttributes(project.device, target, { source: "timeHour" }) });
        }
      }
      const resource: WatchfaceResource = { id, type, attrs: defaults, children };
      seedRequiredChildren(project, resource);
      project.resources.push(resource);
    }));
    set({ selection: { kind: "resource", resourceId: id } });
    return id;
  },

  updateResource: (resourceId, key, value) => set((state) => {
    const resource = state.project.resources.find((entry) => entry.id === resourceId);
    if (!resource) return state;
    if (!isDeviceResourceEditable(state.project.device, resource.type)) return state;
    if (!isDeviceAttributeEditable(state.project.device, resource.type, key)) return state;

    if (key === "name") {
      return commit(state, (project) => {
        const res = project.resources.find((entry) => entry.id === resourceId);
        if (!res) return;
        const previousName = res.attrs.name;
        if (value === "") delete res.attrs[key];
        else res.attrs[key] = value;
        if (previousName && value && previousName !== value) replaceResourceReferences(project, previousName, value);
      });
    }

    const currentVal = resource.attrs[key] ?? "";
    if (currentVal === value) return state;

    const prevAttrs = { ...resource.attrs };
    const nextAttrs = { ...resource.attrs };
    if (value === "") delete nextAttrs[key];
    else nextAttrs[key] = value;

    const patch: ResourceAttrPatch = {
      kind: "resource_attrs",
      resourceId,
      prevAttrs,
      nextAttrs,
    };

    const nextResources = state.project.resources.map((r) =>
      r.id === resourceId ? { ...r, attrs: nextAttrs } : r
    );
    const nextProject = { ...state.project, resources: nextResources };

    return {
      project: nextProject,
      history: [state.project, ...state.history].slice(0, 200),
      historyPatches: [patch, ...state.historyPatches].slice(0, 200),
      future: [],
      futurePatches: [],
      contentRevision: state.contentRevision + 1,
    };
  }),

  removeResource: (resourceId) => set((state) => {
    const update = commit(state, (project) => {
      project.resources = project.resources.filter((resource) => resource.id !== resourceId);
    });
    return { ...update, selection: { kind: "project" } as Selection };
  }),

  reorderResource: (resourceId, targetIndex) => set((state) => commit(state, (project) => {
    const sourceIndex = project.resources.findIndex((resource) => resource.id === resourceId);
    if (sourceIndex < 0) return;
    const nextIndex = Math.max(0, Math.min(project.resources.length - 1, targetIndex));
    if (sourceIndex === nextIndex) return;
    const [resource] = project.resources.splice(sourceIndex, 1);
    project.resources.splice(nextIndex, 0, resource);
  })),

  duplicateResource: (resourceId) => set((state) => {
    const newId = createId("resource");
    const update = commit(state, (project) => {
      const index = project.resources.findIndex((resource) => resource.id === resourceId);
      if (index < 0) return;
      const source = project.resources[index];
      project.resources.splice(index + 1, 0, {
        id: newId,
        type: source.type,
        attrs: {
          ...source.attrs,
          name: uniqueName(project, getResourceName(source)),
        },
        children: source.children.map((child) => ({ id: createId("child"), attrs: { ...child.attrs } })),
      });
    });
    return { ...update, selection: { kind: "resource", resourceId: newId } as Selection };
  }),

  addChild: (resourceId, attrs) => set((state) => commit(state, (project) => {
    const resource = project.resources.find((entry) => entry.id === resourceId);
    if (!resource || !isDeviceResourceEditable(project.device, resource.type)) return;
    const childTag = RESOURCE_DEFINITION_MAP[resource.type].child?.tag;
    if (!childTag) return;
    const target = `${resource.type}/${childTag}`;
    const allowedAttrs = Object.fromEntries(
      Object.entries(attrs).filter(([key]) => isDeviceAttributeEditable(project.device, target, key)),
    );
    resource.children.push({ id: createId("child"), attrs: allowedAttrs });
  })),

  updateChild: (resourceId, childId, key, value) => set((state) => {
    const resource = state.project.resources.find((entry) => entry.id === resourceId);
    if (!resource || !isDeviceResourceEditable(state.project.device, resource.type)) return state;
    const childTag = RESOURCE_DEFINITION_MAP[resource.type].child?.tag;
    if (!childTag || !isDeviceAttributeEditable(state.project.device, `${resource.type}/${childTag}`, key)) return state;
    const child = resource.children.find((entry) => entry.id === childId);
    if (!child) return state;

    const currentVal = child.attrs[key] ?? "";
    if (currentVal === value) return state;

    const prevAttrs = { ...child.attrs };
    const nextAttrs = { ...child.attrs };
    if (value === "") delete nextAttrs[key];
    else nextAttrs[key] = value;

    const patch: ChildAttrPatch = {
      kind: "child_attrs",
      resourceId,
      childId,
      prevAttrs,
      nextAttrs,
    };

    const nextResources = state.project.resources.map((r) => {
      if (r.id !== resourceId) return r;
      const nextChildren = r.children.map((c) =>
        c.id === childId ? { ...c, attrs: nextAttrs } : c
      );
      return { ...r, children: nextChildren };
    });
    const nextProject = { ...state.project, resources: nextResources };

    return {
      project: nextProject,
      history: [state.project, ...state.history].slice(0, 200),
      historyPatches: [patch, ...state.historyPatches].slice(0, 200),
      future: [],
      futurePatches: [],
      contentRevision: state.contentRevision + 1,
    };
  }),

  removeChild: (resourceId, childId) => set((state) => commit(state, (project) => {
    const resource = project.resources.find((entry) => entry.id === resourceId);
    if (resource) resource.children = resource.children.filter((child) => child.id !== childId);
  })),

  setChildSources: (resourceId, sources) => set((state) => commit(state, (project) => {
    const resource = project.resources.find((entry) => entry.id === resourceId);
    if (!resource) return;
    resource.children = sources.map((source, index) => {
      const existing = resource.children[index];
      return existing
        ? { ...existing, attrs: { ...existing.attrs, src: source } }
        : { id: createId("child"), attrs: { src: source } };
    });
  })),

  reorderChild: (resourceId, childId, targetIndex) => set((state) => commit(state, (project) => {
    const resource = project.resources.find((entry) => entry.id === resourceId);
    if (!resource) return;
    const sourceIndex = resource.children.findIndex((child) => child.id === childId);
    if (sourceIndex < 0) return;
    const nextIndex = Math.max(0, Math.min(resource.children.length - 1, targetIndex));
    if (sourceIndex === nextIndex) return;
    const [child] = resource.children.splice(sourceIndex, 1);
    resource.children.splice(nextIndex, 0, child);
  })),

  replaceAssets: (assets) => set((state) => commit(state, (project) => {
    project.assets = assets;
  })),

  replaceAssetLibrary: (assets, folders) => set((state) => {
    const assetFolders = [...new Set(folders)].sort();
    const synchronize = (project: WatchfaceProject): WatchfaceProject => ({
      ...project,
      assets,
      assetFolders,
    });
    return {
      project: synchronize(state.project),
      history: state.history.map(synchronize),
      future: state.future.map(synchronize),
    };
  }),

  syncAssetLibrary: (assets, folders) => set((state) => {
    const assetFolders = [...new Set(folders)].sort();
    const synchronize = (project: WatchfaceProject): WatchfaceProject => ({
      ...project,
      assets,
      assetFolders,
    });
    return {
      project: synchronize(state.project),
      history: state.history.map(synchronize),
      future: state.future.map(synchronize),
    };
  }),

  renameAsset: (path, newName) => {
    const sourcePath = path.replaceAll("\\", "/");
    const parts = sourcePath.split("/");
    const currentName = parts.pop() ?? "";
    if (currentName === newName) return "same";
    const targetPath = [...parts, newName].join("/");
    let result: "moved" | "same" | "missing" | "conflict" = "missing";
    set((state) => {
      if (!state.project.assets[sourcePath]) return state;
      if (state.project.assets[targetPath]) {
        result = "conflict";
        return state;
      }
      result = "moved";
      const update = commit(state, (project) => {
        const asset = project.assets[sourcePath];
        delete project.assets[sourcePath];
        project.assets[targetPath] = { ...asset, path: targetPath };
        const rewrite = (attrs: Attributes) => {
          for (const [key, value] of Object.entries(attrs)) {
            if (value === sourcePath) attrs[key] = targetPath;
          }
        };
        rewrite(project.watchface);
        for (const resource of project.resources) {
          rewrite(resource.attrs);
          for (const child of resource.children) rewrite(child.attrs);
        }
        for (const theme of project.themes) {
          rewrite(theme.attrs);
          for (const layout of theme.layouts) rewrite(layout.attrs);
        }
      });
      if (state.selection.kind === "asset" && state.selection.path === sourcePath) {
        return { ...update, selection: { kind: "asset", path: targetPath } as Selection };
      }
      return update;
    });
    return result;
  },

  addAsset: (asset) => set((state) => commit(state, (project) => {
    project.assets[asset.path] = asset;
    const parts = asset.path.split("/");
    if (parts.length > 1) {
      const folders = [...project.assetFolders];
      for (let index = 1; index < parts.length; index += 1) {
        const folder = parts.slice(0, index).join("/");
        if (!folders.includes(folder)) folders.push(folder);
      }
      project.assetFolders = folders.sort();
    }
  })),

  updateAssetContent: (path, content) => {
    const normalized = path.replaceAll("\\", "/");
    let updated = false;
    set((state) => {
      const existing = state.project.assets[normalized];
      if (!existing) return state;
      try {
        URL.revokeObjectURL(existing.url);
      } catch {}
      const blob = new Blob([content], { type: existing.blob.type || "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const nextAsset: ProjectAsset = {
        ...existing,
        blob,
        url,
        lastModified: Date.now(),
      };
      updated = true;
      return commit(state, (project) => {
        project.assets[normalized] = nextAsset;
      });
    });
    return updated;
  },

  removeAsset: (path) => {
    const normalized = path.replaceAll("\\", "/");
    let removed = false;
    set((state) => {
      if (!state.project.assets[normalized]) return state;
      removed = true;
      const update = commit(state, (project) => {
        delete project.assets[normalized];
      });
      if (state.selection.kind === "asset" && state.selection.path === normalized) {
        return { ...update, selection: { kind: "project" } as Selection };
      }
      return update;
    });
    return removed;
  },

  addAssetFolder: (path) => {
    const normalized = path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    let added = false;
    set((state) => {
      if (!normalized || state.project.assetFolders.includes(normalized) || state.project.assets[normalized]) {
        return state;
      }
      added = true;
      const addFolder = (project: WatchfaceProject): WatchfaceProject => {
        const assetFolders = [...project.assetFolders];
        const parts = normalized.split("/");
        for (let index = 1; index <= parts.length; index += 1) {
          const folder = parts.slice(0, index).join("/");
          if (!assetFolders.includes(folder)) assetFolders.push(folder);
        }
        return { ...project, assetFolders: assetFolders.sort() };
      };
      return {
        project: addFolder(state.project),
        history: state.history.map(addFolder),
        future: state.future.map(addFolder),
      };
    });
    return added;
  },

  removeAssetFolder: (path) => {
    const normalized = path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    if (!normalized || isReservedAssetFolder(normalized)) return false;
    let removed = false;
    set((state) => {
      const folderExists = state.project.assetFolders.includes(normalized)
        || Object.keys(state.project.assets).some((assetPath) => assetPath.startsWith(`${normalized}/`));
      if (!folderExists) return state;
      removed = true;
      const removeFolder = (project: WatchfaceProject): WatchfaceProject => {
        const assets = Object.fromEntries(Object.entries(project.assets).filter(([assetPath]) =>
          !assetPath.startsWith(`${normalized}/`)
        ));
        const assetFolders = project.assetFolders.filter((folder) =>
          folder !== normalized && !folder.startsWith(`${normalized}/`)
        );
        return { ...project, assets, assetFolders };
      };
      const update = {
        project: removeFolder(state.project),
        history: state.history.map(removeFolder),
        future: state.future.map(removeFolder),
      };
      if (state.selection.kind === "asset" && (state.selection.path === normalized || state.selection.path.startsWith(`${normalized}/`))) {
        return { ...update, selection: { kind: "project" } as Selection };
      }
      return update;
    });
    return removed;
  },

  moveAssets: (sourcePaths, targetFolder) => {
    const normalizedFolder = targetFolder.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    const uniquePaths = [...new Set(sourcePaths)];
    let result: "moved" | "same" | "missing" | "conflict" = "same";
    set((state) => {
      if (uniquePaths.some((path) => !state.project.assets[path])) {
        result = "missing";
        return state;
      }
      const changes = new Map<string, string>();
      for (const sourcePath of uniquePaths) {
        const fileName = sourcePath.split("/").at(-1) ?? "";
        const targetPath = normalizedFolder ? `${normalizedFolder}/${fileName}` : fileName;
        if (sourcePath !== targetPath) changes.set(sourcePath, targetPath);
      }
      if (changes.size === 0) return state;
      const targets = [...changes.values()];
      if (new Set(targets).size !== targets.length || targets.some((path) => state.project.assets[path])) {
        result = "conflict";
        return state;
      }
      result = "moved";
      const update = commit(state, (project) => {
        const movedAssets = [...changes].map(([sourcePath, targetPath]) => ({
          sourcePath,
          targetPath,
          asset: project.assets[sourcePath],
        }));
        for (const { sourcePath } of movedAssets) delete project.assets[sourcePath];
        for (const { targetPath, asset } of movedAssets) project.assets[targetPath] = { ...asset, path: targetPath };
        if (normalizedFolder && !project.assetFolders.includes(normalizedFolder)) {
          project.assetFolders.push(normalizedFolder);
          project.assetFolders.sort();
        }
        const rewrite = (attrs: Attributes) => {
          for (const [key, value] of Object.entries(attrs)) {
            const targetPath = changes.get(value);
            if (targetPath) attrs[key] = targetPath;
          }
        };
        rewrite(project.watchface);
        for (const resource of project.resources) {
          rewrite(resource.attrs);
          for (const child of resource.children) rewrite(child.attrs);
        }
        for (const theme of project.themes) {
          rewrite(theme.attrs);
          for (const layout of theme.layouts) rewrite(layout.attrs);
        }
      });
      if (state.selection.kind === "asset" && changes.has(state.selection.path)) {
        return { ...update, selection: { kind: "asset", path: changes.get(state.selection.path)! } as Selection };
      }
      return update;
    });
    return result;
  },

  moveAssetFolder: (sourcePath, targetFolder) => {
    const source = sourcePath.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    const target = targetFolder.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    const folderName = source.split("/").at(-1) ?? "";
    const targetPath = target ? `${target}/${folderName}` : folderName;
    if (!source || source === targetPath) return "same";
    if (isReservedAssetFolder(source) || isReservedAssetFolder(targetPath)) return "invalid";
    if (target === source || target.startsWith(`${source}/`)) return "invalid";
    let result: "moved" | "missing" | "conflict" = "missing";
    set((state) => {
      const sourceExists = state.project.assetFolders.includes(source)
        || Object.keys(state.project.assets).some((path) => path.startsWith(`${source}/`));
      if (!sourceExists) return state;
      const movingAssets = Object.keys(state.project.assets).filter((path) => path.startsWith(`${source}/`));
      const movingAssetSet = new Set(movingAssets);
      const movingFolders = state.project.assetFolders.filter((path) => path === source || path.startsWith(`${source}/`));
      const stationaryFolders = state.project.assetFolders.filter((path) => path !== source && !path.startsWith(`${source}/`));
      const newAssetPaths = movingAssets.map((path) => `${targetPath}${path.slice(source.length)}`);
      const newFolderPaths = movingFolders.map((path) => `${targetPath}${path.slice(source.length)}`);
      const fileConflict = newAssetPaths.some((path) => state.project.assets[path] && !movingAssetSet.has(path));
      const folderConflict = stationaryFolders.some((path) =>
        path === targetPath || path.startsWith(`${targetPath}/`) || newFolderPaths.includes(path)
      );
      if (state.project.assets[targetPath] || fileConflict || folderConflict) {
        result = "conflict";
        return state;
      }
      result = "moved";
      const update = commit(state, (project) => {
        const pathChanges = new Map<string, string>();
        for (const oldPath of movingAssets) {
          const newPath = `${targetPath}${oldPath.slice(source.length)}`;
          pathChanges.set(oldPath, newPath);
          const asset = project.assets[oldPath];
          delete project.assets[oldPath];
          project.assets[newPath] = { ...asset, path: newPath };
        }
        project.assetFolders = project.assetFolders
          .filter((path) => path !== source && !path.startsWith(`${source}/`))
          .concat(newFolderPaths);
        const targetParts = targetPath.split("/");
        for (let index = 1; index <= targetParts.length; index += 1) {
          project.assetFolders.push(targetParts.slice(0, index).join("/"));
        }
        project.assetFolders = [...new Set(project.assetFolders)].sort();
        const rewrite = (attrs: Attributes) => {
          for (const [key, value] of Object.entries(attrs)) {
            const replacement = pathChanges.get(value);
            if (replacement) attrs[key] = replacement;
          }
        };
        rewrite(project.watchface);
        for (const resource of project.resources) {
          rewrite(resource.attrs);
          for (const child of resource.children) rewrite(child.attrs);
        }
        for (const theme of project.themes) {
          rewrite(theme.attrs);
          for (const layout of theme.layouts) rewrite(layout.attrs);
        }
      });
      if (state.selection.kind === "asset" && (state.selection.path === source || state.selection.path.startsWith(`${source}/`))) {
        const newPath = `${targetPath}${state.selection.path.slice(source.length)}`;
        return { ...update, selection: { kind: "asset", path: newPath } as Selection };
      }
      return update;
    });
    return result;
  },

  renameAssetFolder: (sourcePath, newName) => {
    const source = sourcePath.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
    const sourceParts = source.split("/");
    const currentName = sourceParts.pop() ?? "";
    if (!source || currentName === newName || isReservedAssetFolder(source)) return "same";
    const targetPath = [...sourceParts, newName].join("/");
    if (isReservedAssetFolder(targetPath)) return "conflict";
    let result: "moved" | "missing" | "conflict" = "missing";
    set((state) => {
      const sourceExists = state.project.assetFolders.includes(source)
        || Object.keys(state.project.assets).some((path) => path.startsWith(`${source}/`));
      if (!sourceExists) return state;
      const movingAssets = Object.keys(state.project.assets).filter((path) => path.startsWith(`${source}/`));
      const movingAssetSet = new Set(movingAssets);
      const movingFolders = state.project.assetFolders.filter((path) => path === source || path.startsWith(`${source}/`));
      const stationaryFolders = state.project.assetFolders.filter((path) => path !== source && !path.startsWith(`${source}/`));
      const newAssetPaths = movingAssets.map((path) => `${targetPath}${path.slice(source.length)}`);
      const newFolderPaths = movingFolders.map((path) => `${targetPath}${path.slice(source.length)}`);
      const fileConflict = newAssetPaths.some((path) => state.project.assets[path] && !movingAssetSet.has(path));
      const folderConflict = stationaryFolders.some((path) =>
        path === targetPath || path.startsWith(`${targetPath}/`) || newFolderPaths.includes(path)
      );
      if (state.project.assets[targetPath] || fileConflict || folderConflict) {
        result = "conflict";
        return state;
      }
      result = "moved";
      const update = commit(state, (project) => {
        const pathChanges = new Map<string, string>();
        for (const oldPath of movingAssets) {
          const newPath = `${targetPath}${oldPath.slice(source.length)}`;
          pathChanges.set(oldPath, newPath);
          const asset = project.assets[oldPath];
          delete project.assets[oldPath];
          project.assets[newPath] = { ...asset, path: newPath };
        }
        project.assetFolders = project.assetFolders
          .filter((path) => path !== source && !path.startsWith(`${source}/`))
          .concat(newFolderPaths);
        project.assetFolders = [...new Set(project.assetFolders)].sort();
        const rewrite = (attrs: Attributes) => {
          for (const [key, value] of Object.entries(attrs)) {
            const replacement = pathChanges.get(value);
            if (replacement) attrs[key] = replacement;
          }
        };
        rewrite(project.watchface);
        for (const resource of project.resources) {
          rewrite(resource.attrs);
          for (const child of resource.children) rewrite(child.attrs);
        }
        for (const theme of project.themes) {
          rewrite(theme.attrs);
          for (const layout of theme.layouts) rewrite(layout.attrs);
        }
      });
      if (state.selection.kind === "asset" && (state.selection.path === source || state.selection.path.startsWith(`${source}/`))) {
        const newPath = `${targetPath}${state.selection.path.slice(source.length)}`;
        return { ...update, selection: { kind: "asset", path: newPath } as Selection };
      }
      return update;
    });
    return result;
  },

  addTheme: (type = "normal") => set((state) => {
    const id = createId("theme");
    const update = commit(state, (project) => {
      const count = project.themes.filter((theme) => theme.attrs.type === type).length + 1;
      project.themes.push({
        id,
        attrs: { type, name: `${type === "AOD" ? "息屏" : "样式"}${count}`, bgColor: "#000000" },
        layouts: [],
      });
    });
    return { ...update, selectedThemeId: id, selection: { kind: "theme", themeId: id } as Selection };
  }),

  duplicateTheme: (themeId) => set((state) => {
    const sourceTheme = state.project.themes.find((entry) => entry.id === themeId);
    if (!sourceTheme) return state;
    const newId = createId("theme");
    const update = commit(state, (project) => {
      const clonedTheme: WatchfaceTheme = {
        id: newId,
        attrs: {
          ...sourceTheme.attrs,
          name: `${sourceTheme.attrs.name || "主题"} (副本)`,
        },
        layouts: sourceTheme.layouts.map((layout) => ({
          id: createId("layout"),
          attrs: { ...layout.attrs },
        })),
      };
      const index = project.themes.findIndex((entry) => entry.id === themeId);
      if (index >= 0) {
        project.themes.splice(index + 1, 0, clonedTheme);
      } else {
        project.themes.push(clonedTheme);
      }
    });
    return { ...update, selectedThemeId: newId, selection: { kind: "theme", themeId: newId } as Selection };
  }),

  updateTheme: (themeId, key, value) => set((state) => {
    const theme = state.project.themes.find((entry) => entry.id === themeId);
    if (!theme) return state;
    if (!isDeviceAttributeEditable(state.project.device, "Theme", key)) return state;

    const currentVal = theme.attrs[key] ?? "";
    if (currentVal === value) return state;

    const prevAttrs = { ...theme.attrs };
    const nextAttrs = { ...theme.attrs };
    if (value === "") delete nextAttrs[key];
    else nextAttrs[key] = value;

    const patch: ThemeAttrPatch = {
      kind: "theme_attrs",
      themeId,
      prevAttrs,
      nextAttrs,
    };

    const nextThemes = state.project.themes.map((t) =>
      t.id === themeId ? { ...t, attrs: nextAttrs } : t
    );
    const nextProject = { ...state.project, themes: nextThemes };

    return {
      project: nextProject,
      history: [state.project, ...state.history].slice(0, 200),
      historyPatches: [patch, ...state.historyPatches].slice(0, 200),
      future: [],
      futurePatches: [],
      contentRevision: state.contentRevision + 1,
    };
  }),

  removeTheme: (themeId) => set((state) => {
    if (state.project.themes.length <= 1) return state;
    const update = commit(state, (project) => {
      project.themes = project.themes.filter((theme) => theme.id !== themeId);
    });
    const nextTheme = update.project.themes[0]?.id ?? "";
    return { ...update, selectedThemeId: nextTheme, selection: { kind: "theme", themeId: nextTheme } as Selection };
  }),

  addLayout: (resourceId) => set((state) => {
    const resource = state.project.resources.find((entry) => entry.id === resourceId);
    if (!resource || !isDeviceResourceEditable(state.project.device, resource.type)) return state;
    const layoutId = createId("layout");
    const update = commit(state, (project) => {
      const theme = project.themes.find((entry) => entry.id === state.selectedThemeId);
      if (!theme) return;
      // 修复（HoroSmith 2026-12-05）：原先直接把画布中心填进 x/y，元素会偏到右下角。
      // x/y 是锚点坐标，必须按资源 align 与实测尺寸换算（见 core/layoutPlacement.ts）。
      const target = project.resources.find((entry) => entry.id === resourceId) ?? resource;
      const placement = placementForResource(project, target);
      theme.layouts.push({
        id: layoutId,
        attrs: {
          ref: `@${getResourceName(target)}`,
          x: String(placement.x),
          y: String(placement.y),
        },
      });
    });
    return {
      ...update,
      selection: { kind: "layout", themeId: state.selectedThemeId, layoutId } as Selection,
    };
  }),

  addResourceToCanvas: (type, attrs = {}) => {
    if (!isDeviceResourceEditable(get().project.device, type)) {
      throw new Error(`当前设备不支持资源类型 ${type}`);
    }
    const resourceId = createId("resource");
    const layoutId = createId("layout");
    const themeId = get().selectedThemeId;
    set((state) => {
      if (!state.project.themes.some((theme) => theme.id === themeId)) return state;
      return commit(state, (project) => {
        const defaults = pruneNoopAttributes(
          project.device,
          type,
          { ...RESOURCE_DEFINITION_MAP[type].defaults, ...attrs },
          RESOURCE_DEFINITION_MAP[type].defaults,
        );
        defaults.name = uniqueName(project, defaults.name || type);
        const resource: WatchfaceResource = { id: resourceId, type, attrs: defaults, children: [] };
        // 文字资源在格式里必须带一个 Content 子项（数据源），否则校验报 missing-text-source、
        // 导出会被拦截。手机上「添加文字」默认给 timeHour，之后可在属性里换成别的指标。
        if (type === "DataItemText") {
          const childTag = RESOURCE_DEFINITION_MAP[type].child?.tag;
          if (childTag) {
            const target = `${type}/${childTag}`;
            resource.children.push({ id: createId("child"), attrs: deviceChildAttributes(project.device, target, { source: "timeHour" }) });
          }
        }
        // Translation / Slot 的必填子项也在创建时补齐（见 seedRequiredChildren）。
        seedRequiredChildren(project, resource);
        project.resources.push(resource);
        // 修复（dev.7）：只有可视资源才占画布位置。Translation 没有 Layout，硬塞一条会在导出时报
        // `ref 只能引用 Image/.../File，当前为 Translation`，正是 12 个错误里的最后一条。
        if (!VISUAL_RESOURCE_TYPES.has(type)) return;
        const placement = placementForResource(project, resource);
        const theme = project.themes.find((entry) => entry.id === themeId);
        if (!theme) return;
        theme.layouts.push({
          id: layoutId,
          attrs: {
            ref: `@${getResourceName(resource)}`,
            x: String(placement.x),
            y: String(placement.y),
          },
        });
      });
    });
    set({
      selection: VISUAL_RESOURCE_TYPES.has(type)
        ? { kind: "layout", themeId, layoutId }
        : { kind: "resource", resourceId },
    });
    return resourceId;
  },

  addResourceWithChildren: (type, attrs, children) => {
    if (!isDeviceResourceEditable(get().project.device, type)) {
      throw new Error(`当前设备不支持资源类型 ${type}`);
    }
    const resourceId = createId("resource");
    set((state) => commit(state, (project) => {
      const defaults = pruneNoopAttributes(
        project.device,
        type,
        { ...RESOURCE_DEFINITION_MAP[type].defaults, ...attrs },
        RESOURCE_DEFINITION_MAP[type].defaults,
      );
      defaults.name = uniqueName(project, defaults.name || type);
      const childTag = RESOURCE_DEFINITION_MAP[type].child?.tag;
      const childItems = childTag
        ? children.map((childAttrs) => ({
            id: createId("child"),
            attrs: Object.fromEntries(
              Object.entries(childAttrs).filter(([key]) => isDeviceAttributeEditable(project.device, `${type}/${childTag}`, key)),
            ),
          }))
        : [];
      project.resources.push({ id: resourceId, type, attrs: defaults, children: childItems });
    }));
    set({ selection: { kind: "resource", resourceId } });
    return resourceId;
  },

  applyScaledResource: (resourceId, attrs, assets) => set((state) => {
    const resource = state.project.resources.find((entry) => entry.id === resourceId);
    if (!resource) return state;
    const mergedAssets = { ...state.project.assets, ...assets };
    return commit(state, (project) => {
      const target = project.resources.find((entry) => entry.id === resourceId);
      if (!target) return;
      for (const [key, value] of Object.entries(attrs)) {
        if (value === "") delete target.attrs[key];
        else target.attrs[key] = value;
      }
      project.assets = mergedAssets;
    });
  }),

  updateLayout: (themeId, layoutId, attrs) => set((state) => {
    const layout = state.project.themes
      .find((theme) => theme.id === themeId)
      ?.layouts.find((entry) => entry.id === layoutId);
    if (!layout) return state;

    const prevAttrs: Record<string, string> = { ...layout.attrs };
    const nextAttrs: Record<string, string> = { ...layout.attrs };
    let hasChanges = false;
    for (const [key, value] of Object.entries(attrs)) {
      if (!isDeviceAttributeEditable(state.project.device, "Layout", key)) continue;
      if (value === "") {
        if (key in nextAttrs) {
          delete nextAttrs[key];
          hasChanges = true;
        }
      } else if (value !== undefined && nextAttrs[key] !== value) {
        nextAttrs[key] = value;
        hasChanges = true;
      }
    }
    if (!hasChanges) return state;

    const patch: LayoutAttrPatch = {
      kind: "layout_attrs",
      themeId,
      layoutId,
      prevAttrs,
      nextAttrs,
    };

    const nextProject = cloneProject(state.project);
    applyHistoryPatch(nextProject, patch, false);

    const nextRevision = state.contentRevision + 1;
    const isMatchingSaved = state.savedSnapshot !== null && serializeProjectSnapshot(nextProject) === state.savedSnapshot;

    return {
      project: nextProject,
      history: [...state.history.slice(-49), state.project],
      future: [],
      historyPatches: [...(state.historyPatches || []).slice(-49), patch],
      futurePatches: [],
      contentRevision: nextRevision,
      savedRevision: isMatchingSaved ? nextRevision : state.savedRevision,
    };
  }),

  removeLayout: (themeId, layoutId) => set((state) => {
    const update = commit(state, (project) => {
      const theme = project.themes.find((entry) => entry.id === themeId);
      if (theme) theme.layouts = theme.layouts.filter((layout) => layout.id !== layoutId);
    });
    return { ...update, selection: { kind: "theme", themeId } as Selection };
  }),

  duplicateLayout: (themeId, layoutId) => set((state) => {
    const newId = createId("layout");
    const update = commit(state, (project) => {
      const theme = project.themes.find((entry) => entry.id === themeId);
      const index = theme?.layouts.findIndex((layout) => layout.id === layoutId) ?? -1;
      if (!theme || index < 0) return;
      const source = theme.layouts[index];
      theme.layouts.splice(index + 1, 0, {
        id: newId,
        attrs: {
          ...source.attrs,
          x: String(Number(source.attrs.x || 0) + 8),
          y: String(Number(source.attrs.y || 0) + 8),
        },
      });
    });
    return { ...update, selection: { kind: "layout", themeId, layoutId: newId } as Selection };
  }),

  moveLayout: (themeId, layoutId, direction) => set((state) => commit(state, (project) => {
    const theme = project.themes.find((entry) => entry.id === themeId);
    const index = theme?.layouts.findIndex((layout) => layout.id === layoutId) ?? -1;
    if (!theme || index < 0) return;
    const target = index + direction;
    if (target < 0 || target >= theme.layouts.length) return;
    const [layout] = theme.layouts.splice(index, 1);
    theme.layouts.splice(target, 0, layout);
  })),

  reorderLayout: (themeId, layoutId, targetIndex) => set((state) => commit(state, (project) => {
    const theme = project.themes.find((entry) => entry.id === themeId);
    if (!theme) return;
    const sourceIndex = theme.layouts.findIndex((layout) => layout.id === layoutId);
    if (sourceIndex < 0) return;
    const nextIndex = Math.max(0, Math.min(theme.layouts.length - 1, targetIndex));
    if (sourceIndex === nextIndex) return;
    const [layout] = theme.layouts.splice(sourceIndex, 1);
    theme.layouts.splice(nextIndex, 0, layout);
  })),

  undo: () => set((state) => {
    const previous = state.history.at(-1);
    if (!previous) return state;
    const nextRevision = state.contentRevision + 1;
    const isMatchingSaved = state.savedSnapshot !== null && serializeProjectSnapshot(previous) === state.savedSnapshot;
    const lastPatch = state.historyPatches?.at(-1);
    return {
      project: previous,
      history: state.history.slice(0, -1),
      future: [state.project, ...state.future.slice(0, 49)],
      historyPatches: state.historyPatches?.slice(0, -1) || [],
      futurePatches: lastPatch ? [lastPatch, ...(state.futurePatches || []).slice(0, 49)] : (state.futurePatches || []),
      contentRevision: nextRevision,
      savedRevision: isMatchingSaved ? nextRevision : state.savedRevision,
    };
  }),

  redo: () => set((state) => {
    const next = state.future[0];
    if (!next) return state;
    const nextRevision = state.contentRevision + 1;
    const isMatchingSaved = state.savedSnapshot !== null && serializeProjectSnapshot(next) === state.savedSnapshot;
    const firstPatch = state.futurePatches?.[0];
    return {
      project: next,
      history: [...state.history.slice(-49), state.project],
      future: state.future.slice(1),
      historyPatches: firstPatch ? [...(state.historyPatches || []).slice(-49), firstPatch] : (state.historyPatches || []),
      futurePatches: state.futurePatches?.slice(1) || [],
      contentRevision: nextRevision,
      savedRevision: isMatchingSaved ? nextRevision : state.savedRevision,
    };
  }),

  applyHistoryPatchAction: (patch, reverse = false) => set((state) => {
    const nextProject = cloneProject(state.project);
    applyHistoryPatch(nextProject, patch, reverse);
    const nextRevision = state.contentRevision + 1;
    const isMatchingSaved = state.savedSnapshot !== null && serializeProjectSnapshot(nextProject) === state.savedSnapshot;
    return {
      project: nextProject,
      history: [...state.history.slice(-49), state.project],
      future: [],
      historyPatches: [...(state.historyPatches || []).slice(-49), patch],
      futurePatches: [],
      contentRevision: nextRevision,
      savedRevision: isMatchingSaved ? nextRevision : state.savedRevision,
    };
  }),
}));

export function selectedTheme(state: Pick<EditorState, "project" | "selectedThemeId">) {
  return state.project.themes.find((theme) => theme.id === state.selectedThemeId) ?? state.project.themes[0];
}

export function getEditorState(): EditorState {
  return getState();
}

function getState(): EditorState {
  return useEditorStore.getState();
}
