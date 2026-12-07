/**
 * 新增文件（HoroSmith 2026-12-05）：机型选择。
 * 不再把 O62 写死在新工程入口：所有 vela 机型都可新建，只有 O62 标注「已校准」。
 */
import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Smartphone, X } from "lucide-react";
import { DEVICE_PROFILES, type DeviceType } from "../../core/model";

export function getRememberedDevice(): DeviceType {
  try {
    const value = localStorage.getItem("horosmith:last-device");
    if (value && DEVICE_PROFILES.some((profile) => profile.id === value)) return value as DeviceType;
  } catch {
    /* 忽略隐私模式 */
  }
  return "O62";
}

export function rememberDevice(device: DeviceType): void {
  try {
    localStorage.setItem("horosmith:last-device", device);
  } catch {
    /* 忽略 */
  }
}

export interface DevicePickerSheetProps {
  open: boolean;
  onClose: () => void;
  onPick: (device: DeviceType) => void;
}

const CALIBRATED = new Set<string>(["O62"]);

export function DevicePickerSheet({ open, onClose, onPick }: DevicePickerSheetProps) {
  // 新增（HoroSmith 2026-12-10，新手改造）：16 款机型一次铺开会让新手不知道选哪个。
  // 默认只露出「已校准 / 上次用过」的机型，其余折叠成「其他机型」。
  const [showAll, setShowAll] = useState(false);
  if (!open) return null;
  const remembered = getRememberedDevice();
  const devices = [...DEVICE_PROFILES].sort((left, right) => {
    if (left.id === remembered) return -1;
    if (right.id === remembered) return 1;
    return left.label.localeCompare(right.label);
  });
  const primary = devices.filter((profile) => CALIBRATED.has(profile.id) || profile.id === remembered);
  const others = devices.filter((profile) => !CALIBRATED.has(profile.id) && profile.id !== remembered);
  const visible = showAll ? [...primary, ...others] : primary;

  const row = (profile: (typeof devices)[number]) => (
    <button
      key={profile.id}
      type="button"
      className={`mv-menu-row${profile.id === remembered ? " is-current" : ""}`}
      onClick={() => {
        rememberDevice(profile.id);
        onPick(profile.id);
      }}
    >
      <span className="mv-menu-icon"><Smartphone size={18} /></span>
      <span className="mv-menu-text">
        <strong>
          {profile.label}
          {CALIBRATED.has(profile.id) ? <span className="mv-device-badge">已校准</span> : null}
        </strong>
        <small>
          {profile.width} × {profile.height} · {profile.radius >= profile.width / 2 ? "圆形" : "方形"}
          {CALIBRATED.has(profile.id) ? " · 真机验证过" : " · 格式相同，未在真机验证"}
        </small>
      </span>
      {profile.id === remembered ? <Check size={16} /> : <ChevronRight size={16} />}
    </button>
  );

  return (
    <div className="mv-sheet-backdrop" role="presentation" onClick={onClose}>
      <section className="mv-sheet mv-sheet-list" role="dialog" aria-modal="true" aria-label="选择机型" onClick={(event) => event.stopPropagation()}>
        <header className="mv-sheet-head">
          <span className="mv-sheet-grip" aria-hidden="true" />
          <h2>选择表盘机型</h2>
          <button type="button" className="mv-icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button>
        </header>
        <p className="mv-sheet-hint">画布尺寸按机型决定；建好后也能在项目属性里改。</p>
        <div className="mv-sheet-body">
          {visible.map(row)}
          {others.length > 0 && !showAll ? (
            <button type="button" className="mv-ghost-btn mv-device-more" onClick={() => setShowAll(true)}>
              <ChevronDown size={16} />
              其他 {others.length} 款机型（未在真机验证）
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
