/**
 * A Worker made from its own source. The URL of that source stays until the
 * Worker has spoken, failed or ended: a constructor that returns has not read
 * it yet. Firefox starts the Workers of a busy page seconds later, and one
 * whose URL is gone by then never runs.
 */
export function workerFromSource(source: string): Worker {
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
  let kept = true;
  const letGo = () => {
    if (!kept) return;
    kept = false;
    try { URL.revokeObjectURL(url); } catch { /* A partial polyfill: the Worker runs all the same. */ }
  };
  let worker: Worker;
  // A policy of the page can refuse it here.
  try { worker = new Worker(url); } catch (error) { letGo(); throw error; }
  for (const told of ['message', 'messageerror', 'error']) worker.addEventListener(told, letGo, {once: true});
  const end = worker.terminate.bind(worker);
  worker.terminate = () => { end(); letGo(); };
  return worker;
}
