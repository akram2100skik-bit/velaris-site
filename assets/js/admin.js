/* VELARIS — admin console (token in memory only; rendered via textContent — XSS-safe) */
(function () {
  "use strict";

  let token = "";
  const $ = (id) => document.getElementById(id);
  const auth = $("auth"), dash = $("dash"), list = $("list");

  const api = (method, params) =>
    fetch("/api/admin/submissions" + (params || ""), {
      method,
      headers: { Authorization: "Bearer " + token },
    });

  function field(label, value) {
    const wrap = document.createElement("div");
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value || "—";
    wrap.append(dt, dd);
    return wrap;
  }

  function render(items) {
    list.textContent = "";
    if (!items.length) {
      $("dash-status").textContent = "No applications yet.";
      return;
    }
    $("dash-status").textContent = items.length + " application(s)";
    items.forEach((rec) => {
      const card = document.createElement("details");
      card.className = "card sub-card";

      const summary = document.createElement("summary");
      const who = document.createElement("span");
      who.className = "who";
      who.textContent = (rec.company || "Unknown") + " — " + (rec.name || "");
      const when = document.createElement("span");
      when.className = "when";
      when.textContent = (rec.receivedAt || "").replace("T", " · ").slice(0, 22) + " — " + (rec.mandate || "");
      summary.append(who, when);

      const detail = document.createElement("dl");
      detail.className = "sub-detail";
      detail.append(
        field("Name", rec.name), field("Title", rec.title),
        field("Email", rec.email), field("Phone", rec.phone),
        field("Company", rec.company), field("Website", rec.website),
        field("Industry", rec.industry), field("Revenue", rec.revenue),
        field("Mandate", rec.mandate), field("Timeline", rec.timeline),
        field("Objective", rec.objective), field("Positioning", rec.positioning),
        field("Referral", rec.referral), field("Notes", rec.notes),
        field("Reference", rec.id)
      );

      const actions = document.createElement("div");
      actions.className = "sub-actions";
      const del = document.createElement("button");
      del.className = "btn btn--danger";
      del.textContent = "Delete";
      del.addEventListener("click", async () => {
        if (!confirm("Delete this application permanently?")) return;
        const res = await api("DELETE", "?key=" + encodeURIComponent(rec.key));
        if (res.ok) card.remove();
        else $("dash-status").textContent = "Delete failed (" + res.status + ")";
      });
      actions.append(del);

      card.append(summary, detail, actions);
      list.append(card);
    });
  }

  async function load() {
    $("dash-status").textContent = "Loading…";
    try {
      const res = await api("GET");
      if (res.status === 401) { lock("Invalid token."); return; }
      if (res.status === 429) { lock("Locked out — too many failed attempts. Try later."); return; }
      if (!res.ok) { $("dash-status").textContent = "Error " + res.status; return; }
      const data = await res.json();
      auth.hidden = true;
      dash.hidden = false;
      render(data.items || []);
    } catch {
      $("dash-status").textContent = "Network error.";
    }
  }

  function lock(msg) {
    token = "";
    dash.hidden = true;
    auth.hidden = false;
    $("token").value = "";
    $("auth-status").textContent = msg || "";
  }

  $("login").addEventListener("click", () => {
    token = $("token").value.trim();
    if (!token) { $("auth-status").textContent = "Token required."; return; }
    $("auth-status").textContent = "Verifying…";
    load().then(() => { if (!dash.hidden) $("auth-status").textContent = ""; });
  });
  $("token").addEventListener("keydown", (e) => { if (e.key === "Enter") $("login").click(); });
  $("refresh").addEventListener("click", load);
  $("logout").addEventListener("click", () => lock("Console locked."));
})();
