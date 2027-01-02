import type {
  CardPersona,
  ShareOptions,
  StatisticsCardPayload,
} from "./input-statistics-card";
import {
  buildComposition,
  choiceRanks,
  compactAxis,
  formatDuration,
  formatNumber as number,
  heatmapScale,
  statisticsRange,
  type Counts,
  type RangeKey,
  type Report,
} from "./input-statistics-report";

function buildPersona(
  total: Counts,
  activeMinutes: number,
  peakMinuteChars: number,
  longestStreak: number,
  periods: [number, number, number, number],
  streakDays: number,
  samples: number,
): CardPersona {
  const firstRate = total.choices > 0 ? (100 * total.first) / total.choices : 0;
  const avgLen = total.commits > 0 ? total.chars / total.commits : 0;
  const periodTotal = periods.reduce((s, x) => s + x, 0);
  const topPeriod = periods.reduce(
    (best, v, i) => (v > periods[best] ? i : best),
    0,
  );
  const sentenceRate =
    samples > 0 ? (100 * (total.srcSentence ?? 0)) / samples : 0;

  // Compute an overall "hand-feel" grade badge
  let grade = "A 级手感";
  if (total.chars === 0) {
    grade = "蓄力中";
  } else if (
    (total.choices >= 50 && firstRate >= 98) ||
    (peakMinuteChars >= 75 && firstRate >= 95) ||
    total.chars >= 10000
  ) {
    grade = "SSS 段位";
  } else if (
    (total.choices >= 30 && firstRate >= 95) ||
    peakMinuteChars >= 60 ||
    total.chars >= 3000
  ) {
    grade = "S+ 级手感";
  } else if (firstRate >= 90 || peakMinuteChars >= 45 || total.chars >= 1000) {
    grade = "S 级手感";
  }

  let badge = "薄荷键盘手";
  let title = "落指成章 · 自带丝滑节奏";
  let tagline = "每一次上屏都干净利落";

  if (total.chars === 0) {
    badge = "蓄势待发";
    title = "指尖热身中 · 静待高光时刻";
    tagline = "开始输入后解锁你的专属段位";
  } else if (total.choices >= 40 && firstRate >= 98) {
    badge = "盲打宗师";
    title = "人机合一 · 候选栏形同虚设";
    tagline = `${firstRate.toFixed(1)}% 首选直出，词库已成肌肉记忆`;
  } else if (peakMinuteChars >= 70) {
    badge = "疾风指尖";
    title = "键盘生风 · 手速追平思绪";
    tagline = `峰值飙至 ${peakMinuteChars} 字/分，灵感根本按不住`;
  } else if (total.chars >= 3500) {
    badge = "文思泉涌";
    title = "笔走龙蛇 · 高产输出不停歇";
    tagline = `一口气输出 ${number(total.chars)} 字，键盘见证每一次表达`;
  } else if (
    periodTotal > 0 &&
    topPeriod === 0 &&
    periods[0] / periodTotal >= 0.35
  ) {
    badge = "星夜执笔";
    title = "万籁俱寂 · 独享高光灵感";
    tagline = "深夜微光下的最清醒创作时刻";
  } else if (
    periodTotal > 0 &&
    topPeriod === 3 &&
    periods[3] / periodTotal >= 0.45
  ) {
    badge = "夜色文豪";
    title = "越夜越顺手 · 火力一路拉满";
    tagline = "晚间稳占输出主场，灵感源源不断";
  } else if (
    periodTotal > 0 &&
    topPeriod === 1 &&
    periods[1] / periodTotal >= 0.45
  ) {
    badge = "晨光行者";
    title = "晨起思路如泉 · 字字精准";
    tagline = "上午高效输出，开局即是巅峰";
  } else if (avgLen >= 2.6 || sentenceRate >= 35) {
    badge = "整句大师";
    title = "行云流水 · 整句一气呵成";
    tagline = `均长 ${avgLen.toFixed(1)} 字/次，长句上屏丝滑不断档`;
  } else if (streakDays >= 7) {
    badge = "连击王者";
    title = `日更不辍 · 连续高能 ${streakDays} 天`;
    tagline = "长期主义的胜利，手感稳如磐石";
  }

  const funFacts: string[] = [];
  if (total.chars >= 1000) {
    funFacts.push(`≈ 写完 ${(total.chars / 1000).toFixed(1)} 篇千字长文`);
  } else if (total.chars >= 300) {
    funFacts.push(`≈ 敲满 ${(total.chars / 400).toFixed(1)} 页实体书`);
  } else if (total.chars > 0) {
    funFacts.push(
      `≈ 写下 ${Math.max(1, Math.round(total.chars / 35))} 条灵光动态`,
    );
  }
  // Page size varies by schema. Only ranks, not page turns, are observed.
  const later = total.rankPage ?? 0;
  if (samples >= 20 && later * 100 <= 2 * samples) {
    const topFive = ((100 * (samples - later)) / samples).toFixed(1);
    funFacts.push(`${topFive}% 的新版选词在前五位`);
  } else if (total.choices >= 10) {
    funFacts.push(`每 100 词 ${Math.round(firstRate)} 次一击首选`);
  }
  if (longestStreak >= 5) {
    funFacts.push(`一口气高能专注 ${longestStreak} 分钟`);
  } else if ((total.maxLen ?? 0) >= 8) {
    funFacts.push(`单次最长上屏 ${total.maxLen} 字`);
  } else if (activeMinutes > 0 && peakMinuteChars > 0) {
    funFacts.push(`巅峰手速 ${peakMinuteChars} 字/分`);
  }

  return { badge, grade, title, tagline, funFacts };
}

// Filter and sort once per report selection, independently of style changes.
export function prepareShareCard(
  report: Report,
  range: RangeKey,
  filter: string,
) {
  const data = statisticsRange(report, range, filter);
  const { selected, history, todayIdx } = data;
  const hasHistory = !!(selected ?? report).history;
  if (!hasHistory) return { ...data, heatmap: undefined };

  // A 365-day window spans 53 calendar weeks. Pad both edges with blank cells.
  const cols = 53;
  const end = todayIdx + 6 - new Date(todayIdx * 86400000).getUTCDay();
  const start = end - cols * 7 + 1;
  const dayMap = new Map(history.days.map((d) => [d.dayIndex, d.total.chars]));
  const levelOf = heatmapScale(history.days);
  const cells = Array.from({ length: cols * 7 }, (_, i) => {
    const day = start + i;
    return {
      level:
        day < todayIdx - 364 || day > todayIdx
          ? -1
          : levelOf(dayMap.get(day) ?? 0),
    };
  });
  return { ...data, heatmap: { cols, cells } };
}

export function buildCardPayload(
  data: ReturnType<typeof prepareShareCard>,
  opts: ShareOptions,
): StatisticsCardPayload {
  const {
    enabled,
    selected,
    history,
    heatmap,
    rangeTitle: title,
    rangeSubtitle: subtitle,
    total,
    activeMinutes,
    peakMinuteChars,
    longestStreak,
    plotItems,
    chartTitle,
    periods,
    activityBySchema,
  } = data;

  const { samples, laterPercent } = choiceRanks(total);
  const avgSpeed =
    activeMinutes > 0 ? Math.round(total.chars / activeMinutes) : 0;

  const periodNames = ["凌晨", "上午", "下午", "晚上"];
  const periodTags = ["凌晨灵感党", "晨光效率派", "午后主力军", "夜色文豪"];
  const periodTotal = periods.reduce((s, x) => s + x, 0);
  const topPeriodIdx = periods.reduce(
    (best, v, i) => (v > periods[best] ? i : best),
    0,
  );
  let insights: StatisticsCardPayload["insights"];
  if (opts.showInsights) {
    const rankSummary =
      total.choices > 0
        ? samples > 0
          ? `一击首选 ${((100 * total.first) / total.choices).toFixed(1)}% · 第 6 位及以后占 ${laterPercent}%（新版 ${number(samples)} 次）`
          : `单段中文一击首选 ${((100 * total.first) / total.choices).toFixed(1)}%（${number(total.first)} / ${number(total.choices)}）`
        : "暂无单段中文选词样本";
    const sourceSummary =
      samples > 0
        ? `系统词库 ${((100 * (total.srcPhrase ?? 0)) / samples).toFixed(0)}% · 自养词库 ${((100 * (total.srcUser ?? 0)) / samples).toFixed(0)}% · 智能整句 ${((100 * (total.srcSentence ?? 0)) / samples).toFixed(0)}%`
        : `单次均长 ${total.commits > 0 ? (total.chars / total.commits).toFixed(2) : "0"} 字${(total.maxLen ?? 0) > 0 ? ` · 最长上屏 ${total.maxLen} 字` : ""}`;
    insights = {
      rankSummary,
      sourceSummary,
      periodTag: periodTotal > 0 ? periodTags[topPeriodIdx] : "暂无记录",
      periods: periods.map((v, i) => ({
        label: periodNames[i],
        pct: periodTotal > 0 ? (100 * v) / periodTotal : 0,
      })),
    };
  }

  const heroTitle =
    total.chars > 0
      ? total.choices > 0
        ? `输出 ${number(total.chars)} 字 · ${((100 * total.first) / total.choices).toFixed(1)}% 一击即中`
        : `累计输出 ${number(total.chars)} 字 · 稳健发挥`
      : `${title} · 等待灵感爆发`;

  return {
    theme: opts.theme,
    eyebrow: `OH MY RIME · ${title}输入战绩`,
    title: opts.showKpis ? heroTitle : "输入统计分享卡片",
    subtitle,
    schemaLabel: opts.showSchema
      ? (selected?.name ??
        (enabled.map((s) => s.name).join(" / ") || "全部方案"))
      : undefined,
    persona: opts.showPersona
      ? buildPersona(
          total,
          activeMinutes,
          peakMinuteChars,
          longestStreak,
          periods,
          opts.showMilestones ? history.streakDays : 0,
          samples,
        )
      : undefined,
    kpis: opts.showKpis
      ? [
          {
            label: "累计输出",
            value: number(total.chars),
            sub:
              total.chars > 0
                ? `汉字占比 ${((100 * total.han) / total.chars).toFixed(0)}%`
                : "暂无记录",
          },
          {
            label: "上屏次数",
            value: number(total.commits),
            sub:
              total.commits > 0
                ? `均 ${(total.chars / total.commits).toFixed(2)} 字/次${(total.maxLen ?? 0) > 0 ? ` · 最长 ${total.maxLen} 字` : ""}`
                : "—",
          },
          {
            label: "一击首选",
            value: total.choices
              ? `${((100 * total.first) / total.choices).toFixed(1)}%`
              : "—",
            sub:
              laterPercent !== null
                ? `第 6 位及以后占 ${laterPercent}%`
                : total.choices > 0
                  ? `${number(total.first)} / ${number(total.choices)}`
                  : "暂无样本",
          },
          {
            label: activityBySchema ? "活跃时长（含方案合计）" : "活跃时长",
            value:
              total.chars && !activeMinutes
                ? "—"
                : formatDuration(activeMinutes),
            sub:
              avgSpeed > 0
                ? `均 ${avgSpeed} · 峰 ${peakMinuteChars} 字/分`
                : "按活跃分钟计",
          },
        ]
      : undefined,
    bars: opts.showTrend
      ? plotItems.map((item) => ({
          label: item.axisLabel,
          value: item.counts.chars,
        }))
      : undefined,
    chartTitle,
    segments: opts.showComposition
      ? buildComposition(total).map((s) => ({
          label: s.label,
          value: s.value,
          color: s.hex,
        }))
      : undefined,
    insights,
    heatmap: opts.showHeatmap ? heatmap : undefined,
    footerLeft:
      opts.showMilestones && heatmap
        ? `连续高能 ${history.streakDays} 天 · 累计打卡 ${history.totalDaysActive} 天 · 近一年挥毫 ${compactAxis(history.allTimeChars)} 字`
        : "仅本机聚合统计 · 不含原文与路径",
    footerRight: "Powered by Oh My Rime · mintimate.cc",
  };
}
