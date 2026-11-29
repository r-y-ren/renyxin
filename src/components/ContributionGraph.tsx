/**
 * src/components/ContributionGraph.tsx
 * ──────────────────────────────────────────────────────────────────────────────
 * GitHub 贡献热力图组件（星穹档案 · 鎏金配色）。
 *
 * 功能：
 *   1. 展示 GitHub 贡献日历矩阵（默认「过去一年」，支持按年份切换）
 *   2. 按 GitHub 原始 0–4 贡献强度等级映射到星穹鎏金渐变色阶
 *   3. 悬停格子 → 玻璃态悬浮 Tooltip 显示完整日期、星期与贡献次数
 *   4. 点击格子（或点击「单日最高」）→ 展开当日详情条，支持直达 GitHub 当日活动
 *   5. 首屏即刻使用构建期数据渲染（无骨架闪烁），挂载后在浏览器端静默同步最新 GitHub 数据
 *
 * 数据来源：
 *   props.data → index.astro 调用 loadGitHubContributions() 传入
 *   客户端刷新 → https://github-contributions-api.jogruber.de/v4/<username>?y=<range>
 *
 * 消费方：src/pages/index.astro（02 · 进程 区块，client:load 激活）
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  parsePublicRangeResponse,
  type ContributionLevel,
  type GitHubContributionDay,
  type GitHubContributionsPayload,
  type GitHubYearData,
} from "../lib/github-contributions";
import { sfx } from "../scripts/sfx";

interface Props {
  data: GitHubContributionsPayload;
}

// ─── SVG 网格几何常量 ──────────────────────────────────────────────────────────

const CELL_SIZE = 14;
const CELL_GAP = 4;
const CELL_STEP = CELL_SIZE + CELL_GAP;
const DAYS_IN_WEEK = 7;
const LEFT_PAD = 26;
const TOP_PAD = 22;

/** 星穹档案 · 鎏金 5 阶贡献色板（0 = 无贡献 → 4 = 满辉星金） */
const LEVEL_FILLS: readonly string[] = [
  "rgba(151, 168, 200, 0.08)",
  "rgba(184, 147, 109, 0.38)",
  "rgba(214, 178, 114, 0.62)",
  "rgba(232, 202, 140, 0.84)",
  "#f5dfa9",
];

const LEVEL_STROKES: readonly string[] = [
  "rgba(151, 168, 200, 0.11)",
  "rgba(212, 175, 112, 0.24)",
  "rgba(230, 201, 143, 0.35)",
  "rgba(244, 222, 173, 0.50)",
  "rgba(255, 245, 218, 0.72)",
];

const LEVEL_LABELS: readonly string[] = ["沉寂", "微光", "星辉", "炽芒", "满辉"];

const WEEKDAY_LABELS = ["一", "三", "五"];
const WEEKDAY_ROWS = [1, 3, 5];
const WEEKDAY_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const MONTH_NAMES = [
  "1月",
  "2月",
  "3月",
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
];

const PUBLIC_API_BASE = "https://github-contributions-api.jogruber.de/v4";

// ─── 纯 UTC 日期工具（杜绝浏览器时区偏移导致星期错位）────────────────────────────

function getWeekdayUTC(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function getMonthIndex(iso: string): number {
  return Number(iso.slice(5, 7)) - 1;
}

function formatChineseDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const wd = WEEKDAY_NAMES[getWeekdayUTC(iso)];
  return `${y}年${m}月${d}日 · ${wd}`;
}

function formatShortDate(iso: string): string {
  return iso.replace(/-/g, ".");
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

interface GridCell extends GitHubContributionDay {
  isFuture: boolean;
}

interface HoveredState {
  cell: GridCell;
  x: number;
  y: number;
  arrowShift: number;
}

interface RangeStats {
  total: number;
  activeDays: number;
  longestStreak: number;
  bestDay: GitHubContributionDay | null;
}

// ─── 组件 ─────────────────────────────────────────────────────────────────────

export default function ContributionGraph({ data }: Props) {
  const [range, setRange] = useState<string>("last");
  const [byYear, setByYear] = useState<Record<string, GitHubYearData>>(
    data.byYear,
  );
  const [liveSynced, setLiveSynced] = useState(false);
  const [todayIso, setTodayIso] = useState<string>(() => {
    const lastDays = data.byYear.last?.days;
    return lastDays?.[lastDays.length - 1]?.date ?? data.fetchedAt.slice(0, 10);
  });
  const [hovered, setHovered] = useState<HoveredState | null>(null);
  const [selectedDay, setSelectedDay] = useState<GitHubContributionDay | null>(
    null,
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fetchedRangesRef = useRef<Set<string>>(new Set());

  // 挂载后用浏览器本地日期校准未来格子判定，避免 SSR/CSR hydration 差异
  useEffect(() => {
    setTodayIso(getLocalTodayIso());
  }, []);

  // 窄屏查看「过去一年」时自动滚到最右侧，优先展示最近几个月活跃度
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollWidth > el.clientWidth) {
      el.scrollLeft = range === "last" ? el.scrollWidth : 0;
    }
  }, [range, byYear]);

  // 客户端静默刷新当前范围的 GitHub 贡献数据
  useEffect(() => {
    if (fetchedRangesRef.current.has(range)) return;
    fetchedRangesRef.current.add(range);

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);

    const url = `${PUBLIC_API_BASE}/${encodeURIComponent(data.username)}?y=${encodeURIComponent(range)}`;
    fetch(url, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!json) return;
        const parsed = parsePublicRangeResponse(json, range);
        if (!parsed) return;

        setByYear((prev) => {
          const existing = prev[range];
          const existingLast = existing?.days[existing.days.length - 1]?.date;
          const parsedLast = parsed.days[parsed.days.length - 1]?.date;
          // 仅在数据不早于已有快照时更新，防止上游缓存回退
          if (range === "last" && existingLast && parsedLast && parsedLast < existingLast) {
            return prev;
          }
          return { ...prev, [range]: parsed };
        });
        setLiveSynced(true);
      })
      .catch(() => {
        // 网络受限或离线时静默保持构建期快照
      })
      .finally(() => {
        window.clearTimeout(timer);
      });

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [data.username, range]);

  const currentYearData = byYear[range] ?? byYear.last ?? { total: 0, days: [] };

  // 可切换范围列表：「过去一年」 + 可用年份（降序）
  const rangeOptions = useMemo(() => {
    const opts: Array<{ key: string; label: string }> = [
      { key: "last", label: "过去一年" },
    ];
    for (const y of data.years) {
      const k = String(y);
      if (byYear[k]) opts.push({ key: k, label: k });
    }
    return opts;
  }, [data.years, byYear]);

  // ── 将日期数组对齐为按周分列的 7 行矩阵 + 月份标注 ──────────────────────────
  const { weeks, monthMarkers, stats } = useMemo(() => {
    const days = currentYearData.days;
    if (days.length === 0) {
      return {
        weeks: [] as Array<Array<GridCell | null>>,
        monthMarkers: [] as Array<{ weekIndex: number; label: string }>,
        stats: {
          total: currentYearData.total,
          activeDays: 0,
          longestStreak: 0,
          bestDay: null,
        } satisfies RangeStats,
      };
    }

    const weeks: Array<Array<GridCell | null>> = [];
    const startOffset = getWeekdayUTC(days[0].date);
    let currentWeek: Array<GridCell | null> = Array.from(
      { length: startOffset },
      () => null,
    );

    let activeDays = 0;
    let longestStreak = 0;
    let streak = 0;
    let bestDay: GitHubContributionDay | null = null;

    for (const day of days) {
      const isFuture = range !== "last" && day.date > todayIso;
      const cell: GridCell = { ...day, isFuture };

      if (!isFuture) {
        if (day.count > 0) {
          activeDays += 1;
          streak += 1;
          if (streak > longestStreak) longestStreak = streak;
          if (!bestDay || day.count > bestDay.count) bestDay = day;
        } else {
          streak = 0;
        }
      }

      currentWeek.push(cell);
      if (currentWeek.length === DAYS_IN_WEEK) {
        weeks.push(currentWeek);
        currentWeek = [];
      }
    }
    if (currentWeek.length > 0) {
      while (currentWeek.length < DAYS_IN_WEEK) currentWeek.push(null);
      weeks.push(currentWeek);
    }

    // 月份标签：每周若包含某月 1 日则在该列标注，并确保标签间距 ≥ 3 列不重叠
    const monthMarkers: Array<{ weekIndex: number; label: string }> = [];
    let lastMarkerWeek = -10;

    weeks.forEach((week, wi) => {
      const firstOfMonth = week.find((c) => c && c.date.endsWith("-01"));
      if (firstOfMonth) {
        if (wi - lastMarkerWeek >= 3) {
          monthMarkers.push({
            weekIndex: wi,
            label: MONTH_NAMES[getMonthIndex(firstOfMonth.date)],
          });
          lastMarkerWeek = wi;
        }
        return;
      }

      // 第 0 列若不含 1 日，但距离下一个月至少还有 3 周时仍标注首月
      if (wi === 0) {
        const firstValid = week.find((c): c is GridCell => c !== null);
        if (firstValid) {
          const nextFirstWeek = weeks.findIndex(
            (w, idx) => idx > 0 && w.some((c) => c?.date.endsWith("-01")),
          );
          if (nextFirstWeek === -1 || nextFirstWeek >= 3) {
            monthMarkers.push({
              weekIndex: 0,
              label: MONTH_NAMES[getMonthIndex(firstValid.date)],
            });
            lastMarkerWeek = 0;
          }
        }
      }
    });

    return {
      weeks,
      monthMarkers,
      stats: {
        total: currentYearData.total,
        activeDays,
        longestStreak,
        bestDay,
      } satisfies RangeStats,
    };
  }, [currentYearData, range, todayIso]);

  const svgWidth = Math.max(1, weeks.length) * CELL_STEP - CELL_GAP + LEFT_PAD;
  const svgHeight = DAYS_IN_WEEK * CELL_STEP - CELL_GAP + TOP_PAD;

  const handleCellEnter = (
    cell: GridCell,
    e: React.MouseEvent<SVGRectElement>,
  ) => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const cellRect = e.currentTarget.getBoundingClientRect();
    const rawX = cellRect.left - stageRect.left + cellRect.width / 2;
    const rawY = cellRect.top - stageRect.top;
    const margin = 88;
    const clampedX = Math.max(margin, Math.min(stageRect.width - margin, rawX));
    const arrowShift = Math.max(-56, Math.min(56, rawX - clampedX));
    setHovered({ cell, x: clampedX, y: rawY, arrowShift });
  };

  const handleCellClick = (cell: GridCell) => {
    if (cell.isFuture) return;
    sfx.click();
    setSelectedDay((prev) => (prev?.date === cell.date ? null : cell));
  };

  const handleRangeChange = (nextRange: string) => {
    if (nextRange === range) return;
    sfx.click();
    setRange(nextRange);
    setHovered(null);
    setSelectedDay(null);
  };

  const rangeHeading =
    range === "last"
      ? `过去一年共 ${stats.total.toLocaleString("en-US")} 次贡献`
      : `${range} 年共 ${stats.total.toLocaleString("en-US")} 次贡献`;

  return (
    <div className="glass-panel flex flex-col gap-4 select-none">
      {/* ── 头部：标题 / GitHub 档案入口 / 年份切换 ────────────────────────── */}
      <div className="gh-header">
        <div className="gh-title-group">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="gh-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="currentColor" width="17" height="17">
                <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.78 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.25 5.68.41.35.78 1.05.78 2.12 0 1.53-.01 2.76-.01 3.14 0 .31.21.68.8.56A10.52 10.52 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
              </svg>
            </span>
            <h3 className="font-display text-lg font-bold tracking-widest text-genshin-gold">
              GitHub 贡献
            </h3>
            <a
              href={data.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="gh-handle"
              data-cursor
            >
              @{data.username}
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M7 17L17 7M9 7h8v8" />
              </svg>
            </a>
          </div>
          <p className="gh-subtitle">
            {range === "last" ? "过去一年共 " : `${range} 年共 `}
            <strong className="gh-total-num">
              {stats.total.toLocaleString("en-US")}
            </strong>
            {" 次贡献"}
          </p>
        </div>

        {/* 年份切换胶囊 */}
        {rangeOptions.length > 1 && (
          <div className="gh-range-tabs" role="tablist" aria-label="切换贡献时间范围">
            {rangeOptions.map((opt) => {
              const active = opt.key === range;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleRangeChange(opt.key)}
                  className={`gh-range-tab ${active ? "is-active" : ""}`}
                  data-cursor
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ── 热力图矩阵 + 悬浮玻璃 Tooltip ──────────────────────────────────── */}
      <div
        ref={stageRef}
        className="gh-stage"
        onMouseLeave={() => setHovered(null)}
      >
        <div ref={scrollRef} className="gh-scroll" onScroll={() => setHovered(null)}>
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="gh-svg"
            role="img"
            aria-label={`${data.username} 的 GitHub 贡献热力图，${rangeHeading}`}
          >
            <defs>
              <filter id="gh-gold-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow
                  dx="0"
                  dy="0"
                  stdDeviation="1.6"
                  floodColor="#e6c98f"
                  floodOpacity="0.55"
                />
              </filter>
            </defs>

            {/* 顶部月份标签 */}
            {monthMarkers.map(({ weekIndex, label }) => (
              <text
                key={`month-${range}-${weekIndex}`}
                x={LEFT_PAD + weekIndex * CELL_STEP}
                y={12}
                fontSize={10}
                fill="rgba(237,241,249,0.48)"
                fontFamily="var(--font-body)"
              >
                {label}
              </text>
            ))}

            {/* 左侧星期标签（周一 / 周三 / 周五） */}
            {WEEKDAY_LABELS.map((label, i) => (
              <text
                key={`wd-${label}`}
                x={2}
                y={TOP_PAD + WEEKDAY_ROWS[i] * CELL_STEP + CELL_SIZE * 0.78}
                fontSize={10}
                fill="rgba(237,241,249,0.36)"
                fontFamily="var(--font-body)"
              >
                {label}
              </text>
            ))}

            {/* 贡献日历格子 */}
            {weeks.map((week, wi) =>
              week.map((cell, di) => {
                if (!cell) return null;
                const isSelected = selectedDay?.date === cell.date;
                const isHovered = hovered?.cell.date === cell.date;
                const level: ContributionLevel = cell.isFuture ? 0 : cell.level;
                const cx = LEFT_PAD + wi * CELL_STEP;
                const cy = TOP_PAD + di * CELL_STEP;

                return (
                  <rect
                    key={cell.date}
                    x={cx}
                    y={cy}
                    width={CELL_SIZE}
                    height={CELL_SIZE}
                    rx={3}
                    ry={3}
                    fill={LEVEL_FILLS[level]}
                    fillOpacity={cell.isFuture ? 0.38 : 1}
                    stroke={
                      isSelected
                        ? "#fff4d9"
                        : isHovered
                          ? "rgba(255, 244, 217, 0.85)"
                          : LEVEL_STROKES[level]
                    }
                    strokeWidth={isSelected || isHovered ? 1.5 : 1}
                    filter={
                      isSelected || (isHovered && level > 0)
                        ? "url(#gh-gold-glow)"
                        : undefined
                    }
                    className="gh-cell"
                    style={{
                      cursor: cell.isFuture ? "default" : "pointer",
                    }}
                    data-cursor={cell.isFuture ? undefined : ""}
                    onMouseEnter={(e) => handleCellEnter(cell, e)}
                    onClick={() => handleCellClick(cell)}
                    aria-label={
                      cell.isFuture
                        ? `${cell.date}：尚未到来`
                        : `${cell.date}：${cell.count} 次贡献`
                    }
                  />
                );
              }),
            )}
          </svg>
        </div>

        {/* 悬浮玻璃态 Tooltip（外层负责精确锚定，内层负责入场动效，互不冲突） */}
        {hovered && (
          <div
            className="gh-tooltip-anchor"
            style={{ left: hovered.x, top: hovered.y }}
            aria-hidden="true"
          >
            <motion.div
              key={hovered.cell.date}
              className="gh-tooltip"
              style={
                {
                  "--arrow-shift": `${hovered.arrowShift}px`,
                } as React.CSSProperties
              }
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.13, ease: "easeOut" }}
            >
              <div className="gh-tooltip-count">
                {hovered.cell.isFuture ? (
                  <span className="text-muted">尚未到来</span>
                ) : hovered.cell.count > 0 ? (
                  <>
                    <strong>{hovered.cell.count}</strong> 次贡献
                  </>
                ) : (
                  <span className="text-dim">暂无贡献</span>
                )}
              </div>
              <div className="gh-tooltip-date">
                {formatChineseDate(hovered.cell.date)}
              </div>
            </motion.div>
          </div>
        )}
      </div>

      {/* ── 底部：核心统计指标 + 同步状态 + 色阶图例 ────────────────────────── */}
      <div className="gh-footer">
        <div className="gh-stats">
          <span className="gh-stat">
            <span className="gh-stat-label">活跃天数</span>
            <strong className="gh-stat-value">{stats.activeDays} 天</strong>
          </span>
          <span className="gh-stat-sep" aria-hidden="true">·</span>
          <span className="gh-stat">
            <span className="gh-stat-label">最长连续</span>
            <strong className="gh-stat-value">{stats.longestStreak} 天</strong>
          </span>
          {stats.bestDay && (
            <>
              <span className="gh-stat-sep" aria-hidden="true">·</span>
              <button
                type="button"
                className="gh-stat gh-stat-btn"
                onClick={() => {
                  sfx.click();
                  setSelectedDay((prev) =>
                    prev?.date === stats.bestDay?.date ? null : stats.bestDay,
                  );
                }}
                title={`点击定位峰值日：${stats.bestDay.date}`}
                data-cursor
              >
                <span className="gh-stat-label">单日最高</span>
                <strong className="gh-stat-value">
                  {stats.bestDay.count} 次
                </strong>
                <span className="gh-stat-sub">
                  ({formatShortDate(stats.bestDay.date)})
                </span>
              </button>
            </>
          )}
        </div>

        <div className="gh-legend-wrap">
          <span
            className="gh-sync-tag"
            title={
              liveSynced
                ? "已通过 GitHub 贡献接口实时同步"
                : `构建快照日期：${formatShortDate(data.fetchedAt.slice(0, 10))}`
            }
          >
            <span className={`gh-sync-dot ${liveSynced ? "is-live" : ""}`} />
            {liveSynced
              ? "实时同步"
              : `更新于 ${formatShortDate(data.fetchedAt.slice(0, 10))}`}
          </span>

          <div className="gh-legend" aria-label="贡献强度图例">
            <span>少</span>
            {LEVEL_FILLS.map((fill, idx) => (
              <span
                key={idx}
                className="gh-legend-swatch"
                style={{
                  background: fill,
                  borderColor: LEVEL_STROKES[idx],
                }}
              />
            ))}
            <span>多</span>
          </div>
        </div>
      </div>

      {/* ── 点击选中某日后展开的详情条（兼容桌面端探索与移动端触控） ────────── */}
      <div className="relative">
        <AnimatePresence mode="popLayout">
          {selectedDay && (
            <motion.div
              key={selectedDay.date}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="gh-selected-bar"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className="gh-selected-swatch"
                  style={{
                    background: LEVEL_FILLS[selectedDay.level],
                    borderColor: LEVEL_STROKES[selectedDay.level],
                  }}
                  aria-hidden="true"
                />
                <span className="text-sm text-genshin-light/90 font-medium">
                  {formatChineseDate(selectedDay.date)}
                </span>
                <span className="gh-selected-pill">
                  {selectedDay.count > 0
                    ? `${selectedDay.count} 次贡献 · ${LEVEL_LABELS[selectedDay.level]}`
                    : "当日无公开贡献"}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <a
                  href={`${data.profileUrl}?tab=overview&from=${selectedDay.date}&to=${selectedDay.date}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gh-selected-link"
                  data-cursor
                >
                  查看 GitHub 当日动态
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 17L17 7M9 7h8v8" />
                  </svg>
                </a>
                <button
                  type="button"
                  className="gh-selected-close"
                  onClick={() => {
                    sfx.click();
                    setSelectedDay(null);
                  }}
                  aria-label="关闭当日详情"
                  data-cursor
                >
                  ✕
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
