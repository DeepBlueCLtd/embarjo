/**
 * Runs the mock backend inside a Web Worker, so imports and model runs (AR-09) never
 * block the analyst's page. The page talks to it with serialised Fetch requests; the
 * instrumentation channel carries mock-only events for the stakeholder view (D-13).
 */
/// <reference lib="webworker" />
import { createMock, IndexedDbStore, type MockBackend } from './index';

interface WireRequest {
  id: number;
  kind: 'request' | 'cli';
  method: string;
  url: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
}

interface ControlMessage {
  id: number;
  kind: 'init' | 'reset' | 'hold' | 'release' | 'remove-file' | 'add-trip';
  namespace?: string;
  /** false starts with an empty catalogue (first-run journeys). */
  seed?: boolean;
  stages?: boolean;
  args?: unknown[];
}

let mock: Promise<MockBackend> | null = null;
let releaseStage: (() => void) | null = null;
const scope = self as unknown as DedicatedWorkerGlobalScope;

async function serve(msg: WireRequest) {
  const m = await mock!;
  const req = new Request(msg.url, { method: msg.method, headers: msg.headers, body: msg.body });
  const res = await (msg.kind === 'cli' ? m.cliTransport : m.transport)(req);
  const body = await res.arrayBuffer();
  scope.postMessage({ id: msg.id, status: res.status, headers: [...res.headers.entries()], body }, [
    body,
  ]);
}

scope.onmessage = async (e: MessageEvent<WireRequest | ControlMessage>) => {
  const msg = e.data;
  try {
    if (msg.kind === 'init') {
      mock = createMock({
        store: new IndexedDbStore(`embarjo-mock-${(msg as ControlMessage).namespace ?? 'main'}`),
        stepDelayMs: 1,
        seedDemo: (msg as ControlMessage).seed !== false,
      });
      const m = await mock;
      m.instrumentation.onEvent((ev) =>
        scope.postMessage({
          event: {
            type: ev.type,
            stage: ev.stage,
            job: ev.job && {
              jobID: ev.job.jobID,
              processID: ev.job.processID,
              status: ev.job.status,
              progress: ev.job.progress,
              message: ev.job.message,
              dataset: ev.job.dataset,
            },
          },
        }),
      );
      scope.postMessage({ id: msg.id, ready: true });
    } else if (msg.kind === 'reset') {
      await (await mock!).reset();
      scope.postMessage({ id: msg.id, ready: true });
    } else if (msg.kind === 'hold') {
      (await mock!).instrumentation.setStageHook(
        (msg as ControlMessage).stages
          ? (stage, job) =>
              new Promise<void>((resolve) => {
                releaseStage = resolve;
                scope.postMessage({
                  event: {
                    type: 'held',
                    stage,
                    job: { jobID: job.jobID, processID: job.processID },
                  },
                });
              })
          : null,
      );
      if (!(msg as ControlMessage).stages) releaseStage?.();
      scope.postMessage({ id: msg.id, ok: true });
    } else if (msg.kind === 'release') {
      releaseStage?.();
      releaseStage = null;
      scope.postMessage({ id: msg.id, ok: true });
    } else if (msg.kind === 'remove-file') {
      const [folder, name] = (msg as ControlMessage).args as [string, string];
      (await mock!).instrumentation.removeSourceFile(folder, name);
      scope.postMessage({ id: msg.id, ok: true });
    } else if (msg.kind === 'add-trip') {
      const path = (await mock!).instrumentation.addTrip((msg as ControlMessage).args![0] as never);
      scope.postMessage({ id: msg.id, ok: true, path });
    } else {
      await serve(msg as WireRequest);
    }
  } catch (err) {
    scope.postMessage({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
  }
};
