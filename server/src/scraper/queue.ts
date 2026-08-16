// Tiny FIFO + active-job tracker. One worker at a time; multi-worker needs
// per-site browser contexts, which isn't worth the complexity until there's
// a queue backlog. ponytail: in-memory, dies with the server — startup
// recovery resets stuck rows back to 'queued' on next boot.
const queue: string[] = [];
let active: string | null = null;

export function enqueue(id: string): void {
  queue.push(id);
}

export function claim(): string | null {
  if (active) return active;
  const id = queue.shift();
  if (id) active = id;
  return active;
}

export function release(): void {
  active = null;
}

export function pending(): number {
  return queue.length;
}
