export type Direction =
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "center"
  | "edges"
  | "random"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export type PixelFlashColorMode = "sample" | "random";

export type PixelRevealOptions = {
  /** Approximate number of cells across the dominant image axis. */
  pixelCount?: number;
  /** Cell size in CSS pixels when `pixelCount` is not provided. */
  pixelSize?: number;
  /** Extra per-cell reveal jitter from `0` to `1`. */
  randomness?: number;
  /** Reveal sweep direction. */
  direction?: Direction;
  /** Animation duration in milliseconds. */
  duration?: number;
  /** Delay before animation starts in milliseconds. */
  delay?: number;
  /** Re-run reveal after completion. */
  loop?: boolean;
  /** Pause between loop iterations in milliseconds. */
  loopPause?: number;
  /** Show a temporary color tile before the real image tile appears. */
  colorFlash?: boolean;
  /** Which color to use for the temporary pixel flash. */
  flashColorMode?: PixelFlashColorMode;
  /** Disable animation and draw final/static state immediately. */
  animate?: boolean;
  /** Freeze the reveal at a fixed progress value from `0` to `1`. */
  staticAt?: number;
  onImageReady?: () => void;
  onComplete?: () => void;
};

export type DissolveOptions = {
  duration?: number;
  delay?: number;
  onProgress?: (progress: number) => void;
  onComplete?: () => void;
};

export type Config = {
  pixelCount?: number;
  pixelSize: number;
  randomness: number;
  direction: Direction;
  duration: number;
  delay: number;
  loop: boolean;
  loopPause: number;
  colorFlash: boolean;
  flashColorMode: PixelFlashColorMode;
  animate: boolean;
  staticAt?: number;
  reducedMotion: boolean;
  onImageReady?: () => void;
  onComplete?: () => void;
};

export type Cell = {
  projection: number;
  random: number;
  sx: number;
  sy: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  r: number;
  g: number;
  b: number;
  color: boolean;
};

export type Scene = {
  image: HTMLImageElement;
  source: HTMLCanvasElement;
  cells: Cell[];
  viewW: number;
  viewH: number;
  drawW: number;
  drawH: number;
  offsetX: number;
  offsetY: number;
  srcCellW: number;
  srcCellH: number;
};

const FULL_THRESHOLD = 0.995;
const REVEAL_DONE = 0.1;
const COLOR_DONE = 0.3;
const VISIBLE_EPS = 0.001;

export function parseConfig(options: PixelRevealOptions = {}): Config {
  return {
    pixelCount: options.pixelCount,
    pixelSize: options.pixelSize ?? 1.35,
    randomness: options.randomness ?? 0.2,
    direction: parseDirection(options.direction),
    duration: options.duration ?? 4500,
    delay: options.delay ?? 200,
    loop: options.loop ?? false,
    loopPause: options.loopPause ?? 800,
    colorFlash: options.colorFlash ?? false,
    flashColorMode: options.flashColorMode ?? "sample",
    animate: options.animate ?? true,
    staticAt: options.staticAt,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    onImageReady: options.onImageReady,
    onComplete: options.onComplete,
  };
}

const DIRECTIONS: Direction[] = [
  "left",
  "right",
  "top",
  "bottom",
  "center",
  "edges",
  "random",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
];

const DIRECTION_ALIASES: Record<string, Direction> = {
  inside: "center",
  outside: "edges",
  rand: "random",
  shuffle: "random",
};

export function parseDirection(direction?: string): Direction {
  if (!direction) return "left";

  const normalized = direction.trim().toLowerCase();
  const resolved = DIRECTION_ALIASES[normalized] ?? normalized;

  if (DIRECTIONS.includes(resolved as Direction)) {
    return resolved as Direction;
  }

  return "left";
}

export function pickRandomDirection(): Direction {
  const sweepDirections = DIRECTIONS.filter((value) => value !== "random");
  return sweepDirections[Math.floor(Math.random() * sweepDirections.length)];
}

export function ease(t: number) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

export function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function hash(x: number, y: number) {
  const value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function centerDistance(nx: number, ny: number) {
  const dx = nx - 0.5;
  const dy = ny - 0.5;
  return Math.min(1, Math.hypot(dx, dy) * Math.SQRT2);
}

function projection(direction: Direction, nx: number, ny: number, random: number) {
  if (direction === "random") return random;
  if (direction === "center") return centerDistance(nx, ny);
  if (direction === "edges") return 1 - centerDistance(nx, ny);
  if (direction === "right") return 1 - nx;
  if (direction === "top") return ny;
  if (direction === "bottom") return 1 - ny;
  if (direction === "top-left") return (nx + ny) / 2;
  if (direction === "top-right") return ((1 - nx) + ny) / 2;
  if (direction === "bottom-left") return (nx + (1 - ny)) / 2;
  if (direction === "bottom-right") return ((1 - nx) + (1 - ny)) / 2;
  return nx;
}

function sampleCellColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));

  let r = 0;
  let g = 0;
  let b = 0;
  let weight = 0;

  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) {
      const i = (py * width + px) * 4;
      const alpha = data[i + 3] / 255;
      if (alpha < 0.08) continue;
      weight += alpha;
      r += data[i] * alpha;
      g += data[i + 1] * alpha;
      b += data[i + 2] * alpha;
    }
  }

  if (!weight) {
    return { r: 0, g: 0, b: 0, color: false };
  }

  return {
    r: Math.round(r / weight),
    g: Math.round(g / weight),
    b: Math.round(b / weight),
    color: true,
  };
}

function randomFlashColor(random: number) {
  const hue = Math.round(random * 360);
  return `hsl(${hue}deg 85% 60%)`;
}

export function layoutCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, width: number, height: number) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  return dpr;
}

export function buildScene(
  image: HTMLImageElement,
  width: number,
  height: number,
  cfg: Config,
  dpr: number,
): Scene | null {
  const imageRatio = image.naturalWidth / image.naturalHeight;
  const boxRatio = width / height;

  let drawW: number;
  let drawH: number;
  if (imageRatio > boxRatio) {
    drawW = width;
    drawH = width / imageRatio;
  } else {
    drawH = height;
    drawW = height * imageRatio;
  }

  const offsetX = (width - drawW) / 2;
  const offsetY = (height - drawH) / 2;

  const source = document.createElement("canvas");
  source.width = Math.max(1, Math.max(image.naturalWidth, Math.round(drawW * dpr * 4)));
  source.height = Math.max(1, Math.max(image.naturalHeight, Math.round(drawH * dpr * 4)));

  const sourceCtx = source.getContext("2d");
  if (!sourceCtx) return null;

  sourceCtx.imageSmoothingEnabled = true;
  sourceCtx.imageSmoothingQuality = "high";
  sourceCtx.drawImage(image, 0, 0, source.width, source.height);
  sourceCtx.imageSmoothingEnabled = false;

  const landscape = drawW > drawH;
  let cols: number;
  let rows: number;
  if (cfg.pixelCount) {
    cols = Math.max(1, Math.round(cfg.pixelCount * (landscape ? 1 : drawW / drawH)));
    rows = Math.max(1, Math.round(cfg.pixelCount * (landscape ? drawH / drawW : 1)));
  } else {
    cols = Math.max(1, Math.round(drawW / cfg.pixelSize));
    rows = Math.max(1, Math.round(drawH / cfg.pixelSize));
  }

  const cellW = drawW / cols;
  const cellH = drawH / rows;
  const srcCellW = source.width / cols;
  const srcCellH = source.height / rows;
  const bleed = 1 / dpr;
  const imageData = cfg.colorFlash ? sourceCtx.getImageData(0, 0, source.width, source.height) : null;
  const cells: Cell[] = [];

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const nx = col / Math.max(cols - 1, 1);
      const ny = row / Math.max(rows - 1, 1);
      const sx = col * srcCellW;
      const sy = row * srcCellH;
      const sample = imageData
        ? sampleCellColor(imageData.data, source.width, source.height, sx, sy, srcCellW, srcCellH)
        : { r: 0, g: 0, b: 0, color: false };

      const cellRandom = hash(col, row);

      cells.push({
        projection: projection(cfg.direction, nx, ny, cellRandom),
        random: cellRandom,
        sx,
        sy,
        dx: offsetX + col * cellW,
        dy: offsetY + row * cellH,
        dw: cellW + bleed,
        dh: cellH + bleed,
        r: sample.r,
        g: sample.g,
        b: sample.b,
        color: sample.color,
      });
    }
  }

  return {
    image,
    source,
    cells,
    viewW: width,
    viewH: height,
    drawW,
    drawH,
    offsetX,
    offsetY,
    srcCellW,
    srcCellH,
  };
}

export function cellProgress(cell: Cell, progress: number, randomness: number) {
  const jitter = cell.random * randomness;
  return progress * 1.3 - cell.projection + jitter + progress * 0.3 - randomness + progress * randomness;
}

function drawCellTile(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  cell: Cell,
  progress: number,
  cfg: Config,
  value = cellProgress(cell, progress, cfg.randomness),
) {
  const alpha = smoothstep(0, REVEAL_DONE, value);
  if (alpha <= 0) return;

  const blend = smoothstep(0, COLOR_DONE, value);

  if (cfg.colorFlash && cell.color) {
    ctx.fillStyle = cfg.flashColorMode === "random"
      ? randomFlashColor(cell.random)
      : `rgb(${cell.r}, ${cell.g}, ${cell.b})`;
    ctx.globalAlpha = alpha * (1 - blend);
    ctx.fillRect(cell.dx, cell.dy, cell.dw, cell.dh);
    ctx.globalAlpha = alpha * blend;
  } else {
    ctx.globalAlpha = 1;
  }

  ctx.drawImage(scene.source, cell.sx, cell.sy, scene.srcCellW, scene.srcCellH, cell.dx, cell.dy, cell.dw, cell.dh);
}

function cellDone(cell: Cell, progress: number, cfg: Config) {
  const value = cellProgress(cell, progress, cfg.randomness);
  return cfg.colorFlash && cell.color ? value >= COLOR_DONE : value >= REVEAL_DONE;
}

function cellVisible(cell: Cell, progress: number, cfg: Config) {
  const value = cellProgress(cell, progress, cfg.randomness);
  if (cfg.colorFlash && cell.color) return value > 0.01;
  return smoothstep(0, REVEAL_DONE, value) > VISIBLE_EPS;
}

export function cellsComplete(cells: Cell[], progress: number, cfg: Config) {
  return cells.length > 0 && cells.every((cell) => cellDone(cell, progress, cfg));
}

export function cellsHidden(cells: Cell[], progress: number, cfg: Config) {
  return cells.length > 0 && cells.every((cell) => !cellVisible(cell, progress, cfg));
}

export function drawFull(ctx: CanvasRenderingContext2D, scene: Scene) {
  ctx.clearRect(0, 0, scene.viewW, scene.viewH);
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(scene.image, scene.offsetX, scene.offsetY, scene.drawW, scene.drawH);
  ctx.imageSmoothingEnabled = false;
}

export function drawCells(ctx: CanvasRenderingContext2D, scene: Scene, progress: number, cfg: Config) {
  ctx.clearRect(0, 0, scene.viewW, scene.viewH);
  ctx.globalCompositeOperation = "source-over";

  for (const cell of scene.cells) {
    drawCellTile(ctx, scene, cell, progress, cfg);
  }

  ctx.globalAlpha = 1;
}

export function drawProgress(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  progress: number,
  cfg: Config,
): "empty" | "partial" | "full" {
  const clamped = Math.min(1, Math.max(0, progress));
  if (clamped <= 0) {
    ctx.clearRect(0, 0, scene.viewW, scene.viewH);
    return "empty";
  }
  if (clamped >= FULL_THRESHOLD || cellsComplete(scene.cells, clamped, cfg)) {
    drawFull(ctx, scene);
    return "full";
  }
  drawCells(ctx, scene, clamped, cfg);
  return "partial";
}

export function canvasSize(canvas: HTMLCanvasElement) {
  const box = canvas.parentElement ?? canvas;
  const fallbackW = box.clientWidth || 300;
  const fallbackH = box.clientHeight || 280;
  return {
    width: canvas.clientWidth || box.clientWidth || fallbackW,
    height: canvas.clientHeight || box.clientHeight || fallbackH,
  };
}

export function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    image.src = src;
  });
}
