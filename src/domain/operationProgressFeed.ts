import type { OperationProgress } from "./operations";

/** Passes the progress of the running operation to the overlay, without a render of the app. */
export class OperationProgressFeed {
  startedAt: number | null = null;
  lastAt: number | null = null;
  last: OperationProgress | null = null;
  private listener: ((progress: OperationProgress) => void) | null = null;

  start(): void {
    this.startedAt = Date.now();
    this.lastAt = null;
    this.last = null;
  }

  push(progress: OperationProgress): void {
    this.lastAt = Date.now();
    this.last = progress;
    this.listener?.(progress);
  }

  /** The listener also gets the newest progress that arrived before it subscribed. */
  subscribe(listener: (progress: OperationProgress) => void): () => void {
    this.listener = listener;
    if (this.last) {
      listener(this.last);
    }
    return () => {
      if (this.listener === listener) {
        this.listener = null;
      }
    };
  }
}
