import { useState, useCallback, useRef } from "react";

function getHistory() { try { return JSON.parse(localStorage.getItem("sl_history") || "[]"); } catch { return []; } }
function saveHistory(h) { localStorage.setItem("sl_history", JSON.stringify(h.slice(0, 10))); }
function getExported() { try { return JSON.parse(localStorage.getItem("sl_exported") || "[]"); } catch { return []; } }
function addExported(phones) { localStorage.setItem("sl_exported", JSON.stringify([...new Set([...getExported(), ...phones])])); }
function sanitize(v) { return v ? String(v).replace(/[<>]/g, "").trim() : ""; }

const RADIUS_OPTIONS = [
  { label: "500 m", value: "500 meters" },
  { label: "1 km", value: "1 kilometer" },
  { label: "2 km", value: "2 kilometers" },
  { label: "5 km", value: "5 kilometers" },
];

let tid = 0;
function useToast() {
  const [toasts, setToasts] = useState([]);
  const add = useCallback((msg, icon = "check", color) => {
    const id = ++tid;
    setToasts(p => [...p, { id, msg, icon, color }]);
    setTimeout(() => setToasts(p => p.filter(t => t.id !== id)), 3500);
  }, []);
  const remove = useCallback(id => setToasts(p => p.filter(t => t.id !== id)), []);
  return { toasts, add, remove };
}

function Toast({ toasts, remove }) {
  return (
    <div style={{ position: "fixed", bottom: 88, right: 16, zIndex: 9999, display: "flex", flexDirection: "column", gap: 8 }}>
      {toasts.map(t => (
        <div key={t.id} onClick={() => remove(t.id)} style={{ background: "var(--color-background-primary)", border: "0.5px solid var(--color-border-secondary)", borderRadius: "var(--border-radius-md)", padding: "10px 14px", fontSize: 13, color: "var(--color-text-primary)", cursor: "pointer", maxWidth: 290, display: "flex", gap: 8, alignItems: "center" }}>
          <i className={`ti ti-${t.icon}`} style={{ color: t.color || "var(--color-text-success)", fontSize: 15 }} aria-hidden="true" />
          {t.msg}
        </div>
      ))}
    </div>
  );
}

function Spinner({ size = 16 }) {
  return <div style={{ width: size, height: size, border: "2px solid var(--color-border-tertiary)", borderTop: "2px solid var(--color-text-secondary)", borderRadius: "50%", animation: "spin 0.7s linear infinite", flexShrink: 0 }} aria-hidden="true" />;
}

async function searchShopsWithClaude(type, area, radius, max) {
  const prompt = `You are a local business research assistant for Ahmedabad, Gujarat, India.

Search the web for "${type}" shops/businesses in "${area}", Ahmedabad within ${radius}. Focus on finding LOCAL businesses that do NOT have a website (offline businesses that are leads for web design services).

Return ONLY a JSON array of up to ${max} businesses. Each object must have exactly these keys:
- name: business name (string)
- phone: phone number (string, empty string if unknown)
- email: email (string, empty string if unknown)
- address: street address in Ahmedabad (string, empty string if unknown)
- hours: opening hours (string, empty string if unknown)
- mapsQuery: search query for Google Maps, e.g. "Patel Mobile Shop Bopal Ahmedabad" (string)

Return ONLY the JSON array. No markdown fences, no explanation, no preamble. Start your response with [ and end with ].
If no results, return [].`;

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4000,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || `API error ${response.status}`);
  }

  const data = await response.json();
  const text = data.content
    .filter(b => b.type === "text")
    .map(b => b.text)
    .join("");

  const cleaned = text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
  const arrStart = cleaned.indexOf("[");
  const arrEnd = cleaned.lastIndexOf("]");
  if (arrStart === -1 || arrEnd === -1) return [];

  const parsed = JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
  if (!Array.isArray(parsed)) return [];

  return parsed
    .map((s, i) => ({
      id: `shop-${i}-${Date.now()}`,
      name: sanitize(s.name || ""),
      phone: sanitize(s.phone || ""),
      email: sanitize(s.email || ""),
      address: sanitize(s.address || ""),
      hours: sanitize(s.hours || ""),
      mapsLink: s.mapsQuery
        ? `https://www.google.com/maps/search/${encodeURIComponent(s.mapsQuery)}`
        : "",
    }))
    .filter(s => s.name);
}

export default function ShopLeads() {
  const { toasts, add: toast, remove: removeToast } = useToast();
  const [tab, setTab] = useState("search");
  const [form, setForm] = useState({ type: "", area: "", radius: "1 kilometer", max: 20 });
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [searched, setSearched] = useState(false);
  const [lastSearch, setLastSearch] = useState(null);
  const [history, setHistory] = useState(getHistory());
  const [exported, setExportedState] = useState(getExported());
  const [sheetUrl, setSheetUrl] = useState("");
  const [sheetsKey, setSheetsKey] = useState(() => localStorage.getItem("sl_sheetsKey") || "");
  const [exporting, setExporting] = useState(false);
  const lastFormRef = useRef(form);

  function updateForm(k, v) { setForm(p => ({ ...p, [k]: v })); }

  async function handleSearch(overrideForm) {
    const f = overrideForm || form;
    if (!f.type.trim() || !f.area.trim()) {
      toast("Enter business type and area", "alert-triangle", "var(--color-text-warning)");
      return;
    }
    lastFormRef.current = f;
    setLoading(true); setResults([]); setSelected(new Set()); setSearched(false);
    try {
      const shops = await searchShopsWithClaude(f.type.trim(), f.area.trim(), f.radius, f.max);
      setResults(shops);
      setSearched(true);
      setLastSearch(f);
      const h = [
        { type: f.type, area: f.area, radius: f.radius, count: shops.length, date: new Date().toLocaleDateString("en-IN") },
        ...getHistory(),
      ];
      saveHistory(h); setHistory(h);
      if (shops.length) toast(`Found ${shops.length} businesses`, "map-pin");
      else toast("No results. Try different keywords or area.", "info-circle", "var(--color-text-info)");
    } catch (err) {
      toast(err.message || "Search failed. Try again.", "alert-triangle", "var(--color-text-danger)");
    }
    setLoading(false);
  }

  function toggleSelect(id) {
    setSelected(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }
  function toggleAll() {
    setSelected(selected.size === results.length ? new Set() : new Set(results.map(r => r.id)));
  }

  function copyPhone(phone) {
    if (!phone) return;
    navigator.clipboard.writeText(phone)
      .then(() => toast("Phone copied!", "clipboard-check"))
      .catch(() => toast("Copy failed", "x", "var(--color-text-danger)"));
  }

  function downloadCsv() {
    const rows = results.filter(r => selected.has(r.id));
    if (!rows.length) { toast("Select at least one row", "alert-triangle", "var(--color-text-warning)"); return; }
    const headers = ["Business Name", "Phone", "Email", "Address", "Opening Hours", "Google Maps Link", "Date Found"];
    const date = new Date().toISOString().split("T")[0];
    const data = rows.map(s => [s.name, s.phone, s.email, s.address, s.hours, s.mapsLink, date]);
    const csv = [headers, ...data].map(r => r.map(v => `"${(v || "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ShopLeads_${(lastSearch?.area || "Area").replace(/\s+/g, "")}_${(lastSearch?.type || "Shop").replace(/\s+/g, "")}_${date}.csv`;
    a.click(); URL.revokeObjectURL(url);
    addExported(rows.map(r => r.phone).filter(Boolean));
    setExportedState(getExported());
    toast(`CSV downloaded (${rows.length} rows)`, "download");
  }

  async function exportToSheets() {
    const rows = results.filter(r => selected.has(r.id));
    if (!rows.length) { toast("Select at least one row", "alert-triangle", "var(--color-text-warning)"); return; }
    if (!sheetsKey) { toast("Add Google Sheets API key in Settings", "settings", "var(--color-text-info)"); return; }
    let sheetId = "";
    const m = sheetUrl.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (m) sheetId = m[1];
    else if (sheetUrl.length > 20 && !sheetUrl.includes("/")) sheetId = sheetUrl.trim();
    if (!sheetId) { toast("Paste a valid Google Sheet URL", "table", "var(--color-text-info)"); return; }
    setExporting(true);
    try {
      const date = new Date().toISOString().split("T")[0];
      const values = [
        ["Business Name", "Phone", "Email", "Address", "Opening Hours", "Google Maps Link", "Date Found"],
        ...rows.map(s => [s.name, s.phone, s.email, s.address, s.hours, s.mapsLink, date]),
      ];
      const r = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/A1:G${rows.length + 1}?valueInputOption=RAW&key=${sheetsKey}`,
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ values }) }
      );
      if (!r.ok) throw new Error("Sheets API error — check your API key and Sheet ID");
      toast(`${rows.length} rows exported to Google Sheets!`, "table-export");
      addExported(rows.map(r => r.phone).filter(Boolean));
      setExportedState(getExported());
    } catch (err) {
      toast(err.message, "alert-triangle", "var(--color-text-danger)");
    }
    setExporting(false);
  }

  const selCount = selected.size;

  return (
    <div style={{ fontFamily: "var(--font-sans)", color: "var(--color-text-primary)", minHeight: "100vh", paddingBottom: searched && results.length ? 80 : 0 }}>
      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: none; } }
        .sl-row:hover { background: var(--color-background-secondary) !important; }
        .sl-tab { background: none; border: none; border-bottom: 2px solid transparent; cursor: pointer; padding: 9px 16px; font-size: 13px; font-weight: 500; color: var(--color-text-secondary); transition: all 0.15s; font-family: var(--font-sans); }
        .sl-tab:hover { color: var(--color-text-primary); }
        .sl-tab.active { color: var(--color-text-primary); border-bottom-color: var(--color-text-primary); }
        .sl-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; font-size: 13px; font-weight: 500; border-radius: var(--border-radius-md); cursor: pointer; border: 0.5px solid var(--color-border-secondary); background: var(--color-background-primary); color: var(--color-text-primary); transition: all 0.15s; font-family: var(--font-sans); white-space: nowrap; }
        .sl-btn:hover:not(:disabled) { background: var(--color-background-secondary); }
        .sl-btn:active:not(:disabled) { transform: scale(0.98); }
        .sl-btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .sl-btn.primary { background: var(--color-text-primary); color: var(--color-background-primary); border-color: var(--color-text-primary); padding: 10px 22px; font-size: 14px; }
        .sl-btn.primary:hover:not(:disabled) { opacity: 0.85; }
        .sl-input { width: 100%; padding: 9px 12px; border: 0.5px solid var(--color-border-secondary); border-radius: var(--border-radius-md); font-size: 14px; background: var(--color-background-primary); color: var(--color-text-primary); box-sizing: border-box; font-family: var(--font-sans); }
        .sl-input:focus { outline: none; border-color: var(--color-border-primary); }
        .sl-label { font-size: 11px; font-weight: 500; color: var(--color-text-secondary); margin-bottom: 6px; display: block; text-transform: uppercase; letter-spacing: 0.05em; }
        .sl-card { background: var(--color-background-primary); border: 0.5px solid var(--color-border-tertiary); border-radius: var(--border-radius-lg); padding: 1.25rem; }
        .badge { display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 500; }
        .badge-green { background: var(--color-background-success); color: var(--color-text-success); }
        .badge-amber { background: var(--color-background-warning); color: var(--color-text-warning); }
        table { border-collapse: collapse; width: 100%; }
        th { font-size: 11px; font-weight: 500; text-transform: uppercase; letter-spacing: 0.05em; color: var(--color-text-secondary); padding: 10px 12px; text-align: left; background: var(--color-background-secondary); border-bottom: 0.5px solid var(--color-border-tertiary); white-space: nowrap; }
        td { font-size: 13px; padding: 10px 12px; border-bottom: 0.5px solid var(--color-border-tertiary); vertical-align: middle; max-width: 0; }
        tr:last-child td { border-bottom: none; }
        .mono { font-family: var(--font-mono); font-size: 12px; }
        .trunc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sticky-bar { position: fixed; bottom: 0; left: 0; right: 0; background: var(--color-background-primary); border-top: 0.5px solid var(--color-border-secondary); padding: 10px 16px; display: flex; align-items: center; gap: 10px; z-index: 100; flex-wrap: wrap; }
        .notice { display: flex; align-items: flex-start; gap: 8px; padding: 10px 14px; background: var(--color-background-info); border: 0.5px solid var(--color-border-info); border-radius: var(--border-radius-md); font-size: 12px; color: var(--color-text-info); margin-bottom: 16px; }
      `}</style>

      {/* Header */}
      <div style={{ borderBottom: "0.5px solid var(--color-border-tertiary)", padding: "14px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 34, height: 34, borderRadius: "var(--border-radius-md)", background: "var(--color-background-secondary)", border: "0.5px solid var(--color-border-tertiary)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <i className="ti ti-map-pin" style={{ fontSize: 17 }} aria-hidden="true" />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 15, fontWeight: 500 }}>ShopLeads Ahmedabad</h1>
            <p style={{ margin: 0, fontSize: 11, color: "var(--color-text-tertiary)" }}>Find offline businesses · Generate leads · Close deals</p>
          </div>
        </div>
        <span style={{ fontSize: 11, color: "var(--color-text-tertiary)", background: "var(--color-background-secondary)", padding: "3px 10px", borderRadius: 999, border: "0.5px solid var(--color-border-tertiary)", display: "flex", alignItems: "center", gap: 5 }}>
          <i className="ti ti-robot" style={{ fontSize: 12 }} aria-hidden="true" />AI + Web Search powered
        </span>
      </div>

      {/* Tabs */}
      <div style={{ borderBottom: "0.5px solid var(--color-border-tertiary)", display: "flex", paddingLeft: 6 }}>
        {[["search", "search", "Find Shops"], ["history", "history", "History"], ["settings", "settings", "Settings"]].map(([id, icon, label]) => (
          <button key={id} className={`sl-tab${tab === id ? " active" : ""}`} onClick={() => setTab(id)}>
            <i className={`ti ti-${icon}`} style={{ marginRight: 4, fontSize: 13 }} aria-hidden="true" />{label}
          </button>
        ))}
      </div>

      <div style={{ padding: "18px", maxWidth: 920, margin: "0 auto" }}>

        {/* SEARCH TAB */}
        {tab === "search" && (
          <div style={{ animation: "fadeIn 0.2s ease" }}>
            <div className="notice">
              <i className="ti ti-sparkles" style={{ fontSize: 14, flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>Claude AI searches the web in real time to find local businesses in your area. Results take 10–20 seconds. Verify contact details before outreach.</span>
            </div>
            <div className="sl-card" style={{ marginBottom: 18 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 14, marginBottom: 14 }}>
                <div>
                  <label className="sl-label">Business Type</label>
                  <input className="sl-input" placeholder="e.g. mobile repair, bakery, medical" value={form.type} onChange={e => updateForm("type", e.target.value)} onKeyDown={e => e.key === "Enter" && handleSearch()} />
                </div>
                <div>
                  <label className="sl-label">Area / Locality</label>
                  <input className="sl-input" placeholder="e.g. Bopal, Satellite, Maninagar" value={form.area} onChange={e => updateForm("area", e.target.value)} onKeyDown={e => e.key === "Enter" && handleSearch()} />
                </div>
                <div>
                  <label className="sl-label">Radius</label>
                  <select className="sl-input" value={form.radius} onChange={e => updateForm("radius", e.target.value)}>
                    {RADIUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="sl-label">Max Results</label>
                  <input className="sl-input" type="number" min={5} max={50} value={form.max} onChange={e => updateForm("max", Number(e.target.value))} />
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <button className="sl-btn primary" onClick={() => handleSearch()} disabled={loading}>
                  {loading ? <Spinner size={15} /> : <i className="ti ti-search" style={{ fontSize: 14 }} aria-hidden="true" />}
                  {loading ? "Searching..." : "Find Shops"}
                </button>
                {lastSearch && !loading && (
                  <button className="sl-btn" onClick={() => handleSearch(lastFormRef.current)}>
                    <i className="ti ti-refresh" style={{ fontSize: 13 }} aria-hidden="true" />Refresh
                  </button>
                )}
                {loading && <span style={{ fontSize: 12, color: "var(--color-text-tertiary)" }}>Searching web for businesses... this may take 15–20s</span>}
              </div>
            </div>

            {/* Results */}
            {searched && (
              <div style={{ animation: "fadeIn 0.25s ease" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
                  <p style={{ margin: 0, fontSize: 13, color: "var(--color-text-secondary)" }}>
                    {results.length > 0
                      ? <><strong style={{ color: "var(--color-text-primary)" }}>{results.length}</strong> businesses found in <strong style={{ color: "var(--color-text-primary)" }}>{lastSearch?.area}</strong></>
                      : "No results. Try a broader area or different business type."}
                  </p>
                  {results.length > 0 && (
                    <button className="sl-btn" style={{ fontSize: 12, padding: "6px 12px" }} onClick={toggleAll}>
                      <i className={`ti ti-${selected.size === results.length ? "square-minus" : "checkbox"}`} style={{ fontSize: 13 }} aria-hidden="true" />
                      {selected.size === results.length ? "Deselect All" : "Select All"}
                    </button>
                  )}
                </div>

                {results.length > 0 && (
                  <div className="sl-card" style={{ padding: 0, overflow: "hidden" }}>
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ tableLayout: "fixed", minWidth: 680 }}>
                        <colgroup>
                          <col style={{ width: 38 }} /><col style={{ width: 30 }} /><col style={{ width: 185 }} />
                          <col style={{ width: 135 }} /><col style={{ width: 130 }} /><col style={{ width: 165 }} />
                          <col style={{ width: 95 }} /><col style={{ width: 50 }} />
                        </colgroup>
                        <thead>
                          <tr>
                            <th><input type="checkbox" checked={selected.size === results.length && results.length > 0} onChange={toggleAll} /></th>
                            <th>#</th><th>Business Name</th><th>Phone</th><th>Email</th><th>Address</th><th>Hours</th><th>Map</th>
                          </tr>
                        </thead>
                        <tbody>
                          {results.map((shop, i) => {
                            const alreadyExported = exported.includes(shop.phone) && !!shop.phone;
                            const isSel = selected.has(shop.id);
                            return (
                              <tr key={shop.id} className="sl-row" style={{ background: isSel ? "var(--color-background-secondary)" : "var(--color-background-primary)", cursor: "pointer" }} onClick={() => toggleSelect(shop.id)}>
                                <td onClick={e => { e.stopPropagation(); toggleSelect(shop.id); }}>
                                  <input type="checkbox" checked={isSel} onChange={() => toggleSelect(shop.id)} />
                                </td>
                                <td style={{ color: "var(--color-text-tertiary)", fontSize: 11 }}>{i + 1}</td>
                                <td>
                                  <div className="trunc" style={{ fontWeight: 500, fontSize: 13 }}>{shop.name || <span style={{ color: "var(--color-text-tertiary)" }}>—</span>}</div>
                                  {alreadyExported && <span className="badge badge-amber"><i className="ti ti-alert-triangle" style={{ fontSize: 10 }} aria-hidden="true" />Exported</span>}
                                </td>
                                <td className="mono" onClick={e => { e.stopPropagation(); copyPhone(shop.phone); }}>
                                  {shop.phone
                                    ? <span className="trunc" style={{ cursor: "pointer", color: "var(--color-text-info)", display: "flex", alignItems: "center", gap: 4 }}>
                                        {shop.phone} <i className="ti ti-copy" style={{ fontSize: 10, flexShrink: 0 }} aria-hidden="true" />
                                      </span>
                                    : <span style={{ color: "var(--color-text-tertiary)" }}>—</span>}
                                </td>
                                <td className="mono trunc">{shop.email || <span style={{ color: "var(--color-text-tertiary)" }}>—</span>}</td>
                                <td style={{ fontSize: 12 }} className="trunc">{shop.address || <span style={{ color: "var(--color-text-tertiary)" }}>—</span>}</td>
                                <td style={{ fontSize: 12 }} className="trunc">{shop.hours || <span style={{ color: "var(--color-text-tertiary)" }}>—</span>}</td>
                                <td onClick={e => e.stopPropagation()}>
                                  {shop.mapsLink
                                    ? <a href={shop.mapsLink} target="_blank" rel="noopener noreferrer" style={{ color: "var(--color-text-info)" }}><i className="ti ti-map" style={{ fontSize: 16 }} aria-hidden="true" /></a>
                                    : <span style={{ color: "var(--color-text-tertiary)" }}>—</span>}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
                <p style={{ margin: "10px 0 0", fontSize: 11, color: "var(--color-text-tertiary)", display: "flex", alignItems: "center", gap: 5 }}>
                  <i className="ti ti-info-circle" style={{ fontSize: 12 }} aria-hidden="true" />
                  Found via AI web search. Always verify contact details before outreach.
                </p>
              </div>
            )}
          </div>
        )}

        {/* HISTORY TAB */}
        {tab === "history" && (
          <div style={{ animation: "fadeIn 0.2s ease" }}>
            <h2 style={{ fontSize: 15, fontWeight: 500, marginTop: 0, marginBottom: 14 }}>Recent Searches</h2>
            {history.length === 0 ? (
              <div className="sl-card" style={{ textAlign: "center", padding: "2.5rem 1rem" }}>
                <i className="ti ti-history" style={{ fontSize: 28, color: "var(--color-text-tertiary)", display: "block", marginBottom: 8 }} aria-hidden="true" />
                <p style={{ margin: 0, color: "var(--color-text-tertiary)", fontSize: 13 }}>No search history yet.</p>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {history.map((h, i) => (
                  <div key={i} className="sl-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, padding: "12px 14px" }}>
                    <div>
                      <span style={{ fontWeight: 500 }}>{h.type}</span>
                      <span style={{ color: "var(--color-text-tertiary)", margin: "0 6px" }}>in</span>
                      <span style={{ fontWeight: 500 }}>{h.area}</span>
                      <span style={{ fontSize: 12, color: "var(--color-text-secondary)", marginLeft: 8 }}>{h.radius}</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="badge badge-green">{h.count} found</span>
                      <span style={{ fontSize: 11, color: "var(--color-text-tertiary)" }}>{h.date}</span>
                      <button className="sl-btn" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => {
                        const f = { type: h.type, area: h.area, radius: h.radius, max: 20 };
                        setForm(f); setTab("search"); setTimeout(() => handleSearch(f), 80);
                      }}>
                        <i className="ti ti-search" style={{ fontSize: 12 }} aria-hidden="true" />Re-run
                      </button>
                    </div>
                  </div>
                ))}
                <button className="sl-btn" style={{ alignSelf: "flex-start", fontSize: 12, marginTop: 4 }} onClick={() => { saveHistory([]); setHistory([]); toast("History cleared"); }}>
                  <i className="ti ti-trash" style={{ fontSize: 12 }} aria-hidden="true" />Clear History
                </button>
              </div>
            )}
          </div>
        )}

        {/* SETTINGS TAB */}
        {tab === "settings" && (
          <div style={{ animation: "fadeIn 0.2s ease" }}>
            <h2 style={{ fontSize: 15, fontWeight: 500, marginTop: 0, marginBottom: 14 }}>Settings</h2>
            <div className="sl-card">
              <p style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 500 }}>Google Sheets Export (optional)</p>
              <p style={{ margin: "0 0 14px", fontSize: 12, color: "var(--color-text-secondary)" }}>
                To export rows directly to Google Sheets, add an API key with Sheets write access. CSV export always works for free with no key needed.
              </p>
              <div>
                <label className="sl-label">Google Sheets API Key</label>
                <input className="sl-input" type="password" placeholder="AIza..." value={sheetsKey} onChange={e => { setSheetsKey(e.target.value); localStorage.setItem("sl_sheetsKey", e.target.value); }} />
              </div>
              <div style={{ marginTop: 14, padding: "12px 14px", background: "var(--color-background-secondary)", borderRadius: "var(--border-radius-md)", fontSize: 12, color: "var(--color-text-secondary)" }}>
                <i className="ti ti-lock" style={{ fontSize: 13, marginRight: 5 }} aria-hidden="true" />
                API key is saved in your browser's localStorage only — never sent anywhere except Google Sheets API.
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Sticky Export Bar */}
      {searched && results.length > 0 && (
        <div className="sticky-bar">
          <span style={{ fontSize: 13, color: "var(--color-text-secondary)", minWidth: 80 }}>
            <strong style={{ color: "var(--color-text-primary)" }}>{selCount}</strong> selected
          </span>
          <button className="sl-btn" onClick={downloadCsv} disabled={!selCount}>
            <i className="ti ti-download" style={{ fontSize: 13 }} aria-hidden="true" />Download CSV
          </button>
          <div style={{ width: "0.5px", background: "var(--color-border-tertiary)", height: 22, flexShrink: 0 }} />
          <input className="sl-input" style={{ maxWidth: 240, fontSize: 12, padding: "7px 10px" }} placeholder="Paste Google Sheet URL" value={sheetUrl} onChange={e => setSheetUrl(e.target.value)} />
          <button className="sl-btn" onClick={exportToSheets} disabled={!selCount || exporting}>
            {exporting ? <Spinner size={13} /> : <i className="ti ti-table-export" style={{ fontSize: 13 }} aria-hidden="true" />}
            {exporting ? "Exporting..." : "Export to Sheets"}
          </button>
        </div>
      )}

      <Toast toasts={toasts} remove={removeToast} />
    </div>
  );
}
