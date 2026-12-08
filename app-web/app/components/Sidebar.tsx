/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-10：
 * 新增 isMobile/tabRequest/onOpenAsset 与素材删除按钮；同一 ImageArray 折叠为图集节点；目录扫描与 pending 素材合并；手机素材页默认收起原始资源表
 * 修改（2026-12-07，2.1.1）：元素页支持长按左侧手柄拖动排序（触屏没有 HTML5 拖放）
 * 上游：vendor/VelaWatchFaceEditor/src/components/Sidebar.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  ChevronsUp,
  Copy,
  Download,
  File,
  FileCode,
  FileText,
  Binary,
  Braces,
  Folder,
  FolderInput,
  FolderTree,
  GripVertical,
  Layers3,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  createResourceFolder,
  createAssetImportCandidates,
  deleteResourceFile,
  deleteResourceFolder,
  moveResourceFiles,
  moveResourceFolder,
  readResourceLibrary,
  renameResourceFile,
  renameResourceFolder,
  writeResourceAssets,
  type AssetImportCandidate,
  type ResourceFileProgress,
} from "../core/projectIO";
import { prepareImportedAsset } from "../core/assetImport";
import { RESOURCE_DEFINITION_MAP } from "../editor/manifestEditorSchema";
import { measureResource } from "../core/measure";
import { getResourceName, isImageAsset, isPreviewResource, isReservedAssetFolder, normalizePath, type ProjectAsset, type WatchfacePreviewContext, type WatchfaceProject, type WatchfaceResource } from "../core/model";
import { useEditorStore } from "../store/editorStore";
import { ResourceRenderer } from "./ResourceRenderer";
import { AddResourceDialog } from "./AddResourceDialog";
import { AssetConflictDialog, type AssetConflict } from "./AssetConflictDialog";
import { FileOperationProgressDialog, type FileOperationState } from "./FileOperationProgressDialog";
import { setDragGhost } from "../core/dragGhost";
import { dialogManager } from "../core/dialog";
import { toast } from "../core/fs/hostBridge";
import { mergePendingAssets } from "../core/fs/assetSync";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { MobileAssetLibrary } from "./mobile/MobileAssetLibrary";

type SidebarTab = "layouts" | "resources" | "files";

const RESOURCE_GROUP_ORDER = ["基础", "数据", "组合"] as const;
type ResourceGroupName = (typeof RESOURCE_GROUP_ORDER)[number];

export interface AssetTreeNode {
  name: string;
  path: string;
  folders: Map<string, AssetTreeNode>;
  files: ProjectAsset[];
  /** 新增（dev.8）：由同一 ImageArray 的成员文件折叠成的虚拟节点，不能重命名/删除/拖入。 */
  synthetic?: boolean;
}

export interface AssetAtlasGroup {
  id: string;
  name: string;
  members: Set<string>;
}

/**
 * 新增（HoroSmith 2026-12-06，dev.8）：把同一个图集（ImageArray）的成员文件折叠成一个可展开的节点。
 *
 * 用户反馈：一个数字图集就 12 张 PNG，素材多了以后列表又长又难找，希望「同图集的素材折叠起来，
 * 点击再展开」。这里在资产树里插入一个虚拟节点（`synthetic`），沿用现有的折叠交互；
 * 只有一个成员时不折叠（折起来反而更麻烦）。
 */
export function groupAtlasFiles(node: AssetTreeNode, atlases: AssetAtlasGroup[]): void {
  if (node.files.length > 0 && atlases.length > 0) {
    const remaining: ProjectAsset[] = [];
    const buckets = new Map<string, ProjectAsset[]>();
    for (const asset of node.files) {
      const atlas = atlases.find((entry) => entry.members.has(asset.path));
      if (!atlas) {
        remaining.push(asset);
        continue;
      }
      const bucket = buckets.get(atlas.id) ?? [];
      bucket.push(asset);
      buckets.set(atlas.id, bucket);
    }
    node.files = remaining;
    for (const [id, files] of buckets) {
      const atlas = atlases.find((entry) => entry.id === id);
      if (!atlas) continue;
      if (files.length < 2) {
        node.files.push(...files);
        continue;
      }
      const path = node.path ? `${node.path}/__atlas__/${id}` : `__atlas__/${id}`;
      node.folders.set(`__atlas__${id}`, {
        name: `图集 · ${atlas.name}`,
        path,
        folders: new Map(),
        files,
        synthetic: true,
      });
    }
  }
  for (const child of node.folders.values()) {
    if (!child.synthetic) groupAtlasFiles(child, atlases);
  }
}


interface PendingAssetImport {
  assets: Record<string, ProjectAsset>;
  folders: string[];
  conflicts: AssetConflict[];
  index: number;
  incoming: AssetImportCandidate[];
}

function addParentFolders(path: string, folders: Set<string>): void {
  const parts = normalizePath(path).split("/").filter(Boolean);
  parts.pop();
  for (let index = 1; index <= parts.length; index += 1) {
    folders.add(parts.slice(0, index).join("/"));
  }
}

export function createAssetTree(assets: Record<string, ProjectAsset>, folders: string[]): AssetTreeNode {
  const root: AssetTreeNode = { name: "resources", path: "", folders: new Map(), files: [] };
  const ensureFolder = (path: string): AssetTreeNode => {
    let node = root;
    let currentPath = "";
    for (const part of normalizePath(path).split("/").filter(Boolean)) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let child = node.folders.get(part);
      if (!child) {
        child = { name: part, path: currentPath, folders: new Map(), files: [] };
        node.folders.set(part, child);
      }
      node = child;
    }
    return node;
  };

  for (const folder of folders) ensureFolder(folder);
  for (const asset of Object.values(assets)) {
    const parts = asset.path.split("/");
    parts.pop();
    ensureFolder(parts.join("/")).files.push(asset);
  }
  return root;
}

function getVisibleAssetPaths(node: AssetTreeNode, collapsed: Set<string>, paths: string[] = []): string[] {
  if (collapsed.has(node.path)) return paths;
  const folders = [...node.folders.values()].sort((left, right) => left.name.localeCompare(right.name));
  for (const folder of folders) getVisibleAssetPaths(folder, collapsed, paths);
  for (const asset of [...node.files].sort((left, right) => left.path.localeCompare(right.path))) {
    paths.push(asset.path);
  }
  return paths;
}

function initialProgress(paths: string[], assets: Record<string, ProjectAsset>): ResourceFileProgress {
  const entries = paths.map((path) => assets[path]).filter(Boolean);
  return {
    currentPath: paths[0] ?? "",
    completedFiles: 0,
    totalFiles: entries.length,
    writtenBytes: 0,
    totalBytes: entries.reduce((sum, asset) => sum + asset.blob.size, 0),
  };
}

function isImage(asset: ProjectAsset): boolean {
  return isImageAsset(asset);
}



function AssetTreeBranch({
  node,
  depth,
  activeFolder,
  collapsed,
  expandedAtlases,
  onSelectFolder,
  onToggleFolder,
  onToggleAtlas,
  selectedAssetPaths,
  onSelectFile,
  onStartFileDrag,
  onEndFileDrag,
  onDropFiles,
  onDropFolder,
  onImportFiles,
  onRenameFile,
  onDeleteFile,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onDeleteAtlas,
}: {
  node: AssetTreeNode;
  depth: number;
  activeFolder: string;
  collapsed: Set<string>;
  expandedAtlases: Set<string>;
  onSelectFolder: (path: string) => void;
  onToggleFolder: (path: string) => void;
  onToggleAtlas: (path: string) => void;
  selectedAssetPaths: Set<string>;
  onSelectFile: (path: string, event: MouseEvent<HTMLDivElement>) => void;
  onStartFileDrag: (path: string, event: DragEvent<HTMLDivElement>) => void;
  onEndFileDrag: () => void;
  onDropFiles: (sourcePaths: string[], targetFolder: string) => void;
  onDropFolder: (sourcePath: string, targetFolder: string) => void;
  onImportFiles: (targetFolder: string) => void;
  onRenameFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
  onCreateFolder: (parentFolder: string) => void;
  onRenameFolder: (path: string) => void;
  onDeleteFolder: (path: string) => void;
  onDeleteAtlas: (node: AssetTreeNode) => void;
}) {
  const isCollapsed = node.synthetic ? !expandedAtlases.has(node.path) : collapsed.has(node.path);
  const toggle = () => (node.synthetic ? onToggleAtlas(node.path) : onToggleFolder(node.path));
  const folders = [...node.folders.values()].sort((left, right) => left.name.localeCompare(right.name));
  const files = [...node.files].sort((left, right) => left.path.localeCompare(right.path));
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const sourceFolder = event.dataTransfer.getData("application/x-watchface-folder");
    if (sourceFolder) {
      onDropFolder(sourceFolder, node.path);
      return;
    }
    const encodedPaths = event.dataTransfer.getData("application/x-watchface-assets");
    if (!encodedPaths) {
      onDropFiles([], node.path);
      return;
    }
    try {
      const paths: unknown = JSON.parse(encodedPaths);
      if (Array.isArray(paths) && paths.every((path) => typeof path === "string")) onDropFiles(paths, node.path);
    } catch {
      return;
    }
  };

  const isReserved = isReservedAssetFolder(node.path);
  const synthetic = Boolean(node.synthetic);

  return (
    <div className="asset-tree-branch">
      <div
        className={`asset-folder-row${activeFolder === node.path ? " is-active" : ""}${synthetic ? " is-atlas" : ""}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onDragOver={(event) => { if (!synthetic) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }}
        onDrop={synthetic ? undefined : drop}
        draggable={Boolean(node.path) && !isReserved && !synthetic}
        onDragStart={(event) => {
          if (!node.path || isReserved || synthetic) return;
          event.stopPropagation();
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("application/x-watchface-folder", node.path);
        }}
        onDoubleClick={toggle}
        title={synthetic
          ? "同一图集的素材，点一下展开或收起"
          : isReserved ? "系统保留文件夹（自动生成，不可重命名或删除）" : node.path ? "拖到其他文件夹可移动" : "可接收文件或文件夹"}
      >
        <button
          className="asset-folder-toggle"
          onClick={toggle}
          onDoubleClick={(event) => event.stopPropagation()}
          title={isCollapsed ? "展开" : "折叠"}
        >
          {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <button
          className="asset-folder-main"
          onClick={() => (synthetic ? toggle() : onSelectFolder(node.path))}
          onDoubleClick={(event) => {
            event.stopPropagation();
            toggle();
          }}
        >
          {synthetic ? <Layers3 size={16} /> : <Folder size={16} />}
          <strong>{node.name}</strong>
          <small>{synthetic ? `图集 ${node.files.length}` : node.folders.size + node.files.length}</small>
        </button>
        {synthetic ? (
          // 新增（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：文件页可以直接删掉整个图集。
          // 以前折叠出来的「图集 · xxx」节点是纯展示节点，没有任何操作入口 ——
          // 想删掉一整套数字图集只能一张一张删（12 张）。
          <div className="asset-folder-actions" onDoubleClick={(event) => event.stopPropagation()}>
            <button
              className="is-danger"
              onClick={(event) => {
                event.stopPropagation();
                onDeleteAtlas(node);
              }}
              title="删除整个图集（连同图集资源）"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ) : (
          <div
            className="asset-folder-actions"
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <button onClick={() => onImportFiles(node.path)} title="导入文件"><FolderInput size={14} /></button>
            <button onClick={() => onCreateFolder(node.path)} title="新建子文件夹"><Plus size={14} /></button>
            {node.path && !isReserved ? <button onClick={() => onRenameFolder(node.path)} title="重命名文件夹"><Pencil size={14} /></button> : null}
            {node.path && !isReserved ? <button className="is-danger" onClick={() => onDeleteFolder(node.path)} title="永久删除文件夹"><X size={14} /></button> : null}
          </div>
        )}
      </div>
      {!isCollapsed ? (
        <div
          className="asset-folder-contents"
          onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}
          onDrop={drop}
        >
          {folders.map((folder) => (
            <AssetTreeBranch
              key={folder.path}
              node={folder}
              depth={depth + 1}
              activeFolder={activeFolder}
              collapsed={collapsed}
              expandedAtlases={expandedAtlases}
              onSelectFolder={onSelectFolder}
              onToggleFolder={onToggleFolder}
              onToggleAtlas={onToggleAtlas}
              selectedAssetPaths={selectedAssetPaths}
              onSelectFile={onSelectFile}
              onStartFileDrag={onStartFileDrag}
              onEndFileDrag={onEndFileDrag}
              onDropFiles={onDropFiles}
              onDropFolder={onDropFolder}
              onImportFiles={onImportFiles}
              onRenameFile={onRenameFile}
              onDeleteFile={onDeleteFile}
              onCreateFolder={onCreateFolder}
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              onDeleteAtlas={onDeleteAtlas}
            />
          ))}
          {files.map((asset) => (
            <AssetTreeFileRow
              key={asset.path}
              asset={asset}
              depth={depth}
              isSelected={selectedAssetPaths.has(asset.path)}
              onSelectFile={onSelectFile}
              onStartFileDrag={onStartFileDrag}
              onEndFileDrag={onEndFileDrag}
              onRenameFile={onRenameFile}
              onDeleteFile={onDeleteFile}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface AssetTreeFileRowProps {
  asset: ProjectAsset;
  depth: number;
  isSelected: boolean;
  onSelectFile: (path: string, event: MouseEvent<HTMLDivElement>) => void;
  onStartFileDrag: (path: string, event: DragEvent<HTMLDivElement>) => void;
  onEndFileDrag: () => void;
  onRenameFile: (path: string) => void;
  onDeleteFile: (path: string) => void;
}

function AssetTreeItemIcon({ asset }: { asset: ProjectAsset }) {
  if (isImage(asset)) {
    return (
      <span className="asset-tree-thumb">
        <img src={asset.url} alt="" />
      </span>
    );
  }
  const lower = asset.path.toLowerCase();
  if (lower.endsWith(".lua")) {
    return <span className="asset-tree-type-icon is-lua" title="Lua 脚本"><FileCode size={18} /></span>;
  }
  if (lower.endsWith(".json") || lower.endsWith(".xml")) {
    return <span className="asset-tree-type-icon is-data" title="数据配置"><Braces size={18} /></span>;
  }
  if (lower.endsWith(".bin") || lower.endsWith(".dat")) {
    return <span className="asset-tree-type-icon is-bin" title="二进制数据"><Binary size={18} /></span>;
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md")) {
    return <span className="asset-tree-type-icon is-text" title="文本文件"><FileText size={18} /></span>;
  }
  return <span className="asset-tree-type-icon is-generic"><File size={18} /></span>;
}

const AssetTreeFileRow = memo(function AssetTreeFileRow({
  asset,
  depth,
  isSelected,
  onSelectFile,
  onStartFileDrag,
  onEndFileDrag,
  onRenameFile,
  onDeleteFile,
}: AssetTreeFileRowProps) {
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isSelected) {
      rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [isSelected]);

  const filename = asset.path.split("/").at(-1);
  return (
    <div
      ref={rowRef}
      className={`asset-tree-file${isSelected ? " is-selected" : ""}`}
      style={{ paddingLeft: 30 + depth * 14 }}
      draggable
      aria-selected={isSelected}
      onClick={(event) => onSelectFile(asset.path, event)}
      onDragStart={(event) => onStartFileDrag(asset.path, event)}
      onDragEnd={onEndFileDrag}
      title="单击选择；Ctrl 多选；Shift 连选；拖到文件夹可移动"
    >
      <AssetTreeItemIcon asset={asset} />
      <span className="asset-tree-file-label"><strong>{filename}</strong><small>{asset.path}</small></span>
      <div className="asset-file-actions">
        {isImage(asset) ? (
          <button
            onClick={(event) => {
              event.stopPropagation();
              const a = document.createElement("a");
              a.href = asset.url;
              const originalName = asset.path.split("/").at(-1) ?? "image";
              a.download = originalName.replace(/\.[^.]+$/, "") + ".png";
              document.body.appendChild(a);
              a.click();
              a.remove();
            }}
            title="另存为 PNG"
          >
            <Download size={14} />
          </button>
        ) : (
          <button
            onClick={(event) => {
              event.stopPropagation();
              const a = document.createElement("a");
              a.href = asset.url;
              const originalName = asset.path.split("/").at(-1) ?? "file";
              a.download = originalName;
              document.body.appendChild(a);
              a.click();
              a.remove();
            }}
            title="导出文件"
          >
            <Download size={14} />
          </button>
        )}
        <button onClick={(event) => { event.stopPropagation(); onRenameFile(asset.path); }} title="重命名文件"><Pencil size={14} /></button>
        <button className="is-danger" onClick={(event) => { event.stopPropagation(); onDeleteFile(asset.path); }} title="永久删除文件"><X size={14} /></button>
      </div>
    </div>
  );
});

const ResourceRowThumb = memo(function ResourceRowThumb({
  project,
  resource,
  preview,
  now,
}: {
  project: WatchfaceProject;
  resource: WatchfaceResource;
  preview: WatchfacePreviewContext;
  now: Date;
}) {
  const dimensions = measureResource(project, resource, preview.color);
  const rendererRef = useRef<HTMLSpanElement>(null);
  const hasKnownSize =
    (dimensions.width > 0 && dimensions.height > 0) ||
    (Number(resource.attrs.w) > 0 && Number(resource.attrs.h) > 0);
  const [renderedSize, setRenderedSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    if (hasKnownSize) return;
    const renderer = rendererRef.current;
    if (!renderer) return;
    const measure = () => {
      const width = renderer.scrollWidth;
      const height = renderer.scrollHeight;
      if (!width || !height) return;
      setRenderedSize((current) => current?.width === width && current?.height === height ? current : { width, height });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(renderer);
    const frame = window.requestAnimationFrame(measure);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [hasKnownSize, project, resource]);
  const width = (hasKnownSize ? (dimensions.width || Number(resource.attrs.w)) : renderedSize?.width) || dimensions.width || Number(resource.attrs.w) || 120;
  const height = (hasKnownSize ? (dimensions.height || Number(resource.attrs.h)) : renderedSize?.height) || dimensions.height || Number(resource.attrs.h) || 32;
  const scale = Math.min(1, 34 / width, 34 / height);
  const offsetX = (34 - width * scale) / 2;
  const offsetY = (34 - height * scale) / 2;
  return (
    <span className="resource-row-thumb" title={`静态预览：${RESOURCE_DEFINITION_MAP[resource.type].label}`}>
      <span ref={rendererRef} className="resource-row-thumb-renderer" style={{ left: `${offsetX}px`, top: `${offsetY}px`, transform: `scale(${scale})` }}>
        <ResourceRenderer
          project={project}
          resource={resource}
          resourceName={resource.attrs.name || resource.id}
          now={now}
          preview={preview}
          frameIndex={0}
        />
      </span>
    </span>
  );
});

interface ResourceRowItemProps {
  project: WatchfaceProject;
  resource: WatchfaceResource;
  actualIndex: number;
  selected: boolean;
  isDragging: boolean;
  dropPosition: "before" | "after" | null;
  sameGroup: boolean;
  thumbnailPreview: WatchfacePreviewContext;
  thumbnailNow: Date;
  onSelect: (resourceId: string) => void;
  onDuplicate: (resourceId: string) => void;
  onAddLayout: (resourceId: string) => void;
  onRemove: (resourceId: string) => void;
  onDragStart: (resource: WatchfaceResource, event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
  onDragOver: (resourceId: string, sameGroup: boolean, event: DragEvent<HTMLDivElement>) => void;
  onDragLeave: (resourceId: string, event: DragEvent<HTMLDivElement>) => void;
  onDrop: (resourceId: string, actualIndex: number, sameGroup: boolean, event: DragEvent<HTMLDivElement>) => void;
}

const ResourceRowItem = memo(function ResourceRowItem({
  project,
  resource,
  actualIndex,
  selected,
  isDragging,
  dropPosition,
  sameGroup,
  thumbnailPreview,
  thumbnailNow,
  onSelect,
  onDuplicate,
  onAddLayout,
  onRemove,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}: ResourceRowItemProps) {
  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected) {
      rowRef.current?.scrollIntoView({ block: "center", behavior: "auto" });
    }
  }, [selected]);

  const rowClassName = [
    "resource-row",
    selected ? "is-selected" : "",
    isDragging ? "is-dragging" : "",
    dropPosition === "before" ? "drop-indicator-top" : "",
    dropPosition === "after" ? "drop-indicator-bottom" : "",
  ].filter(Boolean).join(" ");

  return (
    <div
      ref={rowRef}
      className={rowClassName}
      onDragOver={(event) => onDragOver(resource.id, sameGroup, event)}
      onDragLeave={(event) => onDragLeave(resource.id, event)}
      onDrop={(event) => onDrop(resource.id, actualIndex, sameGroup, event)}
    >
      <button
        className="layout-drag-handle"
        draggable
        onDragStart={(event) => onDragStart(resource, event)}
        onDragEnd={onDragEnd}
        title="拖动排序"
      >
        <GripVertical size={13} />
      </button>
      <button className="resource-row-main" onClick={() => onSelect(resource.id)}>
        <ResourceRowThumb project={project} resource={resource} preview={thumbnailPreview} now={thumbnailNow} />
        <span><strong>{getResourceName(resource)}</strong><small>{RESOURCE_DEFINITION_MAP[resource.type].label}</small></span>
      </button>
      <button className="resource-copy" onClick={() => onDuplicate(resource.id)} title="复制资源"><Copy size={14} /></button>
      <button className="resource-add-canvas" onClick={() => onAddLayout(resource.id)} title="添加到当前主题"><Plus size={15} /></button>
      {/* 新增（dev.8）：手机上没法右键，资源以前只能靠桌面右键菜单删除；这里补一个常驻删除按钮。 */}
      <button className="resource-remove" onClick={() => onRemove(resource.id)} title="删除资源"><Trash2 size={14} /></button>
    </div>
  );
});

export function Sidebar({
  projectDirectory,
  isMobile = false,
  tabRequest,
  onOpenAsset,
}: {
  projectDirectory: FileSystemDirectoryHandle | null;
  isMobile?: boolean;
  tabRequest?: { tab: SidebarTab; nonce: number } | null;
  /** 单击素材：打开属性页（不再直接放到画布）。 */
  onOpenAsset?: (path: string) => void;
}) {
  const project = useEditorStore((state) => state.project);
  const selectedThemeId = useEditorStore((state) => state.selectedThemeId);
  const selection = useEditorStore((state) => state.selection);
  const previewColor = useEditorStore((state) => state.previewColor);
  const previewTemperatureUnit = useEditorStore((state) => state.previewTemperatureUnit);
  const previewMetrics = useEditorStore((state) => state.previewMetrics);
  const setSelection = useEditorStore((state) => state.setSelection);
  const navigateTo = useEditorStore((state) => state.navigateTo);
  // 手机端默认停在「素材」，桌面仍是「布局」。
  const [tab, setTab] = useState<SidebarTab>(() => (isMobile ? "resources" : "layouts"));
  // 手机端素材页默认收起原始资源表（图片优先）；桌面端始终展开。
  const [showRawResources, setShowRawResources] = useState(!isMobile);
  const [collapsedResourceGroups, setCollapsedResourceGroups] = useState<Set<ResourceGroupName>>(() => new Set(RESOURCE_GROUP_ORDER));
  const [thumbnailNow, setThumbnailNow] = useState(() => new Date());
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draggedLayoutId, setDraggedLayoutId] = useState<string | null>(null);
  const [dropTargetLayout, setDropTargetLayout] = useState<{ id: string; position: "before" | "after" } | null>(null);
  /**
   * 新增（HoroSmith 2026-12-07，2.1.1，真机反馈）：元素页要能长按左侧手柄拖动排序。
   *
   * 旧实现只有 HTML5 `draggable` 拖放，触屏 WebView 里手指拖动根本不触发 dragstart；
   * 手机上唯一能排序的入口是长按后的右键菜单（逐项上移/下移），很难用。
   * 这里给手柄加 Pointer 事件：长按 400ms 进入拖动，手指移动时命中下方行、松手即重排。
   */
  const layoutListRef = useRef<HTMLDivElement | null>(null);
  const layoutLongPressRef = useRef<{ layoutId: string; startX: number; startY: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const [draggedResourceId, setDraggedResourceId] = useState<string | null>(null);
  const [dropTargetResource, setDropTargetResource] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const [activeFolder, setActiveFolder] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(
    () => new Set(project.assetFolders ?? []),
  );
  // 新增（dev.8）：图集节点默认折叠，点一下展开。
  const [expandedAtlases, setExpandedAtlases] = useState<Set<string>>(() => new Set());

  const selectedLayoutRowRef = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      node.scrollIntoView({ block: "center", behavior: "auto" });
    }
  }, []);

  useEffect(() => {
    if (selection.kind === "resource") {
      setTab("resources");
      const resource = project.resources.find((entry) => entry.id === selection.resourceId);
      if (resource) {
        const group = RESOURCE_DEFINITION_MAP[resource.type]?.group as ResourceGroupName | undefined;
        if (group) {
          setCollapsedResourceGroups((current) => {
            if (!current.has(group)) return current;
            const next = new Set(current);
            next.delete(group);
            return next;
          });
        }
      }
      const timer = setTimeout(() => {
        document.querySelector(".resource-row.is-selected")?.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 50);
      return () => clearTimeout(timer);
    } else if (selection.kind === "layout") {
      setTab("layouts");
      const timer = setTimeout(() => {
        document.querySelector(".layout-row.is-selected")?.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 50);
      return () => clearTimeout(timer);
    } else if (selection.kind === "theme") {
      setTab("layouts");
    } else if (selection.kind === "asset") {
      setTab("files");
      setSelectedAssetPaths(new Set([selection.path]));
      const parts = selection.path.split("/");
      parts.pop();
      if (parts.length > 0) {
        setCollapsedFolders((current) => {
          const next = new Set(current);
          let currentPath = "";
          for (const part of parts) {
            currentPath = currentPath ? `${currentPath}/${part}` : part;
            next.delete(currentPath);
          }
          return next;
        });
      }
      const timer = setTimeout(() => {
        document.querySelector(".asset-tree-file.is-selected")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [selection, project.resources]);

  const addLayout = useEditorStore((state) => state.addLayout);
  const duplicateLayout = useEditorStore((state) => state.duplicateLayout);
  const reorderLayout = useEditorStore((state) => state.reorderLayout);
  const removeLayout = useEditorStore((state) => state.removeLayout);
  const removeResource = useEditorStore((state) => state.removeResource);
  const moveLayout = useEditorStore((state) => state.moveLayout);
  const updateLayout = useEditorStore((state) => state.updateLayout);
  const reorderResource = useEditorStore((state) => state.reorderResource);
  const duplicateResource = useEditorStore((state) => state.duplicateResource);
  const replaceAssetLibrary = useEditorStore((state) => state.replaceAssetLibrary);
  const syncAssetLibrary = useEditorStore((state) => state.syncAssetLibrary);
  const renameAsset = useEditorStore((state) => state.renameAsset);
  const removeAsset = useEditorStore((state) => state.removeAsset);
  const addAssetFolder = useEditorStore((state) => state.addAssetFolder);
  const removeAssetFolder = useEditorStore((state) => state.removeAssetFolder);
  const moveAssets = useEditorStore((state) => state.moveAssets);
  const moveAssetFolder = useEditorStore((state) => state.moveAssetFolder);
  const renameAssetFolder = useEditorStore((state) => state.renameAssetFolder);

  const selectedResourceId = selection.kind === "resource" ? selection.resourceId : null;
  const resourceIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    project.resources.forEach((item, index) => map.set(item.id, index));
    return map;
  }, [project.resources]);

  const handleSelectResource = useCallback((resourceId: string) => {
    setSelection({ kind: "resource", resourceId });
  }, [setSelection]);

  const handleDragStart = useCallback((resource: WatchfaceResource, event: DragEvent<HTMLButtonElement>) => {
    setDraggedResourceId(resource.id);
    event.dataTransfer.effectAllowed = "move";
    setDragGhost(event, getResourceName(resource), RESOURCE_DEFINITION_MAP[resource.type].label);
  }, []);

  const handleDragEnd = useCallback(() => {
    setDraggedResourceId(null);
    setDropTargetResource(null);
  }, []);

  const handleDragOver = useCallback((resourceId: string, sameGroup: boolean, event: DragEvent<HTMLDivElement>) => {
    if (sameGroup && draggedResourceId !== resourceId) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const rect = event.currentTarget.getBoundingClientRect();
      const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      setDropTargetResource((current) => (current?.id === resourceId && current.position === position ? current : { id: resourceId, position }));
    }
  }, [draggedResourceId]);

  const handleDragLeave = useCallback((resourceId: string, event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node)) {
      setDropTargetResource((current) => (current?.id === resourceId ? null : current));
    }
  }, []);

  const handleDrop = useCallback((resourceId: string, actualIndex: number, sameGroup: boolean, event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (sameGroup && draggedResourceId && draggedResourceId !== resourceId && dropTargetResource) {
      const sourceIndex = project.resources.findIndex((r) => r.id === draggedResourceId);
      const targetIndex = actualIndex;
      let finalIndex = targetIndex;
      if (dropTargetResource.position === "before") {
        finalIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
      } else {
        finalIndex = sourceIndex < targetIndex ? targetIndex : targetIndex + 1;
      }
      reorderResource(draggedResourceId, Math.max(0, Math.min(project.resources.length - 1, finalIndex)));
    }
    setDraggedResourceId(null);
    setDropTargetResource(null);
  }, [draggedResourceId, dropTargetResource, project.resources, reorderResource]);
  const thumbnailPreview = useMemo<WatchfacePreviewContext>(() => {
    const colors = (project.watchface.colorGroupTable || project.watchface.recolorTable || "")
      .split(",")
      .map((color) => color.trim())
      .filter(Boolean);
    return {
      color: colors.includes(previewColor) ? previewColor : colors[0] ?? "",
      elapsedMs: 0,
      temperatureUnit: previewTemperatureUnit,
      metrics: previewMetrics,
    };
  }, [previewColor, previewMetrics, previewTemperatureUnit, project.watchface.colorGroupTable, project.watchface.recolorTable]);
  useEffect(() => {
    if (tab !== "resources") return;
    const timer = window.setInterval(() => setThumbnailNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [tab]);
  const [pendingImport, setPendingImport] = useState<PendingAssetImport | null>(null);
  const [selectedAssetPaths, setSelectedAssetPaths] = useState<Set<string>>(new Set());
  const [fileOperation, setFileOperation] = useState<FileOperationState | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importTargetFolderRef = useRef("");
  const selectionAnchorRef = useRef("");
  const draggedAssetPathsRef = useRef<string[]>([]);
  const projectAssetsRef = useRef(project.assets);
  const assetFoldersRef = useRef(project.assetFolders ?? []);
  const resourceRevisionRef = useRef(0);
  const resourceMutationActiveRef = useRef(false);
  projectAssetsRef.current = project.assets;
  assetFoldersRef.current = project.assetFolders ?? [];
  const theme = project.themes.find((entry) => entry.id === selectedThemeId) ?? project.themes[0];

  // 手机底部导航切换时，由 App 通过 tabRequest 指定侧栏页签。
  useEffect(() => {
    if (!tabRequest) return;
    setTab(tabRequest.tab);
  }, [tabRequest?.nonce, tabRequest?.tab]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    layoutId: string;
  } | null>(null);

  const contextMenuItems: ContextMenuEntry[] = useMemo(() => {
    if (!contextMenu || !theme) return [];
    const targetLayout = theme.layouts.find((l) => l.id === contextMenu.layoutId);
    if (!targetLayout) return [];
    const currentIndex = theme.layouts.findIndex((l) => l.id === contextMenu.layoutId);
    const total = theme.layouts.length;
    return [
      {
        id: "duplicate",
        label: "复制图层",
        icon: <Copy size={14} />,
        shortcut: "Ctrl+D",
        onClick: () => duplicateLayout(theme.id, targetLayout.id),
      },
      { type: "separator" },
      {
        id: "bring-to-front",
        label: "置于顶层",
        icon: <ChevronsUp size={14} />,
        disabled: currentIndex >= total - 1,
        onClick: () => reorderLayout(theme.id, targetLayout.id, total - 1),
      },
      {
        id: "move-up",
        label: "上移一层",
        icon: <ArrowUp size={14} />,
        disabled: currentIndex >= total - 1,
        onClick: () => moveLayout(theme.id, targetLayout.id, 1),
      },
      {
        id: "move-down",
        label: "下移一层",
        icon: <ArrowDown size={14} />,
        disabled: currentIndex <= 0,
        onClick: () => moveLayout(theme.id, targetLayout.id, -1),
      },
      {
        id: "send-to-back",
        label: "置于底层",
        icon: <ChevronsDown size={14} />,
        disabled: currentIndex <= 0,
        onClick: () => reorderLayout(theme.id, targetLayout.id, 0),
      },
      { type: "separator" },
      {
        id: "delete",
        label: "删除图层",
        icon: <Trash2 size={14} />,
        shortcut: "Delete",
        danger: true,
        onClick: () => removeLayout(theme.id, targetLayout.id),
      },
    ];
  }, [contextMenu, theme, project, duplicateLayout, updateLayout, reorderLayout, moveLayout, removeLayout]);

  useEffect(() => {
    setCollapsedFolders(new Set(useEditorStore.getState().project.assetFolders ?? []));
    setSelectedAssetPaths(new Set());
    selectionAnchorRef.current = "";
    setActiveFolder("");
  }, [projectDirectory]);

  const filteredResources = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    const visible = project.resources.filter((resource) => !isPreviewResource(resource));
    if (!keyword) return visible;
    return visible.filter((resource) =>
      `${getResourceName(resource)} ${resource.type}`.toLocaleLowerCase().includes(keyword),
    );
  }, [project.resources, search]);

  const groupedResources = useMemo(() => {
    const byGroup = new Map<ResourceGroupName, WatchfaceResource[]>();
    for (const resource of filteredResources) {
      const group = RESOURCE_DEFINITION_MAP[resource.type].group as ResourceGroupName;
      let bucket = byGroup.get(group);
      if (!bucket) {
        bucket = [];
        byGroup.set(group, bucket);
      }
      bucket.push(resource);
    }
    return RESOURCE_GROUP_ORDER.filter((name) => byGroup.has(name)).map((name) => ({
      name,
      count: byGroup.get(name)!.length,
      resources: byGroup.get(name)!,
    }));
  }, [filteredResources]);

  /** 图集成员：path → 所属 ImageArray，用于把同图集的素材折叠成一个节点。 */
  const atlasGroups = useMemo<AssetAtlasGroup[]>(() => {
    return project.resources
      .filter((resource) => resource.type === "ImageArray")
      .map((resource) => ({
        id: resource.id,
        name: getResourceName(resource) || "图集",
        members: new Set(resource.children.map((child) => normalizePath(child.attrs.src ?? "")).filter(Boolean)),
      }))
      .filter((group) => group.members.size > 0);
  }, [project.resources]);

  const assetTree = useMemo(() => {
    const tree = createAssetTree(project.assets, project.assetFolders ?? []);
    groupAtlasFiles(tree, atlasGroups);
    return tree;
  }, [project.assets, project.assetFolders, atlasGroups]);
  const visibleAssetPaths = useMemo(
    () => getVisibleAssetPaths(assetTree, collapsedFolders),
    [assetTree, collapsedFolders],
  );

  const startResourceMutation = () => {
    resourceRevisionRef.current += 1;
    resourceMutationActiveRef.current = true;
  };

  const finishResourceMutation = () => {
    const latestProject = useEditorStore.getState().project;
    projectAssetsRef.current = latestProject.assets;
    assetFoldersRef.current = latestProject.assetFolders ?? [];
    resourceMutationActiveRef.current = false;
  };

  useEffect(() => {
    if (!projectDirectory) return;
    let stopped = false;
    let scanning = false;
    const releaseNewUrls = (assets: Record<string, ProjectAsset>, baseline: Record<string, ProjectAsset>) => {
      for (const [path, asset] of Object.entries(assets)) {
        if (baseline[path] !== asset) URL.revokeObjectURL(asset.url);
      }
    };
    const scan = async () => {
      if (scanning || resourceMutationActiveRef.current) return;
      scanning = true;
      const revision = resourceRevisionRef.current;
      const baselineAssets = projectAssetsRef.current;
      try {
        const snapshot = await readResourceLibrary(projectDirectory, baselineAssets);
        if (stopped || revision !== resourceRevisionRef.current || resourceMutationActiveRef.current) {
          releaseNewUrls(snapshot.assets, baselineAssets);
          return;
        }
        // 修复（dev.9）：正在写回磁盘的素材（例如刚缩放过的 PNG）以内存版本为准，
        // 否则回到前台扫一次目录就把缩放结果换回原图，看起来像「缩放被重置」。
        const scannedAssets = mergePendingAssets(
          snapshot.assets,
          baselineAssets,
          (asset) => URL.revokeObjectURL(asset.url),
        );
        const currentFolders = assetFoldersRef.current;
        const currentPaths = Object.keys(baselineAssets).sort();
        const nextPaths = Object.keys(scannedAssets).sort();
        const filesChanged = currentPaths.length !== nextPaths.length
          || currentPaths.some((path, index) => path !== nextPaths[index] || baselineAssets[path] !== scannedAssets[path]);
        const foldersChanged = currentFolders.length !== snapshot.folders.length
          || currentFolders.some((path, index) => path !== snapshot.folders[index]);
        if (!filesChanged && !foldersChanged) return;
        for (const [path, asset] of Object.entries(baselineAssets)) {
          if (scannedAssets[path] !== asset) URL.revokeObjectURL(asset.url);
        }
        projectAssetsRef.current = scannedAssets;
        assetFoldersRef.current = snapshot.folders;
        syncAssetLibrary(scannedAssets, snapshot.folders);
        setSelectedAssetPaths((current) => new Set([...current].filter((path) => scannedAssets[path])));
        setCollapsedFolders((current) => {
          const next = new Set([...current].filter((path) => snapshot.folders.includes(path)));
          for (const path of snapshot.folders) {
            if (!currentFolders.includes(path)) next.add(path);
          }
          return next;
        });
        setActiveFolder((current) => current === "" || snapshot.folders.includes(current) ? current : "");
        if (selectionAnchorRef.current && !scannedAssets[selectionAnchorRef.current]) selectionAnchorRef.current = "";
      } catch (error) {
        console.error("同步 resources 目录失败", error);
      } finally {
        scanning = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void scan();
    };
    window.addEventListener("focus", scan);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void scan();
    return () => {
      stopped = true;
      window.removeEventListener("focus", scan);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [projectDirectory, syncAssetLibrary]);

  const persistImport = async (
    assets: Record<string, ProjectAsset>,
    folders: string[],
    incoming: AssetImportCandidate[],
  ) => {
    const selectedAssets = incoming
      .map((candidate) => candidate.asset)
      .filter((asset, index, all) => assets[asset.path] === asset && all.indexOf(asset) === index);
    if (selectedAssets.length === 0 || !projectDirectory) {
      replaceAssetLibrary(assets, folders);
      return;
    }
    startResourceMutation();
    setFileOperation({ kind: "import", progress: initialProgress(selectedAssets.map((asset) => asset.path), assets) });
    try {
      await writeResourceAssets(projectDirectory, selectedAssets, (progress) => {
        setFileOperation({ kind: "import", progress });
      });
      replaceAssetLibrary(assets, folders);
    } catch (error) {
      for (const candidate of incoming) URL.revokeObjectURL(candidate.asset.url);
      void dialogManager.alert({
        title: "导入资源失败",
        message: error instanceof Error ? error.message : "导入资源失败",
        type: "error",
      });
    } finally {
      setFileOperation(null);
      finishResourceMutation();
    }
  };

  const beginImport = async (files: File[], targetFolder: string) => {
    const raw = createAssetImportCandidates(files, targetFolder);
    if (raw.length === 0) return;
    // 2026-12-05：导入时补量像素尺寸，组件才能按真实大小落点（否则先落在 0×0 处）。
    // 修复（HoroSmith 2026-12-08，2.1.1）：JPG / WebP / GIF / BMP 在这里统一转成 PNG ——
    // 表盘格式只认 PNG，不转的话导出会被「图片资源必须使用 PNG」拦住。
    const incoming: AssetImportCandidate[] = [];
    for (const candidate of raw) {
      const prepared = await prepareImportedAsset(candidate.asset);
      incoming.push({ ...candidate, asset: prepared.asset });
    }
    const assets = { ...project.assets };
    const folders = new Set(project.assetFolders ?? []);
    const sources = new Map(Object.keys(project.assets).map((path) => [path, `resources/${path}`]));
    const conflicts: AssetConflict[] = [];

    for (const candidate of incoming) {
      addParentFolders(candidate.asset.path, folders);
      const existing = assets[candidate.asset.path];
      if (existing) {
        conflicts.push({
          path: candidate.asset.path,
          existing,
          existingSource: sources.get(candidate.asset.path) ?? `resources/${candidate.asset.path}`,
          incoming: candidate,
        });
      } else {
        assets[candidate.asset.path] = candidate.asset;
        sources.set(candidate.asset.path, candidate.sourcePath);
      }
    }

    if (conflicts.length === 0) {
      void persistImport(assets, [...folders], incoming);
      return;
    }
    setPendingImport({ assets, folders: [...folders], conflicts, index: 0, incoming });
  };

  const resolveImportConflict = (useIncoming: boolean) => {
    if (!pendingImport) return;
    const conflict = pendingImport.conflicts[pendingImport.index];
    const assets = { ...pendingImport.assets };
    if (useIncoming) assets[conflict.path] = conflict.incoming.asset;
    else URL.revokeObjectURL(conflict.incoming.asset.url);
    const nextIndex = pendingImport.index + 1;
    if (nextIndex < pendingImport.conflicts.length) {
      setPendingImport({ ...pendingImport, assets, index: nextIndex });
    } else {
      setPendingImport(null);
      void persistImport(assets, pendingImport.folders, pendingImport.incoming);
    }
  };

  const cancelImport = () => {
    if (!pendingImport) return;
    for (const candidate of pendingImport.incoming) URL.revokeObjectURL(candidate.asset.url);
    setPendingImport(null);
  };

  const createFolder = async (parentFolder: string) => {
    const rawName = await dialogManager.prompt({
      title: "新建文件夹",
      message: `在 resources/${parentFolder ? `${parentFolder}/` : ""} 下新建文件夹`,
      defaultValue: "新建文件夹",
      validate: (val) => {
        const trimmed = val.trim();
        if (!trimmed) return "文件夹名称不能为空";
        if (trimmed === "." || trimmed === ".." || /[\\/:*?"<>|]/.test(trimmed)) {
          return "文件夹名称不能包含 \\ / : * ? \" < > |，也不能为 . 或 ..";
        }
        if (!parentFolder && isReservedAssetFolder(trimmed)) {
          return "不能使用系统保留文件夹名称 (_preview、_widget 或 _lua)";
        }
        const path = parentFolder ? `${parentFolder}/${trimmed}` : trimmed;
        if ((project.assetFolders ?? []).includes(path) || project.assets[path]) {
          return `resources/${path} 已存在`;
        }
        return null;
      },
    });
    const name = rawName?.trim();
    if (!name) return;
    const path = parentFolder ? `${parentFolder}/${name}` : name;
    startResourceMutation();
    try {
      if (projectDirectory) {
        await createResourceFolder(projectDirectory, path);
      }
    } catch (error) {
      void dialogManager.alert({
        title: "新建文件夹失败",
        message: error instanceof Error ? error.message : "新建文件夹失败",
        type: "error",
      });
      finishResourceMutation();
      return;
    }
    if (!addAssetFolder(path)) {
      void dialogManager.alert({
        title: "创建失败",
        message: `resources/${path} 已存在`,
        type: "warning",
      });
      finishResourceMutation();
      return;
    }
    setActiveFolder(path);
    setCollapsedFolders((current) => {
      const next = new Set(current);
      next.delete(parentFolder);
      next.add(path);
      return next;
    });
    finishResourceMutation();
  };

  const renameFolder = async (path: string) => {
    if (isReservedAssetFolder(path)) {
      void dialogManager.alert({ title: "禁止重命名", message: `resources/${path} 为系统保留文件夹，不可修改名称`, type: "warning" });
      return;
    }
    const parts = path.split("/");
    const currentName = parts.at(-1) ?? "";
    const rawName = await dialogManager.prompt({
      title: "重命名文件夹",
      message: `重命名 resources/${path}`,
      defaultValue: currentName,
      validate: (val) => {
        const trimmed = val.trim();
        if (!trimmed) return "文件夹名称不能为空";
        if (trimmed === "." || trimmed === ".." || /[\\/:*?"<>|]/.test(trimmed)) {
          return "文件夹名称不能包含 \\ / : * ? \" < > |，也不能为 . 或 ..";
        }
        if (parts.length === 1 && isReservedAssetFolder(trimmed)) {
          return "不能使用系统保留文件夹名称 (_preview、_widget 或 _lua)";
        }
        return null;
      },
    });
    const newName = rawName?.trim();
    if (!newName || newName === currentName) return;
    const targetPath = [...parts.slice(0, -1), newName].join("/");
    startResourceMutation();
    try {
      if (projectDirectory) {
        const result = await renameResourceFolder(projectDirectory, path, newName);
        if (result === "conflict") {
          void dialogManager.alert({
            title: "重命名失败",
            message: `resources/${targetPath} 已存在，未重命名文件夹`,
            type: "warning",
          });
          return;
        }
        if (result === "missing") {
          void dialogManager.alert({
            title: "重命名失败",
            message: `resources/${path} 不存在，请等待资源管理同步后重试`,
            type: "warning",
          });
          return;
        }
        if (result !== "moved") return;
      } else {
        if ((project.assetFolders ?? []).includes(targetPath)) {
          void dialogManager.alert({
            title: "重命名失败",
            message: `resources/${targetPath} 已存在，未重命名文件夹`,
            type: "warning",
          });
          return;
        }
      }
      const stateResult = renameAssetFolder(path, newName);
      if (stateResult !== "moved") {
        void dialogManager.alert({
          title: "状态同步提示",
          message: "文件夹已在磁盘重命名，但编辑器状态未能同步，请等待资源管理自动刷新",
          type: "warning",
        });
        return;
      }
      setActiveFolder((current) => current === path || current.startsWith(`${path}/`)
        ? `${targetPath}${current.slice(path.length)}`
        : current
      );
      setCollapsedFolders((current) => new Set([...current].map((folder) =>
        folder === path || folder.startsWith(`${path}/`)
          ? `${targetPath}${folder.slice(path.length)}`
          : folder
      )));
      setSelectedAssetPaths((current) => new Set([...current].map((assetPath) =>
        assetPath.startsWith(`${path}/`) ? `${targetPath}${assetPath.slice(path.length)}` : assetPath
      )));
      if (selectionAnchorRef.current.startsWith(`${path}/`)) {
        selectionAnchorRef.current = `${targetPath}${selectionAnchorRef.current.slice(path.length)}`;
      }
    } catch (error) {
      void dialogManager.alert({
        title: "重命名文件夹失败",
        message: error instanceof Error ? error.message : "重命名文件夹失败",
        type: "error",
      });
    } finally {
      finishResourceMutation();
    }
  };

  const deleteFolder = async (path: string) => {
    if (isReservedAssetFolder(path)) {
      void dialogManager.alert({ title: "禁止删除", message: `resources/${path} 为系统保留文件夹，不可删除`, type: "warning" });
      return;
    }
    const fileCount = Object.keys(project.assets).filter((assetPath) => assetPath.startsWith(`${path}/`)).length;
    const folderCount = (project.assetFolders ?? []).filter((folder) => folder === path || folder.startsWith(`${path}/`)).length;
    const ok = await dialogManager.confirm({
      title: "删除文件夹",
      message: `确定删除 resources/${path}？其中包含 ${fileCount} 个文件、${Math.max(0, folderCount - 1)} 个子文件夹。`,
      confirmText: "删除文件夹",
      danger: true,
    });
    if (!ok) return;
    startResourceMutation();
    try {
      if (projectDirectory) {
        await deleteResourceFolder(projectDirectory, path);
      }
    } catch (error) {
      void dialogManager.alert({
        title: "删除文件夹失败",
        message: error instanceof Error ? error.message : "删除文件夹失败",
        type: "error",
      });
      finishResourceMutation();
      return;
    }
    if (!removeAssetFolder(path)) {
      finishResourceMutation();
      return;
    }
    setSelectedAssetPaths((current) => new Set([...current].filter((assetPath) => !assetPath.startsWith(`${path}/`))));
    if (activeFolder === path || activeFolder.startsWith(`${path}/`)) {
      setActiveFolder(path.split("/").slice(0, -1).join("/"));
    }
    setCollapsedFolders((current) => new Set([...current].filter((folder) =>
      folder !== path && !folder.startsWith(`${path}/`)
    )));
    finishResourceMutation();
  };

  const renameFile = async (path: string) => {
    const parts = path.split("/");
    const currentName = parts.at(-1) ?? "";
    const rawName = await dialogManager.prompt({
      title: "重命名文件",
      message: `重命名 resources/${path}`,
      defaultValue: currentName,
      validate: (value) => {
        const trimmed = value.trim();
        if (!trimmed) return "文件名不能为空";
        if (trimmed === "." || trimmed === ".." || /[\\/:*?\"<>|]/.test(trimmed)) {
          return "文件名不能包含 \\ / : * ? \" < > |，也不能为 . 或 ..";
        }
        return null;
      },
    });
    const newName = rawName?.trim();
    if (!newName || newName === currentName) return;
    const targetPath = [...parts.slice(0, -1), newName].join("/");
    startResourceMutation();
    try {
      if (projectDirectory) {
        const result = await renameResourceFile(projectDirectory, path, newName);
        if (result === "conflict") {
          void dialogManager.alert({ title: "重命名失败", message: `resources/${targetPath} 已存在`, type: "warning" });
          return;
        }
        if (result === "missing") {
          void dialogManager.alert({ title: "重命名失败", message: `resources/${path} 不存在，请等待资源管理同步后重试`, type: "warning" });
          return;
        }
        if (result !== "moved") return;
      } else {
        if (project.assets[targetPath]) {
          void dialogManager.alert({ title: "重命名失败", message: `resources/${targetPath} 已存在`, type: "warning" });
          return;
        }
      }
      if (renameAsset(path, newName) !== "moved") {
        void dialogManager.alert({ title: "状态同步提示", message: "文件已在磁盘重命名，但编辑器状态未能同步，请等待资源管理自动刷新", type: "warning" });
        return;
      }
      setSelectedAssetPaths((current) => new Set([...current].map((entry) => entry === path ? targetPath : entry)));
      if (selectionAnchorRef.current === path) selectionAnchorRef.current = targetPath;
    } catch (error) {
      void dialogManager.alert({ title: "重命名文件失败", message: error instanceof Error ? error.message : "重命名文件失败", type: "error" });
    } finally {
      finishResourceMutation();
    }
  };

  const deleteFile = async (path: string) => {
    const ok = await dialogManager.confirm({
      title: "永久删除文件",
      message: `确定永久删除 resources/${path}？此操作无法恢复。引用该文件的资源会变为无效。`,
      confirmText: "永久删除",
      danger: true,
    });
    if (!ok) return;
    startResourceMutation();
    try {
      if (projectDirectory) {
        await deleteResourceFile(projectDirectory, path);
      }
      if (!removeAsset(path)) {
        void dialogManager.alert({ title: "状态同步提示", message: "文件已从磁盘删除，但编辑器状态未能同步，请等待资源管理自动刷新", type: "warning" });
        return;
      }
      setSelectedAssetPaths((current) => new Set([...current].filter((entry) => entry !== path)));
      if (selectionAnchorRef.current === path) selectionAnchorRef.current = "";
    } catch (error) {
      void dialogManager.alert({ title: "永久删除文件失败", message: error instanceof Error ? error.message : "永久删除文件失败", type: "error" });
    } finally {
      finishResourceMutation();
    }
  };

  /**
   * 新增（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：文件页删除整个图集。
   *
   * 图集在文件页是「同一 ImageArray 的成员文件折叠成一个节点」；点节点上的垃圾桶 =
   * 把这个图集的全部帧一起删掉，并同时移除引用这些帧的 ImageArray 资源（否则会留下
   * 一个指向不存在文件的图集，导出时又要靠自动修复去补图）。画布上引用这个图集的组件
   * 会在资源被删除后一起移除（与「删除资源」的既有行为一致）。
   */
  const deleteAtlasGroup = async (node: AssetTreeNode) => {
    const files = node.files.slice();
    if (files.length === 0) return;
    const atlasLabel = node.name.replace(/^图集 · /, "");
    const targetResources = useEditorStore.getState().project.resources.filter((resource) => {
      if (resource.type !== "ImageArray") return false;
      return resource.children.some((child) => files.some((file) => normalizePath(child.attrs.src ?? "") === normalizePath(file.path)));
    });
    const usedOnCanvas = targetResources.some((resource) => {
      const name = getResourceName(resource);
      return useEditorStore.getState().project.themes.some((theme) => theme.layouts.some((layout) => layout.attrs.ref === `@${name}`));
    });
    const ok = await dialogManager.confirm({
      title: `删除图集「${atlasLabel}」`,
      message: `将永久删除这个图集的 ${files.length} 张图片`
        + (targetResources.length > 0 ? `，并移除对应的图集资源「${targetResources.map((resource) => getResourceName(resource)).join("、")}」（引用它的组件也会一并移除）` : "")
        + (usedOnCanvas ? "；画布上引用它的组件会一起被移除" : "")
        + "。此操作无法恢复。",
      confirmText: "永久删除",
      danger: true,
    });
    if (!ok) return;
    startResourceMutation();
    try {
      for (const file of files) {
        if (projectDirectory) await deleteResourceFile(projectDirectory, file.path);
      }
      for (const file of files) {
        if (!removeAsset(file.path)) {
          void dialogManager.alert({ title: "状态同步提示", message: "图集文件已从磁盘删除，但编辑器状态未能同步，请等待资源管理自动刷新", type: "warning" });
          break;
        }
      }
      // 删掉图集资源，并级联删掉引用它（@名字）的组件（例如帧动画 Sprite），
      // 否则会留下指向不存在图集的空壳，导出时又得靠自动修复补图。
      const removedIds = new Set(targetResources.map((resource) => resource.id));
      const removedNames = new Set(targetResources.map((resource) => getResourceName(resource)));
      let cascaded = true;
      while (cascaded) {
        cascaded = false;
        for (const resource of useEditorStore.getState().project.resources) {
          if (removedIds.has(resource.id)) continue;
          const attrsList = [resource.attrs, ...resource.children.map((child) => child.attrs)];
          const referencesRemoved = attrsList.some((attrs) => Object.values(attrs).some(
            (value) => typeof value === "string" && value.startsWith("@") && removedNames.has(value.slice(1)),
          ));
          if (!referencesRemoved) continue;
          removedIds.add(resource.id);
          removedNames.add(getResourceName(resource));
          cascaded = true;
        }
      }
      for (const name of removedNames) {
        const ref = `@${name}`;
        for (const theme of useEditorStore.getState().project.themes) {
          for (const layout of theme.layouts) {
            if (layout.attrs.ref === ref) removeLayout(theme.id, layout.id);
          }
        }
      }
      for (const resourceId of removedIds) removeResource(resourceId);
      setSelectedAssetPaths((current) => new Set([...current].filter((entry) => !files.some((file) => file.path === entry))));
      selectionAnchorRef.current = "";
      toast(`已删除图集「${atlasLabel}」（${files.length} 张）`);
    } catch (error) {
      void dialogManager.alert({ title: "删除图集失败", message: error instanceof Error ? error.message : "删除图集失败", type: "error" });
    } finally {
      finishResourceMutation();
    }
  };

  /** 新增（dev.8）：删除资源（手机上以前没有入口，只能靠桌面右键菜单）。 */
  const deleteResourceById = async (resourceId: string) => {
    const resource = useEditorStore.getState().project.resources.find((entry) => entry.id === resourceId);
    if (!resource) return;
    const name = getResourceName(resource);
    const ok = await dialogManager.confirm({
      title: "删除资源",
      message: `确定删除资源「${name}」？画布上引用它的图层会一起移除，素材文件不会被删除。`,
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    const themeIds = useEditorStore.getState().project.themes.map((theme) => theme.id);
    const ref = `@${name}`;
    for (const themeId of themeIds) {
      const theme = useEditorStore.getState().project.themes.find((entry) => entry.id === themeId);
      for (const layout of theme?.layouts ?? []) {
        if (layout.attrs.ref === ref) removeLayout(themeId, layout.id);
      }
    }
    removeResource(resourceId);
    toast(`已删除资源「${name}」`);
  };

  const selectFile = (path: string, event: MouseEvent<HTMLDivElement>) => {
    setSelection({ kind: "asset", path });
    setSelectedAssetPaths((current) => {
      if (event.shiftKey && selectionAnchorRef.current) {
        const anchorIndex = visibleAssetPaths.indexOf(selectionAnchorRef.current);
        const pathIndex = visibleAssetPaths.indexOf(path);
        if (anchorIndex >= 0 && pathIndex >= 0) {
          const start = Math.min(anchorIndex, pathIndex);
          const end = Math.max(anchorIndex, pathIndex);
          const next = event.ctrlKey ? new Set(current) : new Set<string>();
          for (const selectedPath of visibleAssetPaths.slice(start, end + 1)) next.add(selectedPath);
          return next;
        }
      }
      selectionAnchorRef.current = path;
      if (event.ctrlKey) {
        const next = new Set(current);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        return next;
      }
      return new Set([path]);
    });
  };

  const startFileDrag = (path: string, event: DragEvent<HTMLDivElement>) => {
    const paths = selectedAssetPaths.has(path)
      ? visibleAssetPaths.filter((assetPath) => selectedAssetPaths.has(assetPath))
      : [path];
    if (!selectedAssetPaths.has(path)) {
      setSelectedAssetPaths(new Set([path]));
      selectionAnchorRef.current = path;
    }
    event.dataTransfer.effectAllowed = "move";
    draggedAssetPathsRef.current = paths;
    event.dataTransfer.setData("application/x-watchface-assets", JSON.stringify(paths));
    event.dataTransfer.setData("text/plain", paths.map((assetPath) => `resources/${assetPath}`).join("\n"));
  };

  const dropFiles = async (sourcePaths: string[], targetFolder: string) => {
    const draggedPaths = sourcePaths.length > 0 ? sourcePaths : draggedAssetPathsRef.current;
    const paths = [...new Set(draggedPaths)].filter((path) => project.assets[path]);
    draggedAssetPathsRef.current = [];
    if (paths.length === 0) return;
    startResourceMutation();
    setFileOperation({ kind: "move", progress: initialProgress(paths, project.assets) });
    try {
      if (projectDirectory) {
        const result = await moveResourceFiles(projectDirectory, paths, targetFolder, (progress) => {
          setFileOperation({ kind: "move", progress });
        });
        if (result.status === "conflict") {
          void dialogManager.alert({
            title: "移动文件冲突",
            message: `resources/${result.path} 已存在，未移动文件`,
            type: "warning",
          });
          return;
        }
        if (result.status === "missing") {
          void dialogManager.alert({
            title: "移动文件失败",
            message: `resources/${result.path} 不存在，请重新打开项目`,
            type: "warning",
          });
          return;
        }
        if (result.status !== "moved") return;
      } else {
        for (const p of paths) {
          const fileName = p.split("/").at(-1) ?? "";
          const targetPath = targetFolder ? `${targetFolder}/${fileName}` : fileName;
          if (p !== targetPath && project.assets[targetPath]) {
            void dialogManager.alert({
              title: "移动文件冲突",
              message: `resources/${targetPath} 已存在，未移动文件`,
              type: "warning",
            });
            return;
          }
        }
      }
      const stateResult = moveAssets(paths, targetFolder);
      if (stateResult !== "moved") {
        void dialogManager.alert({
          title: "状态同步提示",
          message: "文件已在磁盘移动，但编辑器状态未能同步，请重新打开项目",
          type: "warning",
        });
        return;
      }
      const movedPaths = paths.map((sourcePath) => {
        const fileName = sourcePath.split("/").at(-1) ?? "";
        return targetFolder ? `${targetFolder}/${fileName}` : fileName;
      });
      setSelectedAssetPaths(new Set(movedPaths));
      selectionAnchorRef.current = movedPaths.at(-1) ?? "";
    } catch (error) {
      void dialogManager.alert({
        title: "移动文件失败",
        message: error instanceof Error ? error.message : "移动文件失败",
        type: "error",
      });
    } finally {
      setFileOperation(null);
      finishResourceMutation();
    }
  };

  const dropFolder = async (sourcePath: string, targetFolder: string) => {
    if (isReservedAssetFolder(sourcePath)) {
      void dialogManager.alert({
        title: "无效操作",
        message: `resources/${sourcePath} 为系统保留文件夹，不可移动`,
        type: "warning",
      });
      return;
    }
    startResourceMutation();
    try {
      if (projectDirectory) {
        const result = await moveResourceFolder(projectDirectory, sourcePath, targetFolder);
        if (result === "conflict") {
          const folderName = sourcePath.split("/").at(-1);
          void dialogManager.alert({
            title: "移动文件夹冲突",
            message: `resources/${targetFolder ? `${targetFolder}/` : ""}${folderName} 已存在，未移动文件夹`,
            type: "warning",
          });
          return;
        }
        if (result === "invalid") {
          void dialogManager.alert({
            title: "无效操作",
            message: "不能把文件夹移动到自身或其子目录中",
            type: "warning",
          });
          return;
        }
        if (result === "missing") {
          void dialogManager.alert({
            title: "移动文件夹失败",
            message: `resources/${sourcePath} 不存在，请重新打开项目`,
            type: "warning",
          });
          return;
        }
        if (result !== "moved") return;
      } else {
        const folderName = sourcePath.split("/").at(-1) ?? "";
        const targetPath = targetFolder ? `${targetFolder}/${folderName}` : folderName;
        if (targetFolder === sourcePath || targetFolder.startsWith(`${sourcePath}/`)) {
          void dialogManager.alert({
            title: "无效操作",
            message: "不能把文件夹移动到自身或其子目录中",
            type: "warning",
          });
          return;
        }
        if ((project.assetFolders ?? []).includes(targetPath)) {
          void dialogManager.alert({
            title: "移动文件夹冲突",
            message: `resources/${targetPath} 已存在，未移动文件夹`,
            type: "warning",
          });
          return;
        }
      }
      const stateResult = moveAssetFolder(sourcePath, targetFolder);
      if (stateResult !== "moved") {
        void dialogManager.alert({
          title: "状态同步提示",
          message: "文件夹已在磁盘移动，但编辑器状态未能同步，请重新打开项目",
          type: "warning",
        });
        return;
      }
      const folderName = sourcePath.split("/").at(-1) ?? "";
      const targetPath = targetFolder ? `${targetFolder}/${folderName}` : folderName;
      if (activeFolder === sourcePath || activeFolder.startsWith(`${sourcePath}/`)) {
        setActiveFolder(`${targetPath}${activeFolder.slice(sourcePath.length)}`);
      }
      setCollapsedFolders((current) => new Set([...current].map((path) =>
        path === sourcePath || path.startsWith(`${sourcePath}/`)
          ? `${targetPath}${path.slice(sourcePath.length)}`
          : path
      )));
      setSelectedAssetPaths((current) => new Set([...current].map((path) =>
        path.startsWith(`${sourcePath}/`) ? `${targetPath}${path.slice(sourcePath.length)}` : path
      )));
      if (selectionAnchorRef.current.startsWith(`${sourcePath}/`)) {
        selectionAnchorRef.current = `${targetPath}${selectionAnchorRef.current.slice(sourcePath.length)}`;
      }
    } catch (error) {
      void dialogManager.alert({
        title: "移动文件夹失败",
        message: error instanceof Error ? error.message : "移动文件夹失败",
        type: "error",
      });
    } finally {
      finishResourceMutation();
    }
  };

  // ── 元素（布局）长按拖动排序（2.1.1）────────────────────────────────────
  const cancelLayoutLongPress = useCallback(() => {
    const pending = layoutLongPressRef.current;
    if (pending?.timer) clearTimeout(pending.timer);
    layoutLongPressRef.current = null;
  }, []);

  /** 手指当前压在哪一行：返回目标行 id、它在数据里的真实下标、以及上下半区。 */
  const layoutRowUnderPointer = (clientX: number, clientY: number) => {
    const element = document.elementFromPoint(clientX, clientY);
    const row = element?.closest?.(".layout-row") as HTMLElement | null;
    if (!row || !layoutListRef.current?.contains(row)) return null;
    const id = row.dataset.layoutId;
    const index = Number(row.dataset.layoutIndex);
    if (!id || !Number.isFinite(index)) return null;
    const rect = row.getBoundingClientRect();
    return { id, index, position: clientY < rect.top + rect.height / 2 ? "before" as const : "after" as const };
  };

  const commitLayoutTouchDrag = () => {
    const draggedId = draggedLayoutId;
    const target = dropTargetLayout;
    setDraggedLayoutId(null);
    setDropTargetLayout(null);
    if (!draggedId || !target || !theme) return;
    const sourceIndex = theme.layouts.findIndex((layout) => layout.id === draggedId);
    const targetIndex = theme.layouts.findIndex((layout) => layout.id === target.id);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    const finalIndex = target.position === "before"
      ? (sourceIndex < targetIndex ? targetIndex : targetIndex + 1)
      : (sourceIndex < targetIndex ? targetIndex - 1 : targetIndex);
    reorderLayout(theme.id, draggedId, Math.max(0, Math.min(theme.layouts.length - 1, finalIndex)));
  };

  const onLayoutHandlePointerDown = (layoutId: string) => (event: ReactPointerEvent<HTMLButtonElement>) => {
    // 鼠标仍然走原来的 HTML5 拖放；这里只接管触屏/手写笔。
    if (event.pointerType === "mouse") return;
    cancelLayoutLongPress();
    const target = event.currentTarget;
    target.setPointerCapture?.(event.pointerId);
    layoutLongPressRef.current = {
      layoutId,
      startX: event.clientX,
      startY: event.clientY,
      timer: setTimeout(() => {
        const state = layoutLongPressRef.current;
        if (!state || state.layoutId !== layoutId) return;
        layoutLongPressRef.current = { ...state, timer: null };
        setDraggedLayoutId(layoutId);
        setDropTargetLayout(null);
        try { navigator.vibrate?.(20); } catch { /* 老 WebView 没有振动 */ }
      }, 400),
    };
  };

  const onLayoutHandlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const pending = layoutLongPressRef.current;
    if (!pending) return;
    if (pending.timer) {
      if (Math.abs(event.clientX - pending.startX) > 10 || Math.abs(event.clientY - pending.startY) > 10) {
        cancelLayoutLongPress();
      }
      return;
    }
    if (draggedLayoutId !== pending.layoutId) return;
    event.preventDefault();
    const hit = layoutRowUnderPointer(event.clientX, event.clientY);
    setDropTargetLayout((current) => {
      if (!hit || hit.id === pending.layoutId) return current === null ? current : null;
      return current?.id === hit.id && current.position === hit.position ? current : { id: hit.id, position: hit.position };
    });
  };

  const onLayoutHandlePointerEnd = () => {
    const pending = layoutLongPressRef.current;
    if (pending?.timer) {
      cancelLayoutLongPress();
      return;
    }
    layoutLongPressRef.current = null;
    if (draggedLayoutId) commitLayoutTouchDrag();
  };

  return (
    <aside className="sidebar panel-surface">
      <nav className="sidebar-tabs" aria-label="编辑器侧栏">
        <button className={tab === "layouts" ? "is-active" : ""} onClick={() => setTab("layouts")}><Layers3 size={15} />布局</button>
        <button className={tab === "resources" ? "is-active" : ""} onClick={() => setTab("resources")}><Box size={15} />资源</button>
        <button className={tab === "files" ? "is-active" : ""} onClick={() => setTab("files")}><Folder size={15} />文件</button>
      </nav>

      {tab === "layouts" ? (
        <div className="sidebar-content">
          {isMobile ? <p className="layout-drag-hint">长按左侧手柄拖动，可调整元素层级（越靠上越先画）</p> : null}
          <div className="layout-list" ref={layoutListRef}>
            {[...(theme?.layouts ?? [])].reverse().map((layout, reverseIndex) => {
              const actualIndex = (theme?.layouts.length ?? 1) - reverseIndex - 1;
              const selected = selection.kind === "layout" && selection.layoutId === layout.id;
              const isTarget = dropTargetLayout?.id === layout.id && draggedLayoutId !== null && draggedLayoutId !== layout.id;
              const rowClassName = [
                "layout-row",
                selected ? "is-selected" : "",
                draggedLayoutId === layout.id ? "is-dragging" : "",
                isTarget && dropTargetLayout.position === "before" ? "drop-indicator-top" : "",
                isTarget && dropTargetLayout.position === "after" ? "drop-indicator-bottom" : "",
              ].filter(Boolean).join(" ");
              return (
                <div
                  ref={selected ? selectedLayoutRowRef : undefined}
                  className={rowClassName}
                  key={layout.id}
                  data-layout-id={layout.id}
                  data-layout-index={actualIndex}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (theme) setSelection({ kind: "layout", themeId: theme.id, layoutId: layout.id });
                    setContextMenu({ x: event.clientX, y: event.clientY, layoutId: layout.id });
                  }}
                  onDragOver={(event) => {
                    if (draggedLayoutId && draggedLayoutId !== layout.id) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      const rect = event.currentTarget.getBoundingClientRect();
                      const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
                      setDropTargetLayout((current) => (current?.id === layout.id && current.position === position ? current : { id: layout.id, position }));
                    }
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                      setDropTargetLayout((current) => (current?.id === layout.id ? null : current));
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (draggedLayoutId && draggedLayoutId !== layout.id && dropTargetLayout) {
                      const sourceIndex = (theme?.layouts ?? []).findIndex((l) => l.id === draggedLayoutId);
                      let finalIndex = actualIndex;
                      if (dropTargetLayout.position === "before") {
                        finalIndex = sourceIndex < actualIndex ? actualIndex : actualIndex + 1;
                      } else {
                        finalIndex = sourceIndex < actualIndex ? actualIndex - 1 : actualIndex;
                      }
                      reorderLayout(theme.id, draggedLayoutId, Math.max(0, Math.min((theme?.layouts.length ?? 1) - 1, finalIndex)));
                    }
                    setDraggedLayoutId(null);
                    setDropTargetLayout(null);
                  }}
                >
                  <div className="layout-row-main">
                    <button
                      className="layout-drag-handle"
                      draggable
                      onPointerDown={onLayoutHandlePointerDown(layout.id)}
                      onPointerMove={onLayoutHandlePointerMove}
                      onPointerUp={onLayoutHandlePointerEnd}
                      onPointerCancel={onLayoutHandlePointerEnd}
                      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}
                      onDragStart={(event) => {
                        setDraggedLayoutId(layout.id);
                        event.dataTransfer.effectAllowed = "move";
                        setDragGhost(event, `${String(actualIndex).padStart(2, "0")} · ${layout.attrs.ref || "Layout"}`, `x:${layout.attrs.x} y:${layout.attrs.y}`);
                      }}
                      onDragEnd={() => {
                        setDraggedLayoutId(null);
                        setDropTargetLayout(null);
                      }}
                      title="拖动排序"
                    ><GripVertical size={13} /></button>
                    <button
                      className="layout-main"
                      onClick={() => setSelection({ kind: "layout", themeId: theme.id, layoutId: layout.id })}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        const target = project.resources.find((r) => `@${r.attrs.name}` === layout.attrs.ref);
                        if (target) navigateTo({ kind: "resource", resourceId: target.id });
                      }}
                      title="单击选中布局；双击跳转到对应资源"
                    >
                      <span className="layout-index">{String(actualIndex).padStart(2, "0")}</span>
                      <span><strong>{layout.attrs.ref}</strong><small>x {layout.attrs.x} · y {layout.attrs.y}</small></span>
                    </button>
                    <button
                      className="layout-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateLayout(theme.id, layout.id);
                      }}
                      title="复制布局"
                    >
                      <Copy size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
            {theme?.layouts.length === 0 ? (
              <div className="empty-state-card">
                <Layers3 size={28} className="empty-state-icon" />
                <div className="empty-state-title">这个样式还没有元素</div>
                <div className="empty-state-desc">点右下角「＋ 添加」放第一张图或文字</div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {tab === "resources" ? (
        <div className={`sidebar-content resource-pane${isMobile && !showRawResources ? " is-raw-collapsed" : ""}`}>
          {isMobile && onOpenAsset ? (
            <MobileAssetLibrary projectDirectory={projectDirectory} onOpenAsset={onOpenAsset} />
          ) : null}
          {/* 新增（HoroSmith 2026-12-10，新手改造）：手机上「素材」页默认只显示图片与导入按钮，
              原始资源表（几十种类型）收进「高级」。老用户点一下就能展开，功能一个不少。 */}
          {isMobile ? (
            <button
              type="button"
              className={`mv-advanced-toggle${showRawResources ? " is-open" : ""}`}
              onClick={() => setShowRawResources((value) => !value)}
              aria-expanded={showRawResources}
            >
              <ChevronDown size={15} />
              {showRawResources ? "收起资源列表" : `高级：全部资源（${project.resources.length}）· 添加资源`}
            </button>
          ) : null}
          <div className="resource-toolbar">
            <div className="search-box"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索名称或类型" /></div>
            <button className="add-resource-button" onClick={() => setDialogOpen(true)}><Plus size={16} />添加资源</button>
          </div>
          <div className="resource-list">
            {groupedResources.map((group) => {
              const collapsed = collapsedResourceGroups.has(group.name);
              return (
                <div className="resource-group" key={group.name}>
                  <div className="resource-group-header">
                    <button
                      className="resource-group-toggle"
                      onClick={() => setCollapsedResourceGroups((current) => {
                        const next = new Set(current);
                        if (next.has(group.name)) next.delete(group.name);
                        else next.add(group.name);
                        return next;
                      })}
                      title={collapsed ? "展开分组" : "折叠分组"}
                    >
                      {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      <span>{group.name}</span>
                      <small>{group.count}</small>
                    </button>
                  </div>
                  {collapsed ? null : group.resources.map((resource) => {
                    const selected = selectedResourceId === resource.id;
                    const actualIndex = resourceIndexMap.get(resource.id) ?? 0;
                    const draggedResource = draggedResourceId ? project.resources.find((item) => item.id === draggedResourceId) : undefined;
                    const sameGroup = draggedResource !== undefined
                      && RESOURCE_DEFINITION_MAP[draggedResource.type].group === RESOURCE_DEFINITION_MAP[resource.type].group;
                    const isTarget = sameGroup && dropTargetResource?.id === resource.id && draggedResourceId !== resource.id;
                    const dropPosition = isTarget ? dropTargetResource.position : null;

                    return (
                      <ResourceRowItem
                        key={resource.id}
                        project={project}
                        resource={resource}
                        actualIndex={actualIndex}
                        selected={selected}
                        isDragging={draggedResourceId === resource.id}
                        dropPosition={dropPosition}
                        sameGroup={sameGroup}
                        thumbnailPreview={thumbnailPreview}
                        thumbnailNow={thumbnailNow}
                        onSelect={handleSelectResource}
                        onDuplicate={duplicateResource}
                        onAddLayout={addLayout}
                        onRemove={(resourceId) => { void deleteResourceById(resourceId); }}
                        onDragStart={handleDragStart}
                        onDragEnd={handleDragEnd}
                        onDragOver={handleDragOver}
                        onDragLeave={handleDragLeave}
                        onDrop={handleDrop}
                      />
                    );
                  })}
                </div>
              );
            })}
            {filteredResources.length === 0 ? (
              <div className="empty-state-card">
                <FolderTree size={28} className="empty-state-icon" />
                <div className="empty-state-title">没找到匹配的资源</div>
                <div className="empty-state-desc">换个关键词，或点上方「添加资源」新建</div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {tab === "files" ? (
        <div
          className="sidebar-content file-manager"
          onDragOver={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            const edge = 48;
            if (event.clientY < bounds.top + edge) event.currentTarget.scrollTop -= 18;
            else if (event.clientY > bounds.bottom - edge) event.currentTarget.scrollTop += 18;
          }}
        >
          <input ref={fileInputRef} type="file" multiple hidden onChange={(event) => { void beginImport(Array.from(event.target.files ?? []), importTargetFolderRef.current); event.currentTarget.value = ""; }} />
          <div className="asset-tree">
            <AssetTreeBranch
              node={assetTree}
              depth={0}
              activeFolder={activeFolder}
              collapsed={collapsedFolders}
              expandedAtlases={expandedAtlases}
              onToggleAtlas={(path) => setExpandedAtlases((current) => {
                const next = new Set(current);
                if (next.has(path)) next.delete(path);
                else next.add(path);
                return next;
              })}
              onSelectFolder={(path) => {
                setActiveFolder(path);
                setSelectedAssetPaths(new Set());
                selectionAnchorRef.current = "";
              }}
              onToggleFolder={(path) => setCollapsedFolders((current) => {
                const next = new Set(current);
                if (next.has(path)) next.delete(path);
                else next.add(path);
                return next;
              })}
              selectedAssetPaths={selectedAssetPaths}
              onSelectFile={selectFile}
              onStartFileDrag={startFileDrag}
              onEndFileDrag={() => { draggedAssetPathsRef.current = []; }}
              onDropFiles={dropFiles}
              onDropFolder={dropFolder}
              onImportFiles={(targetFolder) => { importTargetFolderRef.current = targetFolder; fileInputRef.current?.click(); }}
              onRenameFile={renameFile}
              onDeleteFile={deleteFile}
              onCreateFolder={createFolder}
              onRenameFolder={renameFolder}
              onDeleteFolder={deleteFolder}
              onDeleteAtlas={(target) => { void deleteAtlasGroup(target); }}
            />
            {Object.keys(project.assets).length === 0 && (project.assetFolders ?? []).length === 0 ? (
              <div className="empty-state-card">
                <FolderTree size={28} className="empty-state-icon" />
                <div className="empty-state-title">工程里还没有图片/文件</div>
                <div className="empty-state-desc">点击“导入资产”将切图文件放入表盘资源库</div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <AddResourceDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
      <AssetConflictDialog
        conflict={pendingImport?.conflicts[pendingImport.index] ?? null}
        index={pendingImport?.index ?? 0}
        total={pendingImport?.conflicts.length ?? 0}
        onKeepExisting={() => resolveImportConflict(false)}
        onUseIncoming={() => resolveImportConflict(true)}
        onCancel={cancelImport}
      />
      <FileOperationProgressDialog operation={fileOperation} />

      {contextMenu ? (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      ) : null}
    </aside>
  );
}
