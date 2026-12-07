/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-07：
 * 新增 onPick：手机端选中类型后直接建资源并带默认素材；不再创建必填素材为空壳的资源
 * 上游：vendor/VelaWatchFaceEditor/src/components/AddResourceDialog.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

import { Plus, X } from "lucide-react";
import { RESOURCE_DEFINITIONS } from "../editor/manifestEditorSchema";
import { useEditorStore } from "../store/editorStore";
import { isDeviceResourceEditable } from "../editor/deviceEditorCapabilities";
import { resourceNeedsAsset } from "../core/componentSetup";
import { toast } from "../core/fs/hostBridge";

interface AddResourceDialogProps {
  open: boolean;
  onClose: () => void;
  /** 手机端：选中类型后交给上层「建资源 + 放到画布中心」一体化处理。 */
  onPick?: (type: import("../core/model").ResourceType) => void;
}

export function AddResourceDialog({ open, onClose, onPick }: AddResourceDialogProps) {
  const addResource = useEditorStore((state) => state.addResource);
  const device = useEditorStore((state) => state.project.device);
  if (!open) return null;

  return (
    <div className="modal-backdrop" role="presentation" onPointerDown={onClose}>
      <section className="modal resource-dialog" role="dialog" aria-modal="true" onPointerDown={(event) => event.stopPropagation()}>
        <header className="modal-header">
          <h2>全部组件类型</h2>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>
        <div className="resource-dialog-body">
          <p className="inspector-hint">
            这里是完整类型列表（后面是 XML 类型名）。不确定选哪个，就返回用「添加」里的常用组件；
            常用组件会自动配好素材。下面这些需要素材的类型也会带上初始素材，不会建空壳。
          </p>
          {(["基础", "数据", "组合"] as const).map((group) => (
            <div className="resource-group" key={group}>
              <h3>{group}</h3>
              <div className="resource-type-grid">
                {RESOURCE_DEFINITIONS.filter((definition) => definition.group === group && isDeviceResourceEditable(device, definition.type)).map((definition) => (
                  <button
                    key={definition.type}
                    className="resource-type-card"
                    onClick={() => {
                      if (onPick) {
                        onPick(definition.type);
                      } else if (resourceNeedsAsset(definition.type)) {
                        // 修复（dev.9）：没有上层流程时不要建空壳，必填素材会一直缺失到导出被拦。
                        toast(`${definition.label}需要先准备素材，请在素材页选好后再添加`);
                        return;
                      } else {
                        addResource(definition.type);
                      }
                      onClose();
                    }}
                  >
                    <span className="resource-type-icon"><Plus size={15} /></span>
                    <strong>{definition.label}</strong>
                    <code>{definition.type}</code>
                    <small>{definition.description}</small>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
