/**
 * 新增（HoroSmith 2026-12-10）：软键盘 / 可视区域适配。
 *
 * Android 15 起（targetSdk 35）应用默认边到边，`adjustResize` 不一定再把 WebView 缩小，
 * 于是底部抽屉/对话框里的输入框会被键盘整个盖住 —— 用户点输入框看不到自己输入什么。
 * 这里把「被键盘占掉的高度」写进 CSS 变量 `--keyboard-inset`，
 * 抽屉和对话框据此把底边抬高（见 styles.css 里的同名规则）。
 */
export function installViewportInsets(): void {
  if (typeof window === "undefined" || !window.visualViewport) return;
  const viewport = window.visualViewport;
  const apply = () => {
    const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    const root = document.documentElement;
    // 小于 24px 的差值多半是地址栏/滚动余量，不是键盘。
    if (covered > 24) root.style.setProperty("--keyboard-inset", `${Math.round(covered)}px`);
    else root.style.removeProperty("--keyboard-inset");
  };
  viewport.addEventListener("resize", apply);
  viewport.addEventListener("scroll", apply);
  apply();
}
