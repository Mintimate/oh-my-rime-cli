export type CardTheme =
  "mint_light_blue" | "mint_dark_blue" | "mint_light_green" | "mint_dark_green";

export type ShareOptions = {
  theme: CardTheme;
  showPersona: boolean;
  showKpis: boolean;
  showTrend: boolean;
  showComposition: boolean;
  showInsights: boolean;
  showHeatmap: boolean;
  showSchema: boolean;
  showMilestones: boolean;
};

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

export type CardPersona = {
  badge: string;
  grade: string;
  title: string;
  tagline: string;
  funFacts: string[];
};

export type CardInsightBlock = {
  rankSummary: string;
  sourceSummary: string;
  periodTag: string;
  periods: { label: string; pct: number }[];
};

export type CardHeatmapCell = {
  level: number; // -1 future, 0..4 intensity
};

export type StatisticsCardPayload = {
  theme: CardTheme;
  eyebrow: string;
  title: string;
  subtitle: string;
  schemaLabel: string;
  showSchema: boolean;
  persona?: CardPersona;
  kpis?: CardKpi[];
  segments?: CardSegment[];
  bars?: CardBar[];
  chartTitle?: string;
  insights?: CardInsightBlock;
  heatmap?: {
    cols: number;
    cells: CardHeatmapCell[]; // length = cols * 7, column-major
  };
  footerLeft: string;
  footerRight: string;
};

type Palette = {
  bgStart: string;
  bgEnd: string;
  blobA: string;
  blobB: string;
  cardBg: string;
  softBg: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  heat: [string, string, string, string, string];
};

export const CARD_THEMES: { id: CardTheme; label: string; swatch: string }[] = [
  { id: "mint_light_blue", label: "蓝水鸭", swatch: "#6495ed" },
  { id: "mint_dark_blue", label: "黑水鸭", swatch: "#1ac0c6" },
  { id: "mint_light_green", label: "碧皓青", swatch: "#4fae7b" },
  { id: "mint_dark_green", label: "碧月青", swatch: "#1cc883" },
];

// Palettes derived from Oh My Rime's 4 official Squirrel/Weasel themes (BGR -> RGB):
// - mint_light_blue (蓝水鸭): #6495ed on #efefef / #424242
// - mint_dark_blue  (黑水鸭): #1ac0c6 on #424242 / #efefef
// - mint_light_green(碧皓青): #4fae7b on #efefef / #323232
// - mint_dark_green (碧月青): #1cc883 on #323232 / #e8e8e8
const PALETTES: Record<CardTheme, Palette> = {
  mint_light_blue: {
    bgStart: "#e9f0fd",
    bgEnd: "#eff2f7",
    blobA: "rgba(100, 149, 237, 0.22)",
    blobB: "rgba(100, 149, 237, 0.12)",
    cardBg: "rgba(255, 255, 255, 0.94)",
    softBg: "#f2f5fb",
    border: "#dce4f2",
    text: "#2c3442",
    muted: "#6b7688",
    accent: "#6495ed",
    accentSoft: "#e6eefc",
    accentText: "#3463c2",
    heat: ["#eaeff7", "#c9dcfa", "#96baf5", "#6495ed", "#3768c7"],
  },
  mint_dark_blue: {
    bgStart: "#2b3036",
    bgEnd: "#232a30",
    blobA: "rgba(26, 192, 198, 0.20)",
    blobB: "rgba(100, 149, 237, 0.16)",
    cardBg: "rgba(52, 56, 61, 0.95)",
    softBg: "#3d4248",
    border: "#4d545d",
    text: "#efefef",
    muted: "#b3bcc6",
    accent: "#1ac0c6",
    accentSoft: "rgba(26, 192, 198, 0.18)",
    accentText: "#5ee1e6",
    heat: ["#434950", "#25575c", "#1d7d84", "#1ac0c6", "#66e8ed"],
  },
  mint_light_green: {
    bgStart: "#e6f5ec",
    bgEnd: "#eff3f0",
    blobA: "rgba(79, 174, 123, 0.22)",
    blobB: "rgba(79, 174, 123, 0.10)",
    cardBg: "rgba(255, 255, 255, 0.94)",
    softBg: "#f2f8f4",
    border: "#d8e9df",
    text: "#2b332e",
    muted: "#687870",
    accent: "#4fae7b",
    accentSoft: "#e1f3e9",
    accentText: "#2c7c52",
    heat: ["#e8f1ec", "#bee5cf", "#87cfa7", "#4fae7b", "#2c7c52"],
  },
  mint_dark_green: {
    bgStart: "#242826",
    bgEnd: "#1e2421",
    blobA: "rgba(28, 200, 131, 0.20)",
    blobB: "rgba(79, 174, 123, 0.14)",
    cardBg: "rgba(44, 48, 46, 0.95)",
    softBg: "#343937",
    border: "#454d49",
    text: "#e8e8e8",
    muted: "#aeb8b2",
    accent: "#1cc883",
    accentSoft: "rgba(28, 200, 131, 0.18)",
    accentText: "#5be6ab",
    heat: ["#3a413e", "#1e543d", "#1b8055", "#1cc883", "#64ebb3"],
  },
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

// The dialog displays the export canvas directly. Only encode it on save.
export function drawStatisticsCard(
  canvas: HTMLCanvasElement,
  payload: StatisticsCardPayload,
) {
  const width = 1040;
  const padX = 60;
  const innerW = width - padX * 2;
  const dpr = 2;

  // Compute dynamic height from selected modules
  let cursorY = 148; // header area
  if (payload.persona) cursorY += 112;
  if (payload.kpis && payload.kpis.length > 0) cursorY += 116;
  if (payload.bars && payload.bars.length > 0) cursorY += 146;
  if (payload.segments && payload.segments.some((s) => s.value > 0))
    cursorY += 86;
  if (payload.insights) cursorY += 108;
  if (payload.heatmap && payload.heatmap.cols > 0) cursorY += 156;
  const height = Math.max(360, cursorY + 76);

  if (canvas.width !== width * dpr) canvas.width = width * dpr;
  if (canvas.height !== height * dpr) canvas.height = height * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法初始化画布");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const p = PALETTES[payload.theme];
  const font =
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';

  // Gradient background + decorative glow orbs
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, p.bgStart);
  grad.addColorStop(1, p.bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  const orb1 = ctx.createRadialGradient(140, 90, 10, 140, 90, 320);
  orb1.addColorStop(0, p.blobA);
  orb1.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = orb1;
  ctx.fillRect(0, 0, width, height);

  const orb2 = ctx.createRadialGradient(
    width - 120,
    height - 90,
    10,
    width - 120,
    height - 90,
    340,
  );
  orb2.addColorStop(0, p.blobB);
  orb2.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = orb2;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // Outer glass card
  roundRect(ctx, 26, 26, width - 52, height - 52, 22);
  ctx.fillStyle = p.cardBg;
  ctx.fill();
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Header
  ctx.fillStyle = p.accent;
  ctx.font = `700 12px ${font}`;
  ctx.fillText(payload.eyebrow, padX, 70);

  ctx.fillStyle = p.text;
  ctx.font = `700 26px ${font}`;
  ctx.fillText(payload.title, padX, 106, innerW - 180);

  ctx.fillStyle = p.muted;
  ctx.font = `400 13px ${font}`;
  const subParts = [payload.subtitle];
  if (payload.showSchema && payload.schemaLabel) {
    const label =
      payload.schemaLabel.length > 48
        ? Array.from(payload.schemaLabel).slice(0, 46).join("") + "…"
        : payload.schemaLabel;
    subParts.push(label);
  }
  ctx.fillText(subParts.join("  ·  "), padX, 130, innerW - 180);

  // Privacy pill
  const badgeText = "仅本机统计 · 不含原文";
  ctx.font = `500 11px ${font}`;
  const badgeW = ctx.measureText(badgeText).width + 22;
  roundRect(ctx, width - padX - badgeW, 56, badgeW, 26, 13);
  ctx.fillStyle = p.softBg;
  ctx.fill();
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = p.muted;
  ctx.fillText(badgeText, width - padX - badgeW + 11, 73);

  let y = 148;

  // 1. Persona banner
  if (payload.persona) {
    const persona = payload.persona;
    roundRect(ctx, padX, y, innerW, 94, 14);
    ctx.fillStyle = p.softBg;
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Badge chip
    ctx.font = `700 12px ${font}`;
    const chipW = ctx.measureText(persona.badge).width + 22;
    roundRect(ctx, padX + 18, y + 16, chipW, 26, 13);
    ctx.fillStyle = p.accentSoft;
    ctx.fill();
    ctx.fillStyle = p.accentText;
    ctx.fillText(persona.badge, padX + 29, y + 33);

    // Grade pill on the far right of persona card
    let gradeLeft = width - padX - 18;
    if (persona.grade) {
      ctx.font = `700 12px ${font}`;
      const gw = ctx.measureText(persona.grade).width + 22;
      gradeLeft = width - padX - 18 - gw;
      roundRect(ctx, gradeLeft, y + 16, gw, 26, 13);
      ctx.fillStyle = p.accent;
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(persona.grade, gradeLeft + 11, y + 33);
    }

    // Title & tagline (measure title width before switching font!)
    ctx.fillStyle = p.text;
    ctx.font = `700 18px ${font}`;
    const titleX = padX + 18 + chipW + 12;
    const maxTitleW = Math.max(120, gradeLeft - titleX - 12);
    ctx.fillText(persona.title, titleX, y + 35, maxTitleW);
    const titleW = Math.min(ctx.measureText(persona.title).width, maxTitleW);

    ctx.fillStyle = p.muted;
    ctx.font = `400 12px ${font}`;
    const tagX = titleX + titleW + 14;
    if (tagX < gradeLeft - 70) {
      ctx.fillText(persona.tagline, tagX, y + 34, gradeLeft - 14 - tagX);
    }

    // Fun fact pills
    let fx = padX + 18;
    const fy = y + 54;
    ctx.font = `500 12px ${font}`;
    for (const fact of persona.funFacts.slice(0, 3)) {
      const fw = ctx.measureText(fact).width + 20;
      if (fx + fw > width - padX - 16) break;
      roundRect(ctx, fx, fy, fw, 26, 8);
      ctx.fillStyle = p.cardBg;
      ctx.fill();
      ctx.strokeStyle = p.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = p.text;
      ctx.fillText(fact, fx + 10, fy + 17);
      fx += fw + 10;
    }

    y += 112;
  }

  // 2. KPI grid
  if (payload.kpis && payload.kpis.length > 0) {
    const gap = 14;
    const count = Math.min(4, payload.kpis.length);
    const colW = (innerW - gap * (count - 1)) / count;
    payload.kpis.slice(0, count).forEach((kpi, idx) => {
      const x = padX + idx * (colW + gap);
      roundRect(ctx, x, y, colW, 98, 12);
      ctx.fillStyle = p.softBg;
      ctx.fill();

      ctx.fillStyle = p.muted;
      ctx.font = `500 12px ${font}`;
      ctx.fillText(kpi.label, x + 16, y + 26, colW - 32);

      ctx.fillStyle = p.text;
      ctx.font = `700 26px ${font}`;
      ctx.fillText(kpi.value, x + 16, y + 60, colW - 32);

      ctx.fillStyle = p.muted;
      ctx.font = `400 11px ${font}`;
      ctx.fillText(kpi.sub, x + 16, y + 82, colW - 32);
    });
    y += 116;
  }

  // 3. Trend chart
  if (payload.bars && payload.bars.length > 0) {
    ctx.fillStyle = p.text;
    ctx.font = `600 14px ${font}`;
    ctx.fillText(payload.chartTitle || "趋势分布", padX, y + 14);

    const plotY = y + 28;
    const plotH = 82;
    const bars = payload.bars;
    const maxVal = Math.max(1, ...bars.map((b) => b.value));
    const stepW = innerW / Math.max(1, bars.length);

    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, plotY + plotH);
    ctx.lineTo(padX + innerW, plotY + plotH);
    ctx.stroke();

    const labelStride = Math.max(1, Math.ceil(bars.length / 8));
    bars.forEach((b, i) => {
      const cx = padX + i * stepW;
      const bw = Math.max(4, stepW * 0.62);
      const bh = b.value > 0 ? Math.max(3, (b.value / maxVal) * plotH) : 0;
      if (bh > 0) {
        roundRect(ctx, cx + (stepW - bw) / 2, plotY + plotH - bh, bw, bh, 3);
        ctx.fillStyle = p.accent;
        ctx.fill();
      }
      if (i % labelStride === 0) {
        ctx.fillStyle = p.muted;
        ctx.font = `400 10px ${font}`;
        ctx.fillText(b.label, cx, plotY + plotH + 16);
      }
    });
    y += 146;
  }

  // 4. Character composition
  if (payload.segments && payload.segments.some((s) => s.value > 0)) {
    ctx.fillStyle = p.text;
    ctx.font = `600 14px ${font}`;
    ctx.fillText("字符构成", padX, y + 14);

    const barY = y + 26;
    const barH = 12;
    roundRect(ctx, padX, barY, innerW, barH, 6);
    ctx.fillStyle = p.border;
    ctx.fill();

    const segTotal = payload.segments.reduce((s, x) => s + x.value, 0);
    if (segTotal > 0) {
      ctx.save();
      roundRect(ctx, padX, barY, innerW, barH, 6);
      ctx.clip();
      let cx = padX;
      for (const seg of payload.segments) {
        if (seg.value <= 0) continue;
        const w = (seg.value / segTotal) * innerW;
        ctx.fillStyle = seg.color;
        ctx.fillRect(cx, barY, w + 0.5, barH);
        cx += w;
      }
      ctx.restore();
    }

    let lx = padX;
    const ly = barY + 32;
    ctx.font = `400 12px ${font}`;
    for (const seg of payload.segments) {
      if (seg.value <= 0) continue;
      const pct = ((seg.value / segTotal) * 100).toFixed(1);
      const label = `${seg.label} ${pct}%`;
      const itemW = ctx.measureText(label).width + 26;
      if (lx + itemW > width - padX) break;
      roundRect(ctx, lx, ly - 9, 9, 9, 3);
      ctx.fillStyle = seg.color;
      ctx.fill();
      ctx.fillStyle = p.muted;
      ctx.fillText(label, lx + 14, ly);
      lx += itemW;
    }
    y += 86;
  }

  // 5. Insights (selection efficiency + time-of-day)
  if (payload.insights) {
    const ins = payload.insights;
    const halfW = (innerW - 14) / 2;

    // Left box: selection efficiency
    roundRect(ctx, padX, y, halfW, 90, 12);
    ctx.fillStyle = p.softBg;
    ctx.fill();
    ctx.fillStyle = p.text;
    ctx.font = `600 13px ${font}`;
    ctx.fillText("手感与词库默契", padX + 16, y + 26);
    ctx.fillStyle = p.muted;
    ctx.font = `400 12px ${font}`;
    ctx.fillText(ins.rankSummary, padX + 16, y + 50, halfW - 32);
    ctx.fillText(ins.sourceSummary, padX + 16, y + 72, halfW - 32);

    // Right box: time-of-day profile
    const rx = padX + halfW + 14;
    roundRect(ctx, rx, y, halfW, 90, 12);
    ctx.fillStyle = p.softBg;
    ctx.fill();
    ctx.fillStyle = p.text;
    ctx.font = `600 13px ${font}`;
    ctx.fillText(`高光时段 · ${ins.periodTag}`, rx + 16, y + 26);

    const pGap = 10;
    const pW = (halfW - 32 - pGap * 3) / 4;
    ins.periods.slice(0, 4).forEach((item, idx) => {
      const px = rx + 16 + idx * (pW + pGap);
      ctx.fillStyle = p.muted;
      ctx.font = `400 10px ${font}`;
      ctx.fillText(item.label, px, y + 48);
      ctx.fillStyle = p.text;
      ctx.font = `700 13px ${font}`;
      ctx.fillText(`${Math.round(item.pct)}%`, px, y + 66);
      roundRect(ctx, px, y + 74, pW, 4, 2);
      ctx.fillStyle = p.border;
      ctx.fill();
      if (item.pct > 0) {
        roundRect(ctx, px, y + 74, (pW * Math.min(100, item.pct)) / 100, 4, 2);
        ctx.fillStyle = p.accent;
        ctx.fill();
      }
    });

    y += 108;
  }

  // 6. Square heatmap (full width, strict 1:1 cells)
  if (payload.heatmap && payload.heatmap.cols > 0) {
    const hm = payload.heatmap;
    ctx.fillStyle = p.text;
    ctx.font = `600 14px ${font}`;
    ctx.fillText(
      hm.cols >= 50 ? "近一年输入热力图" : `近 ${hm.cols} 周输入热力图`,
      padX,
      y + 14,
    );

    // Legend
    const scaleX = width - padX - 88;
    ctx.fillStyle = p.muted;
    ctx.font = `400 10px ${font}`;
    ctx.fillText("少", scaleX - 16, y + 13);
    p.heat.forEach((c, lv) => {
      roundRect(ctx, scaleX + lv * 14, y + 4, 10, 10, 2);
      ctx.fillStyle = c;
      ctx.fill();
    });
    ctx.fillStyle = p.muted;
    ctx.fillText("多", scaleX + 74, y + 13);

    const gridY = y + 28;
    const dowW = 20;
    const gap = 4;
    const availW = innerW - dowW;
    const cellSize = Math.max(
      9,
      Math.min(14, Math.floor((availW - gap * (hm.cols - 1)) / hm.cols)),
    );
    const gridW = hm.cols * cellSize + (hm.cols - 1) * gap;
    const startX = padX + dowW + Math.max(0, (availW - gridW) / 2);

    // Day-of-week labels (Mon / Wed / Fri)
    ctx.fillStyle = p.muted;
    ctx.font = `400 10px ${font}`;
    const dowLabels: [number, string][] = [
      [1, "一"],
      [3, "三"],
      [5, "五"],
    ];
    for (const [row, label] of dowLabels) {
      const cy = gridY + row * (cellSize + gap) + cellSize - 2;
      ctx.fillText(label, startX - 16, cy);
    }

    for (let col = 0; col < hm.cols; col++) {
      for (let row = 0; row < 7; row++) {
        const cell = hm.cells[col * 7 + row];
        if (!cell || cell.level < 0) continue;
        const cx = startX + col * (cellSize + gap);
        const cy = gridY + row * (cellSize + gap);
        roundRect(ctx, cx, cy, cellSize, cellSize, 3);
        ctx.fillStyle = p.heat[Math.max(0, Math.min(4, cell.level))];
        ctx.fill();
      }
    }
    y += 156;
  }

  // Footer
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, height - 66);
  ctx.lineTo(width - padX, height - 66);
  ctx.stroke();

  ctx.fillStyle = p.muted;
  ctx.font = `400 12px ${font}`;
  if (payload.footerLeft) {
    ctx.fillText(payload.footerLeft, padX, height - 42);
  }
  const rightW = ctx.measureText(payload.footerRight).width;
  ctx.fillText(payload.footerRight, width - padX - rightW, height - 42);
}

export function encodeStatisticsCard(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("生成 PNG 失败"))),
      "image/png",
    );
  });
}
