export type CardKpi = {
  label: string;
  value: string;
  sub: string;
};

export type CardSegment = {
  label: string;
  value: number;
  color: string;
};

export type CardBar = {
  label: string;
  value: number;
};

export type StatisticsCardPayload = {
  title: string;
  subtitle: string;
  schemaLabel: string;
  insight: string;
  kpis: CardKpi[];
  segments: CardSegment[];
  bars: CardBar[];
  footerLeft: string;
  footerRight: string;
  dark: boolean;
};

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export async function renderStatisticsCardPng(
  payload: StatisticsCardPayload,
): Promise<Blob> {
  const width = 1040;
  const height = 640;
  const dpr = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法初始化画布");
  ctx.scale(dpr, dpr);

  const dark = payload.dark;
  const bg = dark ? "#141922" : "#f5f8fc";
  const cardBg = dark ? "#1c2330" : "#ffffff";
  const softBg = dark ? "#242d3d" : "#f2f5fa";
  const border = dark ? "#2e394d" : "#e2e8f2";
  const text = dark ? "#e9eef7" : "#1a2433";
  const muted = dark ? "#97a6be" : "#64748b";
  const accent = dark ? "#79a9ff" : "#3976df";
  const font =
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';

  // Background
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Outer card
  roundRect(ctx, 28, 28, width - 56, height - 56, 20);
  ctx.fillStyle = cardBg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Header
  ctx.fillStyle = accent;
  ctx.font = `600 13px ${font}`;
  ctx.fillText("OH MY RIME · 输入统计报告", 60, 72);

  ctx.fillStyle = text;
  ctx.font = `700 26px ${font}`;
  ctx.fillText(payload.title, 60, 108);

  ctx.fillStyle = muted;
  ctx.font = `400 13px ${font}`;
  const schemaLabel =
    payload.schemaLabel.length > 72
      ? Array.from(payload.schemaLabel.slice(0, 72)).slice(0, 60).join("") + "…"
      : payload.schemaLabel;
  ctx.fillText(`${payload.subtitle}  ·  ${schemaLabel}`, 60, 132, width - 120);

  // Privacy badge
  const badgeText = "仅本机统计 · 不含原文";
  ctx.font = `500 12px ${font}`;
  const badgeW = ctx.measureText(badgeText).width + 24;
  roundRect(ctx, width - 60 - badgeW, 56, badgeW, 28, 14);
  ctx.fillStyle = softBg;
  ctx.fill();
  ctx.fillStyle = muted;
  ctx.fillText(badgeText, width - 60 - badgeW + 12, 74);

  // Insight bar
  roundRect(ctx, 60, 150, width - 120, 38, 10);
  ctx.fillStyle = softBg;
  ctx.fill();
  ctx.fillStyle = text;
  ctx.font = `500 13px ${font}`;
  ctx.fillText(payload.insight, 76, 174, width - 152);

  // KPI grid (4 columns)
  const kpiTop = 206;
  const kpiGap = 14;
  const kpiW = (width - 120 - kpiGap * 3) / 4;
  payload.kpis.slice(0, 4).forEach((kpi, idx) => {
    const x = 60 + idx * (kpiW + kpiGap);
    roundRect(ctx, x, kpiTop, kpiW, 102, 12);
    ctx.fillStyle = softBg;
    ctx.fill();

    ctx.fillStyle = muted;
    ctx.font = `500 12px ${font}`;
    ctx.fillText(kpi.label, x + 16, kpiTop + 28);

    ctx.fillStyle = text;
    ctx.font = `700 28px ${font}`;
    ctx.fillText(kpi.value, x + 16, kpiTop + 64, kpiW - 32);

    ctx.fillStyle = muted;
    ctx.font = `400 11px ${font}`;
    ctx.fillText(kpi.sub, x + 16, kpiTop + 86, kpiW - 32);
  });

  // Composition bar
  const compTop = 330;
  ctx.fillStyle = text;
  ctx.font = `600 14px ${font}`;
  ctx.fillText("字符构成", 60, compTop);

  const barX = 60;
  const barY = compTop + 14;
  const barW = width - 120;
  const barH = 12;
  roundRect(ctx, barX, barY, barW, barH, 6);
  ctx.fillStyle = border;
  ctx.fill();

  const segTotal = payload.segments.reduce((s, x) => s + x.value, 0);
  if (segTotal > 0) {
    ctx.save();
    roundRect(ctx, barX, barY, barW, barH, 6);
    ctx.clip();
    let cursor = barX;
    for (const seg of payload.segments) {
      if (seg.value <= 0) continue;
      const w = (seg.value / segTotal) * barW;
      ctx.fillStyle = seg.color;
      ctx.fillRect(cursor, barY, w + 0.5, barH);
      cursor += w;
    }
    ctx.restore();
  }

  let legendX = 60;
  const legendY = barY + 32;
  ctx.font = `400 12px ${font}`;
  for (const seg of payload.segments) {
    if (seg.value <= 0) continue;
    const pct = segTotal > 0 ? ((seg.value / segTotal) * 100).toFixed(1) : "0";
    const label = `${seg.label} ${pct}%`;
    const itemW = ctx.measureText(label).width + 26;
    if (legendX + itemW > width - 60) break;
    roundRect(ctx, legendX, legendY - 9, 9, 9, 3);
    ctx.fillStyle = seg.color;
    ctx.fill();
    ctx.fillStyle = muted;
    ctx.fillText(label, legendX + 14, legendY);
    legendX += itemW;
  }

  // Mini trend bars
  const chartTop = 408;
  const chartH = 130;
  ctx.fillStyle = text;
  ctx.font = `600 14px ${font}`;
  ctx.fillText("趋势分布", 60, chartTop);

  const plotY = chartTop + 18;
  const plotH = chartH - 36;
  const bars = payload.bars;
  const maxVal = Math.max(1, ...bars.map((b) => b.value));
  const stepW = barW / Math.max(1, bars.length);

  // Baseline
  ctx.strokeStyle = border;
  ctx.beginPath();
  ctx.moveTo(60, plotY + plotH);
  ctx.lineTo(width - 60, plotY + plotH);
  ctx.stroke();

  const labelStride = Math.max(1, Math.ceil(bars.length / 8));
  bars.forEach((b, i) => {
    const cx = 60 + i * stepW;
    const bw = Math.max(4, stepW * 0.64);
    const bh = b.value > 0 ? Math.max(3, (b.value / maxVal) * plotH) : 0;
    if (bh > 0) {
      roundRect(ctx, cx + (stepW - bw) / 2, plotY + plotH - bh, bw, bh, 3);
      ctx.fillStyle = accent;
      ctx.fill();
    }
    if (i % labelStride === 0) {
      ctx.fillStyle = muted;
      ctx.font = `400 10px ${font}`;
      ctx.fillText(b.label, cx, plotY + plotH + 16);
    }
  });

  // Footer
  ctx.strokeStyle = border;
  ctx.beginPath();
  ctx.moveTo(60, height - 76);
  ctx.lineTo(width - 60, height - 76);
  ctx.stroke();

  ctx.fillStyle = muted;
  ctx.font = `400 12px ${font}`;
  ctx.fillText(payload.footerLeft, 60, height - 50);

  const rightW = ctx.measureText(payload.footerRight).width;
  ctx.fillText(payload.footerRight, width - 60 - rightW, height - 50);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("生成 PNG 失败"))),
      "image/png",
    );
  });
}
