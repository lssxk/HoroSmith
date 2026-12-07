/**
 * 数字图集帧序映射（新增：HoroSmith 2026-12-09，dev.11）
 *
 * 用户反馈「数字图集选择完之后怎么把图片匹配为相应数字」：
 * 以前从手机选一堆图只会按文件名排序生成 ImageArray，界面上既看不到
 * 「第几张 = 哪个字符」，也没法改。这里把帧序摊开成槽位：
 *
 *   槽 0..9 = 数字 0..9，槽 10 = 负号，槽 11 = 小数点（10/11/12 帧可选）
 *
 * 每个槽位显示当前图片 + 文件名，可以单张替换；也能一键「按文件名匹配」
 * （`num_s_3.png` → 3、`minus.png` → 负号）。改完点「应用帧序」才写回工程，
 * 避免编辑途中把图集改成半成品导致导出被拦。
 */
import { useMemo, useState } from "react";
import { ArrowDownUp, Check, ImageOff, RotateCcw, Wand2 } from "lucide-react";
import { isImageAsset, type ProjectAsset, type WatchfaceResource } from "../core/model";
import {
  DIGIT_FRAME_COUNTS,
  autoMapDigitFrames,
  clampFrameCount,
  digitSlots,
  missingSlots,
  sampleDigits,
  type DigitSlot,
} from "../core/digitAtlas";
import { useEditorStore } from "../store/editorStore";
import { toast } from "../core/fs/hostBridge";

export interface DigitAtlasMappingProps {
  /** 引用这张图集的数字组件（只用来生成拼接预览）。 */
  resource: WatchfaceResource;
  array: WatchfaceResource;
}

function toDraft(children: WatchfaceResource["children"], frameCount: number): Array<string | null> {
  return Array.from({ length: frameCount }, (_, index) => children[index]?.attrs.src ?? null);
}

/** 字符 → 帧下标（与 TextAndNumberRenderer / 设备一致）。 */
function frameIndexOf(char: string): number {
  if (char === "-") return 10;
  if (char === ".") return 11;
  return Number(char);
}

export function DigitAtlasMapping({ resource, array }: DigitAtlasMappingProps) {
  const project = useEditorStore((state) => state.project);
  const setChildSources = useEditorStore((state) => state.setChildSources);
  const childKey = array.children.map((child) => child.attrs.src ?? "").join("|");
  const nextKey = `${array.id}|${childKey}`;
  const count = clampFrameCount(array.children.length || 12);
  const [syncKey, setSyncKey] = useState(nextKey);
  const [frameCount, setFrameCount] = useState(count);
  const [draft, setDraft] = useState<Array<string | null>>(() => toDraft(array.children, count));
  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // 图集内容变了（换了图集 / 应用了帧序）就重新读一遍，避免草稿和工程不一致。
  // 用「渲染期同步」而不是 useEffect：effect 是异步冲刷的，用户可能在它跑之前就点了
  // 「按文件名匹配」，随后被这次重置覆盖（真机上首帧后立刻点也可能撞上）。
  if (syncKey !== nextKey) {
    setSyncKey(nextKey);
    setFrameCount(count);
    setDraft(toDraft(array.children, count));
    setPickerSlot(null);
  }

  const images = useMemo<ProjectAsset[]>(
    () => Object.values(project.assets).filter(isImageAsset).sort((left, right) => left.path.localeCompare(right.path)),
    [project.assets],
  );

  const slots = useMemo<DigitSlot[]>(() => digitSlots(frameCount), [frameCount]);
  const missing = useMemo(() => {
    const mapping = { frames: draft, unmatched: [], duplicated: [] };
    return missingSlots(mapping);
  }, [draft]);
  const dirty = draft.join("|") !== array.children.map((child) => child.attrs.src ?? "").slice(0, frameCount).join("|")
    || array.children.length !== frameCount;

  /** 帧尺寸必须一致（ImageArray 只有一组 w/h，编译器会直接拦下不一致的图集）。 */
  const sizeIssue = useMemo(() => {
    const sizes = new Set<string>();
    for (const path of draft) {
      if (!path) continue;
      const asset = project.assets[path];
      if (!asset?.width || !asset?.height) continue;
      sizes.add(`${asset.width}x${asset.height}`);
    }
    return sizes.size > 1 ? [...sizes].join(" / ") : null;
  }, [draft, project.assets]);

  const changeFrameCount = (next: number) => {
    const count = clampFrameCount(next);
    setFrameCount(count);
    setDraft((current) => Array.from({ length: count }, (_, index) => current[index] ?? null));
  };

  const autoMatch = () => {
    const sources = array.children.map((child) => child.attrs.src ?? "").filter(Boolean);
    const mapping = autoMapDigitFrames(sources, frameCount);
    setDraft(mapping.frames);
    const left = missingSlots(mapping);
    const notes: string[] = [];
    if (left.length > 0) notes.push(`还有 ${left.length} 帧没匹配上（${left.map((index) => slots[index]?.label ?? index).join("、")}）`);
    if (mapping.unmatched.length > 0) notes.push(`${mapping.unmatched.length} 张图的名字里没认出一个数字`);
    if (mapping.duplicated.length > 0) notes.push(`${mapping.duplicated.length} 张图指向了同一个数字`);
    setStatus(notes.length > 0 ? `已按文件名匹配：${notes.join("；")}。点空槽位可以手动指定。` : "已按文件名匹配好，确认无误后点「应用帧序」。");
  };

  const assign = (slotIndex: number, path: string) => {
    setDraft((current) => current.map((entry, index) => (index === slotIndex ? path : entry)));
    setPickerSlot(null);
    setStatus(null);
  };

  const useNextAvailable = (slotIndex: number) => {
    const used = new Set(draft.filter(Boolean) as string[]);
    const candidate = images.find((asset) => !used.has(asset.path));
    if (!candidate) {
      toast("素材库里没有多余的图片了，先导入一张");
      return;
    }
    assign(slotIndex, candidate.path);
  };

  const applyChanges = () => {
    const blanks = draft.filter((path) => !path).length;
    if (blanks > 0) {
      toast(`还有 ${blanks} 帧没选图，补完再应用（缺帧会让数字串错位）`);
      return;
    }
    setChildSources(array.id, draft as string[]);
    toast(`帧序已更新：数字按 0-${Math.min(9, frameCount - 1)} 依次取图`);
    setStatus("已应用到图集，画布和导出的 resource.bin 都会用这个顺序。");
  };

  const sample = sampleDigits(resource.attrs);
  const sampleChars = Array.from(sample).filter((char) => {
    const index = frameIndexOf(char);
    return Number.isFinite(index) && index < frameCount;
  });

  return (
    <div className="digit-map">
      <div className="digit-map-head">
        <strong>帧序（哪张图 = 哪个数字）</strong>
        <div className="digit-map-counts" role="group" aria-label="图集帧数">
          {DIGIT_FRAME_COUNTS.map((count) => (
            <button
              key={count}
              type="button"
              className={`digit-map-count${count === frameCount ? " is-active" : ""}`}
              onClick={() => changeFrameCount(count)}
            >
              {count} 帧
            </button>
          ))}
        </div>
      </div>
      <p className="inspector-hint">
        设备按「字符 → 帧下标」直接取图：帧 0-9 是数字 0-9，{frameCount >= 11 ? "帧 10 是负号" : "11 帧才带负号"}，
        {frameCount >= 12 ? "帧 11 是小数点。" : "12 帧才带小数点。"}
      </p>

      <div className="digit-map-slots">
        {slots.map((slot) => {
          const path = draft[slot.index];
          const asset = path ? project.assets[path] : undefined;
          return (
            <div className={`digit-map-slot${path ? "" : " is-empty"}`} key={slot.index}>
              <span className="digit-map-label">
                <b>{slot.label}</b>
                <small>帧 {slot.index}</small>
              </span>
              <span className="digit-map-thumb">
                {asset ? <img src={asset.url} alt="" /> : <ImageOff size={14} />}
              </span>
              <span className="digit-map-file" title={path ?? ""}>
                {path ? path.split("/").at(-1) : "未指定"}
              </span>
              <button type="button" className="digit-map-pick" onClick={() => setPickerSlot(pickerSlot === slot.index ? null : slot.index)}>
                换图
              </button>
            </div>
          );
        })}
      </div>

      {pickerSlot !== null ? (
        <div className="digit-map-picker">
          <div className="digit-map-picker-head">
            <span>给「{slots[pickerSlot]?.label ?? pickerSlot}」选一张图</span>
            <button type="button" className="digit-map-link" onClick={() => useNextAvailable(pickerSlot)}>用下一张没用过的</button>
          </div>
          <div className="mv-asset-grid">
            {images.map((asset) => (
              <button
                key={asset.path}
                type="button"
                className={`mv-asset-tile${asset.path === draft[pickerSlot] ? " is-active" : ""}`}
                onClick={() => assign(pickerSlot, asset.path)}
              >
                <img src={asset.url} alt="" loading="lazy" />
                <span>{asset.path.split("/").at(-1)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {sampleChars.length > 0 ? (
        <div className="digit-map-preview">
          <span className="digit-map-preview-label">拼出来长这样：</span>
          <span className="digit-map-preview-str">
            {sampleChars.map((char, index) => {
              const asset = project.assets[draft[frameIndexOf(char)] ?? ""];
              return asset
                ? <img key={`${char}-${index}`} src={asset.url} alt={char} />
                : <span key={`${char}-${index}`} className="digit-map-preview-missing">{char}</span>;
            })}
          </span>
        </div>
      ) : null}

      {sizeIssue ? (
        <p className="digit-map-warning">
          各帧尺寸不一致（{sizeIssue}）：同一图集的图必须同尺寸，否则导出会被拦。建议用下面的「用字体生成」重做一套，或先把图片缩放到同一尺寸。
        </p>
      ) : null}
      {missing.length > 0 ? (
        <p className="digit-map-warning">
          缺 {missing.length} 帧（{missing.map((index) => slots[index]?.label ?? index).join("、")}）。缺帧会让后面的数字整体错位，补完再应用。
        </p>
      ) : null}
      {status ? <p className="digit-map-status">{status}</p> : null}

      <div className="digit-map-actions">
        <button type="button" className="mv-ghost-btn" onClick={autoMatch}>
          <Wand2 size={15} />按文件名匹配
        </button>
        <button type="button" className="mv-ghost-btn" onClick={() => { const count = clampFrameCount(array.children.length || 12); setFrameCount(count); setDraft(toDraft(array.children, count)); setStatus(null); }}>
          <RotateCcw size={15} />撤销改动
        </button>
        <button type="button" className="mv-primary-btn" disabled={!dirty || missing.length > 0} onClick={applyChanges}>
          {dirty ? <ArrowDownUp size={15} /> : <Check size={15} />}
          {dirty ? "应用帧序" : "帧序已同步"}
        </button>
      </div>
    </div>
  );
}
