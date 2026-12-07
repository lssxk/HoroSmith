/**
 * 新增（HoroSmith 2026-12-08，dev.10）：捐赠页。
 *
 * 用户要求：页面标题只写「开源软件，自愿捐赠。」，不要改、不要加别的内容；
 * 捐赠码用占位图片（随 APK 离线打包，不集成支付、不跳支付页）。
 */
import { X } from "lucide-react";

/** 占位捐赠码（public/ 下随构建打包，离线可用；换真图时只替换这个文件）。 */
const DONATION_QR_URL = `${import.meta.env?.BASE_URL ?? "./"}donation-qr-placeholder.svg`;

export interface DonationDialogProps {
  open: boolean;
  onClose: () => void;
}

export function DonationDialog({ open, onClose }: DonationDialogProps) {
  if (!open) return null;
  return (
    <div className="donation-sheet-backdrop" role="presentation" onPointerDown={onClose}>
      <section
        className="donation-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="开源软件，自愿捐赠。"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="donation-head">
          <h2>开源软件，自愿捐赠。</h2>
          <button type="button" className="mv-icon-btn" onClick={onClose} aria-label="关闭捐赠页">
            <X size={18} />
          </button>
        </header>
        <div className="donation-code">
          <img src={DONATION_QR_URL} alt="捐赠码占位图片" />
        </div>
      </section>
    </div>
  );
}
