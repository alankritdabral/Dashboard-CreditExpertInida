export {}; // marks this file a module, so instrumentation.ts can `import()` it

// Grab the actual CJS exports object (mutable) rather than the ESM namespace
// (whose bindings are read-only getters and can't be reassigned below). Wrapped
// in an async IIFE rather than a top-level await, since this file is loaded as
// a plain script by some tooling that doesn't support top-level await.
(async () => {
  const dns = (await import("dns")).default;

  // dns.lookup() (glibc getaddrinfo) queries A and AAAA records together, and on
  // this network the AAAA query never gets a response — every lookup stalls for
  // ~15s before falling back to the A result, long enough to trip the backend
  // API client's connect timeout ("Could not reach the backend API: fetch failed").
  // dns.resolve4() sends a plain A query and returns in milliseconds, so prefer
  // it for anything it can resolve; fall back to the normal lookup for names it
  // can't answer (localhost, IP literals), where getaddrinfo is fast anyway.
  const originalLookup = dns.lookup.bind(dns);
  // @ts-expect-error - dns.lookup is overloaded; this covers both call forms used by Node's net/tls/undici clients
  dns.lookup = (hostname: string, optionsOrCallback: unknown, maybe?: unknown) => {
    const callback = (typeof optionsOrCallback === "function" ? optionsOrCallback : maybe) as (
      err: NodeJS.ErrnoException | null,
      address?: string | { address: string; family: number }[],
      family?: number,
    ) => void;
    const options = (typeof optionsOrCallback === "function" ? {} : optionsOrCallback || {}) as {
      all?: boolean;
    };

    dns.resolve4(hostname, (err, addresses) => {
      if (err || !addresses.length) {
        originalLookup(hostname, optionsOrCallback as never, maybe as never);
        return;
      }
      if (options.all) {
        callback(null, addresses.map((address) => ({ address, family: 4 })));
      } else {
        callback(null, addresses[0], 4);
      }
    });
  };
})();
