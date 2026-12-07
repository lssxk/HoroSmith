/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-05：
 * 缺图时画虚线几何预览；素材尺寸改用可选链，避免缺素材时抛错
 * 上游：vendor/VelaWatchFaceEditor/src/components/renderers/ProgressRenderer.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

import { numericMetric } from "../../core/metrics";
import {
  arcProgressClipAngles,
  arcPath,
  clampProgress,
  linePoint,
  polarPoint,
} from "../../core/preview";
import { refName, type WatchfacePreviewContext, type WatchfaceProject, type WatchfaceResource } from "../../core/model";
import { Bitmap, findResource, imageAsset, numberAttr, recolorFor } from "./common";

interface ProgressRendererProps {
  project: WatchfaceProject;
  resource: WatchfaceResource;
  now: Date;
  preview: WatchfacePreviewContext;
  arc: boolean;
}

export function ProgressRenderer({ project, resource, now, preview, arc }: ProgressRendererProps) {
  const isRecolorSupported = resource.attrs.supportRecolor === "true";
  // 没有图片时不再直接显示「进度图片未设置」：先按几何画一条虚线预览，
  // 让用户在画布上看得到组件形状，再到属性面板「所需素材」里生成或换图。
  const image = findResource(project, refName(resource.attrs.ref), isRecolorSupported ? preview.color : "");
  const asset = image?.type === "Image" ? imageAsset(project, image.attrs.src) : undefined;

  const start = resource.attrs.valueStartSource
    ? numericMetric(resource.attrs.valueStartSource, now, preview.metrics)
    : numberAttr(resource, "valueStart");
  const range = resource.attrs.valueRangeSource
    ? numericMetric(resource.attrs.valueRangeSource, now, preview.metrics)
    : numberAttr(resource, "valueRange", 100);
  const metricVal = numericMetric(resource.attrs.source, now, preview.metrics);
  const isOutOfRange = (() => {
    if (resource.attrs.renderRule !== "hideWhenOutRange") return false;
    if (!resource.attrs.valueRange && !resource.attrs.valueRangeSource) return false;
    return metricVal < start || metricVal > start + range;
  })();
  const progress = clampProgress(metricVal, start, range);

  const width =
    asset?.width ??
    Math.max(
      1,
      arc
        ? numberAttr(resource, "pivotX") + numberAttr(resource, "barRadius") + numberAttr(resource, "barWidth")
        : numberAttr(resource, "endX") + numberAttr(resource, "barWidth"),
    );
  const height =
    asset?.height ??
    Math.max(
      1,
      arc
        ? numberAttr(resource, "pivotY") + numberAttr(resource, "barRadius") + numberAttr(resource, "barWidth")
        : Math.max(numberAttr(resource, "startY"), numberAttr(resource, "endY")) + numberAttr(resource, "barWidth"),
    );

  const maskId = `progress-mask-${resource.id}`;
  const indicatorClipId = `progress-indicator-clip-${resource.id}`;
  const recolorFilterId = `progress-recolor-${resource.id}`;
  const progressColor = isRecolorSupported && image ? recolorFor(project, image, preview) : undefined;
  const indicator = resource.attrs.indicatorImage
    ? findResource(project, refName(resource.attrs.indicatorImage), isRecolorSupported ? preview.color : "")
    : undefined;
  const indicatorAsset = indicator?.type === "Image" ? imageAsset(project, indicator.attrs.src) : undefined;
  const indicatorWidth = indicatorAsset?.width ?? 16;
  const indicatorHeight = indicatorAsset?.height ?? 16;
  const strokeLinecap = resource.attrs.endingStyle === "round" ? "round" : "butt";

  const barWidth = Math.max(0, numberAttr(resource, "barWidth"));
  let path = "";
  let point = { x: 0, y: 0 };
  let startPoint = { x: 0, y: 0 };
  let indicatorAngle = 0;
  const background = resource.attrs.bg
    ? findResource(project, refName(resource.attrs.bg), isRecolorSupported ? preview.color : "")
    : undefined;
  const backgroundAsset = background?.type === "Image" ? imageAsset(project, background.attrs.src) : undefined;
  const backgroundColor = isRecolorSupported && background ? recolorFor(project, background, preview) : undefined;

  let colorMatrixValues = "";
  if (progressColor) {
    const r = Number.parseInt(progressColor.slice(1, 3), 16) / 255;
    const g = Number.parseInt(progressColor.slice(3, 5), 16) / 255;
    const b = Number.parseInt(progressColor.slice(5, 7), 16) / 255;
    colorMatrixValues = `${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0`;
  }

  if (arc) {
    const clipAngles = arcProgressClipAngles(
      numberAttr(resource, "angleStart"),
      numberAttr(resource, "angleRange", 360),
      Boolean(backgroundAsset),
    );
    const angle = clipAngles.angleRange * progress;
    const pivotX = numberAttr(resource, "pivotX");
    const pivotY = numberAttr(resource, "pivotY");
    const barRadius = numberAttr(resource, "barRadius");

    path = arcPath(
      pivotX,
      pivotY,
      barRadius,
      clipAngles.startAngle,
      angle,
    );
    startPoint = polarPoint(
      pivotX,
      pivotY,
      barRadius,
      clipAngles.startAngle,
    );
    indicatorAngle = clipAngles.startAngle + angle;
    point = polarPoint(
      pivotX,
      pivotY,
      numberAttr(resource, "indicatorRadius", barRadius),
      indicatorAngle,
    );
  } else {
    const startX = numberAttr(resource, "startX");
    const startY = numberAttr(resource, "startY");
    point = linePoint(startX, startY, numberAttr(resource, "endX"), numberAttr(resource, "endY"), progress);
    path = `M ${startX} ${startY} L ${point.x} ${point.y}`;
    point = { x: point.x + numberAttr(resource, "offsetX"), y: point.y + numberAttr(resource, "offsetY") };
  }

  return (
    <div
      className={`progress-resource${asset ? "" : " is-missing"}`}
      style={{ width, height }}
      title={asset ? undefined : "还没有进度图片：在右侧属性面板「所需素材」里生成或选择一张"}
    >
      {backgroundAsset ? <Bitmap asset={backgroundAsset} color={backgroundColor} /> : null}
      {!isOutOfRange ? (
        <svg className="progress-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
          <defs>
            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={height}>
              <rect width={width} height={height} fill="#000" />
              <path
                d={path}
                fill="none"
                stroke="#fff"
                strokeWidth={barWidth}
                strokeLinecap={strokeLinecap}
              />
              {arc && progress > 0 && barWidth > 0 ? (
                <circle
                  cx={startPoint.x}
                  cy={startPoint.y}
                  r={barWidth / 2}
                  fill="#fff"
                />
              ) : null}
            </mask>
            <clipPath id={indicatorClipId}>
              {/* 真机实测：组件坐标系原点 (0, 0) 为硬边界，x < 0 与 y < 0 均会被固件裁切，下方及右侧保留 */}
              <rect x="0" y="0" width="20000" height="20000" />
            </clipPath>
            {progressColor ? (
              <filter id={recolorFilterId} colorInterpolationFilters="sRGB">
                <feColorMatrix type="matrix" values={colorMatrixValues} />
              </filter>
            ) : null}
          </defs>
          {asset ? (
            <image
              href={asset.url}
              width={width}
              height={height}
              mask={`url(#${maskId})`}
              filter={progressColor ? `url(#${recolorFilterId})` : undefined}
            />
          ) : (
            <path
              d={path}
              fill="none"
              stroke="rgba(255, 255, 255, 0.55)"
              strokeWidth={Math.max(1, barWidth)}
              strokeDasharray="8 6"
              strokeLinecap={strokeLinecap}
            />
          )}
          {indicatorAsset ? (
            <image
              href={indicatorAsset.url}
              x={point.x - indicatorWidth / 2}
              y={point.y - indicatorHeight / 2}
              width={indicatorWidth}
              height={indicatorHeight}
              clipPath={arc ? undefined : `url(#${indicatorClipId})`}
              transform={arc ? `rotate(${indicatorAngle} ${point.x} ${point.y})` : undefined}
            />
          ) : null}
        </svg>
      ) : null}
    </div>
  );
}
