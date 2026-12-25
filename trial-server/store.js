// Saves rows through the database's web API. Each warm server remembers what it has
// read and asks only for rows changed since, so 20 phones checking in stay cheap.
const PAGE = 1000, OVERLAP_MS = 15000;

export function restStore(url, headers, fetcher = fetch) {
  const seen = new Map();
  const table = `${url}/btc_rows`;
  async function call(path, init = {}) {
    const r = await fetcher(table + path, { ...init, headers: { ...headers, 'content-type': 'application/json', ...init.headers } });
    if (!r.ok) throw new Error(`Database ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r;
  }
  return {
    async load(scope) {
      const mem = seen.get(scope) || { rows: {}, last: null };
      let q = `?scope=eq.${encodeURIComponent(scope)}&select=kind,key,data,updated_at&order=updated_at,kind,key`;
      // The overlap catches rows that were being saved while the last read ran.
      if (mem.last) q += `&updated_at=gte.${encodeURIComponent(new Date(Date.parse(mem.last) - OVERLAP_MS).toISOString())}`;
      const got = [];
      for (let from = 0; ; from += PAGE) {
        const part = await (await call(`${q}&limit=${PAGE}&offset=${from}`)).json();
        got.push(...part);
        if (part.length < PAGE) break;
      }
      for (const r of got) {
        const old = mem.rows[r.kind]?.[r.key];
        if (!old || Date.parse(old.t) <= Date.parse(r.updated_at)) (mem.rows[r.kind] ||= {})[r.key] = { t: r.updated_at, d: r.data };
        if (!mem.last || Date.parse(r.updated_at) > Date.parse(mem.last)) mem.last = r.updated_at;
      }
      seen.set(scope, mem);
      if (seen.size > 20) seen.delete(seen.keys().next().value);
      return Object.fromEntries(Object.entries(mem.rows).map(([k, t]) => [k, Object.fromEntries(Object.entries(t).map(([key, r]) => [key, structuredClone(r.d)]))]));
    },
    async put(scope, kind, key, data, ifAbsent = false) {
      const r = await call('?on_conflict=scope,kind,key', {
        method: 'POST', body: JSON.stringify({ scope, kind, key, data }),
        headers: { prefer: `resolution=${ifAbsent ? 'ignore' : 'merge'}-duplicates,return=representation` },
      });
      return (await r.json()).length > 0;
    },
  };
}
