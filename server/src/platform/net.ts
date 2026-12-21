import { networkInterfaces } from 'node:os';

/**
 * Bind-address resolution. The app is deliberately NOT exposed to the local network:
 * config lists loopback and/or the `"tailscale"` sentinel, which resolves to
 * this machine's Tailscale IPv4. In the Docker image the `"container"` sentinel
 * listens on the container's own interfaces; which host address that reaches is
 * decided where the port is published (compose.yaml publishes it on loopback).
 */

/** Whether this process runs in the Launch Monitor image (its Dockerfile sets this). */
export function inContainer(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LAUNCH_MONITOR_CONTAINER === '1';
}

/** Whether an IPv4 address falls in Tailscale's CGNAT range, 100.64.0.0/10. */
export function isTailscaleAddress(addr: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(addr);
  if (!m) return false;
  const first = Number(m[1]);
  const second = Number(m[2]);
  return first === 100 && second >= 64 && second <= 127;
}

/** This machine's Tailscale IPv4, or undefined when tailscale isn't up. */
export function tailscaleAddress(): string | undefined {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal && isTailscaleAddress(a.address)) {
        return a.address;
      }
    }
  }
  return undefined;
}

/**
 * Resolve the email-link base URL. The `"tailscale"` sentinel becomes
 * `http://<tailnet-ip>:<port>` so links in alert emails work from any device
 * on the tailnet (localhost links only work on the server machine itself).
 * Falls back to loopback with a warning when tailscale is down.
 */
export function resolveAppBaseUrl(configured: string, port: number): string {
  if (configured.toLowerCase() !== 'tailscale') return configured;
  const addr = tailscaleAddress();
  if (!addr) {
    console.warn(
      '[net] "tailscale" appBaseUrl requested but no Tailscale interface found — ' +
        'using loopback for links in this email.',
    );
    return `http://127.0.0.1:${port}`;
  }
  return `http://${addr}:${port}`;
}

/** Whether the configured binds ask for the tailnet address at all. */
export function wantsTailscale(binds: string[]): boolean {
  return binds.some((b) => b.toLowerCase() === 'tailscale');
}

/**
 * Watch for the Tailscale interface and call `onFound` once it appears.
 *
 * Started as a service, the app boots before tailscaled has finished bringing
 * the tailnet interface up, so a missing address at startup means "not yet",
 * not "never". Without this the one-shot lookup in `resolveBinds` leaves the
 * app reachable on loopback only until someone restarts it by hand. Gives up
 * after `timeoutMs` so a machine with tailscale genuinely off stops polling.
 * Returns a cancel function.
 */
export function awaitTailscaleAddress(
  onFound: (addr: string) => void,
  { timeoutMs = 10 * 60_000, intervalMs = 5_000 }: { timeoutMs?: number; intervalMs?: number } = {},
): () => void {
  const deadline = Date.now() + timeoutMs;
  const timer = setInterval(() => {
    const addr = tailscaleAddress();
    if (addr) {
      clearInterval(timer);
      onFound(addr);
    } else if (Date.now() >= deadline) {
      clearInterval(timer);
      console.warn(
        `[net] gave up waiting for the Tailscale interface after ${Math.round(timeoutMs / 60_000)} ` +
          'min — serving loopback only. Start tailscale, then restart this service.',
      );
    }
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Expand configured bind entries into concrete IPs. The `"tailscale"` sentinel
 * becomes the detected tailnet address; when tailscale is not up *yet*, that
 * entry is skipped here and picked up later by `awaitTailscaleAddress` so the
 * remaining binds can start serving immediately. The `"container"` sentinel
 * becomes every interface of the container, and is skipped outside the image.
 * Returns the de-duplicated list — empty means nothing usable was configured.
 */
export function resolveBinds(binds: string[], env: NodeJS.ProcessEnv = process.env): string[] {
  const resolved: string[] = [];
  for (const b of binds) {
    if (b.toLowerCase() === 'container') {
      if (!inContainer(env)) {
        console.warn('[net] "container" bind is only used in the Docker image — skipped here.');
        continue;
      }
      // The container's own network namespace: nothing outside it reaches this
      // unless the port is published, and compose.yaml publishes it on loopback.
      resolved.push('0.0.0.0');
    } else if (b.toLowerCase() === 'tailscale') {
      const addr = tailscaleAddress();
      if (!addr) {
        console.warn(
          '[net] "tailscale" bind requested but no Tailscale interface found yet — ' +
            'serving the other binds and watching for it to come up.',
        );
        continue;
      }
      resolved.push(addr);
    } else {
      resolved.push(b);
    }
  }
  return [...new Set(resolved)];
}
