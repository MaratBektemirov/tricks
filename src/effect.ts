export class Effect {
  #destroyed = false;

  get destroyed() {
    return this.#destroyed;
  }

  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.onDestroy();
  }

  protected onDestroy(): void {}
}
