/**
 * The inspector's page: one self-contained document, no build step and no CDN. The script builds every node with
 * `textContent`, so recorded data is never parsed as HTML.
 */
export function inspectorPage({ api, nonce }: { api: string; nonce: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="route-inspector-api" content="${attribute(api)}">
<title>Route SDK inspector</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<header class="bar">
  <strong>Route SDK</strong><span class="muted">inspector</span>
  <span class="spacer"></span>
  <span class="muted small">Local · read-only · system view of every workflow</span>
</header>
<div class="layout">
  <aside class="side">
    <form id="open" class="open" autocomplete="off">
      <input id="open-id" placeholder="Workflow id" aria-label="Workflow id" spellcheck="false">
      <button type="submit">Open</button>
    </form>
    <p id="list-note" class="muted small" hidden></p>
    <ul id="list" class="list" aria-label="Workflows"></ul>
    <button id="more" class="ghost" hidden>Load more</button>
  </aside>
  <main id="main" class="main">
    <div id="empty" class="empty muted">Pick a workflow to read its history.</div>
    <section id="workflow" hidden>
      <div class="head">
        <h1 id="wf-id" class="mono"></h1>
        <span id="wf-status" class="badge"></span>
        <span class="spacer"></span>
        <div class="segmented" role="radiogroup" aria-label="Read as">
          <button type="button" role="radio" data-audience="system" aria-checked="true">system</button>
          <button type="button" role="radio" data-audience="user" aria-checked="false">user</button>
          <button type="button" role="radio" data-audience="agent" aria-checked="false">agent</button>
        </div>
        <label class="follow"><input id="follow" type="checkbox"> Follow</label>
      </div>
      <p id="audience-note" class="muted small"></p>
      <div class="split">
        <ol id="timeline" class="timeline" aria-label="Events"></ol>
        <div id="detail" class="detail"></div>
      </div>
    </section>
    <p id="error" class="error" role="alert" hidden></p>
  </main>
</div>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`
}

const attribute = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #fbfbfa; --panel: #ffffff; --text: #1d1d1b; --muted: #6b6b66; --line: #e6e5e1;
  --accent: #2e6be6; --accent-soft: #e8efff; --ok: #1d7a46; --ok-soft: #e3f4ea;
  --warn: #9a5b00; --warn-soft: #fdf0d8; --bad: #b3261e; --bad-soft: #fbe5e3; --code: #f4f3f0;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #161615; --panel: #1e1e1c; --text: #ecebe7; --muted: #9c9b95; --line: #2f2f2c;
    --accent: #7ea4ff; --accent-soft: #23304d; --ok: #6fd39b; --ok-soft: #1c3527;
    --warn: #f0b75e; --warn-soft: #3a2d14; --bad: #ff8a80; --bad-soft: #3d1f1c; --code: #252523;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.45 ui-sans-serif, system-ui, sans-serif; }
.mono, pre, code, .timeline { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.muted { color: var(--muted); }
.small { font-size: 12px; }
.spacer { flex: 1; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; border: 1px solid var(--line); background: var(--panel); border-radius: 6px; padding: 4px 10px; }
button:hover { border-color: var(--muted); }
button:focus-visible, input:focus-visible, li:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.ghost { border-color: transparent; background: none; color: var(--accent); }
.bar { display: flex; gap: 8px; align-items: baseline; padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--panel); }
.layout { display: grid; grid-template-columns: 300px 1fr; min-height: calc(100vh - 43px); }
.side { border-right: 1px solid var(--line); padding: 12px; overflow: auto; }
.open { display: flex; gap: 6px; margin-bottom: 12px; }
.open input { flex: 1; min-width: 0; padding: 4px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
.list { list-style: none; margin: 0; padding: 0; }
.list li { padding: 8px; border-radius: 6px; cursor: pointer; }
.list li:hover { background: var(--code); }
.list li[aria-current="true"] { background: var(--accent-soft); }
.list .id { font-family: ui-monospace, Menlo, monospace; font-size: 12px; overflow-wrap: anywhere; }
.main { padding: 16px; min-width: 0; }
.empty { padding: 48px 0; text-align: center; }
.head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.head h1 { font-size: 15px; margin: 0; overflow-wrap: anywhere; }
.badge { font-size: 12px; padding: 1px 8px; border-radius: 999px; background: var(--code); }
.badge.completed { background: var(--ok-soft); color: var(--ok); }
.badge.waiting { background: var(--warn-soft); color: var(--warn); }
.badge.failed { background: var(--bad-soft); color: var(--bad); }
.segmented { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
.segmented button { border: 0; border-radius: 0; padding: 4px 10px; }
.segmented button[aria-checked="true"] { background: var(--accent-soft); color: var(--accent); }
.follow { display: inline-flex; gap: 4px; align-items: center; font-size: 13px; }
.split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; margin-top: 8px; }
.timeline { list-style: none; margin: 0; padding: 0; font-size: 12px; }
.timeline li { display: grid; grid-template-columns: 32px 1fr auto; gap: 2px 8px; padding: 6px 8px; border-left: 2px solid var(--line); cursor: pointer; }
.timeline li:hover { background: var(--code); }
.timeline li[aria-selected="true"] { background: var(--accent-soft); border-left-color: var(--accent); }
.timeline .seq { color: var(--muted); }
.timeline .type.failed { color: var(--bad); }
.timeline .type.handoff { color: var(--warn); }
.timeline .type.completed { color: var(--ok); }
.timeline .meta { grid-column: 2 / 4; color: var(--muted); overflow-wrap: anywhere; }
.detail h2 { font-size: 13px; margin: 16px 0 6px; }
.detail h2:first-child { margin-top: 0; }
pre { margin: 0; padding: 8px 10px; background: var(--code); border-radius: 6px; font-size: 12px; overflow: auto; max-height: 320px; white-space: pre-wrap; overflow-wrap: anywhere; }
.chip { display: inline-block; font-size: 12px; padding: 0 6px; margin: 0 4px 4px 0; border-radius: 4px; background: var(--warn-soft); color: var(--warn); font-family: ui-monospace, Menlo, monospace; }
.verdict { padding: 6px 10px; border-radius: 6px; font-size: 13px; margin-bottom: 6px; }
.verdict.ok { background: var(--ok-soft); color: var(--ok); }
.verdict.bad { background: var(--bad-soft); color: var(--bad); }
.error { color: var(--bad); }
@media (max-width: 760px) {
  .layout { grid-template-columns: 1fr; }
  .side { border-right: 0; border-bottom: 1px solid var(--line); max-height: 40vh; }
  .split { grid-template-columns: 1fr; }
  .main { padding: 16px; }
}
`

// Plain script, no template literals inside: it is itself inside one.
const SCRIPT = `
(function () {
  "use strict";
  var api = document.querySelector('meta[name="route-inspector-api"]').content;
  var $ = function (id) { return document.getElementById(id); };
  var state = { id: null, audience: "system", events: [], selected: null, cursor: null, timer: null, lastSeq: -1 };
  var NOTES = {
    system: "Everything stored. Secret fields were never stored.",
    user: "What the person sees: everything stored, as system.",
    agent: "What the agent may see: per-field visibility applied, summaries in place of values."
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function pretty(value) { return value === undefined ? "(none)" : JSON.stringify(value, null, 2); }
  function time(iso) {
    var date = new Date(iso);
    return isNaN(date.getTime()) ? "" : date.toLocaleString();
  }
  function showError(message) {
    var node = $("error");
    node.hidden = !message;
    node.textContent = message || "";
  }
  function get(path) {
    return fetch(api + path, { headers: { accept: "application/json" } }).then(function (response) {
      return response.json().then(function (body) {
        if (!response.ok) throw new Error((body && body.error && body.error.message) || response.statusText);
        return body;
      });
    });
  }

  function loadList(more) {
    return get(more && state.cursor ? "?cursor=" + encodeURIComponent(state.cursor) : "").then(function (page) {
      var list = $("list");
      if (!page.listing) {
        $("list-note").hidden = false;
        $("list-note").textContent = "This store can't list workflows (no store.list). Open one by id.";
        return;
      }
      if (!more) list.replaceChildren();
      if (!page.workflows.length && !more) {
        $("list-note").hidden = false;
        $("list-note").textContent = "No workflows yet.";
      } else {
        $("list-note").hidden = true;
      }
      page.workflows.forEach(function (summary) {
        var item = el("li");
        item.tabIndex = 0;
        item.dataset.id = summary.workflowId;
        item.setAttribute("aria-current", String(summary.workflowId === state.id));
        item.append(el("div", "id", summary.workflowId));
        item.append(el("div", "muted small", summary.lastSeq + " events · " + time(summary.updatedAt)));
        list.append(item);
      });
      state.cursor = page.cursor || null;
      $("more").hidden = !state.cursor;
    }).catch(function (error) { showError(error.message); });
  }

  function openWorkflow(id) {
    state.id = id;
    state.selected = null;
    state.lastSeq = -1;
    Array.prototype.forEach.call($("list").children, function (item) {
      item.setAttribute("aria-current", String(item.dataset.id === id));
    });
    try { history.replaceState(null, "", "#" + encodeURIComponent(id)); } catch (error) {}
    return refresh();
  }

  function refresh() {
    if (!state.id) return Promise.resolve();
    var id = state.id;
    return get("/" + encodeURIComponent(id) + "?audience=" + state.audience).then(function (body) {
      if (id !== state.id) return;
      showError("");
      $("empty").hidden = true;
      $("workflow").hidden = false;
      $("wf-id").textContent = id;
      $("audience-note").textContent = NOTES[state.audience];
      state.events = body.events;
      var last = body.events.length ? body.events[body.events.length - 1].seq : 0;
      var grew = last !== state.lastSeq;
      state.lastSeq = last;
      renderTimeline();
      if (state.selected === null || state.selected > last) state.selected = last;
      if (grew || !$("detail").childElementCount) return renderDetail();
    }).catch(function (error) {
      $("workflow").hidden = true;
      $("empty").hidden = false;
      showError(error.message);
    });
  }

  function kind(type) {
    if (/failed$/.test(type)) return "failed";
    if (/^handoff\\./.test(type)) return "handoff";
    if (/completed$/.test(type)) return "completed";
    return "";
  }

  function renderTimeline() {
    var list = $("timeline");
    list.replaceChildren();
    state.events.forEach(function (event) {
      var item = el("li");
      item.tabIndex = 0;
      item.dataset.seq = String(event.seq);
      item.setAttribute("aria-selected", String(event.seq === state.selected));
      item.append(el("span", "seq", "#" + event.seq));
      item.append(el("span", "type " + kind(event.type), event.type));
      item.append(el("span", "muted", time(event.at)));
      var who = event.actor.kind + (event.actor.id ? " " + event.actor.id : "") +
        (event.actor.onBehalfOf ? " for " + event.actor.onBehalfOf : "");
      item.append(el("span", "meta", (event.capability ? event.capability + " · " : "") + who));
      list.append(item);
    });
    if (!state.events.length) list.append(el("li", "muted", "No events for this audience."));
  }

  function verdict(ok, text) { return el("div", "verdict " + (ok ? "ok" : "bad"), text); }

  function renderDetail() {
    var seq = state.selected;
    var id = state.id;
    var event = state.events.filter(function (candidate) { return candidate.seq === seq; })[0];
    return get("/" + encodeURIComponent(id) + "/rebuild?seq=" + seq).then(function (rebuild) {
      if (id !== state.id || seq !== state.selected) return;
      var detail = $("detail");
      detail.replaceChildren();
      var status = rebuild.agent.status;
      if (seq === state.lastSeq) {
        $("wf-status").textContent = status;
        $("wf-status").className = "badge " + status;
      }
      if (event) {
        detail.append(el("h2", "", "Event #" + event.seq + " · " + event.type));
        if (event.redacted && event.redacted.length) {
          var chips = el("div");
          chips.append(el("span", "muted small", "Never stored (secret): "));
          event.redacted.forEach(function (name) { chips.append(el("span", "chip", name)); });
          detail.append(chips);
        }
        detail.append(el("pre", "", pretty(event.data)));
        if (event.idempotencyKey) detail.append(el("p", "muted small", "Idempotency key: " + event.idempotencyKey));
      }
      detail.append(el("h2", "", "What the agent's resume() shows at #" + seq));
      detail.append(el("pre", "", pretty(rebuild.agent)));
      detail.append(el("h2", "", "Engine state at #" + seq + ", rebuilt from the events"));
      detail.append(el("pre", "", pretty(rebuild.engine)));
      detail.append(el("h2", "", "Checkpoint"));
      if (!rebuild.checkpoint) {
        detail.append(el("p", "muted", "No checkpoint: the engine folds every event when it loads."));
      } else {
        var checkpoint = rebuild.checkpoint;
        detail.append(verdict(checkpoint.matches, checkpoint.matches
          ? "Latest checkpoint (#" + checkpoint.seq + ") matches the events up to it."
          : "Latest checkpoint (#" + checkpoint.seq + ") disagrees with the events at " + checkpoint.differences.join(", ")));
        detail.append(verdict(rebuild.resume.matches, rebuild.resume.matches
          ? "Resuming from it gives the same state as folding every event."
          : "Resuming from it differs from folding every event at " + rebuild.resume.differences.join(", ")));
        detail.append(el("p", "muted small", "Stored " + time(checkpoint.at)));
        detail.append(el("pre", "", pretty(checkpoint.state)));
      }
    }).catch(function (error) { showError(error.message); });
  }

  function select(seq) {
    state.selected = seq;
    Array.prototype.forEach.call($("timeline").children, function (item) {
      item.setAttribute("aria-selected", String(Number(item.dataset.seq) === seq));
    });
    renderDetail();
  }

  function activate(container, handler) {
    container.addEventListener("click", function (event) {
      var item = event.target.closest("li[data-id], li[data-seq]");
      if (item) handler(item);
    });
    container.addEventListener("keydown", function (event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      var item = event.target.closest("li[data-id], li[data-seq]");
      if (item) { event.preventDefault(); handler(item); }
    });
  }

  activate($("list"), function (item) { openWorkflow(item.dataset.id); });
  activate($("timeline"), function (item) { select(Number(item.dataset.seq)); });
  $("more").addEventListener("click", function () { state.paged = true; loadList(true); });
  $("open").addEventListener("submit", function (event) {
    event.preventDefault();
    var id = $("open-id").value.trim();
    if (id) openWorkflow(id);
  });
  document.querySelectorAll("[data-audience]").forEach(function (button) {
    button.addEventListener("click", function () {
      state.audience = button.dataset.audience;
      document.querySelectorAll("[data-audience]").forEach(function (other) {
        other.setAttribute("aria-checked", String(other === button));
      });
      state.lastSeq = -1;
      refresh();
    });
  });
  $("follow").addEventListener("change", function (event) {
    clearInterval(state.timer);
    state.timer = event.target.checked ? setInterval(function () { refresh(); loadList(false); }, 2000) : null;
  });

  loadList(false);
  // Workflows appear while the page is open, often in a DevTools panel that stays loaded: keep the first page of
  // the list current while it is visible, and refresh at once when it is shown again.
  function keepListCurrent() {
    if (document.visibilityState === "visible" && !state.paged) loadList(false);
  }
  document.addEventListener("visibilitychange", keepListCurrent);
  setInterval(keepListCurrent, 3000);
  if (location.hash.length > 1) {
    try { openWorkflow(decodeURIComponent(location.hash.slice(1))); } catch (error) {}
  }
})();
`
