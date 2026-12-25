export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type LayoutSizeClass = 'compact' | 'regular' | 'unspecified';

export interface LayoutMetrics {
  width: number;
  height: number;
  horizontalSizeClass: LayoutSizeClass;
  verticalSizeClass: LayoutSizeClass;
  safeAreaInsets: LayoutInsets;
  divisionRegions: LayoutRect[];
  occlusionRegions: LayoutRect[];
}

export interface HorizontalSplitMetrics {
  leftWidth: number;
  gapWidth: number;
  rightWidth: number;
}

export interface VerticalSplitMetrics {
  topHeight: number;
  gapHeight: number;
  bottomHeight: number;
}

export interface DuoLayout {
  width: number;
  height: number;
  insets: LayoutInsets;
  navigationPlacement: 'bottom' | 'side';
  sideRailWidth: number;
  paneLayout: 'single' | 'dual-horizontal' | 'dual-vertical';
  isNarrow: boolean;
  hasActiveHinge: boolean;
  useMasterDetail: boolean;
  contentPaddingHorizontal: number;
  contentMaxWidth?: number;
  horizontalSplit?: HorizontalSplitMetrics;
  verticalSplit?: VerticalSplitMetrics;
}

export const SIDE_RAIL_WIDTH = 88;
const BOTTOM_TAB_BAR_HEIGHT = 70;
const MIN_HORIZONTAL_PANE_WIDTH = 200;
const MIN_VERTICAL_PANE_HEIGHT = 180;
const MIN_CREASES_GAP = 16;

function finiteNonNegative(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function parseRect(value: unknown): LayoutRect | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.x !== 'number' ||
    !Number.isFinite(raw.x) ||
    typeof raw.y !== 'number' ||
    !Number.isFinite(raw.y) ||
    typeof raw.width !== 'number' ||
    !Number.isFinite(raw.width) ||
    raw.width <= 0 ||
    typeof raw.height !== 'number' ||
    !Number.isFinite(raw.height) ||
    raw.height <= 0
  ) {
    return undefined;
  }
  return { x: raw.x, y: raw.y, width: raw.width, height: raw.height };
}

function parseSizeClass(value: unknown): LayoutSizeClass {
  return value === 'compact' || value === 'regular' ? value : 'unspecified';
}

export function parseLayoutMetrics(value: unknown): LayoutMetrics | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const width = finiteNonNegative(raw.width);
  const height = finiteNonNegative(raw.height);
  if (width <= 0 || height <= 0) return undefined;
  const rawInsets =
    raw.safeAreaInsets && typeof raw.safeAreaInsets === 'object' && !Array.isArray(raw.safeAreaInsets)
      ? (raw.safeAreaInsets as Record<string, unknown>)
      : {};
  const divisionRegions = Array.isArray(raw.divisionRegions)
    ? raw.divisionRegions.map(parseRect).filter((rect): rect is LayoutRect => rect !== undefined)
    : [];
  const occlusionRegions = Array.isArray(raw.occlusionRegions)
    ? raw.occlusionRegions.map(parseRect).filter((rect): rect is LayoutRect => rect !== undefined)
    : [];
  return {
    width,
    height,
    horizontalSizeClass: parseSizeClass(raw.horizontalSizeClass),
    verticalSizeClass: parseSizeClass(raw.verticalSizeClass),
    safeAreaInsets: {
      top: finiteNonNegative(rawInsets.top),
      right: finiteNonNegative(rawInsets.right),
      bottom: finiteNonNegative(rawInsets.bottom),
      left: finiteNonNegative(rawInsets.left),
    },
    divisionRegions,
    occlusionRegions,
  };
}

export function fallbackLayoutMetrics(width: number, height: number): LayoutMetrics {
  const safeWidth = finiteNonNegative(width, 390) || 390;
  const safeHeight = finiteNonNegative(height, 844) || 844;
  return {
    width: safeWidth,
    height: safeHeight,
    horizontalSizeClass: safeWidth >= 600 ? 'regular' : 'compact',
    verticalSizeClass: safeHeight >= 500 ? 'regular' : 'compact',
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    divisionRegions: [],
    occlusionRegions: [],
  };
}

function resolveAsymmetricInsets(metrics: LayoutMetrics): LayoutInsets {
  // Compute each edge independently — never symmetrically double a single edge inset.
  let top = metrics.safeAreaInsets.top;
  let right = metrics.safeAreaInsets.right;
  let bottom = metrics.safeAreaInsets.bottom;
  let left = metrics.safeAreaInsets.left;

  for (const region of metrics.occlusionRegions) {
    const regionBottom = region.y + region.height;
    const regionRight = region.x + region.width;
    const distTop = Math.max(0, region.y);
    const distBottom = Math.max(0, metrics.height - regionBottom);
    const distLeft = Math.max(0, region.x);
    const distRight = Math.max(0, metrics.width - regionRight);

    if (distTop <= 44 && regionBottom <= Math.min(96, metrics.height * 0.25)) {
      top = Math.max(top, regionBottom);
    } else if (distBottom <= 44 && metrics.height - region.y <= Math.min(96, metrics.height * 0.25)) {
      bottom = Math.max(bottom, metrics.height - region.y);
    } else if (distLeft <= 36 && regionRight <= Math.min(84, metrics.width * 0.25)) {
      left = Math.max(left, regionRight);
    } else if (distRight <= 36 && metrics.width - region.x <= Math.min(84, metrics.width * 0.25)) {
      right = Math.max(right, metrics.width - region.x);
    }
  }

  return {
    top: Math.round(top),
    right: Math.round(right),
    bottom: Math.round(bottom),
    left: Math.round(left),
  };
}

function primaryDivision(metrics: LayoutMetrics): LayoutRect | undefined {
  return [...metrics.divisionRegions].sort(
    (left, right) => right.width * right.height - left.width * left.height,
  )[0];
}

export function resolveDuoLayout(metrics: LayoutMetrics): DuoLayout {
  const insets = resolveAsymmetricInsets(metrics);
  const usableWidth = Math.max(0, metrics.width - insets.left - insets.right);
  const usableHeight = Math.max(0, metrics.height - insets.top - insets.bottom);
  const division = primaryDivision(metrics);
  const hasActiveHinge = division !== undefined;

  const isHorizontalFold = Boolean(division && division.width > division.height);
  const isVerticalFold = Boolean(division && division.height >= division.width);
  const isWide =
    metrics.horizontalSizeClass === 'regular' ||
    usableWidth >= 600 ||
    (usableWidth > usableHeight && usableWidth >= 540);

  const navigationPlacement: 'bottom' | 'side' = isWide ? 'side' : 'bottom';
  const sideRailWidth = navigationPlacement === 'side' ? SIDE_RAIL_WIDTH : 0;
  const contentOriginX = insets.left + sideRailWidth;
  const contentWidth = Math.max(0, usableWidth - sideRailWidth);
  const contentHeight = Math.max(
    0,
    usableHeight - (navigationPlacement === 'bottom' ? BOTTOM_TAB_BAR_HEIGHT : 0),
  );
  const isNarrow = contentWidth < 360;
  const contentPaddingHorizontal = isNarrow ? 14 : 20;

  if (isVerticalFold && division) {
    const gapWidth = Math.max(MIN_CREASES_GAP, Math.ceil(division.width));
    const hingeLeft = division.x - contentOriginX;
    const hingeRight = division.x + division.width - contentOriginX;
    const extraPad = Math.max(0, gapWidth - division.width) / 2;
    const leftWidth = Math.floor(hingeLeft - extraPad);
    const rightWidth = Math.floor(contentWidth - (hingeRight + extraPad));
    if (leftWidth >= MIN_HORIZONTAL_PANE_WIDTH && rightWidth >= MIN_HORIZONTAL_PANE_WIDTH) {
      return {
        width: metrics.width,
        height: metrics.height,
        insets,
        navigationPlacement,
        sideRailWidth,
        paneLayout: 'dual-horizontal',
        isNarrow,
        hasActiveHinge,
        useMasterDetail: true,
        contentPaddingHorizontal,
        horizontalSplit: { leftWidth, gapWidth, rightWidth },
      };
    }
  }

  if (isHorizontalFold && division) {
    const gapHeight = Math.max(MIN_CREASES_GAP, Math.ceil(division.height));
    const hingeTop = division.y - insets.top;
    const hingeBottom = division.y + division.height - insets.top;
    const extraPad = Math.max(0, gapHeight - division.height) / 2;
    const topHeight = Math.floor(hingeTop - extraPad);
    const bottomHeight = Math.floor(contentHeight - (hingeBottom + extraPad));
    if (topHeight >= MIN_VERTICAL_PANE_HEIGHT && bottomHeight >= MIN_VERTICAL_PANE_HEIGHT) {
      return {
        width: metrics.width,
        height: metrics.height,
        insets,
        navigationPlacement,
        sideRailWidth,
        paneLayout: 'dual-vertical',
        isNarrow,
        hasActiveHinge,
        useMasterDetail: false,
        contentPaddingHorizontal,
        verticalSplit: { topHeight, gapHeight, bottomHeight },
      };
    }
  }

  if (navigationPlacement === 'side' && contentWidth >= 600) {
    const gapWidth = 20;
    const leftWidth = Math.floor((contentWidth - gapWidth) * 0.44);
    const rightWidth = contentWidth - gapWidth - leftWidth;
    return {
      width: metrics.width,
      height: metrics.height,
      insets,
      navigationPlacement,
      sideRailWidth,
      paneLayout: 'dual-horizontal',
      isNarrow,
      hasActiveHinge,
      useMasterDetail: true,
      contentPaddingHorizontal,
      horizontalSplit: { leftWidth, gapWidth, rightWidth },
    };
  }

  return {
    width: metrics.width,
    height: metrics.height,
    insets,
    navigationPlacement,
    sideRailWidth,
    paneLayout: 'single',
    isNarrow,
    hasActiveHinge,
    useMasterDetail: false,
    contentPaddingHorizontal,
    contentMaxWidth: contentWidth > 720 ? 680 : undefined,
  };
}

export const defaultCompactDuoLayout = resolveDuoLayout(fallbackLayoutMetrics(390, 844));
