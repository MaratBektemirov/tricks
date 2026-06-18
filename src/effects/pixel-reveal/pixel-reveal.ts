import { Effect } from "../../effect";
import {
  type Config,
  type DissolveOptions,
  type PixelRevealOptions,
  type Scene,
  buildScene,
  canvasSize,
  cellsHidden,
  drawFull,
  drawProgress,
  ease,
  layoutCanvas,
  loadImage,
  parseConfig,
} from "./core";

type RunMode = "reveal" | "dissolve";

type RunState = {
  mode: RunMode;
  start: number;
  delay: number;
  duration: number;
  onProgress?: (progress: number) => void;
  onComplete?: () => void;
};

export class PixelReveal extends Effect {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly cfg: Config;
  private dpr = 1;
  private loadToken = Symbol();
  private scene: Scene | null = null;
  private rafId = 0;
  private timeoutId = 0;
  private playedComplete = false;
  private playbackProgress = 0;
  private run: RunState | null = null;
  private resizeObserver?: ResizeObserver;
  private visibilityApplied = false;
  private prevVisibility = "";

  constructor(canvas: HTMLCanvasElement, src: string, options: PixelRevealOptions = {}) {
    super();

    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });
    this.cfg = parseConfig(options);

    if (!this.ctx) return;

    this.hideCanvas();

    const resizeTarget = canvas.parentElement ?? canvas;

    this.resizeObserver = new ResizeObserver(([entry]) => {
      if (this.destroyed || !this.scene) return;
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      this.rebuildScene(width, height);
      this.redrawScene();
    });
    this.resizeObserver.observe(resizeTarget);

    this.play(src);
  }

  play(src: string) {
    if (this.destroyed || !this.ctx) return;

    const token = Symbol();
    this.loadToken = token;
    this.playedComplete = false;
    this.playbackProgress = 0;
    this.stopFrames();
    this.hideCanvas();

    loadImage(src)
      .then((image) => {
        if (this.isStale(token)) return;

        const { width, height } = canvasSize(this.canvas);
        this.dpr = layoutCanvas(this.canvas, this.ctx!, width, height);
        this.scene = buildScene(image, width, height, this.cfg, this.dpr);
        this.cfg.onImageReady?.();
        if (!this.scene) return;

        this.startReveal();
      })
      .catch(() => {
        if (this.isStale(token)) return;
        this.canvas.classList.add("pixel-reveal-canvas_failed");
        this.showCanvas();
        this.cfg.onImageReady?.();
      });
  }

  dissolve(options: DissolveOptions = {}) {
    if (this.destroyed || !this.ctx || !this.scene) {
      options.onComplete?.();
      return;
    }

    this.stopFrames();
    drawFull(this.ctx, this.scene);
    this.run = {
      mode: "dissolve",
      start: 0,
      delay: options.delay ?? 0,
      duration: options.duration ?? this.cfg.duration,
      onProgress: options.onProgress,
      onComplete: options.onComplete,
    };
    this.rafId = requestAnimationFrame(this.frame);
  }

  drawAtProgress(progress: number) {
    if (this.destroyed || !this.ctx || !this.scene) return;
    drawProgress(this.ctx, this.scene, progress, this.cfg);
  }

  protected onDestroy() {
    this.loadToken = Symbol();
    this.stopFrames();
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.scene = null;
    this.run = null;
    this.showCanvas();
  }

  private isStale(token: symbol) {
    return this.destroyed || this.loadToken !== token;
  }

  private stopFrames() {
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.timeoutId);
    this.rafId = 0;
    this.timeoutId = 0;
    this.run = null;
  }

  private rebuildScene(width: number, height: number) {
    if (!this.ctx || !this.scene) return;
    this.dpr = layoutCanvas(this.canvas, this.ctx, width, height);
    const next = buildScene(this.scene.image, width, height, this.cfg, this.dpr);
    if (next) this.scene = next;
  }

  private startReveal() {
    if (!this.ctx || !this.scene) return;

    if (this.cfg.reducedMotion || !this.cfg.animate) {
      this.playbackProgress = this.cfg.staticAt ?? 1;
      if (this.cfg.staticAt !== undefined) {
        drawProgress(this.ctx, this.scene, this.cfg.staticAt, this.cfg);
      } else {
        drawFull(this.ctx, this.scene);
      }
      this.showCanvas();
      this.finishPlayback();
      return;
    }

    this.playbackProgress = 0;
    drawProgress(this.ctx, this.scene, 0, this.cfg);

    this.run = {
      mode: "reveal",
      start: 0,
      delay: this.cfg.delay,
      duration: this.cfg.duration,
    };
    this.rafId = requestAnimationFrame(this.frame);
  }

  private redrawScene() {
    if (!this.ctx || !this.scene) return;

    if (this.cfg.reducedMotion || !this.cfg.animate || this.playedComplete) {
      if (this.cfg.staticAt !== undefined) {
        drawProgress(this.ctx, this.scene, this.cfg.staticAt, this.cfg);
      } else {
        drawFull(this.ctx, this.scene);
      }
      return;
    }

    drawProgress(this.ctx, this.scene, this.playbackProgress, this.cfg);
  }

  private finishPlayback() {
    if (this.playedComplete) return;
    this.playedComplete = true;
    this.stopFrames();
    this.cfg.onComplete?.();
  }

  private finishDissolve() {
    const done = this.run?.onComplete;
    const progress = this.run?.onProgress;
    this.stopFrames();
    this.ctx?.clearRect(0, 0, this.scene?.viewW ?? 0, this.scene?.viewH ?? 0);
    progress?.(1);
    done?.();
  }

  private frame = (now: number) => {
    if (this.destroyed || !this.ctx || !this.scene || !this.run) return;

    if (!this.run.start) this.run.start = now;

    const elapsed = now - this.run.start - this.run.delay;
    if (elapsed < 0) {
      this.playbackProgress = 0;
      if (this.run.mode === "dissolve") {
        drawFull(this.ctx, this.scene);
      } else {
        drawProgress(this.ctx, this.scene, 0, this.cfg);
      }
      this.rafId = requestAnimationFrame(this.frame);
      return;
    }

    this.showCanvas();

    const linear = Math.min(1, elapsed / this.run.duration);
    const eased = ease(linear);

    if (this.run.mode === "reveal") {
      this.playbackProgress = eased;
      const result = drawProgress(this.ctx, this.scene, eased, this.cfg);
      if (result === "full" && !this.cfg.loop) {
        this.finishPlayback();
        return;
      }
      if (linear >= 1) {
        drawFull(this.ctx, this.scene);
        if (this.cfg.loop) {
          this.timeoutId = window.setTimeout(() => {
            if (this.destroyed || !this.run) return;
            this.run.start = 0;
            this.rafId = requestAnimationFrame(this.frame);
          }, this.cfg.loopPause);
          return;
        }
        this.finishPlayback();
        return;
      }
    } else {
      this.playbackProgress = 1 - eased;
      this.run.onProgress?.(eased);
      const result = drawProgress(this.ctx, this.scene, this.playbackProgress, this.cfg);
      if (result === "empty" || linear >= 1 || cellsHidden(this.scene.cells, 1 - eased, this.cfg)) {
        this.finishDissolve();
        return;
      }
    }

    this.rafId = requestAnimationFrame(this.frame);
  };

  private hideCanvas() {
    if (!this.visibilityApplied) {
      this.prevVisibility = this.canvas.style.visibility;
      this.visibilityApplied = true;
    }
    this.canvas.style.visibility = "hidden";
  }

  private showCanvas() {
    if (!this.visibilityApplied) return;
    this.canvas.style.visibility = this.prevVisibility;
    this.visibilityApplied = false;
  }
}
