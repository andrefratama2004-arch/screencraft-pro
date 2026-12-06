// Background-safe frame ticker worker so canvas recording does not freeze
// when the user switches to another browser tab or application window.

interface WorkerCommand {
  type: "start" | "stop";
  fps?: number;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerCommand>) => void) | null;
  postMessage: (message: string) => void;
};

let intervalId: number | null = null;

function stopTimer(): void {
  if (intervalId !== null) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

workerScope.onmessage = (ev: MessageEvent<WorkerCommand>): void => {
  const data = ev.data;
  if (!data) return;

  if (data.type === "start") {
    stopTimer();
    const fps = Math.max(15, Math.min(60, data.fps ?? 30));
    const intervalMs = Math.round(1000 / fps);
    intervalId = setInterval(() => {
      workerScope.postMessage("tick");
    }, intervalMs);
  } else if (data.type === "stop") {
    stopTimer();
  }
};
