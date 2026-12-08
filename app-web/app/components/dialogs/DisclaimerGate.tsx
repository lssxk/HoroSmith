/**
 * 新增文件（HoroSmith 2026-12-07，2.1.1 修订，用户要求）：首次打开 App 的强制免责声明页。
 *
 * 为什么是「强制 + 5 秒」：
 *  - 表盘工具会往手表写文件，写坏了确实可能出现「手表重启 / 恢复出厂」这种严重后果
 *    （本轮就修了 `resource (14).bin` 的这类问题），必须让用户先看到风险说明；
 *  - 5 秒倒计时只是为了让人真的看见这段字，不做任何功能限制，也不采集任何信息；
 *  - 接受状态只写在本机 localStorage，不联网、不上报。
 */
import { AlertTriangle, ExternalLink, Timer } from "lucide-react";

export const REPOSITORY_URL = "https://github.com/lssxk/HoroSmith";
/** 免责声明的版本号：内容改了要重新弹一次。 */
export const DISCLAIMER_VERSION = "2026-12-07.v1";
/** 阅读倒计时（秒）。 */
export const DISCLAIMER_READ_SECONDS = 5;

export interface DisclaimerGateProps {
  /** 已阅读秒数（由外层计时器驱动）。 */
  elapsed: number;
  /** 点「我已阅读并同意」；未满 5 秒时按钮是禁用的。 */
  onAccept: () => void;
  onOpenRepository: () => void;
}

export function DisclaimerGate({ elapsed, onAccept, onOpenRepository }: DisclaimerGateProps) {
  const remaining = Math.max(0, DISCLAIMER_READ_SECONDS - elapsed);
  const ready = remaining === 0;
  return (
    <div className="disclaimer-gate" role="dialog" aria-modal="true" aria-labelledby="disclaimer-title">
      <section className="disclaimer-card">
        <header className="disclaimer-header">
          <span className="disclaimer-warn"><AlertTriangle size={26} /></span>
          <div>
            <h1 id="disclaimer-title">注意</h1>
            <p className="disclaimer-sub">第一次打开请完整阅读下面的说明</p>
          </div>
        </header>

        <div className="disclaimer-body">
          <p>
            本软件（HoroSmith · vela 表盘编辑器）是<strong>开源软件</strong>，项目地址在
            <button type="button" className="disclaimer-link" onClick={onOpenRepository}>
              <ExternalLink size={13} /> {REPOSITORY_URL}
            </button>
            ；源码依据 GPL-3.0-or-later 发布。
          </p>
          <p>
            本软件的<strong>解释权归作者所有</strong>；软件按「现状」提供，不附带任何明示或暗示的担保，
            也不承诺任何可用性、正确性或适销性。
          </p>
          <p>
            本软件<strong>仅供学习与参考使用</strong>。用户的一切操作（包括但不限于制作、修改、
            安装表盘，以及在设备上使用导出文件所产生的任何后果）均由用户自行负责，
            与本软件及作者无关。
          </p>
          <p>
            使用本软件所造成的<strong>任何损失</strong>（包括手表重启、系统异常、恢复出厂、
            数据丢失、设备损坏等）均与本软件及作者无关；请自行备份重要数据，谨慎安装来源不明的表盘。
          </p>
          <p className="disclaimer-muted">
            本软件不收费、不联网、不收集任何个人信息；关于页的赞赏码纯自愿，不解锁任何功能。
            完整免责声明见仓库根目录 <code>DISCLAIMER.md</code>。
          </p>
        </div>

        <footer className="disclaimer-footer">
          <span className="disclaimer-count">
            <Timer size={14} />
            {ready ? "已阅读完，可以继续" : `请阅读 ${remaining} 秒`}
          </span>
          <button type="button" className="mv-primary-btn disclaimer-accept" disabled={!ready} onClick={onAccept}>
            {ready ? "我已阅读并同意" : `${remaining} 秒后可确认`}
          </button>
        </footer>
      </section>
    </div>
  );
}
