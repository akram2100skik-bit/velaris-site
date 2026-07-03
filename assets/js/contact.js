/* VELARIS — secure contact form submission */
(function () {
  "use strict";

  const form = document.getElementById("mandate-form");
  if (!form) return;

  const loadedAt = Date.now();
  const status = document.getElementById("form-status");
  const button = form.querySelector('button[type="submit"]');

  function setStatus(msg, ok) {
    status.textContent = msg;
    status.style.color = ok ? "var(--gold-bright)" : "#d99";
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    const fd = new FormData(form);
    const get = (k) => String(fd.get(k) || "");
    const payload = {
      name: get("name"),
      title: get("title"),
      email: get("email"),
      phone: get("phone"),
      company: get("company"),
      website: get("website"),
      industry: get("industry"),
      revenue: get("revenue"),
      objective: get("objective"),
      mandate: get("mandate"),
      timeline: get("timeline"),
      positioning: get("positioning"),
      referral: get("referral"),
      notes: get("notes"),
      botField: get("bot-field"),
      elapsedMs: Date.now() - loadedAt,
    };

    button.disabled = true;
    button.style.opacity = "0.6";
    setStatus("Submitting your application…", true);

    try {
      const res = await fetch("/api/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.ok) {
        form.querySelectorAll(".form-section, button, .form-disclaimer").forEach((el) => (el.style.display = "none"));
        const done = document.createElement("div");
        done.style.textAlign = "center";
        done.style.padding = "2rem 0";
        const h = document.createElement("h3");
        h.textContent = "Application received.";
        h.style.marginBottom = "0.8rem";
        const p = document.createElement("p");
        p.style.marginInline = "auto";
        p.textContent =
          "Thank you. Our team will review your submission for strategic alignment and respond within 48 hours." +
          (data.ref ? " Reference: " + data.ref.slice(0, 8).toUpperCase() : "");
        done.append(h, p);
        form.append(done);
        setStatus("", true);
      } else if (res.status === 429) {
        setStatus("Too many submissions from your network. Please try again later.", false);
        button.disabled = false;
        button.style.opacity = "";
      } else {
        setStatus(data.error || "Something went wrong. Please try again or email us directly.", false);
        button.disabled = false;
        button.style.opacity = "";
      }
    } catch {
      setStatus("Network error. Please try again or email contact@velaris.studio.", false);
      button.disabled = false;
      button.style.opacity = "";
    }
  });
})();
