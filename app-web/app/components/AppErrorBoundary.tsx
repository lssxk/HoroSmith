/**
 * 新增文件（HoroSmith 2026-12-05，dev.6）：渲染层兜底。
 * 以前任何一次渲染异常都会让整个页面变白，用户只看到「点了没反应」。
 * 现在把错误原文直接画在屏幕上，并给出复制 / 重载按钮。
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Copy, RotateCcw } from "lucide-react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  stack: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null, stack: "" };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("界面渲染异常：", error, info.componentStack);
    this.setState({ stack: info.componentStack ?? "" });
  }

  private copy = async (): Promise<void> => {
    const { error, stack } = this.state;
    const text = `${error?.message ?? "未知错误"}\n${error?.stack ?? ""}\n${stack}`;
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ ...this.state });
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand("copy"); } catch { /* 复制失败时让用户手动选择 */ }
      document.body.removeChild(area);
    }
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app-crash">
        <div className="app-crash-card">
          <header>
            <AlertTriangle size={20} />
            <strong>界面出错了</strong>
          </header>
          <p>这不是你操作的问题。把下面这段文字发给我，可以定位到具体位置。</p>
          <pre>{this.state.error.message}</pre>
          <details>
            <summary>详细堆栈</summary>
            <pre>{`${this.state.error.stack ?? ""}\n${this.state.stack}`}</pre>
          </details>
          <div className="app-crash-actions">
            <button type="button" className="secondary-button" onClick={() => { void this.copy(); }}>
              <Copy size={14} />
              <span>复制错误信息</span>
            </button>
            <button type="button" className="primary-button" onClick={() => window.location.reload()}>
              <RotateCcw size={14} />
              <span>重新加载</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
