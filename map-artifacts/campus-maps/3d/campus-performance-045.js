/* Run before the BlueMap module. Migrate only old, excessive graphics preferences once.
   Never clear unrelated storage, controls, accessibility preferences, or later user choices. */
(() => {
  try {
    const marker = 'wzbc-bluemap-performance-045';
    if (localStorage.getItem(marker) === '1') return;
    for (const [name, target] of [['hiresViewDistance', 192], ['lowresViewDistance', 900], ['superSampling', 1]]) {
      const key = `bluemap-${name}`;
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      let value;
      try { value = JSON.parse(raw); } catch { localStorage.removeItem(key); continue; }
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) localStorage.removeItem(key);
      else if (value > target) localStorage.setItem(key, JSON.stringify(target));
    }
    localStorage.setItem(marker, '1');
  } catch {
    // Storage may be blocked: BlueMap's configured defaults still apply.
  }
})();
