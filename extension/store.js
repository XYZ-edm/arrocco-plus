// localStorage of the extension origin. On quota errors the bulky review caches (rev:*) and old Insights records go first.
export const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) {
    const s = JSON.stringify(v);
    try { localStorage.setItem(k, s); } catch {
      try {
        Object.keys(localStorage).filter(x => x.startsWith('rev:') || /^ins[23]?:/.test(x)).forEach(x => localStorage.removeItem(x));
        localStorage.setItem(k, s);
      } catch { /* storage blocked or still full: run without cache */ }
    }
  },
};
