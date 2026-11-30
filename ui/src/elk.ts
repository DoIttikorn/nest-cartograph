import ELK from 'elkjs/lib/elk-api.js';
import workerSource from 'elkjs/lib/elk-worker.min.js?raw';
import type { LayoutEngine } from './layout.js';

/**
 * ELK in a web worker, so a big map does not freeze the page while it is laid out.
 *
 * The worker's code travels inside this bundle as text and is started from a Blob: the UI is ONE
 * html file, also when opened from disk, so there is no second file to load a worker from.
 *
 * Only the newest layout matters. A layout still running when the next one is asked for is
 * dropped by stopping its worker, so its promise never settles and a fast typist does not queue
 * up layouts nobody will see.
 */
export function createLayoutEngine(): LayoutEngine {
  let url: string | undefined;
  let elk: InstanceType<typeof ELK> | undefined;
  let busy = false;

  return {
    async layout(graph) {
      if (busy) {
        elk?.terminateWorker();
        elk = undefined;
      }
      url ??= URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
      const workerUrl = url;
      // Created on first use: a browser that refuses the worker fails this layout, not the whole page.
      const mine = (elk ??= new ELK({ workerFactory: () => new Worker(workerUrl) }));
      busy = true;
      try {
        return await mine.layout(graph);
      } finally {
        if (mine === elk) busy = false;
      }
    },
  };
}
