/**
 * 新增文件（HoroSmith 2026-12-05）：判断当前是否手机宽度。
 * 与 styles.css 的 `@media (max-width: 900px)` 保持同一断点，避免布局与逻辑打架。
 */
import { useEffect, useState } from "react";

export const MOBILE_BREAKPOINT = 900;

function query(breakpoint: number): string {
  return `(max-width: ${breakpoint}px)`;
}

export function useIsMobile(breakpoint = MOBILE_BREAKPOINT): boolean {
  const [mobile, setMobile] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(query(breakpoint)).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query(breakpoint));
    const handleChange = (event: MediaQueryListEvent) => setMobile(event.matches);
    setMobile(media.matches);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", handleChange);
      return () => media.removeEventListener("change", handleChange);
    }
    // 老 WebView 只有 addListener
    media.addListener(handleChange);
    return () => media.removeListener(handleChange);
  }, [breakpoint]);

  return mobile;
}
